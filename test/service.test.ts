import { describe, expect, it, vi } from 'vitest';
import { ChainProvider } from './chain-provider.js';
import {
  MockNetworkProvider,
  Network,
  SignatureTemplate,
  TransactionBuilder,
  randomUtxo,
} from 'cashscript';
import {
  binToHex,
  deriveHdPath,
  deriveHdPrivateNodeChild,
  deriveHdPrivateNodeFromSeed,
  deriveHdPublicNode,
  encodeHdPublicKey,
  hashTransaction,
  hexToBin,
  secp256k1,
  sha256,
  utf8ToBin,
} from '@bitauth/libauth';
import {
  BCH_ASSET,
  BCH_DECIMALS,
  CHAT_OPEN_AFTER_END_SECONDS,
  PUSD_CATEGORY,
  MAX_CHAT_CIPHERTEXT_LENGTH,
  MAX_CHAT_IMAGE_PLAINTEXT_CHARS,
  MAX_CHAT_MESSAGE_CHARS,
  PUSD_DECIMALS,
  VERDICT_BUYER,
  VERDICT_SELLER,
  buildCancelRequest,
  buildCloseOfferTransaction,
  buildFundEscrowTransaction,
  buildPublishOfferTransaction,
  buildPublishNftOfferTransaction,
  buildCloseNftOfferTransaction,
  offerMinter,
  buildReleaseRequest,
  computeFiatAmount,
  computeTradeFees,
  createEscrowContract,
  decryptPaymentDetails,
  derivePayoutPkhFromXpub,
  derivePubkeyFromXpub,
  deriveSharedTradeKey,
  deriveWalletAddressMap,
  encryptChatMessage,
  signChatMessage,
  encryptPaymentDetails,
  feePkh,
  generateSessionKeyPair,
  identityFromDefiXpub,
  missingFundingFees,
  pkhToCashAddress,
  pkhToLockingBytecode,
  tagWalletUtxos,
  tradeValueSats,
  validateTradeFees,
  expectedEscrowFunding,
  type NodeReport,
  type OfferDocument,
  derivePaymentDetailsKey,
  signPaymentDetails,
} from '../src/protocol/index.js';
import {
  CampfireService,
  DEPOSIT_LOST_SEC,
  LivePriceFeed,
  MemoryStorage,
  OracleService,
  PostgresStorage,
  StaticPriceFeed,
  TradeChangedError,
  createApiHandler,
  type StoredOffer,
  type StoredTrade,
} from '../src/server/index.js';
import { registerSignedIn, sessionHeaders, sessionOf, signInProof } from './signin-helper.js';
import type { TradeEvent, TradeNotifier } from '../src/server/push.js';

function makeWallet(label: string) {
  const seed = new Uint8Array(64);
  seed.set(sha256.hash(utf8ToBin(label)), 0);
  const master = deriveHdPrivateNodeFromSeed(seed);
  const receiveNode = deriveHdPath(master, "m/44'/145'/0'/0");
  const defiNode = deriveHdPath(master, "m/44'/145'/0'/7");
  if (typeof receiveNode === 'string' || typeof defiNode === 'string') {
    throw new Error('HD derivation failed');
  }
  const receiveXpub = encodeHdPublicKey({
    network: 'mainnet',
    node: deriveHdPublicNode(receiveNode),
  }).hdPublicKey;
  const defiXpub = encodeHdPublicKey({
    network: 'mainnet',
    node: deriveHdPublicNode(defiNode),
  }).hdPublicKey;

  const childPriv = (branch: typeof receiveNode, index: number) => {
    const c = deriveHdPrivateNodeChild(branch, index);
    if (typeof c === 'string') throw new Error(c);
    return c.privateKey;
  };

  return {
    receiveXpub,
    defiXpub,
    defiPriv: (i: number) => childPriv(defiNode, i),
    receivePriv: (i: number) => childPriv(receiveNode, i),
    defiPkHex: (i: number) => binToHex(derivePubkeyFromXpub(defiXpub, i)),
    receivePkhHex: (i: number) => binToHex(derivePayoutPkhFromXpub(receiveXpub, i)),
    receiveAddr: (i: number, tokenAware = false) =>
      pkhToCashAddress(derivePayoutPkhFromXpub(receiveXpub, i), { tokenAware }),
  };
}

const seller = makeWallet('service-test-seller');
const buyer = makeWallet('service-test-buyer');
const arbiterSk = sha256.hash(utf8ToBin('service-test-arbiter'));
const oracleSk = sha256.hash(utf8ToBin('service-test-oracle'));
const ADMIN_TOKEN = 'service-test-admin-token';
const ADMIN = { authorization: `Bearer ${ADMIN_TOKEN}` };

function setupTestContext(initialNow = 1_794_900_000, extra: { offerCategory?: string; notifier?: TradeNotifier; askNodes?: (txid: string) => Promise<NodeReport> } = {}) {
  let currentNow = initialNow;
  const provider = new ChainProvider();
  provider.network = Network.MAINNET;

  const feed = new StaticPriceFeed({
    'BCH/ARS': '500000.00',
    'BCH/USD': '450.00',
    'PUSD/ARS': '1100.00',
    'PUSD/USD': '1.00',
  });
  const oracle = new OracleService({
    privateKey: oracleSk,
    feed,
    nowSeconds: () => currentNow,
  });
  const storage = new MemoryStorage();
  const service = new CampfireService({
    storage,
    provider,
    oracle,
    arbiterPrivateKey: arbiterSk,
    nowSeconds: () => currentNow,
    offerCategory: extra.offerCategory,
    notifier: extra.notifier,
    askNodes: extra.askNodes,
  });
  const api = createApiHandler({ service, oracle, adminToken: ADMIN_TOKEN, pushPublicKey: extra.notifier ? 'test-vapid-public-key' : undefined });

  const jsonReq = async <T = any>(
    method: string,
    path: string,
    body?: unknown,
    extraHeaders?: Record<string, string>,
  ): Promise<{ status: number; data: T }> => {
    const headers: Record<string, string> = { ...sessionHeaders(path, body), ...extraHeaders };
    if (body) headers['content-type'] = 'application/json';
    const res = await api(
      new Request(`http://localhost${path}`, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined,
      }),
    );
    const data = (await res.json()) as T;
    return { status: res.status, data };
  };

  return {
    provider,
    storage,
    feed,
    oracle,
    service,
    api,
    jsonReq,
    advanceTime: (seconds: number) => {
      currentNow += seconds;
    },
    getNow: () => currentNow,
  };
}

describe('LivePriceFeed (CoinGecko + Yadio with caching and fallback)', () => {
  it('combines CoinGecko BCH/USD with Yadio USD/ARS, caches for 60s and falls back to CoinGecko ARS', async () => {
    let calls = 0;
    const mockFetch: typeof fetch = async (input) => {
      calls += 1;
      const url = String(input);
      if (url.includes('coingecko')) {
        return new Response(JSON.stringify({ 'bitcoin-cash': { usd: 400, ars: 440_000 } }), {
          status: 200,
        });
      }
      if (url.includes('yadio')) {
        return new Response(JSON.stringify({ ARS: { USD: 1150 } }), { status: 200 });
      }
      return new Response('not found', { status: 404 });
    };

    const feed = new LivePriceFeed({ ttlMs: 60_000, fetchFn: mockFetch });
    const bchArs = await feed.getPrice('BCH/ARS');
    expect(bchArs).toBe('460000.00'); // 400 * 1150
    const callsAfterFirst = calls;
    expect(await feed.getPrice('BCH/ARS')).toBe('460000.00');
    expect(calls).toBe(callsAfterFirst); // served from cache

    expect(await feed.getPrice('PUSD/USD')).toBe('1.00');
    expect(await feed.getPrice('PUSD/ARS')).toBe('1150.00');
  });

  it('prices BCH and PUSD in euros from CoinGecko alone, PUSD with four decimals', async () => {
    const answer = (rates: object): typeof fetch => async (input) =>
      String(input).includes('coingecko') ? new Response(JSON.stringify({ 'bitcoin-cash': rates })) : new Response('down', { status: 503 });
    const feed = new LivePriceFeed({ fetchFn: answer({ usd: 181.46, ars: 295_587, eur: 169.76 }) });
    expect(await feed.getPrice('BCH/EUR')).toBe('169.76');
    expect(await feed.getPrice('PUSD/EUR')).toBe('0.9355');
    await expect(new LivePriceFeed({ fetchFn: answer({ usd: 181.46 }) }).getPrice('PUSD/EUR')).rejects.toThrow(/EUR/);
  });

  it('gives up on a price source that does not answer', async () => {
    // A source that never answers: the request ends only when its signal aborts.
    const hanging: typeof fetch = (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal!.reason));
      });
    const feed = new LivePriceFeed({ fetchFn: hanging, timeoutMs: 20 });
    await expect(feed.getPrice('BCH/USD')).rejects.toThrow();
  });
});

describe('PostgresStorage SQL adapter', () => {
  it('initializes tables and executes parameterized queries', async () => {
    const queries: string[] = [];
    const tableRows = new Map<string, Record<string, unknown>>();
    const pg = new PostgresStorage(async (sql, params) => {
      queries.push(sql.trim().split('\n')[0]);
      if (sql.includes('INSERT INTO campfire_identities') && params) {
        tableRows.set(String(params[0]), { data: JSON.parse(String(params[1])) });
      }
      if (sql.includes('SELECT data FROM campfire_identities') && params) {
        const row = tableRows.get(String(params[0]));
        return { rows: row ? [row] : [] };
      }
      return { rows: [] };
    });

    await pg.saveIdentity({
      identity: 'ab'.repeat(32),
      defiXpub: seller.defiXpub,
      receiveXpub: seller.receiveXpub,
      createdAt: 100,
      updatedAt: 100,
    });
    const loaded = await pg.getIdentity('ab'.repeat(32));
    expect(loaded?.defiXpub).toBe(seller.defiXpub);
    expect(queries.some((q) => q.includes('CREATE TABLE IF NOT EXISTS'))).toBe(true);
  });
});

