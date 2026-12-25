import { describe, expect, it } from 'vitest';
import { ChainProvider } from './chain-provider.js';
import { MockNetworkProvider, Network, SignatureTemplate, TransactionBuilder, randomUtxo } from 'cashscript';
import {
  binToHex,
  deriveHdPath,
  deriveHdPrivateNodeChild,
  deriveHdPrivateNodeFromSeed,
  deriveHdPublicNode,
  encodeCashAddress,
  encodeHdPublicKey,
  sha256,
  utf8ToBin,
} from '@bitauth/libauth';
import {
  BCH_ASSET,
  BCH_DECIMALS,
  PUSD_CATEGORY,
  buildFundEscrowTransaction,
  buildReleaseRequest,
  createEscrowContract,
  decryptPaymentDetails,
  derivePayoutPkhFromXpub,
  derivePubkeyFromXpub,
  deriveWalletAddressMap,
  encryptPaymentDetails,
  generateSessionKeyPair,
  pkhToCashAddress,
  pkhToLockingBytecode,
  signChatMessage,
  signPaymentDetails,
  tagWalletUtxos,
  type OfferDocument,
} from '../src/protocol/index.js';
import {
  CampfireService,
  DORMANT_AFTER_SEC,
  MemoryStorage,
  OracleService,
  StaticPriceFeed,
  createApiHandler,
  MAX_REQUEST_BODY_BYTES,
  SponsorWallet,
  deriveSponsorWallet,
  type SponsorshipLimits,
  type StoredOffer,
  type StoredTrade,
} from '../src/server/index.js';
import { registerSignedIn, sessionHeaders, sessionOf } from './signin-helper.js';

function makeWallet(label: string) {
  const seed = new Uint8Array(64);
  seed.set(sha256.hash(utf8ToBin(label)), 0);
  const master = deriveHdPrivateNodeFromSeed(seed);
  const receiveNode = deriveHdPath(master, "m/44'/145'/0'/0");
  const defiNode = deriveHdPath(master, "m/44'/145'/0'/7");
  if (typeof receiveNode === 'string' || typeof defiNode === 'string') throw new Error('HD derivation failed');
  const receiveXpub = encodeHdPublicKey({ network: 'mainnet', node: deriveHdPublicNode(receiveNode) }).hdPublicKey;
  const defiXpub = encodeHdPublicKey({ network: 'mainnet', node: deriveHdPublicNode(defiNode) }).hdPublicKey;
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
    receiveAddr: (i: number) => pkhToCashAddress(derivePayoutPkhFromXpub(receiveXpub, i)),
  };
}

const buyer = makeWallet('buyoffer-buyer');
const buyer2 = makeWallet('buyoffer-buyer-2');
const seller = makeWallet('buyoffer-seller');
const sponsorWallet = deriveSponsorWallet(sha256.hash(utf8ToBin('buyoffer-sponsor-seed')));
const ADMIN_TOKEN = 'buyoffer-admin';

async function setup(options?: {
  limits?: Partial<SponsorshipLimits>;
  sponsorSats?: bigint;
  withSponsor?: boolean;
  withLock?: <T>(name: string, fn: () => Promise<T>) => Promise<T>;
  offerCategory?: string;
}) {
  let now = 1_794_900_000;
  const nowSeconds = () => now;
  const provider = new ChainProvider();
  provider.network = Network.MAINNET;
  const oracle = new OracleService({
    privateKey: sha256.hash(utf8ToBin('buyoffer-oracle')),
    feed: new StaticPriceFeed({ 'BCH/USD': '450.00', 'BCH/ARS': '500000.00' }),
    nowSeconds,
  });
  const storage = new MemoryStorage();
  const service = new CampfireService({
    storage,
    provider,
    oracle,
    arbiterPrivateKey: sha256.hash(utf8ToBin('buyoffer-arbiter')),
    nowSeconds,
    fundingLookupDelayMs: 0,
    sponsorshipLimits: options?.limits,
    offerCategory: options?.offerCategory,
  });
  const sponsor =
    options?.withSponsor === false ? undefined : new SponsorWallet({ service, provider, wallet: sponsorWallet, indexPollMs: 0, withLock: options?.withLock });
  provider.addUtxo(sponsorWallet.receiveAddress(0), randomUtxo({ satoshis: options?.sponsorSats ?? 500_000n }));
  const api = createApiHandler({ service, oracle, sponsor, adminToken: ADMIN_TOKEN });

  const req = async <T = any>(
    method: string,
    path: string,
    body?: unknown,
    extraHeaders?: Record<string, string>,
  ): Promise<{ status: number; data: T }> => {
    const res = await api(
      new Request(`http://localhost${path}`, {
        method,
        headers: { ...sessionHeaders(path, body), ...(body ? { 'content-type': 'application/json' } : {}), ...extraHeaders },
        body: body ? JSON.stringify(body) : undefined,
      }),
    );
    return { status: res.status, data: (await res.json()) as T };
  };

  const register = async (w: ReturnType<typeof makeWallet>): Promise<string> =>
    (await registerSignedIn(req, w)).data.identity;
  const cfg = (await req('GET', '/api/config')).data;

  const buyOffer = (overrides: Partial<OfferDocument> = {}): OfferDocument => ({
    v: 1,
    side: 'buy',
    asset: BCH_ASSET,
    assetDecimals: BCH_DECIMALS,
    fiat: 'ARS',
    price: { type: 'floating', pair: 'BCH/ARS', marginBps: 50 },
    min: '100000',
    max: '1000000',
    paymentMethods: ['bank-transfer'],
    paymentWindowSec: 3600,
    arbiter: cfg.arbiterPk,
    oracle: cfg.oraclePk,
    ...overrides,
  });
  const publish = (identity: string, doc: OfferDocument, markerReceiveIndex = 0) =>
    req<{ offer: StoredOffer; error?: string }>('POST', '/api/offers/sponsored', {
      buyerIdentity: identity,
      offerJson: JSON.stringify(doc),
      markerReceiveIndex,
    });

  return { provider, service, sponsor, storage, req, register, buyOffer, publish, advance: (s: number) => (now += s), now: () => now };
}

type Ctx = Awaited<ReturnType<typeof setup>>;

