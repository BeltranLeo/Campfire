// The trade page's model: who is looking, what the title and tags say, the progress steps, and the
// browser's own check of the escrow (docs/protocol.md, section 5). No DOM here; see test/trade.test.ts.

import { binToHex } from '@bitauth/libauth';
import type { NetworkProvider } from 'cashscript';
import { derivePaymentDetailsKey, deriveSharedTradeKey } from '../protocol/crypto.js';
import type { NodeReport } from '../protocol/depositNodes.js';
import { buildCancelRequest, createEscrowContract, matchesEscrowFunding, type WalletContractSpendRequest } from '../protocol/escrow.js';
import { verifyDerivedPayoutPkh, verifyDerivedPubkey } from '../protocol/keys.js';
import { computeFiatAmount, computeTradeId, verifyPriceQuote, type TradeTerms } from '../protocol/trades.js';
import type { OfferDocument, Trade, TradeState } from './api';
import { isFinalState } from './api';
import { text } from './messages';

export type Role = 'buyer' | 'seller' | 'visitor';

export function roleOf(trade: Pick<Trade, 'buyerIdentity' | 'sellerIdentity'>, identity: string | null): Role {
  if (identity && identity === trade.buyerIdentity) return 'buyer';
  if (identity && identity === trade.sellerIdentity) return 'seller';
  return 'visitor';
}

/**
 * Keeps the newer of two copies of a trade. A poll that left before "Mark as paid" can arrive after
 * the answer to it; without this the page would step back from Released to Funded.
 */
export function newerTrade<T extends Pick<Trade, 'id' | 'updatedAt'>>(current: T | undefined, incoming: T): T {
  return current && current.id === incoming.id && current.updatedAt > incoming.updatedAt ? current : incoming;
}

export const isFinal = (trade: Pick<Trade, 'status'>) => isFinalState(trade.status);

/** "Buy 15,000 sats for 0.07 USD", "Bought …" once the buyer has the coins; "Sell …" / "Sold …" for the seller; no verb for visitors. */
/** What the seller locks, in the words of every screen: "the BCH", or "the coins" for a token. */
/**
 * When an open request lapses and how long its window was, for a countdown: an hour, or the 10-minute quote of a
 * request made before the hour. Null for a fixed-price request made before the hour, which had no window.
 */
export function requestWindow(trade: Pick<Trade, 'requestExpiresAt' | 'quoteExpiresAt'>): { deadline: number; windowSec: number } | null {
  if (trade.requestExpiresAt !== undefined) return { deadline: trade.requestExpiresAt, windowSec: 3600 };
  if (trade.quoteExpiresAt !== undefined) return { deadline: trade.quoteExpiresAt, windowSec: 600 };
  return null;
}

/** The request's window ended; the service drops it the next time it is read. `now` is Unix seconds. */
export function requestEnded(trade: Pick<Trade, 'status' | 'requestExpiresAt' | 'quoteExpiresAt'>, now: number): boolean {
  const window = requestWindow(trade);
  return trade.status === 'Requested' && window !== null && now >= window.deadline;
}

/** The one who took the offer: the buyer on a sell offer, the seller on a buy offer. */
export const takerRole = (trade: Pick<Trade, 'side'>): 'buyer' | 'seller' => (trade.side === 'buy' ? 'seller' : 'buyer');

export function lockedCoins(asset: string): string {
  return text().trade.lockedCoins(asset === 'BCH');
}

/** The four named steps above a trade's action card, and which one the person is on. */
export interface Progress {
  labels: readonly string[];
  current: number;
}


/**
 * Where an open trade stands, for the buyer or the seller. For the buyer of a sell offer, Requested and Accepted are
 * one step: waiting for the seller to lock. On a buy offer the buyer confirms the seller's request first. A dispute
 * or an ending has no step (null): the card says what happened instead.
 */
export function actionProgress(status: TradeState, role: 'buyer' | 'seller', side: 'sell' | 'buy' = 'sell'): Progress | null {
  const labels = role === 'buyer' ? text().trade.buyerSteps : text().trade.sellerSteps;
  switch (status) {
    case 'Requested':
      return { labels, current: role === 'buyer' && side === 'sell' ? 1 : 0 };
    case 'Accepted':
      return { labels, current: 1 };
    case 'Funded':
      return { labels, current: 2 };
    case 'Paid':
      return { labels, current: 3 };
    default:
      return null;
  }
}

