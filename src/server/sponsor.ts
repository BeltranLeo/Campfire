// The publication wallet: a small wallet run by the service that pays for publishing buy offers (protocol
// section 2.1, "Buy offers"). A buyer may hold no BCH at all, so Campfire builds the offer transaction, pays its fee and sends the
// marker to an address of the buyer. The wallet never takes part in a trade.

import {
  binToHex,
  decodeTransactionUnsafe,
  deriveHdPath,
  deriveHdPrivateNodeChild,
  deriveHdPrivateNodeFromSeed,
  deriveHdPublicNode,
  encodeHdPublicKey,
  hexToBin,
  sha256,
  type HdPrivateNodeValid,
} from '@bitauth/libauth';
import { SignatureAlgorithm, SignatureTemplate, SighashType, TransactionBuilder, type NetworkProvider, type Utxo } from 'cashscript';
import {
  buildPublishNftOfferTransaction,
  buildPublishOfferTransaction,
  derivePayoutPkhFromXpub,
  findMinterUtxos,
  normalizeMainnetAddress,
  pkhToCashAddress,
  pkhToLockingBytecode,
  toBytes,
  toUnlockableWalletUtxo,
  assertOfferJsonSize,
  validateOfferDocument,
  type OfferDocument,
  type WalletSpendableUtxo,
} from '../protocol/index.js';
import { sumCoins } from './accounts.js';
import { OfferBroadcastError, SponsorshipLimitError, type CampfireService, type OfferView } from './service.js';

// Same derivation path as the wallets. The wallet uses one address, receive/0, which holds its balance and takes
// all change.
const RECEIVE_PATH = "m/44'/145'/0'/0";
const MAIN_INDEX = 0;

// Every signature uses SIGHASH_ALL | SIGHASH_UTXOS (0x61 with FORKID), like the wallets.
const SIGHASH = SighashType.SIGHASH_ALL | SighashType.SIGHASH_UTXOS;

// The smallest payment the wallet sends: the dust limit of a P2PKH output.
export const MIN_SEND_SATS = 546n;
const FEE_RATE = 1;

export interface SentPayment {
  txid: string;
  to: string;
  amountSats: string;
  feeSats: string;
}

export interface SponsorWalletKeys {
  receivePkhHex(index: number): string;
  receivePrivateKey(index: number): Uint8Array;
  receiveAddress(index: number, tokenAware?: boolean): string;
}

function privateChild(node: HdPrivateNodeValid, index: number): Uint8Array {
  const child = deriveHdPrivateNodeChild(node, index);
  if (typeof child === 'string') {
    throw new Error(`Publication wallet key derivation failed: ${child}`);
  }
  return child.privateKey;
}

// Derives the wallet from a secret seed (16 to 64 bytes, kept as a deployment secret).
export function deriveSponsorWallet(seedInput: Uint8Array | string): SponsorWalletKeys {
  const seed = toBytes(seedInput, 'sponsorWalletSeed');
  if (seed.length < 16 || seed.length > 64) {
    throw new Error('Publication wallet seed must be 16 to 64 bytes');
  }
  const master = deriveHdPrivateNodeFromSeed(seed);
  if (typeof master === 'string') {
    throw new Error(`Invalid publication wallet seed: ${master}`);
  }
  const receiveNode = deriveHdPath(master, RECEIVE_PATH);
  if (typeof receiveNode === 'string') {
    throw new Error('Publication wallet HD derivation failed');
  }
  const receiveXpub = encodeHdPublicKey({ network: 'mainnet', node: deriveHdPublicNode(receiveNode) }).hdPublicKey;
  return {
    receivePkhHex: (i) => binToHex(derivePayoutPkhFromXpub(receiveXpub, i)),
    receivePrivateKey: (i) => privateChild(receiveNode, i),
    receiveAddress: (i, tokenAware = false) => pkhToCashAddress(derivePayoutPkhFromXpub(receiveXpub, i), { tokenAware }),
  };
}