const sellerKeys = (index: number, session = generateSessionKeyPair()) => ({
  sellerPk: seller.defiPkHex(index),
  sellerDefiIndex: index,
  sellerPayoutPkh: seller.receivePkhHex(index),
  sellerReceiveIndex: index,
  sellerSessionPk: session.publicKey,
});
const buyerKeys = (w: typeof buyer, index: number, session = generateSessionKeyPair()) => ({
  buyerPk: w.defiPkHex(index),
  buyerDefiIndex: index,
  buyerPayoutPkh: w.receivePkhHex(index),
  buyerReceiveIndex: index,
  buyerSessionPk: session.publicKey,
});

// A seller takes the offer for `amount`, and the buyer who published it accepts.
async function takeAndAccept(ctx: Ctx, offerTxid: string, buyerId: string, sellerId: string, amount = '200000') {
  const sellerSession = generateSessionKeyPair();
  const buyerSession = generateSessionKeyPair();
  const taken = await ctx.req<{ trade: StoredTrade }>('POST', '/api/trades', {
    offerTxid,
    amount,
    sellerIdentity: sellerId,
    ...sellerKeys(0, sellerSession),
  });
  const accepted = await ctx.req<{ trade: StoredTrade }>('POST', `/api/trades/${taken.data.trade.id}/accept`, {
    buyerIdentity: buyerId,
    ...buyerKeys(buyer, 0, buyerSession),
  });
  return { taken, accepted, sellerSession, buyerSession };
}