/**
 * Releasing cannot be undone, so the seller confirms both checks first: the bank app was opened (a screenshot proves
 * nothing) and the exact amount from this buyer is there. The button stays off until both are ticked.
 */
export const RELEASE_CHECKS = ['bankApp', 'exactAmount'] as const;
export type ReleaseCheck = (typeof RELEASE_CHECKS)[number];
export function releaseReady(ticked: ReadonlySet<ReleaseCheck>): boolean {
  return RELEASE_CHECKS.every((check) => ticked.has(check));
}

export function tradeTitle(status: TradeState, role: Role, amount: string, fiat: string): string {
  return text().trade.title(role, status === 'Released' || status === 'ResolvedBuyer', amount, fiat);
}

export interface Step {
  state: 'done' | 'current' | 'todo' | 'failed';
  title: string;
  /** Unix seconds shown as HH:MM. */
  at?: number;
  /** A transaction to link. */
  txid?: string;
  /** The deposit's confirmation count, shown next to its transaction. */
  confirmations?: number;
  offchain?: boolean;
  note?: string;
  /** Whose move a current step is, for its colour: Brasa when it is yours, blue while someone else works, violet for the arbiter. */
  turn?: Turn;
}

export type Turn = 'you' | 'other' | 'arbiter';

/** Who has to act in an open trade, or undefined once it has ended. On a buy offer the buyer accepts the request. */
function actor(status: TradeState, side: 'sell' | 'buy'): 'buyer' | 'seller' | 'arbiter' | undefined {
  switch (status) {
    case 'Requested':
      return side === 'buy' ? 'buyer' : 'seller';
    case 'Accepted':
    case 'Paid':
      return 'seller';
    case 'Funded':
      return 'buyer';
    case 'Disputed':
      return 'arbiter';
    default:
      return undefined;
  }
}

/**
 * The deposit was sent and is still being checked: by several nodes for a small payment, by a block for the others.
 * Until then the seller could spend the same coins another way, so the buyer cannot pay, does not see the payment
 * details, and has no window running.
 */
export const depositPending = (trade: Pick<Trade, 'status' | 'paymentDeadline'>): boolean =>
  trade.status === 'Funded' && trade.paymentDeadline === undefined;

/** The nodes agree within seconds. When they have not after this long, the page tells the buyer to expect a block. */
export const QUICK_CHECK_SEC = 60;

/** A small payment whose deposit is likely to be cleared in seconds, not by a block. */
export const quickCheck = (trade: Pick<Trade, 'waitsForBlock' | 'fundedAt'>, now = Date.now() / 1000): boolean =>
  trade.waitsForBlock === false && now - (trade.fundedAt ?? 0) < QUICK_CHECK_SEC;

export type DepositState =
  /** The chain has not answered. */
  | 'unknown'
  /** Several nodes are being asked. */
  | 'asking'
  /** Only a block will do: the payment is large, or the nodes did not agree. */
  | 'waiting'
  /** Not in a block, but every node asked has it, and the payment is small enough for that. */
  | 'seen'
  | 'confirmed';

/** The buyer pays only for a deposit this browser cleared. */
export const canPayFor = (deposit: DepositState): boolean => deposit === 'seen' || deposit === 'confirmed';

/** What this browser found out about the deposit. */
export function depositState(
  trade: Pick<Trade, 'waitsForBlock' | 'fundedAt'>,
  confirmations: number | undefined,
  nodes: NodeReport | undefined,
  now = Date.now() / 1000,
): DepositState {
  if ((confirmations ?? 0) > 0) return 'confirmed';
  if (trade.waitsForBlock === false) {
    if (nodes?.clear) return 'seen';
    return !nodes || quickCheck(trade, now) ? 'asking' : 'waiting';
  }
  return confirmations === undefined ? 'unknown' : 'waiting';
}

/** How long the buyer has to pay, in seconds. The window runs from when the deposit was cleared; on older trades, from the deposit. */
export function paymentWindowSec(trade: Pick<Trade, 'paymentDeadline' | 'payableAt' | 'fundedAt'>): number | undefined {
  const start = trade.payableAt ?? trade.fundedAt;
  return trade.paymentDeadline === undefined || start === undefined ? undefined : trade.paymentDeadline - start;
}