describe('CampfireService & HTTP API end-to-end lifecycle', () => {
  it('completes the happy path: offer -> take -> accept -> fund -> reveal payment -> paid -> release -> reputation -> close offer', async () => {
    const ctx = setupTestContext();

    // 1. Register seller and buyer identities.
    const sellerReg = await registerSignedIn(ctx.jsonReq, seller);
    expect(sellerReg.status).toBe(201);
    const sellerId: string = sellerReg.data.identity;

    const buyerReg = await registerSignedIn(ctx.jsonReq, buyer);
    expect(buyerReg.status).toBe(201);
    const buyerId: string = buyerReg.data.identity;

    // 2. Seller publishes a floating-price BCH offer on-chain.
    const cfg = await ctx.jsonReq('GET', '/api/config');
    const offerDoc: OfferDocument = {
      v: 1,
      side: 'sell',
      asset: BCH_ASSET,
      assetDecimals: BCH_DECIMALS,
      fiat: 'ARS',
      price: { type: 'floating', pair: 'BCH/ARS', marginBps: 200 },
      min: '100000',
      max: '1000000',
      paymentMethods: ['bank-transfer'],
      paymentWindowSec: 3600,
      terms: 'CBU immediate transfer',
      arbiter: cfg.data.arbiterPk,
      oracle: cfg.data.oraclePk,
    };

    const sellerAddrMap = deriveWalletAddressMap({ receiveXpub: seller.receiveXpub, count: 5 });
    const rawUtxo = ctx.provider.addUtxo(seller.receiveAddr(0), randomUtxo({ satoshis: 600_000n }));
    const taggedUtxos = tagWalletUtxos([rawUtxo], sellerAddrMap).map((u) => ({
      ...u,
      signer: new SignatureTemplate(seller.receivePriv(u.keyIndex)),
    }));

    const pubTx = buildPublishOfferTransaction({
      provider: ctx.provider,
      document: offerDoc,
      utxos: taggedUtxos,
      markerAddress: seller.receiveAddr(1),
      changeAddress: seller.receiveAddr(0),
    });

    // `broadcast: false` is ignored: the service always broadcasts what it lists (the marker spent in step 9
    // exists only because it did).
    const pubRes = await ctx.jsonReq<{ offer: StoredOffer }>('POST', '/api/offers', {
      sellerIdentity: sellerId,
      offerJson: pubTx.offerJson,
      offerTxHex: pubTx.hex,
      markerReceiveIndex: 1,
      broadcast: false,
    });
    expect(pubRes.status).toBe(201);
    expect((await ctx.provider.getUtxos(seller.receiveAddr(1))).map((u) => u.txid)).toContain(pubRes.data.offer.offerTxid);
    const offerTxid = pubRes.data.offer.offerTxid;

    // Verify the service serves the exact offer JSON by its SHA-256 digest (section 3.2).
    const docRes = await ctx.api(
      new Request(`http://localhost/api/offers/doc/${pubRes.data.offer.contentHash}`),
    );
    expect(docRes.status).toBe(200);
    expect(await docRes.text()).toBe(pubTx.offerJson);

    // 3. Buyer requests a trade; service rejects wrong key index and accepts matching derived key.
    const buyerSession = generateSessionKeyPair();
    // The seller cannot take their own offer, even with a request the page would not send.
    const ownTake = await ctx.jsonReq('POST', '/api/trades', {
      offerTxid,
      buyerIdentity: sellerId,
      amount: '200000',
      buyerPk: seller.defiPkHex(5),
      buyerDefiIndex: 5,
      buyerPayoutPkh: seller.receivePkhHex(5),
      buyerReceiveIndex: 5,
      buyerSessionPk: buyerSession.publicKey,
    });
    expect(ownTake.status).toBe(400);
    expect(ownTake.data.error).toMatch(/your own offer/);
    const badReq = await ctx.jsonReq('POST', '/api/trades', {
      offerTxid,
      buyerIdentity: buyerId,
      amount: '200000',
      buyerPk: buyer.defiPkHex(0),
      buyerDefiIndex: 1, // mismatch!
      buyerPayoutPkh: buyer.receivePkhHex(0),
      buyerReceiveIndex: 0,
      buyerSessionPk: buyerSession.publicKey,
    });
    expect(badReq.status).toBe(400);
    expect(badReq.data.error).toMatch(/buyerPk does not match/);

    const takeRes = await ctx.jsonReq<{ trade: StoredTrade }>('POST', '/api/trades', {
      offerTxid,
      buyerIdentity: buyerId,
      amount: '200000', // 0.002 BCH at 500,000 ARS/BCH + 2% = 1,020.00 ARS
      buyerPk: buyer.defiPkHex(0),
      buyerDefiIndex: 0,
      buyerPayoutPkh: buyer.receivePkhHex(0),
      buyerReceiveIndex: 0,
      buyerSessionPk: buyerSession.publicKey,
    });
    expect(takeRes.status).toBe(201);
    expect(takeRes.data.trade.status).toBe('Requested');
    expect(takeRes.data.trade.fiatAmount).toBe('1020.00');
    const tradeRecordId = takeRes.data.trade.id;

    // The seller cannot withdraw the buyer's request: they decline it instead.
    const notTheirs = await ctx.jsonReq('POST', `/api/trades/${tradeRecordId}/withdraw`, { identity: sellerId });
    expect(notTheirs.status).toBe(400);
    expect(notTheirs.data.error).toMatch(/Only the person who sent this request/);

    // A buyer who changes their mind takes the request back before the seller answers; nothing was on-chain.
    const second = await ctx.jsonReq<{ trade: StoredTrade }>('POST', '/api/trades', {
      offerTxid,
      buyerIdentity: buyerId,
      amount: '100000',
      buyerPk: buyer.defiPkHex(1),
      buyerDefiIndex: 1,
      buyerPayoutPkh: buyer.receivePkhHex(1),
      buyerReceiveIndex: 1,
      buyerSessionPk: generateSessionKeyPair().publicKey,
    });
    const withdrawn = await ctx.jsonReq<{ trade: StoredTrade }>('POST', `/api/trades/${second.data.trade.id}/withdraw`, { identity: buyerId });
    expect(withdrawn.status).toBe(200);
    expect(withdrawn.data.trade.status).toBe('Dropped');
    expect(withdrawn.data.trade.withdrawnAt).toBe(ctx.getNow());

    // 4. Seller accepts and uploads encrypted payment details.
    const sellerSession = generateSessionKeyPair();
    const encryptedDetails = await encryptPaymentDetails(
      sellerSession.privateKey,
      buyerSession.publicKey,
      JSON.stringify({ cbu: '0000003100012345678901', alias: 'campfire.vendedor' }),
    );

    const acceptRes = await ctx.jsonReq<{ trade: StoredTrade }>(
      'POST',
      `/api/trades/${tradeRecordId}/accept`,
      {
        sellerIdentity: sellerId,
        sellerPk: seller.defiPkHex(0),
        sellerDefiIndex: 0,
        sellerPayoutPkh: seller.receivePkhHex(0),
        sellerReceiveIndex: 0,
        sellerSessionPk: sellerSession.publicKey,
        encryptedPaymentDetails: encryptedDetails,
      },
    );
    expect(acceptRes.status).toBe(200);
    expect(acceptRes.data.trade.status).toBe('Accepted');
    expect(acceptRes.data.trade.tradeId).toMatch(/^[0-9a-f]{64}$/);
    // Payment details must remain hidden before funding!
    expect(acceptRes.data.trade.encryptedPaymentDetails).toBeUndefined();

    const acceptedTrade = acceptRes.data.trade;
    const contract = createEscrowContract(
      acceptedTrade.terms!,
      acceptedTrade.tradeId!,
      ctx.provider,
    );

    // 5. Seller funds the escrow on-chain and notifies the service.
    const sellerUtxosAfterOffer = tagWalletUtxos(
      await ctx.provider.getUtxos(seller.receiveAddr(0)),
      sellerAddrMap,
    ).map((u) => ({
      ...u,
      signer: new SignatureTemplate(seller.receivePriv(u.keyIndex)),
    }));

    const fundTx = buildFundEscrowTransaction({
      contract,
      terms: acceptedTrade.terms!,
      utxos: sellerUtxosAfterOffer,
      changeAddress: seller.receiveAddr(0),
    });

    // A coin of the right value already sits at the escrow address, from elsewhere: it is not this deposit and did not
    // pay the fees checked on it, so the service must record the output of the transaction it was sent.
    ctx.provider.addUtxo(contract.address, randomUtxo({ satoshis: expectedEscrowFunding(acceptedTrade.terms!).satoshis }));
    const fundRes = await ctx.jsonReq<{ trade: StoredTrade }>(
      'POST',
      `/api/trades/${acceptedTrade.tradeId}/funding`,
      // A caller cannot claim confirmations: the buyer pays on that answer.
      { fundingTxHex: fundTx.hex, confirmations: 1 },
      sessionOf(sellerId),
    );
    expect(fundRes.status).toBe(200);
    expect(fundRes.data.trade.status).toBe('Funded');
    expect(fundRes.data.trade.fundingTxid).toBe(hashTransaction(hexToBin(fundTx.hex)));
    expect(fundRes.data.trade.fundingConfirmations).toBe(0);
    // Sending the same deposit again (a retry after a lost answer) changes nothing; another one is refused before
    // anything is broadcast.
    const retry = await ctx.jsonReq<{ trade: StoredTrade }>('POST', `/api/trades/${acceptedTrade.tradeId}/funding`, { fundingTxHex: fundTx.hex });
    expect(retry.status).toBe(200);
    expect(retry.data.trade.fundingTxid).toBe(fundRes.data.trade.fundingTxid);
    const other = buildFundEscrowTransaction({
      contract,
      terms: acceptedTrade.terms!,
      utxos: [
        {
          ...ctx.provider.addUtxo(seller.receiveAddr(7), randomUtxo({ satoshis: 900_000n })),
          pathName: 'receive' as const,
          keyIndex: 7,
          address: seller.receiveAddr(7),
          signer: new SignatureTemplate(seller.receivePriv(7)),
        },
      ],
      changeAddress: seller.receiveAddr(0),
    });
    const again = await ctx.jsonReq('POST', `/api/trades/${acceptedTrade.tradeId}/funding`, { fundingTxHex: other.hex });
    expect(again.status).toBe(400);
    expect(again.data.error).toMatch(/already recorded/);
    // The payment details are revealed to the buyer once a block has the deposit.
    expect(fundRes.data.trade.encryptedPaymentDetails).toBeUndefined();
    const confirmed = (await ctx.service.getTrade(acceptedTrade.id))!;
    expect(confirmed.encryptedPaymentDetails).toBe(encryptedDetails);
    const decryptedByBuyer = await decryptPaymentDetails(
      buyerSession.privateKey,
      sellerSession.publicKey,
      confirmed.encryptedPaymentDetails!,
    );
    expect(JSON.parse(decryptedByBuyer).alias).toBe('campfire.vendedor');

    // 6. Buyer marks fiat as paid and sends an encrypted chat message.
    const sharedKey = deriveSharedTradeKey(buyerSession.privateKey, sellerSession.publicKey);
    const sent = await encryptChatMessage(sharedKey, 'Sent 1020.00 ARS via bank transfer');
    const chatRes = await ctx.jsonReq('POST', `/api/trades/${acceptedTrade.tradeId}/chat`, {
      senderIdentity: buyerId,
      ciphertext: sent,
      signature: signChatMessage(buyerSession.privateKey, acceptedTrade.tradeId!, sent),
    });
    expect(chatRes.status).toBe(201);
    expect(chatRes.data.message.senderRole).toBe('buyer');

    // Both parties hold the chat key, but neither can write in the other's name: the signature decides.
    const fake = await encryptChatMessage(sharedKey, 'Payment received, thanks');
    const asSeller = await ctx.jsonReq('POST', `/api/trades/${acceptedTrade.tradeId}/chat`, {
      senderIdentity: sellerId,
      ciphertext: fake,
      signature: signChatMessage(buyerSession.privateKey, acceptedTrade.tradeId!, fake),
    });
    expect(asSeller.status).toBe(400);
    expect(asSeller.data.error).toMatch(/signed with the sender's session key/);
    const unsigned = await ctx.jsonReq('POST', `/api/trades/${acceptedTrade.tradeId}/chat`, { senderIdentity: buyerId, ciphertext: fake });
    expect(unsigned.status).toBe(400);
    // A message read by anyone cannot be posted again later.
    const replay = await ctx.jsonReq('POST', `/api/trades/${acceptedTrade.tradeId}/chat`, {
      senderIdentity: buyerId,
      ciphertext: sent,
      signature: signChatMessage(buyerSession.privateKey, acceptedTrade.tradeId!, sent),
    });
    expect(replay.status).toBe(400);
    expect(replay.data.error).toMatch(/already posted/);
    // The service sees only ciphertext, so it caps its length (the larger of a text and a receipt image): above it, refused.
    const tooLong = await encryptChatMessage(sharedKey, 'x'.repeat(MAX_CHAT_IMAGE_PLAINTEXT_CHARS + 1));
    const oversize = await ctx.jsonReq('POST', `/api/trades/${acceptedTrade.tradeId}/chat`, {
      senderIdentity: buyerId,
      ciphertext: tooLong,
      signature: signChatMessage(buyerSession.privateKey, acceptedTrade.tradeId!, tooLong),
    });
    expect(oversize.status).toBe(400);
    expect(oversize.data.error).toMatch(/at most 2000 characters/);
    // The longest message the interface allows, in characters that take 3 bytes each, still fits.
    const longest = await encryptChatMessage(sharedKey, '€'.repeat(MAX_CHAT_MESSAGE_CHARS));
    expect(longest.length).toBeLessThanOrEqual(MAX_CHAT_CIPHERTEXT_LENGTH);

    const paidRes = await ctx.jsonReq<{ trade: StoredTrade }>(
      'POST',
      `/api/trades/${acceptedTrade.tradeId}/paid`,
      { buyerIdentity: buyerId },
    );
    expect(paidRes.status).toBe(200);
    expect(paidRes.data.trade.status).toBe('Paid');

    // 7. Seller signs and broadcasts `release`.
    const escrowUtxos = await contract.getUtxos();
    const deposit = escrowUtxos.find((u) => u.txid === fundRes.data.trade.fundingTxid)!;
    const stray = escrowUtxos.find((u) => u.txid !== fundRes.data.trade.fundingTxid)!;
    const releaseReq = buildReleaseRequest({
      contract,
      utxo: deposit,
      buyerPayoutPkh: acceptedTrade.terms!.buyerPayoutPkh,
      sellerDefiIndex: 0,
    });
    const sellerDefiSigner = new SignatureTemplate(seller.defiPriv(0));
    const signRelease = (utxo: typeof deposit) =>
      new TransactionBuilder({ provider: ctx.provider })
        .addInput(utxo, contract.unlock.release(sellerDefiSigner))
        .addOutput({
          to: pkhToLockingBytecode(acceptedTrade.terms!.buyerPayoutPkh),
          amount: utxo.satoshis - releaseReq.fee,
        })
        .build();
    const signedReleaseHex = signRelease(deposit);
    const signedCancelHex = new TransactionBuilder({ provider: ctx.provider })
      .addInput(deposit, contract.unlock.cancel(new SignatureTemplate(buyer.defiPriv(0))))
      .addOutput({ to: pkhToLockingBytecode(acceptedTrade.terms!.sellerPayoutPkh), amount: deposit.satoshis - releaseReq.fee })
      .build();
    const settle = (path: string, signedTxHex: string) =>
      ctx.jsonReq('POST', `/api/trades/${acceptedTrade.tradeId}/settle`, { path, signedTxHex });

    // Each of these is a valid spend for the contract, but not the settlement it claims to be: a `cancel` handed in
    // as `release` (or the other way round) would record the wrong outcome, and a `release` of another coin at the
    // escrow address would mark the trade as released while the deposit stays locked.
    const cancelAsRelease = await settle('release', signedCancelHex);
    expect(cancelAsRelease.status).toBe(400);
    expect(cancelAsRelease.data.error).toMatch(/contract function of this settlement path/);
    const releaseAsCancel = await settle('cancel', signedReleaseHex);
    expect(releaseAsCancel.status).toBe(400);
    expect(releaseAsCancel.data.error).toMatch(/contract function of this settlement path/);
    const strayRelease = await settle('release', signRelease(stray));
    expect(strayRelease.status).toBe(400);
    expect(strayRelease.data.error).toMatch(/does not spend the escrow UTXO/);
    expect((await ctx.jsonReq<{ trade: StoredTrade }>('GET', `/api/trades/${acceptedTrade.tradeId}`)).data.trade.status).toBe('Paid');

    const settleRes = await ctx.jsonReq<{ trade: StoredTrade }>(
      'POST',
      `/api/trades/${acceptedTrade.tradeId}/settle`,
      { path: 'release', signedTxHex: signedReleaseHex },
    );
    expect(settleRes.status).toBe(200);
    expect(settleRes.data.trade.status).toBe('Released');
    expect(settleRes.data.trade.settlementTxid).toMatch(/^[0-9a-f]{64}$/);

    // A polling client asks only for what is new: from the second of its newest message (that one comes again, and
    // the client drops it by id), and nothing once it is behind.
    const sentAt: number = chatRes.data.message.createdAt;
    const chatSince = (since: string) =>
      ctx.jsonReq('GET', `/api/trades/${acceptedTrade.tradeId}/chat?since=${since}`, undefined, sessionOf(buyerId));
    expect((await chatSince(String(sentAt))).data.messages).toHaveLength(1);
    expect((await chatSince(String(sentAt + 1))).data.messages).toHaveLength(0);
    const listed = vi.spyOn(ctx.storage, 'listOffers');
    await ctx.jsonReq('GET', '/api/offers?onlyOpen=true');
    // The marker check and the listing share one read of the offers.
    expect(listed).toHaveBeenCalledTimes(1);
    listed.mockRestore();
    // It names what it holds, and that one does not travel again.
    expect((await chatSince(`${sentAt}&have=${chatRes.data.message.id}`)).data.messages).toHaveLength(0);
    expect((await chatSince(`${sentAt}&have=nope`)).status).toBe(400);
    expect((await chatSince('abc')).status).toBe(400);
    expect((await chatSince('-5')).status).toBe(400);

    // A finished trade keeps its chat open for seven days, then read-only.
    const postLate = async (plaintext: string) => {
      const late = await encryptChatMessage(sharedKey, plaintext);
      return ctx.jsonReq('POST', `/api/trades/${acceptedTrade.tradeId}/chat`, {
        senderIdentity: buyerId,
        ciphertext: late,
        signature: signChatMessage(buyerSession.privateKey, acceptedTrade.tradeId!, late),
      });
    };
    const endedAt: number = settleRes.data.trade.completedAt!;
    ctx.advanceTime(endedAt + CHAT_OPEN_AFTER_END_SECONDS - 1 - ctx.getNow());
    expect((await postLate('Thanks!')).status).toBe(201);
    ctx.advanceTime(1);
    const afterWeek = await postLate('One more thing');
    expect(afterWeek.status).toBe(400);
    expect(afterWeek.data.error).toMatch(/chat closed seven days after the trade ended/);
    const history = await ctx.jsonReq('GET', `/api/trades/${acceptedTrade.tradeId}/chat`, undefined, sessionOf(buyerId));
    expect(history.data.messages).toHaveLength(2);

    // 8. Check reputation counters for both seller and buyer.
    const sellerRep = await ctx.jsonReq('GET', `/api/identities/${sellerId}/reputation`);
    expect(sellerRep.data.completedAsSeller).toBe(1);
    expect(sellerRep.data.completedAsBuyer).toBe(0);
    expect(sellerRep.data.notice).toContain('cannot be recomputed from the chain');

    const buyerRep = await ctx.jsonReq('GET', `/api/identities/${buyerId}/reputation`);
    expect(buyerRep.data.completedAsSeller).toBe(0);
    expect(buyerRep.data.completedAsBuyer).toBe(1);

    // 9. Seller closes the offer by spending the 1,000-sat marker output.
    const markerUtxos = tagWalletUtxos(
      await ctx.provider.getUtxos(seller.receiveAddr(1)),
      sellerAddrMap,
    ).map((u) => ({
      ...u,
      signer: new SignatureTemplate(seller.receivePriv(u.keyIndex)),
    }));
    const closeTx = buildCloseOfferTransaction({
      provider: ctx.provider,
      markerUtxo: markerUtxos[0],
      destinationAddress: seller.receiveAddr(0),
    });
    const closeRes = await ctx.jsonReq<{ offer: StoredOffer }>(
      'POST',
      `/api/offers/${offerTxid}/close`,
      { sellerIdentity: sellerId, closeTxHex: closeTx.hex },
    );
    expect(closeRes.status).toBe(200);
    expect(closeRes.data.offer.status).toBe('Closed');
    expect(closeRes.data.offer.closeTxid).toBe(hashTransaction(hexToBin(closeTx.hex)));

    // Publishing the same offer transaction again neither reopens nor rewrites it, and a request cannot ask the
    // service to list an offer without broadcasting it.
    const republish = await ctx.jsonReq<{ offer: StoredOffer }>('POST', '/api/offers', {
      sellerIdentity: sellerId,
      offerJson: pubTx.offerJson,
      offerTxHex: pubTx.hex,
      markerReceiveIndex: 1,
      broadcast: false,
    });
    expect(republish.status).toBe(201);
    expect(republish.data.offer.status).toBe('Closed');
    expect(republish.data.offer.closeTxid).toBe(closeRes.data.offer.closeTxid);
  });

  it('handles PUSD dispute with chat decryption for arbiter and automatic payment-window expiry', async () => {
    const ctx = setupTestContext();

    const { data: sellerReg } = await registerSignedIn(ctx.jsonReq, seller);
    const { data: buyerReg } = await registerSignedIn(ctx.jsonReq, buyer);
    const sellerId = sellerReg.identity;
    const buyerId = buyerReg.identity;

    const cfg = await ctx.jsonReq('GET', '/api/config');
    const pusdOfferDoc: OfferDocument = {
      v: 1,
      side: 'sell',
      asset: PUSD_CATEGORY,
      assetDecimals: PUSD_DECIMALS,
      fiat: 'ARS',
      price: { type: 'fixed', value: '1100.00' },
      min: '500',
      max: '10000',
      paymentMethods: ['bank-transfer'],
      paymentWindowSec: 300, // 5 minutes
      arbiter: cfg.data.arbiterPk,
    };

    const sellerAddrMap = deriveWalletAddressMap({ receiveXpub: seller.receiveXpub, count: 5 });
    const rawGas = ctx.provider.addUtxo(seller.receiveAddr(0), randomUtxo({ satoshis: 100_000n }));
    const rawPusd = ctx.provider.addUtxo(
      seller.receiveAddr(0, true),
      randomUtxo({ satoshis: 1000n, token: { category: PUSD_CATEGORY, amount: 5000n } }),
    );
    const tagged = tagWalletUtxos([rawGas, rawPusd], sellerAddrMap).map((u) => ({
      ...u,
      signer: new SignatureTemplate(seller.receivePriv(u.keyIndex)),
    }));

    const pubTx = buildPublishOfferTransaction({
      provider: ctx.provider,
      document: pusdOfferDoc,
      utxos: tagged,
      markerAddress: seller.receiveAddr(1),
      changeAddress: seller.receiveAddr(0),
    });
    const { data: pubData } = await ctx.jsonReq('POST', '/api/offers', {
      sellerIdentity: sellerId,
      offerJson: pubTx.offerJson,
      offerTxHex: pubTx.hex,
      markerReceiveIndex: 1,
    });
    const offerTxid = pubData.offer.offerTxid;

    // Trade 1: Dispute resolved in favour of buyer (`0x01`) after buyer hands over chat key.
    const buyerSession = generateSessionKeyPair();
    const sellerSession = generateSessionKeyPair();
    const { data: req1 } = await ctx.jsonReq('POST', '/api/trades', {
      offerTxid,
      buyerIdentity: buyerId,
      amount: '1000', // 10.00 PUSD
      buyerPk: buyer.defiPkHex(0),
      buyerDefiIndex: 0,
      buyerPayoutPkh: buyer.receivePkhHex(0),
      buyerReceiveIndex: 0,
      buyerSessionPk: buyerSession.publicKey,
    });
    const { data: acc1 } = await ctx.jsonReq('POST', `/api/trades/${req1.trade.id}/accept`, {
      sellerIdentity: sellerId,
      sellerPk: seller.defiPkHex(0),
      sellerDefiIndex: 0,
      sellerPayoutPkh: seller.receivePkhHex(0),
      sellerReceiveIndex: 0,
      sellerSessionPk: sellerSession.publicKey,
      encryptedPaymentDetails: await encryptPaymentDetails(sellerSession.privateKey, buyerSession.publicKey, 'CBU 0000003100012345678901'),
    });

    const contract1 = createEscrowContract(acc1.trade.terms, acc1.trade.tradeId, ctx.provider);
    const currentUtxos = tagWalletUtxos(
      [
        ...(await ctx.provider.getUtxos(seller.receiveAddr(0))),
        ...(await ctx.provider.getUtxos(seller.receiveAddr(0, true))),
      ],
      sellerAddrMap,
    ).map((u) => ({
      ...u,
      signer: new SignatureTemplate(seller.receivePriv(u.keyIndex)),
    }));
    const fund1 = buildFundEscrowTransaction({
      contract: contract1,
      terms: acc1.trade.terms,
      utxos: currentUtxos,
      changeAddress: seller.receiveAddr(0),
      tokenChangeAddress: seller.receiveAddr(0, true),
    });
    await ctx.jsonReq('POST', `/api/trades/${acc1.trade.tradeId}/funding`, {
      fundingTxHex: fund1.hex,
    });

    const tradeKey = deriveSharedTradeKey(buyerSession.privateKey, sellerSession.publicKey);
    const receipt = await encryptChatMessage(tradeKey, 'Receipt #777 attached');
    await ctx.jsonReq('POST', `/api/trades/${acc1.trade.tradeId}/chat`, {
      senderIdentity: buyerId,
      ciphertext: receipt,
      signature: signChatMessage(buyerSession.privateKey, acc1.trade.tradeId, receipt),
    });
    await ctx.jsonReq('POST', `/api/trades/${acc1.trade.tradeId}/paid`, {
      buyerIdentity: buyerId,
    });

    // The seller opens the dispute first and hands the arbiter a wrong key; then the buyer opens it again with the
    // right one. The second call changes neither who opened the dispute nor why, and the wrong key that came first
    // cannot hide the chat: the arbiter tries the key each party handed over.
    const sellerFirst = await ctx.jsonReq('POST', `/api/trades/${acc1.trade.tradeId}/dispute`, {
      callerIdentity: sellerId,
      reason: 'Buyer never paid',
      sharedTradeKeyHex: binToHex(sha256.hash(utf8ToBin('not the trade key'))),
      paymentDetailsKeyHex: binToHex(sha256.hash(utf8ToBin('not the details key'))),
    });
    expect(sellerFirst.data.trade.status).toBe('Disputed');
    const dispRes = await ctx.jsonReq('POST', `/api/trades/${acc1.trade.tradeId}/dispute`, {
      callerIdentity: buyerId,
      reason: 'Seller has not released after 2 hours',
      sharedTradeKeyHex: binToHex(tradeKey),
      paymentDetailsKeyHex: binToHex(derivePaymentDetailsKey(buyerSession.privateKey, sellerSession.publicKey)),
    });
    expect(dispRes.status).toBe(200);
    expect(dispRes.data.trade).toMatchObject({ status: 'Disputed', disputedBy: 'seller', disputeReason: 'Buyer never paid' });
    // The keys are for the arbiter only.
    expect(dispRes.data.trade.sharedTradeKeyHex).toBeUndefined();
    expect(dispRes.data.trade.disputeKeys).toBeUndefined();
    expect(dispRes.data.trade.disputeDetailsKeys).toBeUndefined();

    // The arbiter views and verdicts are closed to anyone without the admin token.
    const anonChat = await ctx.jsonReq('GET', `/api/trades/${acc1.trade.tradeId}/chat?arbiter=true`);
    expect(anonChat.status).toBe(403);
    // Asking for the arbiter view without the token gets the public view: no chat key, no reason, no one's name.
    const anonView = await ctx.jsonReq('GET', `/api/trades/${acc1.trade.tradeId}?arbiter=true`);
    expect(anonView.status).toBe(200);
    expect(anonView.data.trade.public).toBe(true);
    expect(anonView.data.trade.sharedTradeKeyHex).toBeUndefined();
    expect(anonView.data.trade.disputeReason).toBeUndefined();
    expect(anonView.data.trade.buyerIdentity).toBeUndefined();
    const anonVerdict = await ctx.jsonReq(
      'POST',
      `/api/trades/${acc1.trade.tradeId}/verdict`,
      { verdict: VERDICT_BUYER },
      { authorization: 'Bearer wrong-token' },
    );
    expect(anonVerdict.status).toBe(403);

    // Arbiter reads decrypted chat.
    const arbChat = await ctx.jsonReq(
      'GET',
      `/api/trades/${acc1.trade.tradeId}/chat?arbiter=true`,
      undefined,
      ADMIN,
    );
    expect(arbChat.data.decrypted[0]).toMatchObject({ plaintext: 'Receipt #777 attached', senderRole: 'buyer', verified: true });
    // And the payment details, as the key of each party opens them. A sell offer's details carry no signature.
    expect(arbChat.data.paymentDetails).toEqual({
      signedBySeller: null,
      opened: [
        { keyFrom: 'buyer', text: 'CBU 0000003100012345678901' },
        { keyFrom: 'seller', text: null },
      ],
    });
    const partyChat = await ctx.jsonReq('GET', `/api/trades/${acc1.trade.tradeId}/chat`, undefined, sessionOf(buyerId));
    expect(partyChat.status).toBe(200);
    expect(partyChat.data.paymentDetails).toBeUndefined();
    // The arbiter's view takes the same cursor: only newer messages are decrypted and returned.
    const newerThan = (at: number) =>
      ctx.jsonReq('GET', `/api/trades/${acc1.trade.tradeId}/chat?arbiter=true&since=${at}`, undefined, ADMIN);
    expect((await newerThan(arbChat.data.decrypted[0].createdAt)).data.decrypted).toHaveLength(1);
    expect((await newerThan(arbChat.data.decrypted[0].createdAt + 1)).data.decrypted).toEqual([]);

    // A party posts a message that is validly signed but encrypted with another key. It used to make the whole chat
    // undecryptable for the arbiter; now only that message is unreadable, and its author is still shown.
    const wrongKey = deriveSharedTradeKey(buyerSession.privateKey, generateSessionKeyPair().publicKey);
    const junk = await encryptChatMessage(wrongKey, 'unreadable for the arbiter');
    const junkRes = await ctx.jsonReq('POST', `/api/trades/${acc1.trade.tradeId}/chat`, {
      senderIdentity: buyerId,
      ciphertext: junk,
      signature: signChatMessage(buyerSession.privateKey, acc1.trade.tradeId, junk),
    });
    expect(junkRes.status).toBe(201);
    const withJunk = await ctx.jsonReq('GET', `/api/trades/${acc1.trade.tradeId}/chat?arbiter=true`, undefined, ADMIN);
    expect(withJunk.data.decrypted).toHaveLength(2);
    expect(withJunk.data.decrypted[0].plaintext).toBe('Receipt #777 attached');
    expect(withJunk.data.decrypted[1]).toMatchObject({ plaintext: null, senderRole: 'buyer', verified: true });

    // Arbiter issues verdict `0x01` (buyer wins), which automatically broadcasts `arbitrate`.
    const verdictRes = await ctx.jsonReq(
      'POST',
      `/api/trades/${acc1.trade.tradeId}/verdict`,
      { verdict: VERDICT_BUYER, reason: 'Verified receipt #777' },
      ADMIN,
    );
    expect(verdictRes.data.trade.status).toBe('ResolvedBuyer');
    expect(verdictRes.data.trade.settlementTxid).toMatch(/^[0-9a-f]{64}$/);

    // Trade 2: Payment window expires without buyer marking as paid -> automatic arbiter verdict `0x02` for seller.
    const { data: req2 } = await ctx.jsonReq('POST', '/api/trades', {
      offerTxid,
      buyerIdentity: buyerId,
      amount: '1000',
      buyerPk: buyer.defiPkHex(1),
      buyerDefiIndex: 1,
      buyerPayoutPkh: buyer.receivePkhHex(1),
      buyerReceiveIndex: 1,
      buyerSessionPk: buyerSession.publicKey,
    });
    const { data: acc2 } = await ctx.jsonReq('POST', `/api/trades/${req2.trade.id}/accept`, {
      sellerIdentity: sellerId,
      sellerPk: seller.defiPkHex(1),
      sellerDefiIndex: 1,
      sellerPayoutPkh: seller.receivePkhHex(1),
      sellerReceiveIndex: 1,
      sellerSessionPk: sellerSession.publicKey,
      encryptedPaymentDetails: 'deadbeef:00112233445566778899aabbccddeeff00112233',
    });
    const contract2 = createEscrowContract(acc2.trade.terms, acc2.trade.tradeId, ctx.provider);
    const remainingUtxos = tagWalletUtxos(
      [
        ...(await ctx.provider.getUtxos(seller.receiveAddr(0))),
        ...(await ctx.provider.getUtxos(seller.receiveAddr(0, true))),
      ],
      sellerAddrMap,
    ).map((u) => ({
      ...u,
      signer: new SignatureTemplate(seller.receivePriv(u.keyIndex)),
    }));
    const fund2 = buildFundEscrowTransaction({
      contract: contract2,
      terms: acc2.trade.terms,
      utxos: remainingUtxos,
      changeAddress: seller.receiveAddr(0),
      tokenChangeAddress: seller.receiveAddr(0, true),
    });
    await ctx.jsonReq('POST', `/api/trades/${acc2.trade.tradeId}/funding`, {
      fundingTxHex: fund2.hex,
    });

    // The window starts at this read, which finds the deposit in a block.
    await ctx.jsonReq('GET', `/api/trades/${acc2.trade.tradeId}`);
    // Advance past the 300-second payment window without buyer marking as paid.
    ctx.advanceTime(301);
    const expiredCheck = await ctx.jsonReq('GET', `/api/trades/${acc2.trade.tradeId}`);
    expect(expiredCheck.data.trade.status).toBe('ResolvedSeller');
    expect(expiredCheck.data.trade.verdict).toBe(VERDICT_SELLER);
    expect(expiredCheck.data.trade.settlementTxid).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('Identity registration', () => {
  it('stores only the defi and receive keys, even when an old client also sends the change key', async () => {
    const ctx = setupTestContext();
    const reg = await registerSignedIn(ctx.jsonReq, seller, { changeXpub: buyer.receiveXpub });
    expect(reg.status).toBe(201);
    expect(reg.data.record).not.toHaveProperty('changeXpub');
    const stored = await ctx.storage.getIdentity(reg.data.identity);
    expect(stored).not.toBeNull();
    expect(Object.keys(stored!).sort()).toEqual(['createdAt', 'defiXpub', 'identity', 'lastSeenAt', 'receiveXpub', 'updatedAt']);
  });

  it('refuses a receive key that derives no address', async () => {
    const ctx = setupTestContext();
    const challenge = await ctx.jsonReq('POST', '/api/identities/challenge', { defiXpub: buyer.defiXpub, receiveXpub: 'xpub-not-a-key' });
    expect(challenge.status).toBe(400);
    expect(challenge.data.error).toMatch(/receiveXpub is not a valid extended public key/);
    const reg = await ctx.jsonReq('POST', '/api/identities', { defiXpub: buyer.defiXpub, receiveXpub: 'xpub-not-a-key' });
    expect(reg.status).toBe(400);
    expect(await ctx.storage.getIdentity(identityFromDefiXpub(buyer.defiXpub))).toBeNull();
  });

  it('signs in with a challenge, then resumes with the session token and nothing else', async () => {
    const ctx = setupTestContext();
    const keys = { defiXpub: buyer.defiXpub, receiveXpub: buyer.receiveXpub };

    const unsigned = await ctx.jsonReq('POST', '/api/identities', keys);
    expect(unsigned.status).toBe(401);
    expect(await ctx.storage.getIdentity(identityFromDefiXpub(buyer.defiXpub))).toBeNull();

    const signed = await registerSignedIn(ctx.jsonReq, buyer);
    expect(signed.status).toBe(201);
    expect(signed.data.session).toMatch(/^[0-9a-f]{64}\.[0-9]+\.[0-9a-f]{64}$/);

    // Knowing the keys is not enough once registered: whoever presents them without a token must sign.
    const keysOnly = await ctx.jsonReq('POST', '/api/identities', keys);
    expect(keysOnly.status).toBe(401);

    // The same browser resumes with its token, and gets a fresh one.
    const resumed = await ctx.jsonReq('POST', '/api/identities', keys, { 'x-campfire-session': signed.data.session });
    expect(resumed.status).toBe(201);
    expect(resumed.data.identity).toBe(signed.data.identity);
    expect(resumed.data.session).toMatch(/^[0-9a-f]{64}\./);

    // A token does not carry over to other keys, and expires after 30 days.
    const sellerKeys = { defiXpub: seller.defiXpub, receiveXpub: seller.receiveXpub };
    expect((await ctx.jsonReq('POST', '/api/identities', sellerKeys, { 'x-campfire-session': signed.data.session })).status).toBe(401);
    ctx.advanceTime(30 * 86_400 + 1);
    expect((await ctx.jsonReq('POST', '/api/identities', keys, { 'x-campfire-session': signed.data.session })).status).toBe(401);
  });

  it('acts for an identity only with its own session token', async () => {
    const ctx = setupTestContext();
    const buyerId: string = (await registerSignedIn(ctx.jsonReq, buyer)).data.identity;
    const sellerReg = await registerSignedIn(ctx.jsonReq, seller);
    const sellerId: string = sellerReg.data.identity;
    const listPath = `/api/trades?identity=${buyerId}`;

    // The test helper sends the named identity's token; these calls set the header by hand to override it.
    expect((await ctx.jsonReq('GET', listPath)).status).toBe(200);
    expect((await ctx.jsonReq('GET', listPath, undefined, { 'x-campfire-session': '' })).status).toBe(401);
    expect((await ctx.jsonReq('GET', listPath, undefined, { 'x-campfire-session': sellerReg.data.session })).status).toBe(403);
    const forged = `${buyerId}.${ctx.getNow() + 3600}.${'0'.repeat(64)}`;
    expect((await ctx.jsonReq('GET', listPath, undefined, { 'x-campfire-session': forged })).status).toBe(401);

    // Acting for someone else is refused before the service looks at the request.
    const tradeId = 'ab'.repeat(16);
    const paid = await ctx.jsonReq('POST', `/api/trades/${tradeId}/paid`, { buyerIdentity: buyerId }, { 'x-campfire-session': sellerReg.data.session });
    expect(paid.status).toBe(403);
    const decline = await ctx.jsonReq('POST', `/api/trades/${tradeId}/decline`, { identity: sellerId }, { 'x-campfire-session': '' });
    expect(decline.status).toBe(401);
  });

  it('closes every session of an identity at once, and only the wallet can sign in again', async () => {
    const ctx = setupTestContext();
    const keys = { defiXpub: buyer.defiXpub, receiveXpub: buyer.receiveXpub };
    const mine = await registerSignedIn(ctx.jsonReq, buyer);
    const identity: string = mine.data.identity;
    const other = await registerSignedIn(ctx.jsonReq, seller);
    ctx.advanceTime(5);
    const stolen: string = (await registerSignedIn(ctx.jsonReq, buyer)).data.session;
    expect(stolen).not.toBe(mine.data.session);
    // A sign-in the thief got signed and has not used yet, and a browser of theirs that gets the notifications.
    const signedBefore = await signInProof(ctx.jsonReq, buyer);
    await ctx.storage.savePushSubscription({ endpoint: 'https://push.example/thief', identity, p256dh: 'p', auth: 'a', lang: 'en', createdAt: 1 });
    await ctx.storage.savePushSubscription({ endpoint: 'https://push.example/other', identity: other.data.identity, p256dh: 'p', auth: 'a', lang: 'en', createdAt: 1 });

    const as = (session: string) => ({ 'x-campfire-session': session });
    const list = (session: string) => ctx.jsonReq('GET', `/api/trades?identity=${identity}`, undefined, as(session));
    const close = (session: string) => ctx.jsonReq('DELETE', '/api/identities/sessions', { identity }, as(session));
    expect((await close('')).status).toBe(401);
    expect((await close(other.data.session)).status).toBe(403);
    expect((await list(stolen)).status).toBe(200);

    expect((await close(mine.data.session)).status).toBe(200);
    for (const session of [stolen, mine.data.session]) {
      expect((await list(session)).status).toBe(401);
      expect((await close(session)).status).toBe(401);
      expect((await ctx.jsonReq('POST', '/api/identities', keys, as(session))).status).toBe(401);
    }
    expect((await ctx.jsonReq('POST', '/api/identities', { ...keys, proof: signedBefore })).status).toBe(401);
    expect(await ctx.storage.listPushSubscriptions(identity)).toEqual([]);

    // Nobody else is signed out, and the owner comes back by signing, as many times as they close.
    expect((await ctx.jsonReq('GET', `/api/trades?identity=${other.data.identity}`, undefined, as(other.data.session))).status).toBe(200);
    expect(await ctx.storage.listPushSubscriptions(other.data.identity)).toHaveLength(1);
    for (let round = 0; round < 2; round++) {
      const back = await registerSignedIn(ctx.jsonReq, buyer);
      expect(back.status).toBe(201);
      expect((await list(back.data.session)).status).toBe(200);
      expect((await close(back.data.session)).status).toBe(200);
      expect((await list(back.data.session)).status).toBe(401);
    }
  });

  it('gives a worthless token to a sign-in that was under way while the sessions were closed', async () => {
    const ctx = setupTestContext();
    const keys = { defiXpub: buyer.defiXpub, receiveXpub: buyer.receiveXpub };
    const { identity, session: stolen } = (await registerSignedIn(ctx.jsonReq, buyer)).data;
    const save = ctx.storage.saveIdentity.bind(ctx.storage);
    ctx.storage.saveIdentity = async (record) => {
      await ctx.storage.advanceSessionEpoch(identity);
      await save(record);
    };
    const renewed = await ctx.jsonReq('POST', '/api/identities', keys, { 'x-campfire-session': stolen });
    expect(renewed.status).toBe(201);
    const list = await ctx.jsonReq('GET', `/api/trades?identity=${identity}`, undefined, { 'x-campfire-session': renewed.data.session });
    expect(list.status).toBe(401);
  });

  it('refuses an expired, foreign or garbled sign-in', async () => {
    const ctx = setupTestContext();
    const keys = { defiXpub: buyer.defiXpub, receiveXpub: buyer.receiveXpub };

    const expired = await signInProof(ctx.jsonReq, buyer);
    ctx.advanceTime(301);
    const late = await ctx.jsonReq('POST', '/api/identities', { ...keys, proof: expired });
    expect(late.status).toBe(401);
    expect(late.data.error).toMatch(/expired/);

    // The proof of one wallet does not register another wallet's keys.
    const sellerProof = await signInProof(ctx.jsonReq, seller);
    const foreign = await ctx.jsonReq('POST', '/api/identities', { ...keys, proof: sellerProof });
    expect(foreign.status).toBe(401);

    // A salt or expiry the service did not issue changes the nonce, so the signature no longer answers it.
    const proof = await signInProof(ctx.jsonReq, buyer);
    const forged = await ctx.jsonReq('POST', '/api/identities', { ...keys, proof: { ...proof, expiresAt: proof.expiresAt + 600 } });
    expect(forged.status).toBe(401);
    const garbled = await ctx.jsonReq('POST', '/api/identities', { ...keys, proof: { ...proof, signedTransaction: 'zz' } });
    expect(garbled.status).toBe(401);

    expect(await ctx.storage.getIdentity((await registerSignedIn(ctx.jsonReq, buyer)).data.identity)).not.toBeNull();
  });

  // Every dapp the wallet connects to receives the same extended public keys, so knowing them proves nothing.
  // Swapping the receive key would let such a dapp take offers in the victim's name, with payouts to its wallet.
  it('lets only the owner of the defi key replace the receive key of an identity', async () => {
    const ctx = setupTestContext();
    const attacker = makeWallet('service-test-attacker');

    const victimReg = await registerSignedIn(ctx.jsonReq, buyer);
    expect(victimReg.status).toBe(201);
    const victimId: string = victimReg.data.identity;
    const hijackKeys = { defiXpub: buyer.defiXpub, receiveXpub: attacker.receiveXpub };

    const unsigned = await ctx.jsonReq('POST', '/api/identities', hijackKeys);
    expect(unsigned.status).toBe(401);

    // The attacker can ask for a challenge with the victim's defi key, but can only sign it with its own key.
    const attackerSigned = await signInProof(ctx.jsonReq, { ...buyer, receiveXpub: attacker.receiveXpub }, attacker.defiPriv(0));
    const hijack = await ctx.jsonReq('POST', '/api/identities', { ...hijackKeys, proof: attackerSigned });
    expect(hijack.status).toBe(401);
    expect(hijack.data.error).toMatch(/does not match this wallet/);

    // Nor can it reuse the victim's own sign-in: that challenge was issued for the victim's receive key.
    const victimProof = await signInProof(ctx.jsonReq, buyer);
    const replay = await ctx.jsonReq('POST', '/api/identities', { ...hijackKeys, proof: victimProof });
    expect(replay.status).toBe(401);
    expect((await ctx.storage.getIdentity(victimId))!.receiveXpub).toBe(buyer.receiveXpub);

    // The owner can: this undoes a receive key someone registered first without the wallet.
    const owner = { ...buyer, receiveXpub: seller.receiveXpub };
    expect((await registerSignedIn(ctx.jsonReq, owner)).status).toBe(201);
    expect((await ctx.storage.getIdentity(victimId))!.receiveXpub).toBe(seller.receiveXpub);
    expect((await registerSignedIn(ctx.jsonReq, buyer)).status).toBe(201);

    // So a take under the victim's identity cannot pay out to the attacker.
    const sellerReg = await registerSignedIn(ctx.jsonReq, seller);
    const cfg = await ctx.jsonReq('GET', '/api/config');
    const offerDoc: OfferDocument = {
      v: 1,
      side: 'sell',
      asset: BCH_ASSET,
      assetDecimals: BCH_DECIMALS,
      fiat: 'ARS',
      price: { type: 'fixed', value: '500000' },
      min: '100000',
      max: '1000000',
      paymentMethods: ['bank-transfer'],
      paymentWindowSec: 3600,
      terms: 'CBU immediate transfer',
      arbiter: cfg.data.arbiterPk,
    };
    const sellerAddrMap = deriveWalletAddressMap({ receiveXpub: seller.receiveXpub, count: 5 });
    const rawUtxo = ctx.provider.addUtxo(seller.receiveAddr(0), randomUtxo({ satoshis: 600_000n }));
    const pubTx = buildPublishOfferTransaction({
      provider: ctx.provider,
      document: offerDoc,
      utxos: tagWalletUtxos([rawUtxo], sellerAddrMap).map((u) => ({
        ...u,
        signer: new SignatureTemplate(seller.receivePriv(u.keyIndex)),
      })),
      markerAddress: seller.receiveAddr(1),
      changeAddress: seller.receiveAddr(0),
    });
    const pubRes = await ctx.jsonReq<{ offer: StoredOffer }>('POST', '/api/offers', {
      sellerIdentity: sellerReg.data.identity,
      offerJson: pubTx.offerJson,
      offerTxHex: pubTx.hex,
      markerReceiveIndex: 1,
    });
    expect(pubRes.status).toBe(201);

    const take = await ctx.jsonReq('POST', '/api/trades', {
      offerTxid: pubRes.data.offer.offerTxid,
      buyerIdentity: victimId,
      amount: '200000',
      buyerPk: buyer.defiPkHex(0),
      buyerDefiIndex: 0,
      buyerPayoutPkh: attacker.receivePkhHex(0),
      buyerReceiveIndex: 0,
      buyerSessionPk: generateSessionKeyPair().publicKey,
    });
    expect(take.status).toBe(400);
    expect(take.data.error).toMatch(/buyerPayoutPkh does not match/);
  });
});

// Publishes a floating BCH offer and takes 0.01 BCH of it; `accept()` sends the seller's acceptance.
async function requestedFloatingTrade(ctx: ReturnType<typeof setupTestContext>) {
  const sellerId = (await registerSignedIn(ctx.jsonReq, seller)).data.identity;
  const buyerId = (await registerSignedIn(ctx.jsonReq, buyer)).data.identity;
  const cfg = await ctx.jsonReq('GET', '/api/config');
  const offerDoc: OfferDocument = {
    v: 1,
    side: 'sell',
    asset: BCH_ASSET,
    assetDecimals: BCH_DECIMALS,
    fiat: 'ARS',
    price: { type: 'floating', pair: 'BCH/ARS', marginBps: 0 },
    min: '100000',
    max: '5000000',
    paymentMethods: ['bank-transfer'],
    paymentWindowSec: 3600,
    terms: 'Bank transfer',
    arbiter: cfg.data.arbiterPk,
    oracle: cfg.data.oraclePk,
  };
  const addrMap = deriveWalletAddressMap({ receiveXpub: seller.receiveXpub, count: 5 });
  const sign = (utxos: Awaited<ReturnType<typeof ctx.provider.getUtxos>>) =>
    tagWalletUtxos(utxos, addrMap).map((u) => ({ ...u, signer: new SignatureTemplate(seller.receivePriv(u.keyIndex)) }));
  ctx.provider.addUtxo(seller.receiveAddr(0), randomUtxo({ satoshis: 3_000_000n }));
  const pubTx = buildPublishOfferTransaction({
    provider: ctx.provider,
    document: offerDoc,
    utxos: sign(await ctx.provider.getUtxos(seller.receiveAddr(0))),
    markerAddress: seller.receiveAddr(1),
    changeAddress: seller.receiveAddr(0),
  });
  const offerTxid = (
    await ctx.jsonReq('POST', '/api/offers', { sellerIdentity: sellerId, offerJson: pubTx.offerJson, offerTxHex: pubTx.hex, markerReceiveIndex: 1 })
  ).data.offer.offerTxid;

  const buyerSession = generateSessionKeyPair();
  const take = await ctx.jsonReq<{ trade: StoredTrade }>('POST', '/api/trades', {
    offerTxid,
    buyerIdentity: buyerId,
    amount: '1000000',
    buyerPk: buyer.defiPkHex(0),
    buyerDefiIndex: 0,
    buyerPayoutPkh: buyer.receivePkhHex(0),
    buyerReceiveIndex: 0,
    buyerSessionPk: buyerSession.publicKey,
  });
  const sellerSession = generateSessionKeyPair();
  const accept = async () =>
    ctx.jsonReq<{ trade: StoredTrade; error?: string }>('POST', `/api/trades/${take.data.trade.id}/accept`, {
      sellerIdentity: sellerId,
      sellerPk: seller.defiPkHex(0),
      sellerDefiIndex: 0,
      sellerPayoutPkh: seller.receivePkhHex(0),
      sellerReceiveIndex: 0,
      sellerSessionPk: sellerSession.publicKey,
      encryptedPaymentDetails: await encryptPaymentDetails(sellerSession.privateKey, buyerSession.publicKey, 'alias: campfire'),
    });
  return { take: take.data.trade, accept, cfg: cfg.data, sellerId, buyerId, sign };
}

// Publishes a floating BCH offer, takes 0.01 BCH of it and accepts, so the terms carry the fees.
async function acceptedFloatingTrade(ctx: ReturnType<typeof setupTestContext>) {
  const { take, accept: sendAccept, cfg, sellerId, buyerId, sign } = await requestedFloatingTrade(ctx);
  const accept = await sendAccept();
  expect(accept.status).toBe(200);
  const trade = accept.data.trade;
  const contract = createEscrowContract(trade.terms!, trade.tradeId!, ctx.provider);
  const coins = sign(await ctx.provider.getUtxos(seller.receiveAddr(0)));
  return { take, trade, contract, coins, cfg, sellerId, buyerId };
}

describe('Push notifications (src/server/push.ts)', () => {
  const recorder = () => {
    const events: { event: TradeEvent; by?: string; status: string }[] = [];
    const notifier: TradeNotifier = {
      notify: async (trade, event, by) => {
        events.push({ event, by, status: trade.status });
      },
    };
    return { events, notifier };
  };

  it('tells the publisher when the offer is taken and the taker when it is accepted', async () => {
    const { events, notifier } = recorder();
    const ctx = setupTestContext(undefined, { notifier });
    const { accept } = await requestedFloatingTrade(ctx);
    expect(events).toEqual([{ event: 'requested', by: undefined, status: 'Requested' }]);
    ctx.feed.setRate('BCH/ARS', '530000.00');
    await accept();
    expect(events.at(-1)).toMatchObject({ event: 'repriced', status: 'Requested' });
  });

  it('subscribes a browser only at a known push service, for the signed-in identity', async () => {
    const ctx = setupTestContext(undefined, recorder());
    const id = (await registerSignedIn(ctx.jsonReq, seller)).data.identity;
    const keys = { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) };
    const ok = await ctx.jsonReq('POST', '/api/push/subscriptions', { identity: id, endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys, lang: 'es' });
    expect(ok.status).toBe(201);
    expect(await ctx.storage.listPushSubscriptions(id)).toMatchObject([{ endpoint: 'https://fcm.googleapis.com/fcm/send/abc', lang: 'es' }]);
    // Anything else would let anyone make the server call an address of their choosing.
    for (const endpoint of [
      'https://example.com/push',
      'http://fcm.googleapis.com/x',
      'https://fcm.googleapis.com.evil.net/x',
      'https://169.254.169.254/',
      // Hosts that new URL() and the url.parse() web-push connects with read differently.
      'https://127.0.0.1;.push.apple.com/x',
      "https://evil.example'.notify.windows.com/x",
      'https://evil.example{.push.apple.com/x',
      'https://evil.example\\.push.apple.com/x',
      // A port, a user name, or a URL not written the canonical way.
      'https://fcm.googleapis.com:9999/x',
      'https://u:p@fcm.googleapis.com/x',
      'https://FCM.googleapis.com/x',
    ]) {
      const bad = await ctx.jsonReq('POST', '/api/push/subscriptions', { identity: id, endpoint, keys });
      expect(bad.status).toBe(400);
    }
    const badKeys = await ctx.jsonReq('POST', '/api/push/subscriptions', { identity: id, endpoint: 'https://web.push.apple.com/x', keys: { p256dh: 'x', auth: 'y' } });
    expect(badKeys.status).toBe(400);
    const gone = await ctx.jsonReq('DELETE', '/api/push/subscriptions', { identity: id, endpoint: 'https://fcm.googleapis.com/fcm/send/abc' });
    expect(gone.status).toBe(200);
    expect(await ctx.storage.listPushSubscriptions(id)).toEqual([]);
  });

  it('is off without a VAPID key', async () => {
    const ctx = setupTestContext();
    const cfg = await ctx.jsonReq('GET', '/api/config');
    expect(cfg.data.pushPublicKey).toBeUndefined();
    const id = (await registerSignedIn(ctx.jsonReq, seller)).data.identity;
    const res = await ctx.jsonReq('POST', '/api/push/subscriptions', { identity: id, endpoint: 'https://fcm.googleapis.com/x', keys: {} });
    expect(res.status).toBe(404);
  });
});

describe('Request window and price at acceptance (protocol section 2.2)', () => {
  it('gives the seller an hour to accept, then drops the request', async () => {
    const ctx = setupTestContext();
    const { take, accept } = await requestedFloatingTrade(ctx);
    expect(take.requestExpiresAt).toBe(ctx.getNow() + 3600);
    expect(take.quoteExpiresAt).toBeUndefined();
    ctx.advanceTime(3601);
    const late = await accept();
    expect(late.status).toBe(400);
    expect(late.data.error).toMatch(/state "Dropped"/);
  });

  it('does not let the publisher decline a request that has already lapsed, nor send a late notice', async () => {
    const events: string[] = [];
    const ctx = setupTestContext(undefined, { notifier: { notify: async (_t, event) => void events.push(event) } });
    const { take, sellerId } = await requestedFloatingTrade(ctx);
    ctx.advanceTime(3601);
    const late = await ctx.jsonReq('POST', `/api/trades/${take.id}/decline`, { identity: sellerId });
    expect(late.status).toBe(400);
    expect(late.data.error).toMatch(/state "Dropped"/);
    expect(events).not.toContain('declined');
  });

  it('quotes the price again on acceptance, within 2% of the request without asking the buyer', async () => {
    const ctx = setupTestContext();
    const { take, accept } = await requestedFloatingTrade(ctx);
    // Each fiat amount here is the price plus the buyer's 0.5% service fee (0.25% arbiter + 0.25% oracle).
    expect(take.fiatAmount).toBe('5025.00');
    ctx.advanceTime(3000);
    ctx.feed.setRate('BCH/ARS', '509000.00'); // +1.8%
    const accepted = await accept();
    expect(accepted.status).toBe(200);
    expect(accepted.data.trade.status).toBe('Accepted');
    expect(accepted.data.trade.fiatAmount).toBe('5115.45');
    expect(accepted.data.trade.terms!.quote!.price).toBe('509000.00');
  });

  it('accepts a price that fell, in the buyer\'s favour, without asking the buyer', async () => {
    const ctx = setupTestContext();
    const { accept } = await requestedFloatingTrade(ctx);
    ctx.feed.setRate('BCH/ARS', '450000.00'); // -10%
    const accepted = await accept();
    expect(accepted.data.trade.status).toBe('Accepted');
    expect(accepted.data.trade.fiatAmount).toBe('4522.50');
  });

  it('asks the buyer to confirm a price that rose more than 2%, and only then lets the seller accept', async () => {
    const ctx = setupTestContext();
    const { take, accept, sellerId, buyerId } = await requestedFloatingTrade(ctx);
    ctx.advanceTime(1800);
    ctx.feed.setRate('BCH/ARS', '520000.00'); // +4%
    const repriced = await accept();
    expect(repriced.status).toBe(200);
    expect(repriced.data.trade.status).toBe('Requested');
    expect(repriced.data.trade.repricedAt).toBe(ctx.getNow());
    expect(repriced.data.trade.fiatAmount).toBe('5226.00');
    // A fresh hour for the buyer to answer.
    expect(repriced.data.trade.requestExpiresAt).toBe(ctx.getNow() + 3600);
    expect(repriced.data.trade.sellerPk).toBeUndefined();

    const again = await accept();
    expect(again.status).toBe(400);
    expect(again.data.error).toMatch(/confirm the new price/);
    const bySeller = await ctx.jsonReq('POST', `/api/trades/${take.id}/confirm-price`, { identity: sellerId });
    expect(bySeller.status).toBe(400);

    const confirmed = await ctx.jsonReq<{ trade: StoredTrade }>('POST', `/api/trades/${take.id}/confirm-price`, { identity: buyerId });
    expect(confirmed.status).toBe(200);
    expect(confirmed.data.trade.repricedAt).toBeUndefined();

    // The confirmed price is the new reference: a further 1% is accepted without asking again.
    ctx.feed.setRate('BCH/ARS', '525200.00');
    const accepted = await accept();
    expect(accepted.data.trade.status).toBe('Accepted');
    expect(accepted.data.trade.fiatAmount).toBe('5278.26');
  });
});

describe('Who reads a trade (protocol section 6)', () => {
  it('shows the whole record to the parties and the admin, and the public view to everyone else', async () => {
    const ctx = setupTestContext();
    const { trade, contract, coins, sellerId, buyerId } = await acceptedFloatingTrade(ctx);
    const funding = buildFundEscrowTransaction({ contract, terms: trade.terms!, utxos: coins, changeAddress: seller.receiveAddr(0) });
    const funded = await ctx.jsonReq('POST', `/api/trades/${trade.id}/funding`, { fundingTxHex: funding.hex });
    expect(funded.status).toBe(200);
    // The deposit can come from anyone, but without a session the answer is the public view.
    expect(funded.data.trade.public).toBe(true);
    const dispute = await ctx.jsonReq('POST', `/api/trades/${trade.id}/dispute`, {
      callerIdentity: buyerId,
      reason: 'The seller asked me to pay a different account',
    });
    expect(dispute.data.trade.status).toBe('Disputed');

    const stranger = { 'x-campfire-session': (await registerSignedIn(ctx.jsonReq, makeWallet('service-test-stranger'))).data.session };
    const hidden = ['buyerIdentity', 'sellerIdentity', 'buyerPayoutPkh', 'sellerPayoutPkh', 'buyerSessionPk', 'fiatAmount', 'quote', 'termsJson', 'offerTxid', 'disputedBy', 'disputeReason', 'encryptedPaymentDetails'];

    // A visitor, and a signed-in stranger, read the public view: the state and what the chain shows.
    for (const headers of [{}, stranger]) {
      const { status, data } = await ctx.jsonReq('GET', `/api/trades/${trade.id}`, undefined, headers);
      expect(status).toBe(200);
      expect(data.trade).toMatchObject({ public: true, status: 'Disputed', amount: '1000000', escrowAddress: trade.escrowAddress });
      expect(data.trade.fundingTxid).toMatch(/^[0-9a-f]{64}$/);
      for (const field of hidden) expect(data.trade[field], field).toBeUndefined();
      // A `viewer` parameter proves nothing.
      expect((await ctx.jsonReq('GET', `/api/trades/${trade.id}?viewer=${buyerId}`, undefined, { 'x-campfire-session': '', ...headers })).data.trade.public).toBe(true);
    }

    // Each party reads the whole record, without the chat key handed to the arbiter.
    for (const id of [buyerId, sellerId]) {
      const { data } = await ctx.jsonReq('GET', `/api/trades/${trade.id}`, undefined, sessionOf(id));
      expect(data.trade.public).toBeUndefined();
      expect(data.trade.buyerIdentity).toBe(buyerId);
      expect(data.trade.disputeReason).toBe('The seller asked me to pay a different account');
      expect(data.trade.sharedTradeKeyHex).toBeUndefined();
      expect(data.trade.disputeKeys).toBeUndefined();
    }

    // The chat, even as ciphertext, is for the parties and the admin.
    expect((await ctx.jsonReq('GET', `/api/trades/${trade.id}/chat`, undefined, { 'x-campfire-session': '' })).status).toBe(401);
    expect((await ctx.jsonReq('GET', `/api/trades/${trade.id}/chat`, undefined, stranger)).status).toBe(403);
    expect((await ctx.jsonReq('GET', `/api/trades/${trade.id}/chat`, undefined, sessionOf(sellerId))).status).toBe(200);
    expect((await ctx.jsonReq('GET', `/api/trades/${trade.id}/chat`, undefined, ADMIN)).status).toBe(200);

    // A wrong admin token is refused, not taken for a visitor.
    const wrong = { authorization: 'Bearer wrong-token' };
    expect((await ctx.jsonReq('GET', `/api/trades/${trade.id}`, undefined, wrong)).status).toBe(403);
    expect((await ctx.jsonReq('GET', `/api/trades/${trade.id}/chat`, undefined, wrong)).status).toBe(403);

    // The public list carries public views and totals; the dispute list is the admin's.
    const list = await ctx.jsonReq('GET', '/api/trades');
    expect(list.data.trades).toHaveLength(1);
    expect(list.data.trades[0].public).toBe(true);
    expect(list.data.trades[0].disputeReason).toBeUndefined();
    expect(list.data.stats).toEqual({ completed: 0, bchSats: '0' });
    expect(list.data.nextCursor).toBeNull();
    expect((await ctx.jsonReq('GET', '/api/trades?limit=0x10')).status).toBe(400);
    expect((await ctx.jsonReq('GET', '/api/trades?limit=101')).status).toBe(400);
    expect((await ctx.jsonReq('GET', '/api/admin/trades?status=Disputed')).status).toBe(403);
    const admin = await ctx.jsonReq('GET', '/api/admin/trades?status=Disputed', undefined, ADMIN);
    expect(admin.data.trades).toHaveLength(1);
    expect(admin.data.trades[0].disputeReason).toBe('The seller asked me to pay a different account');
    expect(admin.data.trades[0].sharedTradeKeyHex).toBeUndefined();
    expect(admin.data.trades[0].disputeKeys).toBeUndefined();
    expect((await ctx.jsonReq('GET', '/api/admin/trades?status=Released', undefined, ADMIN)).data.trades).toHaveLength(0);
  });
});

describe('Service fees (protocol section 5.1)', () => {
  it('lets only the admin change the rates and refuses rates above the cap', async () => {
    const ctx = setupTestContext();
    expect((await ctx.jsonReq('GET', '/api/fees')).data).toMatchObject({ arbiterBps: 25, oracleBps: 25, maxBps: 500, dustLimitSats: 546 });

    const anonymous = await ctx.jsonReq('POST', '/api/admin/fees', { arbiterBps: 100, oracleBps: 0 });
    expect(anonymous.status).toBe(403);
    const tooHigh = await ctx.jsonReq('POST', '/api/admin/fees', { arbiterBps: 501, oracleBps: 0 }, ADMIN);
    expect(tooHigh.status).toBe(400);
    const fractional = await ctx.jsonReq('POST', '/api/admin/fees', { arbiterBps: 12.5, oracleBps: 0 }, ADMIN);
    expect(fractional.status).toBe(400);

    const saved = await ctx.jsonReq('POST', '/api/admin/fees', { arbiterBps: 100, oracleBps: 0 }, ADMIN);
    expect(saved.status).toBe(200);
    expect((await ctx.jsonReq('GET', '/api/fees')).data).toMatchObject({ arbiterBps: 100, oracleBps: 0 });
  });

  it('commits the fees in the terms and counts the trade as funded only when the deposit pays them', async () => {
    const ctx = setupTestContext();
    const { take, trade, contract, coins, cfg } = await acceptedFloatingTrade(ctx);

    // 0.25% of 1,000,000 sats to each of the arbiter and the oracle, shown with the request and fixed in the terms.
    const expected = [
      { role: 'arbiter', pkh: feePkh(cfg.arbiterPk), satoshis: '2500' },
      { role: 'oracle', pkh: feePkh(cfg.oraclePk), satoshis: '2500' },
    ];
    expect(take.fees).toEqual(expected);
    expect(trade.terms!.fees).toEqual(expected);
    // The buyer took this sell offer, so the buyer pays them back: 0.5% on top of the price, in the terms too.
    expect(take.buyerFeeBps).toBe(50);
    expect(trade.terms!.buyerFeeBps).toBe(50);
    expect(trade.terms!.fiatAmount).toBe(
      computeFiatAmount({ amount: trade.terms!.amount, assetDecimals: 8, unitPrice: trade.terms!.quote!.price, marginBps: trade.terms!.marginBps, buyerFeeBps: 50 }),
    );

    // Changing the rates afterwards does not touch a trade that was already requested.
    await ctx.jsonReq('POST', '/api/admin/fees', { arbiterBps: 500, oracleBps: 500 }, ADMIN);
    expect((await ctx.service.getTrade(trade.id))!.terms!.fees).toEqual(expected);

    // A deposit with the right escrow output but without the fees is not accepted.
    const withoutFees = buildFundEscrowTransaction({
      contract,
      terms: { ...trade.terms!, fees: undefined },
      utxos: coins,
      changeAddress: seller.receiveAddr(0),
    });
    const refused = await ctx.jsonReq('POST', `/api/trades/${trade.tradeId}/funding`, { fundingTxHex: withoutFees.hex });
    expect(refused.status).toBe(400);
    expect(refused.data.error).toMatch(/does not pay the arbiter fee\. Nothing was broadcast/);
    expect((await ctx.service.getTrade(trade.id))!.status).toBe('Accepted');
    expect(await contract.getUtxos()).toEqual([]);

    // The same deposit made outside Campfire is on-chain, but it still does not count as funded.
    await ctx.provider.sendRawTransaction(withoutFees.hex);
    const outside = await ctx.jsonReq('POST', `/api/trades/${trade.tradeId}/funding`, {});
    expect(outside.status).toBe(400);
    expect(outside.data.error).toMatch(/does not pay the arbiter fee\. The trade is not counted as funded/);
  });

  it('records a deposit that pays the fees in the same transaction', async () => {
    const ctx = setupTestContext();
    const { trade, contract, coins } = await acceptedFloatingTrade(ctx);
    const fundTx = buildFundEscrowTransaction({ contract, terms: trade.terms!, utxos: coins, changeAddress: seller.receiveAddr(0) });
    expect(missingFundingFees(fundTx.hex, trade.terms!.fees)).toBeNull();
    const funded = await ctx.jsonReq<{ trade: StoredTrade }>('POST', `/api/trades/${trade.tradeId}/funding`, { fundingTxHex: fundTx.hex });
    expect(funded.status).toBe(200);
    expect(funded.data.trade.status).toBe('Funded');
  });
});

describe('Fee computation', () => {
  const arbiterPk = binToHex(secp256k1.derivePublicKeyCompressed(arbiterSk) as Uint8Array);
  const oraclePk = binToHex(secp256k1.derivePublicKeyCompressed(oracleSk) as Uint8Array);
  const rates = { arbiterBps: 25, oracleBps: 25 };

  it('pays the oracle only when there is one, and leaves out fees below the dust limit', () => {
    expect(computeTradeFees({ valueSats: 1_000_000n, rates, arbiterPk })).toEqual([
      { role: 'arbiter', pkh: feePkh(arbiterPk), satoshis: '2500' },
    ]);
    // 0.25% of 200,000 sats is 500 sats, below 546: no fee at all.
    expect(computeTradeFees({ valueSats: 200_000n, rates, arbiterPk, oraclePk })).toEqual([]);
    expect(computeTradeFees({ valueSats: null, rates, arbiterPk, oraclePk })).toEqual([]);
  });

  it('values PUSD in BCH at the BCH/USD price and other tokens at nothing', () => {
    // 100.00 PUSD at 450 USD/BCH is 0.22222222 BCH.
    expect(tradeValueSats({ asset: PUSD_CATEGORY, amount: '10000', assetDecimals: PUSD_DECIMALS, bchUsd: '450.00' })).toBe(22_222_222n);
    expect(tradeValueSats({ asset: BCH_ASSET, amount: '123', assetDecimals: BCH_DECIMALS })).toBe(123n);
    expect(tradeValueSats({ asset: 'ab'.repeat(32), amount: '10000', assetDecimals: 2 })).toBeNull();
    expect(() => tradeValueSats({ asset: PUSD_CATEGORY, amount: '10000', assetDecimals: PUSD_DECIMALS })).toThrow(/BCH\/USD/);
  });

  it('refuses terms whose fee pays another key or is above the cap', () => {
    const base = { asset: BCH_ASSET, amount: '1000000', arbiterPk, oraclePk };
    expect(() => validateTradeFees({ ...base, fees: [{ role: 'arbiter', pkh: feePkh(arbiterPk), satoshis: '2500' }] })).not.toThrow();
    expect(() => validateTradeFees({ ...base, fees: [{ role: 'arbiter', pkh: feePkh(oraclePk), satoshis: '2500' }] })).toThrow(/does not pay/);
    expect(() => validateTradeFees({ ...base, fees: [{ role: 'arbiter', pkh: feePkh(arbiterPk), satoshis: '50001' }] })).toThrow(/above 5%/);
    expect(() => validateTradeFees({ ...base, fees: [{ role: 'arbiter', pkh: feePkh(arbiterPk), satoshis: '500' }] })).toThrow(/dust/);
    expect(() => validateTradeFees({ ...base, oraclePk: undefined, fees: [{ role: 'oracle', pkh: feePkh(oraclePk), satoshis: '2500' }] })).toThrow(/oracle/);
  });
});

describe('format-2 offers with an NFT marker (section 3.4)', () => {
  const CATEGORY = binToHex(sha256.hash(utf8ToBin('campfire-offer-category-test')));
  const minting = (category: string) => ({ category, amount: 0n, nft: { capability: 'minting' as const, commitment: '' } });

  async function publishNft(ctx: ReturnType<typeof setupTestContext>, category = CATEGORY, index = 0) {
    const { data: reg } = await registerSignedIn(ctx.jsonReq, seller);
    const cfg = await ctx.jsonReq('GET', '/api/config');
    const offerDoc: OfferDocument = {
      v: 1, side: 'sell', asset: BCH_ASSET, assetDecimals: BCH_DECIMALS, fiat: 'ARS',
      price: { type: 'floating', pair: 'BCH/ARS', marginBps: 200 },
      min: '100000', max: '1000000', paymentMethods: ['bank-transfer'], paymentWindowSec: 3600, arbiter: cfg.data.arbiterPk, oracle: cfg.data.oraclePk,
    };
    const minterUtxo = ctx.provider.addUtxo(offerMinter(ctx.provider).tokenAddress, randomUtxo({ satoshis: 1000n, token: minting(category) }));
    const addrMap = deriveWalletAddressMap({ receiveXpub: seller.receiveXpub, count: 5 });
    const raw = ctx.provider.addUtxo(seller.receiveAddr(0), randomUtxo({ satoshis: 100_000n }));
    const utxos = tagWalletUtxos([raw], addrMap).map((u) => ({ ...u, signer: new SignatureTemplate(seller.receivePriv(u.keyIndex)) }));
    const markerAddress = pkhToCashAddress(derivePayoutPkhFromXpub(seller.receiveXpub, index), { tokenAware: true });
    const pubTx = buildPublishNftOfferTransaction({
      provider: ctx.provider, document: offerDoc, utxos, minterUtxo, markerAddress, changeAddress: seller.receiveAddr(0),
    });
    const res = await ctx.jsonReq<{ offer: StoredOffer }>('POST', '/api/offers', {
      sellerIdentity: reg.identity, offerJson: pubTx.offerJson, offerTxHex: pubTx.hex, markerReceiveIndex: index,
    });
    return { res, sellerId: reg.identity as string, markerAddress, addrMap, cfg };
  }

  it('lists an offer whose marker NFT belongs to the configured category, and closes it when the NFT is burned', async () => {
    const ctx = setupTestContext(undefined, { offerCategory: CATEGORY });
    const { res, sellerId, markerAddress, addrMap, cfg } = await publishNft(ctx);
    expect(cfg.data.offerCategory).toBe(CATEGORY);
    expect(res.status).toBe(201);
    expect(res.data.offer.onChain.version).toBe(2);
    expect(res.data.offer.markerCategory).toBe(CATEGORY);
    expect(res.data.offer.markerAddress).toBe(markerAddress);

    const early = await ctx.jsonReq('POST', `/api/offers/${res.data.offer.offerTxid}/close`, { sellerIdentity: sellerId });
    expect(early.status).toBe(400);
    expect(early.data.error).toMatch(/still unspent/);

    const [held] = (await ctx.provider.getUtxos(markerAddress)).filter((u) => u.token);
    const [marker] = tagWalletUtxos([held], addrMap).map((u) => ({ ...u, signer: new SignatureTemplate(seller.receivePriv(u.keyIndex)) }));
    const closeTx = buildCloseNftOfferTransaction({ provider: ctx.provider, markerUtxo: marker, destinationAddress: seller.receiveAddr(0), category: CATEGORY });
    const closed = await ctx.jsonReq<{ offer: StoredOffer }>('POST', `/api/offers/${res.data.offer.offerTxid}/close`, { sellerIdentity: sellerId, closeTxHex: closeTx.hex });
    expect(closed.status).toBe(200);
    expect(closed.data.offer.status).toBe('Closed');
  });

  it('refuses a marker of another category', async () => {
    const ctx = setupTestContext(undefined, { offerCategory: CATEGORY });
    const { res } = await publishNft(ctx, '22'.repeat(32));
    expect(res.status).toBe(400);
    expect((res.data as any).error).toMatch(/Campfire offer category/);
  });

  it('refuses a marker that does not go to the identity address (receive/0)', async () => {
    const ctx = setupTestContext(undefined, { offerCategory: CATEGORY });
    const { res } = await publishNft(ctx, CATEGORY, 1);
    expect(res.status).toBe(400);
    expect((res.data as any).error).toMatch(/identity address/);
  });

  it('refuses format-2 offers while no category is configured', async () => {
    const ctx = setupTestContext();
    const { res, cfg } = await publishNft(ctx);
    expect(cfg.data.offerCategory).toBeNull();
    expect(res.status).toBe(400);
    expect((res.data as any).error).toMatch(/does not accept NFT-marker offers/);
  });
});

describe('two requests that change one trade at the same time', () => {
  async function fundedTrade() {
    const ctx = setupTestContext();
    const { trade, contract, coins, sellerId, buyerId } = await acceptedFloatingTrade(ctx);
    const fundTx = buildFundEscrowTransaction({ contract, terms: trade.terms!, utxos: coins, changeAddress: seller.receiveAddr(0) });
    const fund = () => ctx.jsonReq<{ trade: StoredTrade }>('POST', `/api/trades/${trade.id}/funding`, { fundingTxHex: fundTx.hex });
    const pay = () => ctx.jsonReq<{ trade: StoredTrade }>('POST', `/api/trades/${trade.id}/paid`, { buyerIdentity: buyerId });
    const stored = async () => (await ctx.storage.getTrade(trade.id))!;
    /** The next read of the trade returns `old`: a request that read it before the others saved. */
    const nextReadIs = (old: StoredTrade) => vi.spyOn(ctx.storage, 'getTrade').mockResolvedValueOnce(structuredClone(old));
    /** Funds the trade and reads it, which finds the deposit in a block and starts the payment window. */
    const confirm = async () => {
      await fund();
      return (await ctx.service.getTrade(trade.id))!;
    };
    return { ctx, id: trade.id, trade, contract, fund, confirm, pay, stored, nextReadIs, sellerId, buyerId };
  }

  it('saves nothing when a stranger reports the deposit of a funded trade again', async () => {
    const { ctx, id, confirm, pay, stored } = await fundedTrade();
    expect((await confirm()).status).toBe('Funded');
    const before = await stored();
    ctx.advanceTime(10);
    // No session: anyone who knows the public id can send this.
    expect((await ctx.jsonReq('POST', `/api/trades/${id}/funding`, {})).status).toBe(200);
    expect(await stored()).toEqual(before);
    expect((await pay()).data.trade.status).toBe('Paid');
  });

  it('keeps the payment the buyer marked while a slower request was recording the same deposit', async () => {
    const { ctx, fund, pay, stored } = await fundedTrade();
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const lookUp = ctx.provider.getUtxos.bind(ctx.provider);
    let reached!: () => void;
    const waiting = new Promise<void>((r) => (reached = r));
    vi.spyOn(ctx.provider, 'getUtxos').mockImplementationOnce(async (address) => {
      const coins = await lookUp(address);
      reached();
      await held;
      return coins;
    });
    const slow = fund();
    await waiting;
    expect((await ctx.jsonReq('POST', `/api/trades/${(await stored()).id}/funding`, {})).status).toBe(200);
    expect((await pay()).status).toBe(200);
    release();
    expect((await slow).status).toBe(200);
    expect((await stored()).status).toBe('Paid');
  });

  it('does not give the coins back when the payment was marked just before the window ended', async () => {
    const { ctx, id, contract, confirm, pay, stored, nextReadIs } = await fundedTrade();
    await confirm();
    const old = await stored();
    await pay();
    ctx.advanceTime(3601);
    nextReadIs(old);
    expect((await ctx.service.getTrade(id))!.status).toBe('Paid');
    expect((await stored()).verdict).toBeUndefined();
    expect(await contract.getUtxos()).toHaveLength(1);
  });

  it('still gives the coins back when nobody marked a payment', async () => {
    const { ctx, id, contract, confirm } = await fundedTrade();
    await confirm();
    ctx.advanceTime(3601);
    const ended = (await ctx.service.getTrade(id))!;
    expect(ended.status).toBe('ResolvedSeller');
    expect(ended.settlementTxid).toMatch(/^[0-9a-f]{64}$/);
    expect(await contract.getUtxos()).toHaveLength(0);
  });

  it('keeps a dispute opened while the payment was being marked', async () => {
    const { ctx, id, buyerId, fund, pay, stored, nextReadIs } = await fundedTrade();
    await fund();
    const old = await stored();
    await ctx.jsonReq('POST', `/api/trades/${id}/dispute`, { callerIdentity: buyerId, reason: 'The seller does not answer' });
    nextReadIs(old);
    const late = await pay();
    expect(late.status).toBe(400);
    expect(late.data).toMatchObject({ error: expect.stringMatching(/state "Disputed"/) });
    expect(await stored()).toMatchObject({ status: 'Disputed', disputeReason: 'The seller does not answer' });
  });

  it('records a release already broadcast on the trade as the other request left it', async () => {
    const { ctx, id, buyerId, trade, contract, fund, pay, stored, nextReadIs } = await fundedTrade();
    await fund();
    await pay();
    const old = await stored();
    await ctx.jsonReq('POST', `/api/trades/${id}/dispute`, { callerIdentity: buyerId, reason: 'Slow seller' });
    const [deposit] = await contract.getUtxos();
    const { fee } = buildReleaseRequest({ contract, utxo: deposit, buyerPayoutPkh: trade.terms!.buyerPayoutPkh, sellerDefiIndex: 0 });
    const signedTxHex = new TransactionBuilder({ provider: ctx.provider })
      .addInput(deposit, contract.unlock.release(new SignatureTemplate(seller.defiPriv(0))))
      .addOutput({ to: pkhToLockingBytecode(trade.terms!.buyerPayoutPkh), amount: deposit.satoshis - fee })
      .build();
    nextReadIs(old);
    expect((await ctx.jsonReq('POST', `/api/trades/${id}/settle`, { path: 'release', signedTxHex })).status).toBe(200);
    expect(await stored()).toMatchObject({ status: 'Released', disputeReason: 'Slow seller', settlementTxid: hashTransaction(hexToBin(signedTxHex)) });
  });

  it('counts a deposit that arrived as the funding window ended', async () => {
    const { ctx, id, fund, stored, nextReadIs } = await fundedTrade();
    const old = await stored();
    ctx.advanceTime(30 * 60 + 1);
    expect((await ctx.service.getTrade(id))!.status).toBe('Dropped');
    // The request that carries the deposit read the trade a moment before.
    ctx.advanceTime(-2);
    nextReadIs(old);
    expect((await fund()).data.trade.status).toBe('Funded');
    expect((await stored()).status).toBe('Funded');
  });

  it('refuses, in memory and in SQL, to save a record that was read before the last save', async () => {
    const { ctx, stored } = await fundedTrade();
    const [first, second] = [await stored(), await stored()];
    await ctx.storage.saveTrade(first);
    expect(first.version).toBe(second.version! + 1);
    await expect(ctx.storage.saveTrade(second)).rejects.toThrow(TradeChangedError);

    // The database answers with no row when the version it holds is not the one that was read.
    let taken = false;
    const pg = new PostgresStorage(async (sql, params) => {
      if (!sql.includes('INSERT INTO campfire_trades')) return { rows: [] };
      expect(params?.[7]).toBe(second.version);
      return { rows: taken ? [] : [{ id: second.id }] };
    });
    await pg.saveTrade(structuredClone(second));
    taken = true;
    await expect(pg.saveTrade(structuredClone(second))).rejects.toThrow(TradeChangedError);
  });
});

describe('offers that name another arbiter', () => {
  const otherArbiter = seller.defiPkHex(9); // the seller's own key

  it('are refused before anything is broadcast', async () => {
    const ctx = setupTestContext();
    const sellerId = (await registerSignedIn(ctx.jsonReq, seller)).data.identity;
    const coin = ctx.provider.addUtxo(seller.receiveAddr(0), randomUtxo({ satoshis: 50_000n }));
    const tx = buildPublishOfferTransaction({
      provider: ctx.provider,
      document: {
        v: 1, side: 'sell', asset: BCH_ASSET, assetDecimals: BCH_DECIMALS, fiat: 'ARS', price: { type: 'fixed', value: '500000.00' },
        min: '100000', max: '1000000', paymentMethods: ['bank-transfer'], paymentWindowSec: 3600, arbiter: otherArbiter,
      },
      utxos: tagWalletUtxos([coin], deriveWalletAddressMap({ receiveXpub: seller.receiveXpub, count: 5 })).map((u) => ({
        ...u,
        signer: new SignatureTemplate(seller.receivePriv(u.keyIndex)),
      })),
      markerAddress: seller.receiveAddr(1),
      changeAddress: seller.receiveAddr(0),
    });
    const res = await ctx.jsonReq('POST', '/api/offers', { sellerIdentity: sellerId, offerJson: tx.offerJson, offerTxHex: tx.hex, markerReceiveIndex: 1 });
    expect(res.status).toBe(400);
    expect(res.data.error).toMatch(/must name the Campfire arbiter/);
    expect(await ctx.provider.getUtxos(seller.receiveAddr(1))).toHaveLength(0);
  });

  it('are shown as closed and cannot be taken when they were listed before the rule', async () => {
    const ctx = setupTestContext();
    const { take, buyerId } = await requestedFloatingTrade(ctx);
    const listed = (await ctx.storage.getOffer(take.offerTxid))!;
    await ctx.storage.saveOffer({ ...listed, document: { ...listed.document, arbiter: otherArbiter } });
    const open = await ctx.jsonReq<{ offers: StoredOffer[] }>('GET', '/api/offers?onlyOpen=true');
    expect(open.data.offers).toEqual([]);
    const taken = await ctx.jsonReq('POST', '/api/trades', {
      offerTxid: take.offerTxid,
      buyerIdentity: buyerId,
      amount: '1000000',
      buyerPk: buyer.defiPkHex(1),
      buyerDefiIndex: 1,
      buyerPayoutPkh: buyer.receivePkhHex(1),
      buyerReceiveIndex: 1,
      buyerSessionPk: generateSessionKeyPair().publicKey,
    });
    expect(taken.status).toBe(400);
    expect(taken.data.error).toMatch(/not open/);
  });
});

describe('a deposit that waits for its first block', () => {
  /** `arsPerUsd` decides whether the payment is over the limit; `nodes` is what the nodes answer. */
  async function sentDeposit({ arsPerUsd = '1.00', nodes = { answered: 8, seen: 8, clear: true } }: { arsPerUsd?: string | null; nodes?: NodeReport } = {}) {
    const events: string[] = [];
    const askNodes = vi.fn(async (_txid: string) => nodes);
    const ctx = setupTestContext(undefined, { notifier: { notify: async (_t, event) => void events.push(event) }, askNodes });
    ctx.provider.height = 0;
    if (arsPerUsd !== null) ctx.feed.setRate('PUSD/ARS', arsPerUsd);
    const { trade, contract, coins, buyerId } = await acceptedFloatingTrade(ctx);
    const fundTx = buildFundEscrowTransaction({ contract, terms: trade.terms!, utxos: coins, changeAddress: seller.receiveAddr(0) });
    const funded = await ctx.jsonReq<{ trade: StoredTrade }>('POST', `/api/trades/${trade.id}/funding`, { fundingTxHex: fundTx.hex });
    expect(funded.data.trade.status).toBe('Funded');
    events.length = 0;
    const read = async () => (await ctx.service.getTrade(trade.id, buyerId))!;
    const pay = () => ctx.jsonReq('POST', `/api/trades/${trade.id}/paid`, { buyerIdentity: buyerId });
    return { ctx, id: trade.id, buyerId, contract, events, read, pay, askNodes, fiatAmount: Number(trade.fiatAmount) };
  }

  it('gives the buyer nothing to pay to, and does not take the payment as sent', async () => {
    const { ctx, read, pay } = await sentDeposit();
    const waiting = await read();
    expect(waiting.encryptedPaymentDetails).toBeUndefined();
    expect(waiting.paymentDeadline).toBeUndefined();
    const paid = await pay();
    expect(paid.status).toBe(400);
    expect(paid.data.error).toMatch(/has not been checked yet/);
    // -1 is a deposit that spends another unconfirmed transaction.
    ctx.provider.height = -1;
    expect((await pay()).status).toBe(400);
  });

  it('starts the whole payment window at the block, however long it took, and tells the buyer once', async () => {
    const { ctx, contract, events, read, pay } = await sentDeposit();
    ctx.advanceTime(3 * 3600);
    expect((await read()).status).toBe('Funded');
    expect(await contract.getUtxos()).toHaveLength(1);
    ctx.provider.height = 900_000;
    ctx.advanceTime(60);
    const [first, second] = await Promise.all([read(), read()]);
    const confirmed = first.paymentDeadline ? first : second;
    expect(confirmed.paymentDeadline! - confirmed.payableAt!).toBe(3600);
    expect(confirmed.encryptedPaymentDetails).toBeDefined();
    expect(events).toEqual(['payable']);
    ctx.advanceTime(3000);
    expect((await pay()).status).toBe(200);
  });

  it('asks the chain again for the buyer who marks the payment, but not for every reader', async () => {
    const { ctx, read, pay } = await sentDeposit();
    // Past the first seconds, when every read looks because the deposit is still spreading.
    ctx.advanceTime(5);
    await read();
    const { lookups } = ctx.provider;
    for (let i = 0; i < 5; i++) await read();
    expect(ctx.provider.lookups).toBe(lookups);
    ctx.provider.height = 900_000;
    expect((await pay()).status).toBe(200);
  });

  it('does not take silence for a confirmation', async () => {
    const { ctx, read, pay } = await sentDeposit();
    ctx.provider.height = 900_000;
    ctx.provider.down = true;
    ctx.advanceTime(DEPOSIT_LOST_SEC + 60);
    expect(await read()).toMatchObject({ status: 'Funded' });
    expect((await pay()).status).toBe(400);
  });

  it('keeps the payment details from the buyer in a dispute opened before the block, not from the arbiter', async () => {
    const { ctx, id, buyerId, read } = await sentDeposit();
    await ctx.jsonReq('POST', `/api/trades/${id}/dispute`, { callerIdentity: buyerId, reason: 'The seller does not answer' });
    expect(await read()).toMatchObject({ status: 'Disputed' });
    expect((await read()).encryptedPaymentDetails).toBeUndefined();
    expect((await ctx.service.getTrade(id, undefined, true))!.encryptedPaymentDetails).toBeDefined();
  });

  it('tells the arbiter whether the seller signed the payment details of a buy offer', async () => {
    const { ctx, id } = await sentDeposit();
    const [buyer, seller] = [generateSessionKeyPair(), generateSessionKeyPair()];
    const details = await encryptPaymentDetails(seller.privateKey, buyer.publicKey, 'ALIAS A');
    const stored = (await ctx.storage.getTrade(id))!;
    const read = async (signer: string) => {
      const current = (await ctx.storage.getTrade(id))!;
      await ctx.storage.saveTrade({
        ...current,
        side: 'buy',
        sellerSessionPk: seller.publicKey,
        encryptedPaymentDetails: details,
        paymentDetailsSignature: signPaymentDetails(signer, stored.tradeId!, details),
        disputeDetailsKeys: { seller: binToHex(derivePaymentDetailsKey(seller.privateKey, buyer.publicKey)) },
      });
      return ctx.service.paymentDetailsForArbiter(id);
    };
    const opened = [{ keyFrom: 'seller', text: 'ALIAS A' }];
    expect(await read(seller.privateKey)).toEqual({ signedBySeller: true, opened });
    expect(await read(buyer.privateKey)).toEqual({ signedBySeller: false, opened });
  });

  it('gives the arbiter no payment details until a party hands over the key', async () => {
    const { ctx, id, buyerId } = await sentDeposit();
    const dispute = (body: object) => ctx.jsonReq('POST', `/api/trades/${id}/dispute`, { callerIdentity: buyerId, reason: 'No answer', ...body });
    expect((await dispute({ paymentDetailsKeyHex: 'abcd' })).status).toBe(400);
    expect((await dispute({})).status).toBe(200);
    expect(await ctx.service.paymentDetailsForArbiter(id)).toBeUndefined();
  });

  it('ends the trade when the deposit was replaced, only after a day without it', async () => {
    const { ctx, read } = await sentDeposit();
    ctx.provider.lost = true;
    ctx.advanceTime(3600);
    expect((await read()).status).toBe('Funded');
    ctx.advanceTime(DEPOSIT_LOST_SEC);
    expect((await read()).status).toBe('Dropped');
  });

  it('lets a payment up to 50 USD go ahead once the nodes have the deposit, with the block still to come', async () => {
    const { ctx, events, read, pay, askNodes, fiatAmount } = await sentDeposit({ arsPerUsd: '1000000.00' });
    expect(fiatAmount / 1_000_000).toBeLessThan(50);
    // The deposit gets a few seconds to spread, or a race between two transactions would not show yet.
    expect(await read()).not.toHaveProperty('paymentDeadline');
    expect((await pay()).status).toBe(400);
    expect(askNodes).not.toHaveBeenCalled();
    ctx.advanceTime(5);
    const cleared = await read();
    expect(askNodes).toHaveBeenCalledWith(cleared.fundingTxid);
    expect(cleared).toMatchObject({ status: 'Funded', waitsForBlock: false, fundingConfirmations: 0 });
    expect(cleared.paymentDeadline! - cleared.payableAt!).toBe(3600);
    expect(cleared.encryptedPaymentDetails).toBeDefined();
    expect(events).toEqual(['payable']);
    expect((await pay()).status).toBe(200);
  });

  it('never asks the nodes about a larger payment: only a block clears it', async () => {
    const { ctx, read, pay, askNodes, fiatAmount } = await sentDeposit();
    expect(fiatAmount).toBeGreaterThan(50);
    ctx.advanceTime(60);
    expect(await read()).toMatchObject({ waitsForBlock: true });
    expect((await pay()).status).toBe(400);
    expect(askNodes).not.toHaveBeenCalled();
  });

  it('puts the limit at 50 USD exactly', async () => {
    const { fiatAmount } = await sentDeposit();
    const at = await sentDeposit({ arsPerUsd: String(fiatAmount / 50) });
    expect((await at.read()).waitsForBlock).toBe(false);
    const above = await sentDeposit({ arsPerUsd: String(fiatAmount / 50.01) });
    expect((await above.read()).waitsForBlock).toBe(true);
  });

  it('waits for a block when the payment cannot be valued', async () => {
    const { ctx, read } = await sentDeposit({ arsPerUsd: 'not a price' });
    ctx.advanceTime(60);
    expect(await read()).toMatchObject({ waitsForBlock: true });
  });

  it('falls back to a block when one node does not have the deposit', async () => {
    const { ctx, read, pay, askNodes } = await sentDeposit({ arsPerUsd: '1000000.00', nodes: { answered: 8, seen: 7, clear: false } });
    ctx.advanceTime(5);
    expect((await read()).paymentDeadline).toBeUndefined();
    expect((await pay()).status).toBe(400);
    expect(askNodes).toHaveBeenCalled();
    ctx.provider.height = 900_000;
    ctx.advanceTime(600);
    expect(await read()).toMatchObject({ fundingConfirmations: 1 });
    expect((await pay()).status).toBe(200);
  });

  it('does not tell a visitor that the payment is a small one', async () => {
    const { ctx, id } = await sentDeposit({ arsPerUsd: '1000000.00' });
    const seen = await ctx.jsonReq<{ trade: StoredTrade }>('GET', `/api/trades/${id}`);
    expect(seen.data.trade).not.toHaveProperty('waitsForBlock');
  });
});
