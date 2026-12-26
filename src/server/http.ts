// Framework-agnostic HTTP JSON handler (Web Request -> Response) used by Vercel API routes, Vite dev middleware and tests.

import { timingSafeEqual } from 'node:crypto';
import {
  BCH_DECIMALS,
  FEE_DUST_LIMIT_SATS,
  MAX_FEE_BPS,
  PUSD_CATEGORY,
  PUSD_DECIMALS,
  type FeeRates,
  type VerdictHex,
} from '../protocol/index.js';
import { readServiceAccounts } from './accounts.js';
import type { OracleService } from './oracle.js';
import type { SponsorWallet } from './sponsor.js';
import { SignInRequiredError, SponsorshipLimitError, type CampfireService, type SignInProof } from './service.js';
import type { StoredTrade } from './storage.js';
import { PUBLIC_PAGE_MAX, publicTradePage, publicTradeView, tradeStats, withoutSecrets } from './tradeViews.js';

// Header that carries the session token from sign-in (protocol section 1).
export const SESSION_HEADER = 'x-campfire-session';

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

// The largest body a request needs: a chat receipt image is about 400 KB of ciphertext, and a standard transaction
// of 100 KB is 200 KB in hex. Anything longer is refused before it is parsed.
export const MAX_REQUEST_BODY_BYTES = 1_000_000;

async function readJson<T = Record<string, unknown>>(req: Request): Promise<T> {
  const declared = Number(req.headers.get('content-length') ?? 0);
  if (declared > MAX_REQUEST_BODY_BYTES) {
    throw new HttpError(413, `Request bodies can be at most ${MAX_REQUEST_BODY_BYTES} bytes`);
  }
  const text = await req.text();
  if (Buffer.byteLength(text) > MAX_REQUEST_BODY_BYTES) {
    throw new HttpError(413, `Request bodies can be at most ${MAX_REQUEST_BODY_BYTES} bytes`);
  }
  if (!text) return {} as T;
  return JSON.parse(text) as T;
}