/** Whose move an open trade waits for, seen by `role`. */
export function turnOf(status: TradeState, role: Role, side: 'sell' | 'buy'): Turn | undefined {
  const who = actor(status, side);
  if (who === undefined) return undefined;
  return who === 'arbiter' ? 'arbiter' : who === role ? 'you' : 'other';
}

/**
 * Four fixed steps (take, fund, pay, release). An ending other than Released replaces the steps
 * that did not happen with what did. `amount` is the formatted amount ("15,000 sats"). The seller's own
 * view adds a step for accepting before the deposit and words every step as "you".
 */
export function timeline(trade: Trade, role: Role, amount: string): Step[] {
  const turn = depositPending(trade) ? 'other' : turnOf(trade.status, role, trade.side ?? 'sell');
  return storySteps(trade, role, amount).map((step) => (step.state === 'current' ? { ...step, turn } : step));
}

function storySteps(trade: Trade, role: Role, amount: string): Step[] {
  const you = role === 'buyer';
  const mine = role === 'seller';
  const v = { you, mine };
  const t = text().trade;
  const s = trade.status;
  const funded = trade.fundingTxid !== undefined;
  const paid = trade.paidAt !== undefined;

  // On a buy offer the seller takes the offer and the buyer accepts; the deposit is still the seller's (section 2.2).
  const buyOffer = trade.side === 'buy';
  const coins = lockedCoins(trade.asset);
  const firstTitle = buyOffer ? t.answeredBuyOffer(v) : t.tookOffer(v);
  const steps: Step[] = [{ state: 'done', title: firstTitle, at: trade.createdAt, offchain: true }];
  // Accepting opens the 30-minute funding window, so its start is when the trade was accepted.
  const acceptedAt = trade.fundingDeadline !== undefined ? trade.fundingDeadline - 1800 : undefined;

  // Step 2: the trade is accepted and the seller locks the coins in the escrow.
  if (funded) {
    steps.push({
      state: 'done',
      title: t.locked(v, coins),
      at: trade.fundedAt,
      txid: trade.fundingTxid,
      confirmations: trade.fundingConfirmations,
    });
  } else if (buyOffer && s === 'Requested') {
    steps.push({
      state: 'current',
      title: t.acceptThenLock(v, coins),
      note: t.acceptWindow,
    });
  } else if (buyOffer && s === 'Accepted') {
    if (mine) {
      steps.push({ state: 'current', title: t.buyerAcceptedYouLock(coins), at: acceptedAt, offchain: true, note: t.lockingWindow });
    } else {
      steps.push({ state: 'done', title: t.accepted(v), at: acceptedAt, offchain: true });
      steps.push({ state: 'current', title: t.sellerLocks(coins), note: t.lockWindow });
    }
  } else if (buyOffer) {
    // Dropped before any deposit: either the buyer never accepted, or the seller did not lock the coins in time.
    const title = trade.withdrawnAt !== undefined ? t.requestWithdrawn : acceptedAt === undefined ? t.notAccepted(v) : t.notLocked(v, coins);
    steps.push({ state: 'failed', title, at: trade.updatedAt });
    return steps;
  } else if (mine && s === 'Accepted') {
    steps.push({ state: 'done', title: t.accepted(v), offchain: true, note: t.detailsEncrypted });
    steps.push({ state: 'current', title: t.youLock(coins), note: t.lockingWindow });
  } else if (s === 'Requested' || s === 'Accepted') {
    steps.push({
      state: 'current',
      title: t.acceptAndLock(v, coins),
      note: t.acceptWindow,
    });
  } else {
    // Dropped before any deposit: nothing reached the chain.
    const title = trade.withdrawnAt !== undefined ? t.requestWithdrawn : mine ? t.dropped : t.notAcceptedAndLocked(coins);
    steps.push({ state: 'failed', title, at: trade.updatedAt });
    return steps;
  }

  // Step 3: the buyer pays off-chain and marks it.
  const pays = t.pays(v);
  if (paid) {
    steps.push({ state: 'done', title: t.markedPaid(v), at: trade.paidAt, offchain: true });
  } else if (s === 'Funded') {
    steps.push({ state: 'current', title: pays, note: windowNote(trade) });
  } else if (s === 'Requested' || s === 'Accepted') {
    steps.push({ state: 'todo', title: pays });
  } else if (s === 'ResolvedSeller' && !trade.disputedAt) {
    steps.push({ state: 'failed', title: t.windowEnded, at: trade.verdictIssuedAt });
  } else if (trade.disputedAt !== undefined && s !== 'Dropped') {
    // A dispute opened before the payment was marked as sent: whoever reads the story must see that.
    steps.push({ state: 'failed', title: t.notMarked(v), note: t.disputeFirst });
  }

  // A dispute takes the place of the release while it is open, and stays in the story once it is decided.
  if (trade.disputedAt !== undefined && s !== 'Dropped') {
    const opener = trade.disputedBy === 'seller' || trade.disputedBy === 'buyer' ? trade.disputedBy : undefined;
    steps.push({
      state: s === 'Disputed' ? 'current' : 'done',
      title: t.disputeOpened(v, opener),
      at: trade.disputedAt,
      note: s === 'Disputed' ? t.waitingArbiter : undefined,
    });
  }

  // Step 4, or the ending that replaced it.
  const release = t.release(v, amount);
  switch (s) {
    case 'Requested':
    case 'Accepted':
    case 'Funded':
      steps.push({ state: 'todo', title: release });
      break;
    case 'Paid':
      steps.push({ state: 'current', title: release });
      break;
    case 'Disputed':
      steps.push({ state: 'todo', title: t.arbiterDecides });
      break;
    case 'Released':
      steps.push({ state: 'done', title: t.released(v, amount), at: trade.completedAt, txid: trade.settlementTxid });
      break;
    case 'ResolvedBuyer':
      steps.push({ state: 'done', title: t.arbiterReleased(v, amount), at: trade.completedAt ?? trade.verdictIssuedAt, txid: trade.settlementTxid });
      break;
    case 'ResolvedSeller':
      steps.push({ state: 'done', title: t.arbiterReturned(v, amount), at: trade.completedAt ?? trade.verdictIssuedAt, txid: trade.settlementTxid });
      break;
    case 'Cancelled':
      steps.push({ state: 'done', title: t.cancelled(v, amount), at: trade.completedAt, txid: trade.settlementTxid });
      break;
    case 'Refunded':
      steps.push({ state: 'done', title: t.refunded(v, amount), at: trade.completedAt, txid: trade.settlementTxid });
      break;
    case 'Dropped':
      steps.push({ state: 'failed', title: t.dropped, at: trade.updatedAt });
      break;
  }
  return steps;
}