describe('Buy offers published and paid for by the service', () => {
  it('goes through the whole path: publish, take, accept, deposit with details, pay, release', async () => {
    const ctx = await setup();
    const buyerId = await ctx.register(buyer);
    const sellerId = await ctx.register(seller);

    const published = await ctx.publish(buyerId, ctx.buyOffer());
    expect(published.status).toBe(201);
    const offer = published.data.offer;
    expect(offer.document.side).toBe('buy');
    expect(offer.sellerIdentity).toBe(buyerId); // the publisher
    // The marker went to a fresh address of the buyer, so the buyer can close the offer alone.
    expect(offer.markerAddress).toBe(buyer.receiveAddr(0));
    const marker = (await ctx.provider.getUtxos(buyer.receiveAddr(0)))[0];
    expect(marker.satoshis).toBe(1000n);
    expect(marker.txid).toBe(offer.offerTxid);

    const listed = await ctx.req('GET', '/api/offers?onlyOpen=true');
    expect(listed.data.offers.map((o: StoredOffer) => o.offerTxid)).toContain(offer.offerTxid);

    // The seller takes it for 200,000 sats: the request carries the seller's keys and the buyer is the publisher.
    const sellerSession = generateSessionKeyPair();
    const buyerSession = generateSessionKeyPair();
    const taken = await ctx.req<{ trade: StoredTrade }>('POST', '/api/trades', {
      offerTxid: offer.offerTxid,
      amount: '200000',
      sellerIdentity: sellerId,
      ...sellerKeys(0, sellerSession),
    });
    expect(taken.status).toBe(201);
    const trade = taken.data.trade;
    expect(trade).toMatchObject({ status: 'Requested', side: 'buy', buyerIdentity: buyerId, sellerIdentity: sellerId });
    expect(trade.fiatAmount).toBe('1005.00'); // 0.002 BCH at 500,000 ARS + 0.5%
    // The seller took the offer, so the seller bears any service fee: the buyer pays the price only.
    expect(trade.buyerFeeBps).toBeUndefined();
    expect(trade.buyerPk).toBeUndefined();

    // Both parties find it under their own identity.
    for (const id of [buyerId, sellerId]) {
      const mine = await ctx.req('GET', `/api/trades?identity=${id}`);
      expect(mine.data.trades.map((t: StoredTrade) => t.id)).toContain(trade.id);
    }

    // Only the buyer who published the offer accepts, with their own keys and no signature.
    const bySeller = await ctx.req('POST', `/api/trades/${trade.id}/accept`, {
      buyerIdentity: sellerId,
      ...buyerKeys(seller, 5),
    });
    expect(bySeller.status).toBe(400);
    expect(bySeller.data.error).toMatch(/Only the buyer who published this offer/);
    const accepted = await ctx.req<{ trade: StoredTrade }>('POST', `/api/trades/${trade.id}/accept`, {
      buyerIdentity: buyerId,
      ...buyerKeys(buyer, 0, buyerSession),
    });
    expect(accepted.status).toBe(200);
    const acceptedTrade = accepted.data.trade;
    expect(acceptedTrade.status).toBe('Accepted');
    expect(acceptedTrade.terms).toMatchObject({
      sellerPk: seller.defiPkHex(0),
      buyerPk: buyer.defiPkHex(0),
      sellerSessionPk: sellerSession.publicKey,
      buyerSessionPk: buyerSession.publicKey,
    });
    expect(acceptedTrade.encryptedPaymentDetails).toBeUndefined();

    // The seller builds the deposit with their wallet.
    const contract = createEscrowContract(acceptedTrade.terms!, acceptedTrade.tradeId!, ctx.provider);
    const sellerMap = deriveWalletAddressMap({ receiveXpub: seller.receiveXpub, count: 5 });
    const funds = ctx.provider.addUtxo(seller.receiveAddr(1), randomUtxo({ satoshis: 600_000n }));
    const fundTx = buildFundEscrowTransaction({
      contract,
      terms: acceptedTrade.terms!,
      utxos: tagWalletUtxos([funds], sellerMap).map((u) => ({ ...u, signer: new SignatureTemplate(seller.receivePriv(u.keyIndex)) })),
      changeAddress: seller.receiveAddr(1),
    });

    // Without the details, or with details the seller did not sign, nothing is broadcast.
    const details = await encryptPaymentDetails(sellerSession.privateKey, buyerSession.publicKey, 'CBU 0000003100012345678901');
    const noDetails = await ctx.req('POST', `/api/trades/${trade.id}/funding`, { fundingTxHex: fundTx.hex });
    expect(noDetails.status).toBe(400);
    expect(noDetails.data.error).toMatch(/must send the encrypted payment details/);
    const unsigned = await ctx.req('POST', `/api/trades/${trade.id}/funding`, { fundingTxHex: fundTx.hex, encryptedPaymentDetails: details });
    expect(unsigned.status).toBe(400);
    expect(unsigned.data.error).toMatch(/signed with the seller's session key/);
    // The buyer shares the ECDH key, so they could encrypt an account of their own; they cannot sign as the seller.
    const forged = await encryptPaymentDetails(buyerSession.privateKey, sellerSession.publicKey, 'CBU of the buyer');
    expect(await decryptPaymentDetails(buyerSession.privateKey, sellerSession.publicKey, forged)).toBe('CBU of the buyer');
    const byBuyer = await ctx.req('POST', `/api/trades/${trade.id}/funding`, {
      fundingTxHex: fundTx.hex,
      encryptedPaymentDetails: forged,
      paymentDetailsSignature: signPaymentDetails(buyerSession.privateKey, acceptedTrade.tradeId!, forged),
    });
    expect(byBuyer.status).toBe(400);
    expect(await contract.getUtxos()).toHaveLength(0);

    const funded = await ctx.req<{ trade: StoredTrade }>('POST', `/api/trades/${trade.id}/funding`, {
      fundingTxHex: fundTx.hex,
      encryptedPaymentDetails: details,
      paymentDetailsSignature: signPaymentDetails(sellerSession.privateKey, acceptedTrade.tradeId!, details),
    }, sessionOf(sellerId));
    expect(funded.status).toBe(200);
    expect(funded.data.trade.status).toBe('Funded');
    // Once funded, the buyer still cannot swap the details.
    const swap = await ctx.req('POST', `/api/trades/${trade.id}/funding`, {
      encryptedPaymentDetails: forged,
      paymentDetailsSignature: signPaymentDetails(buyerSession.privateKey, acceptedTrade.tradeId!, forged),
    });
    expect(swap.status).toBe(400);
    // Nor can the seller: the buyer may already have paid to the account shown first.
    const otherAccount = await encryptPaymentDetails(sellerSession.privateKey, buyerSession.publicKey, 'CBU of someone else');
    const changed = await ctx.req('POST', `/api/trades/${trade.id}/funding`, {
      encryptedPaymentDetails: otherAccount,
      paymentDetailsSignature: signPaymentDetails(sellerSession.privateKey, acceptedTrade.tradeId!, otherAccount),
    });
    expect(changed.status).toBe(400);
    expect(changed.data.error).toMatch(/cannot change/);
    // The buyer gets the details once a block has the deposit, not with the deposit.
    expect(funded.data.trade.encryptedPaymentDetails).toBeUndefined();
    const confirmed = (await ctx.service.getTrade(trade.id))!;
    expect(await decryptPaymentDetails(buyerSession.privateKey, sellerSession.publicKey, confirmed.encryptedPaymentDetails!)).toBe(
      'CBU 0000003100012345678901',
    );

    const paid = await ctx.req<{ trade: StoredTrade }>('POST', `/api/trades/${trade.id}/paid`, { buyerIdentity: buyerId });
    expect(paid.data.trade.status).toBe('Paid');

    const escrow = (await contract.getUtxos())[0];
    const { fee } = buildReleaseRequest({ contract, utxo: escrow, buyerPayoutPkh: acceptedTrade.terms!.buyerPayoutPkh, sellerDefiIndex: 0 });
    const signedReleaseHex = new TransactionBuilder({ provider: ctx.provider })
      .addInput(escrow, contract.unlock.release(new SignatureTemplate(seller.defiPriv(0))))
      .addOutput({ to: pkhToLockingBytecode(acceptedTrade.terms!.buyerPayoutPkh), amount: escrow.satoshis - fee })
      .build();
    const released = await ctx.req<{ trade: StoredTrade }>('POST', `/api/trades/${trade.id}/settle`, { path: 'release', signedTxHex: signedReleaseHex });
    expect(released.data.trade.status).toBe('Released');
    expect((await ctx.provider.getUtxos(buyer.receiveAddr(0))).some((u) => u.satoshis >= 200_000n)).toBe(true);

    expect((await ctx.req('GET', `/api/identities/${buyerId}/reputation`)).data.completedAsBuyer).toBe(1);
    expect((await ctx.req('GET', `/api/identities/${sellerId}/reputation`)).data.completedAsSeller).toBe(1);
  });

  it('keeps sell and buy offers apart: each is taken and accepted by the right side only', async () => {
    const ctx = await setup();
    const buyerId = await ctx.register(buyer);
    const sellerId = await ctx.register(seller);
    const offer = (await ctx.publish(buyerId, ctx.buyOffer())).data.offer;

    // A buyer cannot take a buy offer: the buyer's route is for sell offers.
    await expect(
      ctx.service.requestTrade({ offerTxid: offer.offerTxid, amount: '200000', buyerIdentity: sellerId, ...buyerKeys(seller, 0) }),
    ).rejects.toThrow(/buy offer/);

    const taken = await ctx.req<{ trade: StoredTrade }>('POST', '/api/trades', { offerTxid: offer.offerTxid, amount: '200000', sellerIdentity: sellerId, ...sellerKeys(0) });
    // The seller who took the request cannot accept it for the buyer: the buyer's route needs the buyer's session.
    const viaSellerRoute = await ctx.req('POST', `/api/trades/${taken.data.trade.id}/accept`, {
      sellerIdentity: sellerId,
      ...sellerKeys(1),
      encryptedPaymentDetails: 'x:y',
    });
    expect(viaSellerRoute.status).toBe(403);
    // The amount is chosen by the seller within the offer's range.
    const outOfRange = await ctx.req('POST', '/api/trades', { offerTxid: offer.offerTxid, amount: '50', sellerIdentity: sellerId, ...sellerKeys(2) });
    expect(outOfRange.status).toBe(400);
    expect(outOfRange.data.error).toMatch(/outside offer range/);
  });

  it('does not let the publisher take their own offer, even past the page', async () => {
    const ctx = await setup();
    const buyerId = await ctx.register(buyer);
    const offer = (await ctx.publish(buyerId, ctx.buyOffer())).data.offer;

    // The page hides the button; a second tab with the same wallet, or a direct request, reaches the service.
    const own = await ctx.req('POST', '/api/trades', { offerTxid: offer.offerTxid, amount: '200000', sellerIdentity: buyerId, ...sellerKeys(0) });
    expect(own.status).toBe(400);
    expect(own.data.error).toMatch(/your own offer/);
    expect(await ctx.service.listTrades({ offerTxid: offer.offerTxid })).toHaveLength(0);
  });

  it('lets only the buyer who published the offer decline a request', async () => {
    const ctx = await setup();
    const buyerId = await ctx.register(buyer);
    const sellerId = await ctx.register(seller);
    const offer = (await ctx.publish(buyerId, ctx.buyOffer())).data.offer;
    const request = async () =>
      (await ctx.req<{ trade: StoredTrade }>('POST', '/api/trades', { offerTxid: offer.offerTxid, amount: '200000', sellerIdentity: sellerId, ...sellerKeys(0) })).data.trade;

    const first = await request();
    const bySeller = await ctx.req('POST', `/api/trades/${first.id}/decline`, { sellerIdentity: sellerId });
    expect(bySeller.status).toBe(400);
    expect(bySeller.data.error).toMatch(/Only the buyer who published/);
    const byBuyer = await ctx.req<{ trade: StoredTrade }>('POST', `/api/trades/${first.id}/decline`, { buyerIdentity: buyerId });
    expect(byBuyer.data.trade.status).toBe('Dropped');

    // An unanswered request lapses after its one-hour window, so the buyer must accept in time.
    const second = await request();
    ctx.advance(3601);
    const late = await ctx.req('POST', `/api/trades/${second.id}/accept`, { buyerIdentity: buyerId, ...buyerKeys(buyer, 0) });
    expect(late.status).toBe(400);
    expect(late.data.error).toMatch(/state "Dropped"/);
  });

  it('lets only the seller who sent the request withdraw it, and only before the buyer accepts', async () => {
    const ctx = await setup();
    const buyerId = await ctx.register(buyer);
    const sellerId = await ctx.register(seller);
    const offer = (await ctx.publish(buyerId, ctx.buyOffer())).data.offer;
    const request = async () =>
      (await ctx.req<{ trade: StoredTrade }>('POST', '/api/trades', { offerTxid: offer.offerTxid, amount: '200000', sellerIdentity: sellerId, ...sellerKeys(0) })).data.trade;

    const first = await request();
    // The publisher declines; the requester withdraws. Neither can do the other's part.
    const byBuyer = await ctx.req('POST', `/api/trades/${first.id}/withdraw`, { identity: buyerId });
    expect(byBuyer.status).toBe(400);
    expect(byBuyer.data.error).toMatch(/Only the person who sent this request/);
    const bySeller = await ctx.req<{ trade: StoredTrade }>('POST', `/api/trades/${first.id}/withdraw`, { identity: sellerId });
    expect(bySeller.status).toBe(200);
    expect(bySeller.data.trade.status).toBe('Dropped');
    expect(bySeller.data.trade.withdrawnAt).toBeDefined();
    // Nothing to accept any more.
    const late = await ctx.req('POST', `/api/trades/${first.id}/accept`, { buyerIdentity: buyerId, ...buyerKeys(buyer, 0) });
    expect(late.data.error).toMatch(/state "Dropped"/);

    // Once accepted, the request is a trade: leaving it goes through the escrow, not a withdrawal.
    const { taken } = await takeAndAccept(ctx, offer.offerTxid, buyerId, sellerId);
    const afterAccept = await ctx.req('POST', `/api/trades/${taken.data.trade.id}/withdraw`, { identity: sellerId });
    expect(afterAccept.status).toBe(400);
    expect(afterAccept.data.error).toMatch(/state "Accepted"/);
  });

  it('keeps client-signed publication for sell offers only', async () => {
    const ctx = await setup();
    const buyerId = await ctx.register(buyer);
    const doc = ctx.buyOffer();
    // A buy offer built and signed by the buyer would skip the limits the service applies to paid ones.
    const res = await ctx.req('POST', '/api/offers', {
      sellerIdentity: buyerId,
      offerJson: JSON.stringify(doc),
      offerTxHex: '00',
      markerReceiveIndex: 0,
    });
    expect(res.status).toBe(400);
  });
});

describe('Limits on offers the service pays for', () => {
  it('stops at the daily limit across identities, tells when a slot frees up, and counts only paid offers', async () => {
    const ctx = await setup({ limits: { dailyOffers: 2, openOffersPerIdentity: 5 } });
    const a = await ctx.register(buyer);
    const b = await ctx.register(buyer2);

    expect((await ctx.req('GET', '/api/offers/sponsored')).data).toMatchObject({ enabled: true, dailyOffers: 2, remainingToday: 2, nextSlotAt: null });
    expect((await ctx.publish(a, ctx.buyOffer(), 0)).status).toBe(201);
    ctx.advance(60);
    expect((await ctx.publish(b, ctx.buyOffer(), 0)).status).toBe(201);
    const third = await ctx.publish(a, ctx.buyOffer(), 1);
    expect(third.status).toBe(429);
    expect(third.data.error).toMatch(/Today's free offers are used up/);
    const status = (await ctx.req('GET', `/api/offers/sponsored?identity=${a}`)).data;
    expect(status).toMatchObject({ usedToday: 2, remainingToday: 0, openNow: 1, nextSlotAt: 1_794_900_000 + 86_400 });

    // The first publication leaves the 24-hour window, and its slot is free again.
    ctx.advance(86_400 - 60 + 1);
    expect((await ctx.publish(a, ctx.buyOffer(), 1)).status).toBe(201);
  });

  it('allows a few open offers per identity, and a closed one or an older expired one frees its place', async () => {
    const ctx = await setup({ limits: { openOffersPerIdentity: 2 } });
    const a = await ctx.register(buyer);
    const first = (await ctx.publish(a, ctx.buyOffer({ min: '100001' }), 0)).data.offer;
    const second = (await ctx.publish(a, ctx.buyOffer({ min: '100002' }), 1)).data.offer;
    const over = await ctx.publish(a, ctx.buyOffer({ min: '100003' }), 2);
    expect(over.status).toBe(429);
    expect(over.data.error).toMatch(/already have 2 open offers/);
    // An offer listed before offers lost their end date still expires on its date.
    const stored = (await ctx.storage.getOffer(first.offerTxid))!;
    await ctx.storage.saveOffer({ ...stored, document: { ...stored.document, expiresAt: ctx.now() + 60 } });
    ctx.advance(61);
    expect((await ctx.publish(a, ctx.buyOffer({ min: '100003' }), 2)).status).toBe(201);
    // A closed one frees its place too.
    await ctx.storage.saveOffer({ ...(await ctx.storage.getOffer(second.offerTxid))!, status: 'Closed' });
    expect((await ctx.publish(a, ctx.buyOffer({ min: '100004' }), 3)).status).toBe(201);
  });

  it('refuses an end date, a sell offer, and a marker that is not the buyer\'s', async () => {
    const ctx = await setup();
    const a = await ctx.register(buyer);
    const dated = await ctx.publish(a, ctx.buyOffer({ expiresAt: ctx.now() + 86_400 }));
    expect(dated.status).toBe(400);
    expect(dated.data.error).toMatch(/leave out expiresAt/);
    expect((await ctx.publish(a, ctx.buyOffer())).status).toBe(201);

    const sell = await ctx.publish(a, ctx.buyOffer({ side: 'sell' }), 1);
    expect(sell.status).toBe(400);
    expect(sell.data.error).toMatch(/only pays for buy offers/);

    // An identity nobody signed in as has no session token.
    const unknown = await ctx.publish('f'.repeat(64), ctx.buyOffer(), 1);
    expect(unknown.status).toBe(401);
    // Nothing was spent on the refused ones: one publication so far.
    expect((await ctx.req('GET', '/api/offers/sponsored')).data.usedToday).toBe(1);
  });

  it('pays only for offers it can serve: its arbiter, its oracle and a pair the oracle signs', async () => {
    const ctx = await setup();
    const a = await ctx.register(buyer);
    const other = seller.defiPkHex(9); // a valid key that is not Campfire's
    const foreignArbiter = await ctx.publish(a, ctx.buyOffer({ arbiter: other }));
    expect(foreignArbiter.data.error).toMatch(/Campfire arbiter/);
    const foreignOracle = await ctx.publish(a, ctx.buyOffer({ oracle: other }));
    expect(foreignOracle.data.error).toMatch(/Campfire price oracle/);
    const wrongPair = await ctx.publish(a, ctx.buyOffer({ price: { type: 'floating', pair: 'BCH/USD', marginBps: 0 } }));
    expect(wrongPair.data.error).toMatch(/pair BCH\/ARS/);
    const unsigned = await ctx.publish(a, ctx.buyOffer({ fiat: 'GBP', price: { type: 'floating', pair: 'BCH/GBP', marginBps: 0 } }));
    expect(unsigned.status).toBe(400);
    expect((await ctx.req('GET', '/api/offers/sponsored')).data.usedToday).toBe(0);
  });

  it('says so when the service has no money to pay with, and when it is not enabled at all', async () => {
    const poor = await setup({ sponsorSats: 1_000n });
    const a = await poor.register(buyer);
    const res = await poor.publish(a, poor.buyOffer());
    expect(res.status).toBe(429);
    expect(res.data.error).toMatch(/cannot pay for new offers/);

    const off = await setup({ withSponsor: false });
    const b = await off.register(buyer);
    expect((await off.publish(b, off.buyOffer())).status).toBe(404);
    expect((await off.req('GET', '/api/offers/sponsored')).data).toEqual({ enabled: false });
  });
});

describe('Offers the service pays for, checked before the wallet is touched', () => {
  it('refuses oversized, padded or malformed offers without taking the wallet lock', async () => {
    let locks = 0;
    const ctx = await setup({
      withLock: (_name, fn) => {
        locks += 1;
        return fn();
      },
    });
    const a = await ctx.register(buyer);
    const refused = [
      ctx.buyOffer({ terms: 'x'.repeat(5_000) }),
      ctx.buyOffer({ terms: 'x'.repeat(501) }),
      { ...ctx.buyOffer(), padding: 'x' } as OfferDocument,
      ctx.buyOffer({ price: { type: 'floating', pair: 'BCH/ARS', marginBps: 50, padding: 'x' } as never }),
      ctx.buyOffer({ paymentMethods: ['a', 'b', 'c', 'd', 'e', 'f'] }),
      ctx.buyOffer({ paymentMethods: ['x'.repeat(31)] }),
      ctx.buyOffer({ paymentMethods: [' Simulated '] }),
      ctx.buyOffer({ arbiter: seller.defiPkHex(9) }),
    ];
    for (const doc of refused) {
      expect((await ctx.publish(a, doc)).status).toBe(400);
    }
    // A price type named after a property every object inherits gets the plain validation message.
    const odd = await ctx.publish(a, ctx.buyOffer({ price: { type: 'toString' } as never }));
    expect(odd.data.error).toMatch(/price.type must be/);
    expect(locks).toBe(0);
    expect((await ctx.publish(a, ctx.buyOffer({ terms: 'Bank transfer only.' }))).status).toBe(201);
    expect(locks).toBe(1);
  });

  it('refuses an NFT marker that would not go to the buyer identity address, without taking the lock', async () => {
    let locks = 0;
    const ctx = await setup({
      offerCategory: 'ab'.repeat(32),
      withLock: (_name, fn) => {
        locks += 1;
        return fn();
      },
    });
    const a = await ctx.register(buyer);
    const res = await ctx.publish(a, ctx.buyOffer(), 1);
    expect(res.status).toBe(400);
    expect(res.data.error).toMatch(/identity address/);
    expect(locks).toBe(0);
  });

  it('lists offers without their exact JSON, which stays one request away', async () => {
    const ctx = await setup();
    const a = await ctx.register(buyer);
    const published = (await ctx.publish(a, ctx.buyOffer())).data.offer;
    const listed = (await ctx.req('GET', '/api/offers')).data.offers;
    expect(listed).toHaveLength(1);
    expect(listed[0]).not.toHaveProperty('offerJson');
    expect(listed[0].document.side).toBe('buy');
    const api = await ctx.req('GET', `/api/offers/doc/${published.contentHash}`);
    expect(api.status).toBe(200);
  });

  it('refuses a request body over the size limit before reading it as JSON', async () => {
    const ctx = await setup();
    const res = await ctx.req('POST', '/api/identities/challenge', { defiXpub: 'x'.repeat(MAX_REQUEST_BODY_BYTES) });
    expect(res.status).toBe(413);
  });

  it('reads its balance without deriving its private key', async () => {
    const ctx = await setup();
    const original = sponsorWallet.receivePrivateKey;
    let derived = 0;
    sponsorWallet.receivePrivateKey = (i) => {
      derived += 1;
      return original(i);
    };
    try {
      expect((await ctx.sponsor!.balance()).sats).toBe(500_000n);
      expect(derived).toBe(0);
    } finally {
      sponsorWallet.receivePrivateKey = original;
    }
  });
});

describe('Sending from the publication wallet', () => {
  const admin = { authorization: `Bearer ${ADMIN_TOKEN}` };
  const own = sponsorWallet.receiveAddress(0);
  const destination = sponsorWallet.receiveAddress(5);
  const total = (utxos: { satoshis: bigint }[]) => utxos.reduce((sum, u) => sum + u.satoshis, 0n);

  it('needs the admin token', async () => {
    const ctx = await setup();
    for (const headers of [undefined, { authorization: 'Bearer wrong' }]) {
      const res = await ctx.req('POST', '/api/admin/wallet/send', { to: destination, asset: 'BCH', amount: '10000' }, headers);
      expect(res.status).toBe(403);
    }
    expect(total(await ctx.provider.getUtxos(own))).toBe(500_000n);
  });

  it('pays the exact amount and keeps the change', async () => {
    const ctx = await setup();
    const res = await ctx.req('POST', '/api/admin/wallet/send', { to: destination.replace('bitcoincash:', ''), asset: 'BCH', amount: '120000' }, admin);
    expect(res.status).toBe(200);
    expect(res.data).toMatchObject({ to: destination, asset: 'BCH', amount: '120000' });
    const fee = BigInt(res.data.feeSats);
    expect(fee).toBeGreaterThan(200n);
    expect(fee).toBeLessThan(260n);
    expect(total(await ctx.provider.getUtxos(destination))).toBe(120_000n);
    expect(total(await ctx.provider.getUtxos(own))).toBe(380_000n - fee);
  });

  it('adds coins until they cover the amount and the fee', async () => {
    const ctx = await setup();
    ctx.provider.addUtxo(own, randomUtxo({ satoshis: 20_000n }));
    // The first coin covers the amount but not the fee.
    const res = await ctx.req('POST', '/api/admin/wallet/send', { to: destination, asset: 'BCH', amount: '500000' }, admin);
    expect(res.status).toBe(200);
    expect(total(await ctx.provider.getUtxos(own))).toBe(20_000n - BigInt(res.data.feeSats));
  });

  it('empties the wallet but never spends a coin that carries tokens', async () => {
    const ctx = await setup();
    ctx.provider.addUtxo(own, randomUtxo({ satoshis: 30_000n }));
    ctx.provider.addUtxo(own, randomUtxo({ satoshis: 1_000n, token: { category: PUSD_CATEGORY, amount: 250n } }));
    const accounts = await ctx.req('GET', '/api/admin/accounts', undefined, admin);
    expect(accounts.data.sponsor).toMatchObject({ bchSats: '531000', spendableSats: '530000', pusdUnits: '250' });

    const res = await ctx.req('POST', '/api/admin/wallet/send', { to: destination, asset: 'BCH', amount: 'all' }, admin);
    expect(res.status).toBe(200);
    expect(BigInt(res.data.amount) + BigInt(res.data.feeSats)).toBe(530_000n);
    const left = await ctx.provider.getUtxos(own);
    expect(left).toHaveLength(1);
    expect(left[0]!.token?.amount).toBe(250n);
  });

  it('pays a contract address, whose dust limit is higher', async () => {
    const ctx = await setup();
    const encoded = encodeCashAddress({ prefix: 'bitcoincash', type: 'p2sh', payload: new Uint8Array(32).fill(7) });
    if (typeof encoded === 'string') throw new Error(encoded);
    const res = await ctx.req('POST', '/api/admin/wallet/send', { to: encoded.address, asset: 'BCH', amount: '10000' }, admin);
    expect(res.data).toMatchObject({ to: encoded.address, asset: 'BCH', amount: '10000' });
  });

  it('refuses bad addresses and amounts without touching the coins', async () => {
    const ctx = await setup();
    const cases: [unknown, unknown, RegExp][] = [
      [destination.slice(0, -1) + (destination.endsWith('q') ? 'p' : 'q'), '10000', /not a valid/],
      [pkhToCashAddress(sponsorWallet.receivePkhHex(5), { prefix: 'bchtest' }), '10000', /mainnet/],
      [own, '10000', /own address/],
      [undefined, '10000', /must be/],
      [destination, '545', /too small/],
      [destination, '-5', /whole number/],
      [destination, 10_000, /whole number/],
      [destination, '499900', /not hold enough/],
      [destination, '600000', /not hold enough/],
    ];
    for (const [to, amount, error] of cases) {
      const res = await ctx.req('POST', '/api/admin/wallet/send', { to, asset: 'BCH', amount }, admin);
      expect(res.status).toBe(400);
      expect(res.data.error).toMatch(error);
    }
    expect(total(await ctx.provider.getUtxos(own))).toBe(500_000n);
  });

  it('sends two simultaneous payments from different coins, one after the other', async () => {
    const ctx = await setup();
    const pay = () => ctx.req('POST', '/api/admin/wallet/send', { to: destination, asset: 'BCH', amount: '100000' }, admin);
    const results = await Promise.all([pay(), pay()]);
    expect(results.map((r) => r.status)).toEqual([200, 200]);
    expect(total(await ctx.provider.getUtxos(destination))).toBe(200_000n);
  });

  it('reports a payment as sent even if the wallet cannot be read afterwards', async () => {
    const ctx = await setup();
    const getUtxos = ctx.provider.getUtxos.bind(ctx.provider);
    const sendRaw = ctx.provider.sendRawTransaction.bind(ctx.provider);
    ctx.provider.sendRawTransaction = async (hex) => {
      const txid = await sendRaw(hex);
      ctx.provider.getUtxos = async () => {
        throw new Error('Electrum is down');
      };
      return txid;
    };
    const res = await ctx.req('POST', '/api/admin/wallet/send', { to: destination, asset: 'BCH', amount: '100000' }, admin);
    expect(res.status).toBe(200);
    ctx.provider.getUtxos = getUtxos;
    expect(total(await getUtxos(destination))).toBe(100_000n);
  });

  describe('of tokens', () => {
    const tokenDestination = sponsorWallet.receiveAddress(5, true);
    const other = 'cd'.repeat(32);
    const pusd = (amount: bigint, satoshis = 657n) => randomUtxo({ satoshis, token: { category: PUSD_CATEGORY, amount } });
    const units = (utxos: { token?: { category: string; amount: bigint } }[], category = PUSD_CATEGORY) =>
      utxos.reduce((sum, u) => sum + (u.token?.category === category ? u.token.amount : 0n), 0n);
    const send = (ctx: Awaited<ReturnType<typeof setup>>, body: Record<string, unknown>) =>
      ctx.req('POST', '/api/admin/wallet/send', { to: tokenDestination, asset: PUSD_CATEGORY, ...body }, admin);

    it('sends all of one token and leaves the other tokens and NFTs', async () => {
      const ctx = await setup();
      ctx.provider.addUtxo(own, pusd(300n));
      ctx.provider.addUtxo(own, pusd(64n));
      ctx.provider.addUtxo(own, randomUtxo({ satoshis: 1_000n, token: { category: other, amount: 9n } }));
      ctx.provider.addUtxo(own, randomUtxo({ satoshis: 1_000n, token: { category: PUSD_CATEGORY, amount: 5n, nft: { capability: 'none', commitment: '01' } } }));
      const res = await send(ctx, { amount: 'all' });
      expect(res.data).toMatchObject({ to: tokenDestination, asset: PUSD_CATEGORY, amount: '364' });
      const received = await ctx.provider.getUtxos(tokenDestination);
      expect(units(received)).toBe(364n);
      expect(total(received)).toBe(1_000n);
      const left = await ctx.provider.getUtxos(own);
      expect(units(left)).toBe(5n);
      expect(units(left, other)).toBe(9n);
      expect(total(left)).toBe(500_000n + 2n * 657n + 2_000n - 1_000n - BigInt(res.data.feeSats));
      expect(BigInt(res.data.feeSats)).toBeLessThan(700n);
    });

    it('sends part of a token and keeps the rest', async () => {
      const ctx = await setup();
      ctx.provider.addUtxo(own, pusd(364n));
      const res = await send(ctx, { amount: '100' });
      expect(res.status).toBe(200);
      expect(units(await ctx.provider.getUtxos(tokenDestination))).toBe(100n);
      expect(units(await ctx.provider.getUtxos(own))).toBe(264n);
    });

    it('refuses an address without token support, amounts it does not hold and unknown assets', async () => {
      const ctx = await setup();
      ctx.provider.addUtxo(own, pusd(364n));
      const cases: [Record<string, unknown>, RegExp][] = [
        [{ to: destination, amount: '100' }, /does not accept tokens/],
        [{ amount: '365' }, /not hold enough of this token/],
        [{ asset: other, amount: 'all' }, /not hold enough of this token/],
        [{ asset: 'PUSD', amount: '1' }, /asset must be/],
        [{ asset: undefined, amount: '1' }, /asset must be/],
        [{ amount: '0' }, /whole number/],
      ];
      for (const [body, error] of cases) {
        const res = await send(ctx, body);
        expect(res.status).toBe(400);
        expect(res.data.error).toMatch(error);
      }
      expect(units(await ctx.provider.getUtxos(own))).toBe(364n);
    });

    it('says it needs BCH when it cannot pay the fee', async () => {
      const ctx = await setup({ sponsorSats: 600n });
      ctx.provider.addUtxo(own, pusd(364n));
      const res = await send(ctx, { amount: 'all' });
      expect(res.status).toBe(400);
      expect(res.data.error).toMatch(/more BCH/);
    });
  });

  it('is unavailable without a configured wallet', async () => {
    const off = await setup({ withSponsor: false });
    expect((await off.req('POST', '/api/admin/wallet/send', { to: destination, asset: 'BCH', amount: '10000' }, admin)).status).toBe(503);
  });
});

describe('Chat on a buy offer', () => {
  it('opens once both session keys are in the terms, and takes only messages signed by the sender', async () => {
    const ctx = await setup();
    const buyerId = await ctx.register(buyer);
    const sellerId = await ctx.register(seller);
    const offer = (await ctx.publish(buyerId, ctx.buyOffer())).data.offer;
    const { taken, accepted, sellerSession } = await takeAndAccept(ctx, offer.offerTxid, buyerId, sellerId);
    expect(accepted.data.trade.status).toBe('Accepted');

    const badSignature = await ctx.req('POST', `/api/trades/${taken.data.trade.id}/chat`, { senderIdentity: sellerId, ciphertext: 'aa:bb', signature: '00'.repeat(64) });
    expect(badSignature.status).toBe(400);
    const tradeId = accepted.data.trade.tradeId!;
    const ok = await ctx.req('POST', `/api/trades/${taken.data.trade.id}/chat`, {
      senderIdentity: sellerId,
      ciphertext: 'aa:bb',
      signature: signChatMessage(sellerSession.privateKey, tradeId, 'aa:bb'),
    });
    expect(ok.status).toBe(201);
    expect(ok.data.message.senderRole).toBe('seller');
  });

  it('is closed while the request waits for the buyer', async () => {
    const ctx = await setup();
    const buyerId = await ctx.register(buyer);
    const sellerId = await ctx.register(seller);
    const offer = (await ctx.publish(buyerId, ctx.buyOffer())).data.offer;
    const trade = (await ctx.req<{ trade: StoredTrade }>('POST', '/api/trades', { offerTxid: offer.offerTxid, amount: '200000', sellerIdentity: sellerId, ...sellerKeys(0) })).data.trade;
    const res = await ctx.req('POST', `/api/trades/${trade.id}/chat`, { senderIdentity: sellerId, ciphertext: 'aa:bb', signature: '00'.repeat(64) });
    expect(res.status).toBe(400);
    expect(res.data.error).toMatch(/opens once the trade is accepted/);
  });
});

describe('Refund time chosen by the party who accepts', () => {
  it('must fall between 7 and 30 days after acceptance', async () => {
    const ctx = await setup();
    const buyerId = await ctx.register(buyer);
    const sellerId = await ctx.register(seller);
    const offer = (await ctx.publish(buyerId, ctx.buyOffer())).data.offer;
    const trade = (await ctx.req<{ trade: StoredTrade }>('POST', '/api/trades', { offerTxid: offer.offerTxid, amount: '200000', sellerIdentity: sellerId, ...sellerKeys(0) })).data.trade;
    for (const refundTime of [ctx.now() + 3600, ctx.now() + 31 * 86_400]) {
      const res = await ctx.req('POST', `/api/trades/${trade.id}/accept`, { buyerIdentity: buyerId, ...buyerKeys(buyer, 0), refundTime });
      expect(res.status).toBe(400);
      expect(res.data.error).toMatch(/between 7 and 30 days/);
    }
    const ok = await ctx.req<{ trade: StoredTrade }>('POST', `/api/trades/${trade.id}/accept`, { buyerIdentity: buyerId, ...buyerKeys(buyer, 0), refundTime: ctx.now() + 10 * 86_400 });
    expect(ok.data.trade.terms?.refundTime).toBe(ctx.now() + 10 * 86_400);
  });
});

describe('What is left of the retired demo seller', () => {
  it('refuses to pay for an offer that names its made-up payment method', async () => {
    const ctx = await setup();
    const buyerId = await ctx.register(buyer);
    const before = await ctx.provider.getUtxos(sponsorWallet.receiveAddress(0));
    const res = await ctx.publish(buyerId, ctx.buyOffer({ paymentMethods: ['simulated', 'bank-transfer'] }));
    expect(res.status).toBe(400);
    expect(res.data.error).toMatch(/not a payment method/);
    expect(await ctx.provider.getUtxos(sponsorWallet.receiveAddress(0))).toEqual(before);
  });

  it('shows its old offers as closed, so nobody can take them', async () => {
    const ctx = await setup();
    const buyerId = await ctx.register(buyer);
    const sellerId = await ctx.register(seller);
    const { offer } = (await ctx.publish(buyerId, ctx.buyOffer())).data;
    const stored = (await ctx.storage.getOffer(offer.offerTxid))!;
    await ctx.storage.saveOffer({ ...stored, isDemo: true });
    expect((await ctx.req<{ offer: StoredOffer }>('GET', `/api/offers/${offer.offerTxid}`)).data.offer.status).toBe('Closed');
    const taken = await ctx.req<{ error: string }>('POST', '/api/trades', { offerTxid: offer.offerTxid, amount: '200000', sellerIdentity: sellerId, ...sellerKeys(0) });
    expect(taken.status).toBe(400);
    expect(taken.data.error).toMatch(/not open/);
  });

  it('leaves its old trades out of every list, total and reputation, but a link still opens them', async () => {
    const ctx = await setup();
    const buyerId = await ctx.register(buyer);
    const sellerId = await ctx.register(seller);
    const { offer } = (await ctx.publish(buyerId, ctx.buyOffer())).data;
    const { taken } = await takeAndAccept(ctx, offer.offerTxid, buyerId, sellerId);
    const stored = (await ctx.storage.getTrade(taken.data.trade.id))!;
    await ctx.storage.saveTrade({ ...stored, status: 'Released', isDemo: true });

    expect((await ctx.req<{ trades: StoredTrade[] }>('GET', `/api/trades?identity=${buyerId}`)).data.trades).toEqual([]);
    const page = (await ctx.req<{ trades: unknown[]; stats: { completed: number } }>('GET', '/api/trades')).data;
    expect(page.trades).toEqual([]);
    expect(page.stats.completed).toBe(0);
    const rep = (await ctx.req<{ completedAsSeller: number }>('GET', `/api/identities/${sellerId}/reputation`)).data;
    expect(rep.completedAsSeller).toBe(0);
    expect((await ctx.req('GET', `/api/trades/${stored.id}`)).status).toBe(200);
  });
});

// Offers have no end date: an open offer stops being listed while its publisher stays away (protocol section 2.1).
describe('dormant offers', () => {
  it('hides an offer whose publisher has not been around for 30 days, and shows it again when they come back', async () => {
    const ctx = await setup();
    const buyerId = await ctx.register(buyer);
    const offer = (await ctx.publish(buyerId, ctx.buyOffer())).data.offer;
    const listed = async () => (await ctx.req<{ offers: StoredOffer[] }>('GET', '/api/offers?onlyOpen=true')).data.offers.map((o) => o.offerTxid);
    const status = async () => (await ctx.req<{ offer: { status: string } }>('GET', `/api/offers/${offer.offerTxid}`)).data.offer.status;
    expect(await listed()).toEqual([offer.offerTxid]);

    ctx.advance(DORMANT_AFTER_SEC - 1);
    expect(await listed()).toEqual([offer.offerTxid]);
    ctx.advance(1);
    expect(await listed()).toEqual([]);
    expect(await status()).toBe('Dormant');

    // Nobody can take it meanwhile: its publisher would not be there to answer.
    const sellerId = await ctx.register(seller);
    const taken = await ctx.req<{ error: string }>('POST', '/api/trades', { offerTxid: offer.offerTxid, amount: '200000', sellerIdentity: sellerId, ...sellerKeys(0) });
    expect(taken.status).toBe(400);
    expect(taken.data.error).toMatch(/has not been to Campfire for 30 days/);

    // The publisher connects their wallet again: the same offer is open, with nothing to sign or pay.
    await ctx.register(buyer);
    expect(await listed()).toEqual([offer.offerTxid]);
    expect(await status()).toBe('Published');
  });
});