export class SponsorWallet {
  // Serialises every action that selects the wallet's coins, so two simultaneous publications on the same
  // instance never spend the same coin twice.
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly options: {
      service: CampfireService;
      provider: NetworkProvider;
      wallet: SponsorWalletKeys;
      // Cross-instance lock (for example a Postgres advisory lock), held around every wallet action.
      withLock?: <T>(name: string, fn: () => Promise<T>) => Promise<T>;
      // How long to wait for the indexer to reflect the wallet's own transactions (see waitUntilIndexed).
      indexPollMs?: number;
      indexTimeoutMs?: number;
    },
  ) {}

  get mainAddress(): string {
    return this.options.wallet.receiveAddress(MAIN_INDEX);
  }

  get mainTokenAddress(): string {
    return this.options.wallet.receiveAddress(MAIN_INDEX, true);
  }

  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const withLock = this.options.withLock;
    const locked = withLock ? () => withLock('campfire-sponsor-wallet', fn) : fn;
    const run = this.queue.then(locked, locked);
    this.queue = run.catch(() => undefined);
    return run;
  }

  // The wallet's coins as the indexer lists them. Reading them needs no key.
  private mainUtxos(): Promise<Utxo[]> {
    return this.options.provider.getUtxos(this.mainAddress);
  }

  // The same coins with the signer that spends them: the only place the private key is derived, used only to build
  // a transaction.
  async spendableUtxos(): Promise<WalletSpendableUtxo[]> {
    const wallet = this.options.wallet;
    const address = wallet.receiveAddress(MAIN_INDEX);
    const utxos = await this.mainUtxos();
    const signer = new SignatureTemplate(wallet.receivePrivateKey(MAIN_INDEX), SIGHASH, SignatureAlgorithm.SCHNORR);
    return utxos.map(
      (u) =>
        ({
          ...u,
          lockingBytecode: binToHex(pkhToLockingBytecode(wallet.receivePkhHex(MAIN_INDEX))),
          pathName: 'receive',
          keyIndex: MAIN_INDEX,
          address,
          signer,
        }) as WalletSpendableUtxo,
    );
  }

  // What the wallet holds, for the administration panel.
  async balance(): Promise<ReturnType<typeof sumCoins>> {
    return sumCoins(await this.mainUtxos());
  }

  // Sends BCH out of the wallet, for the administrator. `amountSats` is a whole number of sats, or 'all' to empty it.
  // Only coins without tokens are spent: spending a coin that carries PUSD here would burn the PUSD.
  async send(params: { to: string; amountSats: string }): Promise<SentPayment> {
    if (typeof params.to !== 'string') throw new Error('to must be a Bitcoin Cash address');
    const to = normalizeMainnetAddress(params.to);
    if (to === this.mainAddress || to === this.mainTokenAddress) {
      throw new Error("This is the wallet's own address");
    }
    const all = params.amountSats === 'all';
    if (!all && (typeof params.amountSats !== 'string' || !/^[1-9]\d{0,15}$/.test(params.amountSats))) {
      throw new Error("amountSats must be a whole number of sats as a string, or 'all'");
    }
    const wanted = all ? null : BigInt(params.amountSats);
    if (wanted !== null && wanted < MIN_SEND_SATS) {
      throw new Error('The amount is too small to send: the minimum is 0.00000546 BCH');
    }

    return this.exclusive(async () => {
      const coins = (await this.spendableUtxos())
        .filter((u) => !u.token)
        .sort((a, b) => (a.satoshis < b.satoshis ? 1 : a.satoshis > b.satoshis ? -1 : 0));
      const tx = this.buildPayment(coins, to, wanted);
      let txid: string;
      try {
        txid = await this.options.provider.sendRawTransaction(tx.hex);
      } catch (err) {
        // A dropped connection looks the same as a refusal, so the administrator is told to look before repeating it.
        throw new Error(
          `The network did not confirm that it accepted the payment: ${err instanceof Error ? err.message : String(err)}. Check the balance before trying again.`,
        );
      }
      // The money has left: a failed lookup from here on must not read as a failed payment.
      await this.waitUntilIndexed(tx.hex).catch((err) => console.warn(`Payment ${txid} was sent, but the wallet could not be read again`, err));
      return { txid, to, amountSats: tx.amount.toString(), feeSats: tx.fee.toString() };
    });
  }

  // Takes the largest coins first until they cover the amount and the network fee. A null amount spends every coin.
  private buildPayment(coins: WalletSpendableUtxo[], to: string, wanted: bigint | null): { hex: string; amount: bigint; fee: bigint } {
    const total = (list: WalletSpendableUtxo[]) => list.reduce((sum, u) => sum + u.satoshis, 0n);
    const make = (inputs: WalletSpendableUtxo[], amount: bigint) =>
      new TransactionBuilder({ provider: this.options.provider })
        .addInputs(inputs.map(toUnlockableWalletUtxo))
        .addOutput({ to, amount });
    // Without a change output: the least the payment can cost. The amount does not change the size; 1,000 sats is
    // above the dust limit of every address type.
    const leastFee = (inputs: WalletSpendableUtxo[]) => BigInt(Math.ceil(Number(make(inputs, 1_000n).getTransactionSize()) * FEE_RATE));

    if (wanted === null) {
      const amount = coins.length > 0 ? total(coins) - leastFee(coins) : 0n;
      if (amount < MIN_SEND_SATS) throw new Error('The wallet does not hold enough BCH to send');
      return { hex: make(coins, amount).build(), amount, fee: total(coins) - amount };
    }
    let count = 0;
    let sum = 0n;
    while (count < coins.length) {
      sum += coins[count++]!.satoshis;
      if (sum < wanted) continue;
      const inputs = coins.slice(0, count);
      if (sum < wanted + leastFee(inputs)) continue;
      const builder = make(inputs, wanted).addBchChangeOutputIfNeeded({ to: this.mainAddress, feeRate: FEE_RATE });
      const paid = builder.outputs.reduce((s, o) => s + o.amount, 0n);
      return { hex: builder.build(), amount: wanted, fee: sum - paid };
    }
    throw new Error('The wallet does not hold enough BCH for this amount and the network fee');
  }

  // An Electrum server lists a just-broadcast transaction only a moment later. Until then it still
  // reports the spent coins as unspent, and the next transaction built from them is rejected as a
  // mempool conflict. Called while holding the lock, so the next wallet action of any instance starts
  // from an up-to-date coin list.
  private async waitUntilIndexed(txHex: string): Promise<void> {
    const tx = decodeTransactionUnsafe(hexToBin(txHex));
    const txid = binToHex(sha256.hash(sha256.hash(hexToBin(txHex))).reverse());
    const spent = new Set(tx.inputs.map((i) => `${binToHex(i.outpointTransactionHash)}:${i.outpointIndex}`));
    const mainLock = binToHex(pkhToLockingBytecode(this.options.wallet.receivePkhHex(MAIN_INDEX)));
    const change = tx.outputs.flatMap((o, vout) => (binToHex(o.lockingBytecode) === mainLock ? [`${txid}:${vout}`] : []));

    const pollMs = this.options.indexPollMs ?? 500;
    const deadline = Date.now() + (this.options.indexTimeoutMs ?? 15_000);
    for (;;) {
      const listed = new Set((await this.mainUtxos()).map((u) => `${u.txid}:${u.vout}`));
      const spentGone = [...spent].every((o) => !listed.has(o));
      const changeShown = change.every((o) => listed.has(o));
      if (spentGone && changeShown) return;
      if (Date.now() >= deadline) {
        console.warn(`Indexer has not reflected transaction ${txid} yet; continuing`);
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, pollMs));
    }
  }

  // Builds, publishes and waits for an offer transaction paid by the wallet: format 2 with an NFT marker from the
  // minter covenant once the service has an offer category, format 1 with the 1,000-sat marker before that
  // (protocol sections 3.1 and 3.4). The minter has several lanes (minting UTXOs), taken in random order. Two
  // publishers that pick the same lane at the same moment conflict, and only one transaction gets in: when the
  // network refuses the broadcast, the same offer is built again on the next lane, up to one try per lane.
  private async publishOfferTransaction(
    params: { document: OfferDocument; offerJson: string; utxos: WalletSpendableUtxo[]; markerPkh: Uint8Array },
    publish: (tx: { offerJson: string; hex: string }) => Promise<OfferView>,
  ): Promise<OfferView> {
    const category = this.options.service.offerCategory;
    const common = {
      provider: this.options.provider,
      document: params.document,
      offerJson: params.offerJson,
      utxos: params.utxos,
      changeAddress: this.mainAddress,
    };
    if (!category) {
      const tx = buildPublishOfferTransaction({ ...common, markerAddress: pkhToCashAddress(params.markerPkh) });
      const offer = await publish(tx);
      await this.waitUntilIndexed(tx.hex);
      return offer;
    }
    const lanes = await findMinterUtxos(this.options.provider, category);
    if (lanes.length === 0) throw new Error('The offer minter has no minting NFT of the Campfire offer category');
    let lastError: unknown;
    for (const minterUtxo of lanes) {
      const tx = buildPublishNftOfferTransaction({
        ...common,
        minterUtxo,
        markerAddress: pkhToCashAddress(params.markerPkh, { tokenAware: true }),
      });
      try {
        const offer = await publish(tx);
        await this.waitUntilIndexed(tx.hex);
        return offer;
      } catch (err) {
        // Only a refused broadcast is worth another lane; any other error would repeat on every lane.
        if (!(err instanceof OfferBroadcastError)) throw err;
        lastError = err;
      }
    }
    throw lastError;
  }

  // Publishes a buy offer on the buyer's behalf: Campfire builds the transaction and pays its fee, and the marker goes
  // to a fresh address of the buyer, who can close the offer without the service. Everything that depends only on
  // the request is checked before the lock, so a refused request never holds it; the allowance is checked again
  // inside the lock, so two requests cannot both take the last free slot.
  async publishSponsored(params: { buyerIdentity: string; offerJson: string; markerReceiveIndex: number }): Promise<{ offer: OfferView }> {
    const service = this.options.service;
    if (!Number.isInteger(params.markerReceiveIndex) || params.markerReceiveIndex < 0 || params.markerReceiveIndex > 100_000) {
      throw new Error('markerReceiveIndex must be a small non-negative integer');
    }
    if (typeof params.offerJson !== 'string') {
      throw new Error('offerJson must be the offer document as a JSON string');
    }
    assertOfferJsonSize(params.offerJson);
    const document = JSON.parse(params.offerJson) as OfferDocument;
    validateOfferDocument(document);
    const buyer = await service.getIdentityRecord(params.buyerIdentity);
    if (!buyer) {
      throw new Error('Buyer identity is not registered');
    }
    await service.assertSponsorable(document, params.markerReceiveIndex);
    await service.assertSponsorshipLeft(params.buyerIdentity);

    return this.exclusive(async () => {
      await service.assertSponsorshipLeft(params.buyerIdentity);

      const utxos = await this.spendableUtxos();
      // A publication costs the marker plus a fee of a few hundred sats; the margin covers the change output.
      // Only plain coins pay for it, so coins that carry tokens are left out of the count.
      if (utxos.filter((u) => !u.token).reduce((sum, u) => sum + u.satoshis, 0n) < 3_000n) {
        throw new SponsorshipLimitError('Campfire cannot pay for new offers right now. Please try again later.');
      }
      const offer = await this.publishOfferTransaction(
        {
          document,
          offerJson: params.offerJson,
          utxos,
          markerPkh: derivePayoutPkhFromXpub(buyer.receiveXpub, params.markerReceiveIndex),
        },
        (tx) =>
          service.publishOffer({
            sellerIdentity: params.buyerIdentity,
            offerJson: tx.offerJson,
            offerTxHex: tx.hex,
            markerReceiveIndex: params.markerReceiveIndex,
            sponsored: true,
          }),
      );
      return { offer };
    });
  }
}
