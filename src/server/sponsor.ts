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
  BCH_ASSET,
  acceptsTokens,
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
// The BCH that travels with tokens, above the dust limit of a token output.
const TOKEN_OUTPUT_SATS = 1_000n;
const FEE_RATE = 1;

export interface SentPayment {
  txid: string;
  to: string;
  /** 'BCH' or a token category; the amount is in its base units. */
  asset: string;
  amount: string;
  feeSats: string;
}

interface BuiltPayment {
  hex: string;
  amount: bigint;
  fee: bigint;
}

const descending = (a: bigint, b: bigint) => (a < b ? 1 : a > b ? -1 : 0);
const totalSats = (coins: readonly Utxo[]) => coins.reduce((sum, u) => sum + u.satoshis, 0n);
const plainCoins = (coins: WalletSpendableUtxo[]) => coins.filter((u) => !u.token).sort((a, b) => descending(a.satoshis, b.satoshis));
// The fee of the transaction as it stands, without a BCH change output.
const feeFor = (builder: TransactionBuilder) => BigInt(Math.ceil(Number(builder.getTransactionSize()) * FEE_RATE));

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

  // Sends BCH or a fungible CashToken out of the wallet, for the administrator. `asset` is 'BCH' or a token category,
  // and `amount` a whole number of its base units, or 'all'.
  async send(params: { to: string; asset: string; amount: string }): Promise<SentPayment> {
    if (typeof params.to !== 'string') throw new Error('to must be a Bitcoin Cash address');
    const to = normalizeMainnetAddress(params.to);
    if (to === this.mainAddress || to === this.mainTokenAddress) {
      throw new Error("This is the wallet's own address");
    }
    const category = params.asset === BCH_ASSET ? null : params.asset;
    if (category !== null && (typeof category !== 'string' || !/^[0-9a-f]{64}$/.test(category))) {
      throw new Error("asset must be 'BCH' or a token category");
    }
    if (category !== null && !acceptsTokens(to)) {
      throw new Error('This address does not accept tokens. Use the token address of the wallet, which starts with z');
    }
    if (params.amount !== 'all' && (typeof params.amount !== 'string' || !/^[1-9]\d{0,18}$/.test(params.amount))) {
      throw new Error("amount must be a whole number of base units as a string, or 'all'");
    }
    const wanted = params.amount === 'all' ? null : BigInt(params.amount);
    if (category === null && wanted !== null && wanted < MIN_SEND_SATS) {
      throw new Error('The amount is too small to send: the minimum is 0.00000546 BCH');
    }

    return this.exclusive(async () => {
      const coins = await this.spendableUtxos();
      const tx = category === null ? this.buildBchPayment(coins, to, wanted) : this.buildTokenPayment(coins, to, category, wanted);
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
      return { txid, to, asset: params.asset, amount: tx.amount.toString(), feeSats: tx.fee.toString() };
    });
  }

  // A null amount spends every coin without tokens: spending one that carries tokens here would burn them.
  private buildBchPayment(coins: WalletSpendableUtxo[], to: string, wanted: bigint | null): BuiltPayment {
    const plain = plainCoins(coins);
    const pay = (inputs: WalletSpendableUtxo[], amount: bigint) => this.newTransaction(inputs).addOutput({ to, amount });
    if (wanted !== null) {
      const tx = this.fund([], plain, (inputs) => pay(inputs, wanted));
      if (!tx) throw new Error('The wallet does not hold enough BCH for this amount and the network fee');
      return { ...tx, amount: wanted };
    }
    // The amount does not change the size; 1,000 sats is above the dust limit of every address type.
    const fee = plain.length > 0 ? feeFor(pay(plain, 1_000n)) : 0n;
    const amount = totalSats(plain) - fee;
    if (amount < MIN_SEND_SATS) throw new Error('The wallet does not hold enough BCH to send');
    return { hex: pay(plain, amount).build(), amount, fee };
  }

  // Coins that carry an NFT are left alone, even if they also carry the token. The coins with the token hold very
  // little BCH, so coins without tokens pay the fee and the sats that travel with the tokens.
  private buildTokenPayment(coins: WalletSpendableUtxo[], to: string, category: string, wanted: bigint | null): BuiltPayment {
    const holders = coins
      .filter((u) => u.token && !u.token.nft && u.token.category.toLowerCase() === category)
      .sort((a, b) => descending(a.token!.amount, b.token!.amount));
    const chosen: WalletSpendableUtxo[] = [];
    let held = 0n;
    for (const coin of holders) {
      if (wanted !== null && held >= wanted) break;
      chosen.push(coin);
      held += coin.token!.amount;
    }
    const amount = wanted ?? held;
    if (held === 0n || held < amount) throw new Error('The wallet does not hold enough of this token');
    const tx = this.fund(chosen, plainCoins(coins), (inputs) =>
      this.newTransaction(inputs)
        .addOutput({ to, amount: TOKEN_OUTPUT_SATS, token: { category, amount } })
        .addTokenChangeOutputIfNeeded({ category, to: this.mainTokenAddress }),
    );
    if (!tx) throw new Error('The wallet needs a little more BCH to pay the network fee of this payment');
    return { ...tx, amount };
  }

  private newTransaction(inputs: WalletSpendableUtxo[]): TransactionBuilder {
    return new TransactionBuilder({ provider: this.options.provider }).addInputs(inputs.map(toUnlockableWalletUtxo));
  }

  // Adds coins of `pool`, in order, to the `fixed` ones until they cover the outputs and the fee, and returns the
  // rest to the wallet. Null when the whole pool is not enough.
  private fund(
    fixed: WalletSpendableUtxo[],
    pool: WalletSpendableUtxo[],
    make: (inputs: WalletSpendableUtxo[]) => TransactionBuilder,
  ): { hex: string; fee: bigint } | null {
    for (let count = 0; count <= pool.length; count += 1) {
      const inputs = [...fixed, ...pool.slice(0, count)];
      const builder = make(inputs);
      const paid = () => builder.outputs.reduce((sum, o) => sum + o.amount, 0n);
      if (inputs.length === 0 || totalSats(inputs) < paid() + feeFor(builder)) continue;
      builder.addBchChangeOutputIfNeeded({ to: this.mainAddress, feeRate: FEE_RATE });
      return { hex: builder.build(), fee: totalSats(inputs) - paid() };
    }
    return null;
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