/**
 * The key buyer and seller share for the chat, handed to the arbiter with a dispute so it can read the
 * messages (protocol section 6). `peerSessionPk` is the OTHER party's session key: the seller's for the buyer,
 * the buyer's for the seller. Undefined when this browser has no session key for the trade.
 */
export function disputeKeyHex(sessionPrivateKey: string | null, peerSessionPk: string | undefined): string | undefined {
  if (!sessionPrivateKey || !peerSessionPk) return undefined;
  try {
    return binToHex(deriveSharedTradeKey(sessionPrivateKey, peerSessionPk));
  } catch {
    return undefined;
  }
}

/** What a party hands the arbiter with a dispute: the key to the chat and the key to the payment details. */
export function disputeKeys(sessionPrivateKey: string | null, peerSessionPk: string | undefined): { sharedTradeKeyHex?: string; paymentDetailsKeyHex?: string } {
  const sharedTradeKeyHex = disputeKeyHex(sessionPrivateKey, peerSessionPk);
  if (!sharedTradeKeyHex) return {};
  return { sharedTradeKeyHex, paymentDetailsKeyHex: binToHex(derivePaymentDetailsKey(sessionPrivateKey!, peerSessionPk!)) };
}

/** The seller's payment details as the buyer reads them: labelled fields (a JSON object) or plain text. */
export type PaymentDetailsView = { kind: 'fields'; fields: Record<string, unknown> } | { kind: 'text'; text: string };

/**
 * The seller's browser sends the details as a JSON object of labelled fields; older ones sent free text. Only an
 * object is read as fields: a bare number such as an account number is valid JSON but is text.
 */
export function readPaymentDetails(plaintext: string): PaymentDetailsView {
  try {
    const value: unknown = JSON.parse(plaintext);
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) return { kind: 'fields', fields: value as Record<string, unknown> };
  } catch {
    // Not JSON: it is text.
  }
  return { kind: 'text', text: plaintext };
}

/** A refusal with a sentence that is already written for the person reading it. */
export class TradeActionError extends Error {}