export function createApiHandler(deps: {
  service: CampfireService;
  oracle: OracleService;
  // The wallet that pays for publishing buy offers; the sponsored routes are disabled without it.
  sponsor?: SponsorWallet;
  // Bearer token for arbiter and administration routes; those routes are disabled without it.
  adminToken?: string;
  // The VAPID public key browsers subscribe with; push notifications are off without it.
  pushPublicKey?: string;
}) {
  const { service, oracle, sponsor, adminToken, pushPublicKey } = deps;

  const isAdmin = (req: Request): boolean => {
    if (!adminToken) return false;
    const header = req.headers.get('authorization') ?? '';
    const expected = Buffer.from(`Bearer ${adminToken}`);
    const given = Buffer.from(header);
    return given.length === expected.length && timingSafeEqual(given, expected);
  };

  const requireAdmin = (req: Request): void => {
    if (!isAdmin(req)) {
      throw new HttpError(403, 'Arbiter and administration routes require the admin token');
    }
  };

  // A wrong admin token is an error, not a visitor: the arbiter console would otherwise wait for a record that
  // never comes.
  const refuseWrongToken = (req: Request): void => {
    if (req.headers.has('authorization') && !isAdmin(req)) {
      throw new HttpError(403, 'The admin token is not valid');
    }
  };

  return async function handleRequest(req: Request): Promise<Response> {
    const url = new URL(req.url, 'http://localhost');
    const path = url.pathname.replace(/\/+$/, '') || '/';
    const method = req.method.toUpperCase();
    // Who the session token belongs to. Looked up once, before any route: the checks below stay synchronous, so none
    // can be skipped by a forgotten `await`.
    let signedIn: string | null = null;

    // Whether the signed-in identity is the buyer or the seller of the trade.
    const isParty = (trade: StoredTrade): boolean =>
      signedIn !== null && (signedIn === trade.buyerIdentity || signedIn === trade.sellerIdentity);

    // Every trade an HTTP answer carries goes through here: the whole record without secrets for those who may read it
    // (the two parties and the admin; protocol section 6, "Who reads a trade"), or the public view.
    const tradeView = (trade: StoredTrade) => (isAdmin(req) || isParty(trade) ? withoutSecrets(trade) : publicTradeView(trade));

    // A request that acts for an identity must carry that identity's session token, issued at sign-in.
    const requireSession = (identity: string | undefined): void => {
      if (!signedIn) {
        throw new HttpError(401, 'Your sign-in is missing or expired. Connect your wallet again.');
      }
      if (signedIn !== identity) {
        throw new HttpError(403, 'This request acts for another identity than the one signed in');
      }
    };

    try {
      signedIn = await service.sessionIdentity(req.headers.get(SESSION_HEADER));

      // GET /api/config
      if (method === 'GET' && path === '/api/config') {
        return jsonResponse({
          arbiterPk: service.arbiterPublicKeyHex,
          oraclePk: service.oraclePublicKeyHex,
          pusdCategory: PUSD_CATEGORY,
          offerCategory: service.offerCategory,
          bchDecimals: BCH_DECIMALS,
          pusdDecimals: PUSD_DECIMALS,
          ...(pushPublicKey ? { pushPublicKey } : {}),
        });
      }

      // POST /api/push/subscriptions: this browser receives push notifications for the signed-in identity.
      // DELETE: it stops. The subscription comes from PushManager.subscribe() in the browser.
      if (path === '/api/push/subscriptions' && (method === 'POST' || method === 'DELETE')) {
        if (!pushPublicKey) throw new HttpError(404, 'Push notifications are not enabled on this server');
        const body = await readJson<{
          identity?: string;
          endpoint?: string;
          keys?: { p256dh?: string; auth?: string };
          lang?: string;
        }>(req);
        const identity = body.identity ?? '';
        requireSession(identity);
        if (typeof body.endpoint !== 'string') throw new HttpError(400, 'endpoint is required');
        if (method === 'DELETE') {
          await service.deletePushSubscription({ identity, endpoint: body.endpoint });
          return jsonResponse({ ok: true });
        }
        await service.savePushSubscription({
          identity,
          endpoint: body.endpoint,
          p256dh: String(body.keys?.p256dh ?? ''),
          auth: String(body.keys?.auth ?? ''),
          lang: body.lang,
        });
        return jsonResponse({ ok: true }, 201);
      }

      // GET /api/fees: the fee rates new trades use (protocol section 5.1).
      if (method === 'GET' && path === '/api/fees') {
        return jsonResponse({ ...(await service.getFeeRates()), maxBps: MAX_FEE_BPS, dustLimitSats: Number(FEE_DUST_LIMIT_SATS) });
      }

      // POST /api/admin/fees (admin): changes the rates. Trades already requested keep their fees.
      if (method === 'POST' && path === '/api/admin/fees') {
        requireAdmin(req);
        const body = await readJson<FeeRates>(req);
        const rates = await service.setFeeRates(body);
        return jsonResponse({ ...rates, maxBps: MAX_FEE_BPS, dustLimitSats: Number(FEE_DUST_LIMIT_SATS) });
      }

      // GET /api/admin/accounts (admin): addresses and balances of the bot and of the arbiter and oracle fee
      // addresses. The addresses are public, but each read is a mainnet lookup, so only the admin triggers it.
      if (method === 'GET' && path === '/api/admin/accounts') {
        requireAdmin(req);
        return jsonResponse(await readServiceAccounts({ service, oracle, sponsor }));
      }

      // POST /api/admin/wallet/send (admin): sends BCH or a fungible token from the publication wallet to any mainnet address.
      if (method === 'POST' && path === '/api/admin/wallet/send') {
        requireAdmin(req);
        if (!sponsor) {
          throw new HttpError(503, 'The publication wallet is not configured on this deployment');
        }
        const body = await readJson<{ to: string; asset: string; amount: string }>(req);
        return jsonResponse(await sponsor.send({ to: body.to, asset: body.asset, amount: body.amount }));
      }

      // POST /api/identities/challenge: a sign-in challenge for the wallet to sign with defi/0 (protocol section 1).
      if (method === 'POST' && path === '/api/identities/challenge') {
        const body = await readJson<{ defiXpub: string; receiveXpub: string }>(req);
        return jsonResponse({ challenge: await service.createSignInChallenge({ defiXpub: body.defiXpub, receiveXpub: body.receiveXpub }) });
      }

      // POST /api/identities: new keys need `proof`, a signed challenge; without it the answer is 401.
      if (method === 'POST' && path === '/api/identities') {
        const body = await readJson<{
          defiXpub: string;
          receiveXpub: string;
          proof?: SignInProof;
        }>(req);
        const { record, sessionToken } = await service.registerIdentity({
          defiXpub: body.defiXpub,
          receiveXpub: body.receiveXpub,
          proof: body.proof,
          sessionToken: req.headers.get(SESSION_HEADER),
        });
        const reputation = await service.getReputation(record.identity);
        return jsonResponse({ identity: record.identity, record, reputation, session: sessionToken }, 201);
      }

      // DELETE /api/identities/sessions: signs the identity out everywhere, this browser included.
      if (method === 'DELETE' && path === '/api/identities/sessions') {
        const { identity = '' } = await readJson<{ identity?: string }>(req);
        requireSession(identity);
        await service.closeSessions(identity);
        return jsonResponse({ ok: true });
      }

      // GET /api/identities/:identity/reputation
      const repMatch = path.match(/^\/api\/identities\/([0-9a-f]{64})\/reputation$/i);
      if (method === 'GET' && repMatch) {
        const reputation = await service.getReputation(repMatch[1].toLowerCase());
        return jsonResponse(reputation);
      }

      // GET /api/oracle/quote?pair=BCH/ARS
      if (method === 'GET' && path === '/api/oracle/quote') {
        const pair = url.searchParams.get('pair');
        if (!pair) {
          return jsonResponse({ error: 'Missing query parameter "pair"' }, 400);
        }
        const quote = await oracle.createQuote(pair);
        return jsonResponse({ quote, oraclePk: service.oraclePublicKeyHex });
      }

      // GET /api/offers/doc/:contentHash (serves raw JSON document by its SHA-256 digest)
      const docMatch = path.match(/^\/api\/offers\/doc\/([0-9a-f]{64})$/i);
      if (method === 'GET' && docMatch) {
        const rawJson = await service.getOfferDocumentByHash(docMatch[1]);
        if (!rawJson) {
          return jsonResponse({ error: 'Offer document not found' }, 404);
        }
        return new Response(rawJson, {
          status: 200,
          headers: { 'content-type': 'application/json; charset=utf-8' },
        });
      }

      // GET /api/offers & POST /api/offers
      if (path === '/api/offers') {
        if (method === 'GET') {
          const onlyOpen = url.searchParams.get('onlyOpen') === 'true';
          const offers = await service.listOffers({ onlyOpen });
          // The listing leaves out each offer's exact JSON: `document` already holds it parsed, and the exact bytes
          // are at GET /api/offers/doc/:contentHash for whoever checks the hash.
          return jsonResponse({ offers: offers.map(({ offerJson: _exact, ...offer }) => offer) });
        }
        if (method === 'POST') {
          const body = await readJson<{
            sellerIdentity: string;
            offerJson: string;
            offerTxHex: string;
            markerReceiveIndex: number;
          }>(req);
          requireSession(body.sellerIdentity);
          // Fields are copied one by one, and the service always broadcasts the offer itself.
          const offer = await service.publishOffer({
            sellerIdentity: body.sellerIdentity,
            offerJson: body.offerJson,
            offerTxHex: body.offerTxHex,
            markerReceiveIndex: body.markerReceiveIndex,
          });
          return jsonResponse({ offer }, 201);
        }
      }

      // GET /api/offers/sponsored?identity=: how much of the paid-publication allowance is left.
      if (method === 'GET' && path === '/api/offers/sponsored') {
        if (!sponsor) {
          return jsonResponse({ enabled: false });
        }
        const identity = url.searchParams.get('identity') ?? undefined;
        return jsonResponse({ enabled: true, ...(await service.sponsorshipStatus(identity)) });
      }

      // POST /api/offers/sponsored: Campfire builds, pays for and publishes a buy offer for the buyer. No signature.
      if (method === 'POST' && path === '/api/offers/sponsored') {
        if (!sponsor) {
          throw new HttpError(404, 'Paid publication of buy offers is not enabled');
        }
        const body = await readJson<{ buyerIdentity: string; offerJson: string; markerReceiveIndex: number }>(req);
        requireSession(body.buyerIdentity);
        const result = await sponsor.publishSponsored({
          buyerIdentity: body.buyerIdentity,
          offerJson: body.offerJson,
          markerReceiveIndex: body.markerReceiveIndex,
        });
        return jsonResponse(result, 201);
      }

      // GET /api/offers/:offerTxid
      const offerMatch = path.match(/^\/api\/offers\/([0-9a-f]{64})$/i);
      if (method === 'GET' && offerMatch) {
        const offer = await service.getOffer(offerMatch[1].toLowerCase());
        if (!offer) {
          return jsonResponse({ error: 'Offer not found' }, 404);
        }
        return jsonResponse({ offer });
      }

      // POST /api/offers/:offerTxid/close
      const closeOfferMatch = path.match(/^\/api\/offers\/([0-9a-f]{64})\/close$/i);
      if (method === 'POST' && closeOfferMatch) {
        const body = await readJson<{ sellerIdentity: string; closeTxHex?: string }>(req);
        requireSession(body.sellerIdentity);
        const offer = await service.closeOffer({
          offerTxid: closeOfferMatch[1].toLowerCase(),
          sellerIdentity: body.sellerIdentity,
          closeTxHex: body.closeTxHex,
        });
        return jsonResponse({ offer });
      }

      // GET /api/admin/trades?status= (admin): whole records for the arbiter console, such as the open disputes.
      if (method === 'GET' && path === '/api/admin/trades') {
        requireAdmin(req);
        const status = url.searchParams.get('status');
        const trades = (await service.listTrades()).filter((t) => status === null || t.status === status);
        return jsonResponse({ trades: trades.map(withoutSecrets) });
      }

      // GET /api/trades & POST /api/trades
      if (path === '/api/trades') {
        if (method === 'GET') {
          const identity = url.searchParams.get('identity') ?? undefined;
          if (identity !== undefined) {
            // Listing one identity's trades, whole, is for that identity only.
            requireSession(identity);
            const trades = await service.listTrades({ identity });
            return jsonResponse({ trades: trades.map(withoutSecrets) });
          }
          // Everyone else reads the public view, a page at a time, with totals over every trade.
          const limit = url.searchParams.get('limit');
          const cursor = url.searchParams.get('cursor');
          const whole = (v: string | null, max: number) => v === null || (/^\d+$/.test(v) && Number(v) <= max);
          if (!whole(limit, PUBLIC_PAGE_MAX) || !whole(cursor, Number.MAX_SAFE_INTEGER)) {
            throw new HttpError(400, `limit must be a whole number up to ${PUBLIC_PAGE_MAX}, and cursor a whole number`);
          }
          const offerTxid = url.searchParams.get('offerTxid') ?? undefined;
          const all = await service.listTrades({ offerTxid });
          const page = publicTradePage(all, {
            limit: limit === null ? undefined : Number(limit),
            cursor: cursor === null ? undefined : Number(cursor),
          });
          return jsonResponse({ ...page, stats: tradeStats(all) });
        }
        if (method === 'POST') {
          const body = await readJson<{
            offerTxid: string;
            amount: string;
            buyerIdentity: string;
            buyerPk: string;
            buyerDefiIndex: number;
            buyerPayoutPkh: string;
            buyerReceiveIndex: number;
            buyerSessionPk: string;
            sellerIdentity: string;
            sellerPk: string;
            sellerDefiIndex: number;
            sellerPayoutPkh: string;
            sellerReceiveIndex: number;
            sellerSessionPk: string;
          }>(req);
          const offer = await service.getOffer(body.offerTxid);
          let trade: StoredTrade;
          if (offer?.document.side === 'buy') {
            if (!body.sellerIdentity && body.buyerIdentity) {
              throw new HttpError(400, 'This is a buy offer: a seller takes it, not a buyer');
            }
            requireSession(body.sellerIdentity);
            // A seller takes a buy offer. The fields are copied one by one.
            trade = await service.requestBuyOfferTrade({
              offerTxid: body.offerTxid,
              amount: body.amount,
              sellerIdentity: body.sellerIdentity,
              sellerPk: body.sellerPk,
              sellerDefiIndex: body.sellerDefiIndex,
              sellerPayoutPkh: body.sellerPayoutPkh,
              sellerReceiveIndex: body.sellerReceiveIndex,
              sellerSessionPk: body.sellerSessionPk,
            });
          } else {
            requireSession(body.buyerIdentity);
            trade = await service.requestTrade({
              offerTxid: body.offerTxid,
              amount: body.amount,
              buyerIdentity: body.buyerIdentity,
              buyerPk: body.buyerPk,
              buyerDefiIndex: body.buyerDefiIndex,
              buyerPayoutPkh: body.buyerPayoutPkh,
              buyerReceiveIndex: body.buyerReceiveIndex,
              buyerSessionPk: body.buyerSessionPk,
            });
          }
          return jsonResponse({ trade: tradeView(trade) }, 201);
        }
      }

      // GET /api/trades/:id: the whole record for those who may read it, the public view for everyone else.
      // Who is reading comes from the session token, never from a parameter; the old `viewer` and `arbiter`
      // parameters change nothing.
      const tradeMatch = path.match(/^\/api\/trades\/([0-9a-f]+)$/i);
      if (method === 'GET' && tradeMatch) {
        refuseWrongToken(req);
        const trade = await service.getTrade(tradeMatch[1]);
        if (!trade) {
          return jsonResponse({ error: 'Trade not found' }, 404);
        }
        return jsonResponse({ trade: tradeView(trade) });
      }

      // POST /api/trades/:id/:action
      const actionMatch = path.match(
        /^\/api\/trades\/([0-9a-f]+)\/(accept|decline|withdraw|confirm-price|funding|paid|dispute|verdict|settle|chat)$/i,
      );
      if (actionMatch) {
        const id = actionMatch[1];
        const action = actionMatch[2].toLowerCase();

        if (action === 'chat' && method === 'GET') {
          // `?since=<unix seconds>`: only messages created at or after it (what a polling client has not seen yet).
          const sinceParam = url.searchParams.get('since');
          const since = sinceParam === null ? undefined : Number(sinceParam);
          if (since !== undefined && !(Number.isInteger(since) && since >= 0)) {
            throw new HttpError(400, 'since must be a whole number of seconds');
          }
          // `&have=<ids>`: messages the client holds already, so a receipt is not read and sent again on every poll.
          const have = (url.searchParams.get('have') ?? '').split(',').filter(Boolean);
          if (have.length > 50 || !have.every((h) => /^[0-9a-f]{24}$/.test(h))) {
            throw new HttpError(400, 'have must be up to 50 message ids, separated by commas');
          }
          refuseWrongToken(req);
          const asArbiter = url.searchParams.get('arbiter') === 'true';
          const trade = await service.getTrade(id);
          if (!trade) {
            throw new HttpError(404, 'Trade not found');
          }
          // Ciphertext still says who wrote when, and how much: the parties and the arbiter only.
          if (!isAdmin(req) && (asArbiter || !isParty(trade))) {
            if (asArbiter) throw new HttpError(403, 'The decrypted chat is only available to the arbiter');
            throw new HttpError(
              signedIn ? 403 : 401,
              signedIn ? 'The chat is only available to the two parties' : 'Your sign-in is missing or expired. Connect your wallet again.',
            );
          }
          const messages = await service.listChatMessages(trade, since, have);
          let decrypted: unknown;
          let paymentDetails: unknown;
          if (asArbiter) {
            try {
              decrypted = await service.decryptDisputedChatForArbiter(id, since, have);
            } catch {
              decrypted = undefined;
            }
            paymentDetails = await service.paymentDetailsForArbiter(id);
          }
          return jsonResponse({ messages, ...(decrypted ? { decrypted } : {}), ...(paymentDetails ? { paymentDetails } : {}) });
        }

        if (method === 'POST') {
          if (action === 'accept') {
            const existing = await service.getTrade(id);
            if (existing?.side === 'buy') {
              // The buyer who published a buy offer accepts with their own keys.
              const body = await readJson<{
                buyerIdentity: string;
                buyerPk: string;
                buyerDefiIndex: number;
                buyerPayoutPkh: string;
                buyerReceiveIndex: number;
                buyerSessionPk: string;
                refundTime?: number;
                nonce?: string;
              }>(req);
              requireSession(body.buyerIdentity);
              const trade = await service.acceptBuyOfferTrade({ ...body, tradeRecordId: id });
              return jsonResponse({ trade: tradeView(trade) });
            }
            const body = await readJson<{
              sellerIdentity: string;
              sellerPk: string;
              sellerDefiIndex: number;
              sellerPayoutPkh: string;
              sellerReceiveIndex: number;
              sellerSessionPk: string;
              encryptedPaymentDetails: string;
              refundTime?: number;
              nonce?: string;
            }>(req);
            requireSession(body.sellerIdentity);
            const trade = await service.acceptTrade({ ...body, tradeRecordId: id });
            return jsonResponse({ trade: tradeView(trade) });
          }
          if (action === 'decline') {
            // The one who published the offer declines: the seller of a sell offer, the buyer of a buy offer.
            const body = await readJson<{ identity?: string; sellerIdentity?: string; buyerIdentity?: string }>(req);
            const identity = body.identity ?? body.sellerIdentity ?? body.buyerIdentity ?? '';
            requireSession(identity);
            const trade = await service.declineTrade({ tradeRecordId: id, identity });
            return jsonResponse({ trade: tradeView(trade) });
          }
          if (action === 'withdraw') {
            // The one who sent the request takes it back: the buyer of a sell offer, the seller of a buy offer.
            const body = await readJson<{ identity?: string }>(req);
            const identity = body.identity ?? '';
            requireSession(identity);
            const trade = await service.withdrawRequest({ tradeRecordId: id, identity });
            return jsonResponse({ trade: tradeView(trade) });
          }
          if (action === 'confirm-price') {
            // The one who took the offer agrees to a price that moved against them while the request waited.
            const body = await readJson<{ identity?: string }>(req);
            const identity = body.identity ?? '';
            requireSession(identity);
            const trade = await service.confirmPrice({ tradeRecordId: id, identity });
            return jsonResponse({ trade: tradeView(trade) });
          }
          if (action === 'funding') {
            const body = await readJson<{
              fundingTxHex?: string;
              encryptedPaymentDetails?: string;
              paymentDetailsSignature?: string;
            }>(req);
            // Fields are picked one by one, so a field the service must not take from a caller (such as a number of
            // confirmations) cannot slip through.
            const trade = await service.confirmFunding({
              idOrTradeId: id,
              fundingTxHex: body.fundingTxHex,
              encryptedPaymentDetails: body.encryptedPaymentDetails,
              paymentDetailsSignature: body.paymentDetailsSignature,
            });
            return jsonResponse({ trade: tradeView(trade) });
          }
          if (action === 'paid') {
            const body = await readJson<{ buyerIdentity: string }>(req);
            requireSession(body.buyerIdentity);
            const trade = await service.markPaid({
              idOrTradeId: id,
              buyerIdentity: body.buyerIdentity,
            });
            return jsonResponse({ trade: tradeView(trade) });
          }
          if (action === 'dispute') {
            const body = await readJson<{
              callerIdentity: string;
              reason?: string;
              sharedTradeKeyHex?: string;
              paymentDetailsKeyHex?: string;
            }>(req);
            requireSession(body.callerIdentity);
            const trade = await service.openDispute({ ...body, idOrTradeId: id });
            return jsonResponse({ trade: tradeView(trade) });
          }
          if (action === 'verdict') {
            requireAdmin(req);
            const body = await readJson<{
              verdict: VerdictHex;
              reason?: string;
              broadcastOnChain?: boolean;
            }>(req);
            const trade = await service.issueArbiterVerdict({ ...body, idOrTradeId: id });
            return jsonResponse({ trade: tradeView(trade) });
          }
          if (action === 'settle') {
            const body = await readJson<{
              path: 'release' | 'cancel' | 'arbitrate' | 'refund';
              signedTxHex?: string;
            }>(req);
            const trade = await service.settleEscrow({ ...body, idOrTradeId: id });
            return jsonResponse({ trade: tradeView(trade) });
          }
          if (action === 'chat') {
            const body = await readJson<{ senderIdentity: string; ciphertext: string; signature?: string }>(req);
            requireSession(body.senderIdentity);
            const message = await service.postChatMessage({ ...body, idOrTradeId: id });
            return jsonResponse({ message }, 201);
          }
        }
      }

      return jsonResponse({ error: `Route not found: ${method} ${path}` }, 404);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (err instanceof HttpError) {
        return jsonResponse({ error: message }, err.status);
      }
      if (err instanceof SignInRequiredError) {
        return jsonResponse({ error: message }, 401);
      }
      if (err instanceof SponsorshipLimitError) {
        return jsonResponse({ error: message }, 429);
      }
      return jsonResponse({ error: message }, 400);
    }
  };
}