/**
 * The `cancel` transaction for the buyer's wallet to sign: the escrow coin goes back to the seller's payout.
 * It is built from the same terms and coin the server will check against, so the signed result passes there.
 */
export async function buildBuyerCancel(
  trade: Trade,
  provider: NetworkProvider,
  buyerDefiXpub: string,
): Promise<WalletContractSpendRequest> {
  if (!trade.termsJson || !trade.tradeId || !trade.fundingTxid || trade.buyerDefiIndex === undefined) {
    throw new TradeActionError(text().trade.noDeposit);
  }
  const terms = JSON.parse(trade.termsJson) as TradeTerms;
  // The wallet signs with whatever key it is told to and does not compare it with the contract (docs/decisions.md).
  if (!verifyDerivedPubkey(buyerDefiXpub, trade.buyerDefiIndex, terms.buyerPk)) {
    throw new TradeActionError(text().trade.wrongWallet);
  }
  const contract = createEscrowContract(terms, trade.tradeId, provider);
  const utxos = await provider.getUtxos(contract.address);
  const utxo = utxos.find(
    (u) => u.txid === trade.fundingTxid && (trade.fundingVout === undefined || u.vout === trade.fundingVout) && matchesEscrowFunding(u, terms),
  );
  if (!utxo) throw new TradeActionError(text().trade.depositNotVisible);
  return buildCancelRequest({ contract, utxo, sellerPayoutPkh: terms.sellerPayoutPkh, buyerDefiIndex: trade.buyerDefiIndex });
}

/**
 * The terms that count: the ones hashed into the trade id and checked against the escrow address. The same
 * fields also sit on the trade record, put there by the service, so a check must not read those.
 */
export function signedTerms(trade: Trade): Pick<TradeTerms, 'amount' | 'fiatAmount' | 'quote' | 'oraclePk' | 'marginBps' | 'buyerFeeBps'> {
  if (trade.termsJson) {
    try {
      return JSON.parse(trade.termsJson) as TradeTerms;
    } catch {
      // Fall through: the escrow check reports a terms mismatch for damaged terms.
    }
  }
  return trade;
}

/** Where the buyer's or the seller's coins go, from the signed terms (the service's copy is only a fallback). */
export function signedPayoutPkh(trade: Trade, party: 'buyer' | 'seller'): string | undefined {
  let terms: Partial<TradeTerms> = {};
  try {
    if (trade.termsJson) terms = JSON.parse(trade.termsJson) as TradeTerms;
  } catch {
    // Damaged terms: fall back to the record; the escrow check reports the mismatch.
  }
  return party === 'buyer' ? (terms.buyerPayoutPkh ?? trade.buyerPayoutPkh) : (terms.sellerPayoutPkh ?? trade.sellerPayoutPkh);
}

export interface ArbiterChecks {
  /**
   * The oracle's signature on the quote, and whether that oracle is the one the offer names.
   * `signature-only`: the signature is valid but the offer was not read, so there is nothing to compare with.
   */
  quote: 'valid' | 'signature-only' | 'wrong-signature' | 'other-oracle' | 'none';
  /** The fiat amount recomputed from amount, price and margin; null when there is no price to compute with. */
  fiat: { price: string; expected: string; ok: boolean } | null;
}

/**
 * What the arbiter can check without trusting the service (protocol section 7.2): the quote's signature
 * and the fiat amount, both on the signed terms. `offer` is the published offer, or undefined if it could
 * not be read.
 */
export function checkForArbiter(trade: Trade, offer: Pick<OfferDocument, 'price' | 'oracle'> | undefined): ArbiterChecks {
  const terms = signedTerms(trade);
  let quote: ArbiterChecks['quote'] = 'none';
  if (terms.quote && terms.oraclePk) {
    quote = !verifyPriceQuote(terms.quote, terms.oraclePk)
      ? 'wrong-signature'
      : offer?.oracle === undefined
        ? 'signature-only'
        : offer.oracle.toLowerCase() !== terms.oraclePk.toLowerCase()
          ? 'other-oracle'
          : 'valid';
  }
  const price = terms.quote?.price ?? (offer?.price.type === 'fixed' ? offer.price.value : undefined);
  let fiat: ArbiterChecks['fiat'] = null;
  if (price !== undefined) {
    try {
      const expected = computeFiatAmount({
        amount: terms.amount,
        assetDecimals: trade.assetDecimals,
        unitPrice: price,
        marginBps: terms.marginBps,
        buyerFeeBps: terms.buyerFeeBps,
      });
      fiat = { price, expected, ok: expected === terms.fiatAmount };
    } catch {
      fiat = null;
    }
  }
  return { quote, fiat };
}

/**
 * What the buyer who published a buy offer checks before accepting a seller's request: the request is for this
 * offer, within its range, with the arbiter it names, and a price signed by its oracle that gives the fiat amount
 * shown. A sentence for the first problem, or null when there is none.
 */
export function checkBuyRequest(trade: Trade, offer: Pick<OfferDocument, 'side' | 'arbiter' | 'price' | 'oracle' | 'min' | 'max'>): string | null {
  const t = text().trade;
  if (offer.side !== 'buy' || trade.side !== 'buy') return t.notBuyOffer;
  if (BigInt(trade.amount) < BigInt(offer.min) || BigInt(trade.amount) > BigInt(offer.max)) return t.outsideRange;
  if (trade.arbiterPk.toLowerCase() !== offer.arbiter.toLowerCase()) return t.otherArbiter;
  const checks = checkForArbiter(trade, offer);
  if (checks.quote === 'wrong-signature' || checks.quote === 'other-oracle') return t.otherOracle;
  if (offer.price.type === 'floating' && checks.quote === 'none') return t.noSignedPrice;
  if (!checks.fiat || !checks.fiat.ok) return t.fiatMismatch;
  return null;
}

function windowNote(trade: Trade): string | undefined {
  if (depositPending(trade)) return text().trade.afterCheck;
  const windowSec = paymentWindowSec(trade);
  return windowSec === undefined ? undefined : text().trade.paymentWindow(Math.round(windowSec / 60));
}

// --- The browser's own check of the escrow ---

export interface EscrowCheck {
  /** The trade id is the hash of the published terms. */
  termsMatch: boolean;
  /** The escrow address is the contract built from those terms. */
  addressMatch: boolean;
  /** The buyer's payout in the terms belongs to this wallet (only when the viewer is the buyer). */
  payoutIsMine?: boolean;
  /** The arbiter in the terms is Campfire's (only when the caller says which key that is). */
  campfireArbiter?: boolean;
  /** A coin at the escrow address holds exactly the amount and token from the terms. */
  funding: 'match' | 'missing' | 'unchecked';
}

export async function checkEscrow(
  trade: Trade,
  provider: NetworkProvider,
  buyerReceiveXpub: string | null,
  campfireArbiterPk?: string,
): Promise<EscrowCheck | null> {
  if (!trade.termsJson || !trade.tradeId || !trade.escrowAddress) return null;
  const terms = JSON.parse(trade.termsJson) as TradeTerms;
  const termsMatch = binToHex(computeTradeId(trade.termsJson)) === trade.tradeId.toLowerCase();
  const contract = createEscrowContract(terms, trade.tradeId, provider);
  const addressMatch = contract.address === trade.escrowAddress;
  const payoutIsMine =
    buyerReceiveXpub && trade.buyerReceiveIndex !== undefined
      ? terms.buyerPayoutPkh.toLowerCase() === trade.buyerPayoutPkh?.toLowerCase() &&
        verifyDerivedPayoutPkh(buyerReceiveXpub, trade.buyerReceiveIndex, terms.buyerPayoutPkh)
      : undefined;

  let funding: EscrowCheck['funding'] = 'unchecked';
  // Only while the escrow should still hold the coin; once settled it is spent and there is nothing to find.
  const shouldHold = trade.status === 'Funded' || trade.status === 'Paid' || trade.status === 'Disputed';
  if (trade.fundingTxid && addressMatch && shouldHold) {
    const utxos = await provider.getUtxos(contract.address);
    const coin = utxos.find((u) => u.txid === trade.fundingTxid && (trade.fundingVout === undefined || u.vout === trade.fundingVout));
    funding = coin && matchesEscrowFunding(coin, terms) ? 'match' : 'missing';
  }
  // The contract obeys whoever holds this key, so with another one the seller could be deciding their own dispute.
  const campfireArbiter = campfireArbiterPk === undefined ? undefined : terms.arbiterPk.toLowerCase() === campfireArbiterPk.toLowerCase();
  return { termsMatch, addressMatch, payoutIsMine, funding, ...(campfireArbiter === undefined ? {} : { campfireArbiter }) };
}
