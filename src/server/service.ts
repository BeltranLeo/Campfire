// Campfire protocol service: identity, offers, trade state machine, automatic expiry arbiter, chat and reputation.

import { randomBytes, timingSafeEqual } from 'node:crypto';
import {
  binToHex,
  decodeTransactionUnsafe,
  hashTransaction,
  hexToBin,
  hmacSha256,
  secp256k1,
  sha256,
  utf8ToBin,
} from '@bitauth/libauth';
import type { NetworkProvider, SpendableUtxo, Utxo } from 'cashscript';
import {
  BCH_ASSET,
  DEFAULT_FEE_RATES,
  FORMAT_VERSION_NFT,
  MARKER_SATOSHIS,
  PUSD_CATEGORY,
  markerCommitment,
  IDENTITY_RECEIVE_INDEX,
  VERDICT_BUYER,
  VERDICT_SELLER,
  buildArbitrateSpend,
  buildCancelRequest,
  buildRefundSpend,
  chatClosesAt,
  buildReleaseRequest,
  computeFiatAmount,
  computeTradeFees,
  feeBpsOf,
  computeTradeId,
  createEscrowContract,
  decryptChatMessage,
  DEPOSIT_SPREAD_SEC,
  FAST_PAYMENT_MAX_USD,
  fiatInUsd,
  derivePubkeyFromXpub,
  derivePayoutPkhFromXpub,
  identityFromDefiXpub,
  isCompressedPubkeyHex,
  MAX_CHAT_CIPHERTEXT_LENGTH,
  MAX_CHAT_IMAGE_BYTES,
  MAX_CHAT_MESSAGE_CHARS,
  matchesEscrowFunding,
  missingFundingFees,
  pkhToCashAddress,
  pkhToLockingBytecode,
  SIGNIN_LIFETIME_SEC,
  signInNonce,
  signVerdict,
  toBytes,
  tradeValueSats,
  validateFeeRates,
  verifyDerivedPayoutPkh,
  verifyDerivedPubkey,
  verifyOfferAgainstOpReturn,
  verifyChatMessageSignature,
  verifyPaymentDetailsSignature,
  decryptWithKey,
  QUOTE_MAX_CLOCK_SKEW_SEC,
  verifyPriceQuote,
  verifySignInTransaction,
  settlementMismatch,
  verifySignedContractSpend,
  type FeeRates,
  type NodeReport,
  type OfferDocument,
  type SignInChallenge,
  type TradeFee,
  type TradeTerms,
  type VerdictHex,
} from '../protocol/index.js';
import { isPushEndpoint, type Role as TradeRole, type TradeEvent, type TradeNotifier } from './push.js';
import type { OracleService } from './oracle.js';
import { TradeChangedError } from './storage.js';
import type {
  OfferStatus,
  StorageAdapter,
  StoredChatMessage,
  StoredOffer,
  StoredTrade,
  TradeState,
  UserIdentityRecord,
} from './storage.js';

// How long a request waits for the publisher to accept it (protocol section 2.2). An offer can sit for days, so the
// publisher gets a push notification and an hour to answer; a floating price is quoted again on acceptance.
export const REQUEST_WINDOW_SEC = 3600;
// How far the price may move against the taker between the request and the acceptance before the taker has to
// confirm the new price: 2%, in basis points.
export const REQUOTE_MAX_MOVE_BPS = 200;
export const FUNDING_WINDOW_SEC = 1800; // 30 minutes (protocol section 2.2)
export const DEFAULT_REFUND_DELAY_SEC = 14 * 86_400; // 14 days (protocol section 2.2)
export const MIN_REFUND_DELAY_SEC = 7 * 86_400;
export const MAX_REFUND_DELAY_SEC = 30 * 86_400;
const FEE_RATES_SETTING = 'feeRates';
/**
 * Spending an offer's marker closes the offer (protocol section 2.1), whoever spends it and however: the publisher's
 * wallet may sweep it as an ordinary coin. The service looks for the marker again at most this often per offer.
 */
export const MARKER_RECHECK_SEC = 60;
/** A marker this new is not looked for yet: the indexer may not list the publication transaction at once. */
export const MARKER_GRACE_SEC = 120;
/** At most this many transactions of a marker address are read to find the one that spent the marker. */
export const MARKER_SPENDER_LOOKUPS = 25;
/**
 * An open offer whose publisher has not been to Campfire for this long is dormant: it is not listed and cannot be
 * taken, and it is listed again as soon as they come back (protocol section 2.1). Offers have no end date, so this
 * keeps the list to people who are around to answer.
 */
export const DORMANT_AFTER_SEC = 30 * 86_400;
/** At most this many closed offers without a closing txid are looked up in one marker check. */
export const MARKER_BACKFILL_PER_SWEEP = 5;
/** How long a listing waits for those lookups; slower ones finish in the background and count on the next listing. */
const MARKER_CHECK_BUDGET_MS = 3000;

/** A provider that can list an address's history (Electrum can; the offline test provider cannot). */
type WithHistory = { performRequest: (method: string, ...params: unknown[]) => Promise<unknown> };

// What the service pays for when it publishes a buy offer on the buyer's behalf (section 2.2). A fresh wallet is
// a new identity, so the limit per identity is easy to get around; the daily limit across everyone is the one that bounds what the service can spend.
export interface SponsorshipLimits {
  /** Paid publications in any 24 hours, across all identities. */
  dailyOffers: number;
  /** Paid offers one identity may have open at once. */
  openOffersPerIdentity: number;
}
export const DEFAULT_SPONSORSHIP_LIMITS: SponsorshipLimits = {
  dailyOffers: 100,
  openOffersPerIdentity: 3,
};

/** A limit on paid publications was reached; the HTTP layer answers 429. */
export class SponsorshipLimitError extends Error {}

/** Registering these keys needs a signed sign-in challenge (protocol section 1); the HTTP layer answers 401. */
export class SignInRequiredError extends Error {}

// The offer passed every check, but the network did not accept its transaction (for example, a coin it spends
// was just spent by another transaction). Nothing was listed.
export class OfferBroadcastError extends Error {}

// How long a session token lasts. A visitor who comes back later signs the challenge again.
export const SESSION_LIFETIME_SEC = 30 * 86_400;
const SESSION_TOKEN_RE = /^([0-9a-f]{64})\.([0-9]{1,12})\.([0-9a-f]{64})$/;

/** A signed sign-in challenge sent back with `POST /api/identities`. */
export interface SignInProof {
  expiresAt: number;
  salt: string;
  signedTransaction: string;
}

export interface SponsorshipStatus extends SponsorshipLimits {
  usedToday: number;
  remainingToday: number;
  /** Unix seconds when the next daily slot frees up; null while there is room. */
  nextSlotAt: number | null;
  /** Paid offers the given identity has open now (0 when no identity was asked about). */
  openNow: number;
}

// States in which the trade is over: its chat takes messages for seven more days (chatClosesAt), then closes.
const TRADE_ENDED_STATES: ReadonlySet<TradeState> = new Set(['Released', 'ResolvedBuyer', 'ResolvedSeller', 'Cancelled', 'Refunded', 'Dropped']);

export interface DecryptedChatMessage {
  id: string;
  senderIdentity: string;
  /** Present only when the message carries a valid signature by that role's session key. */
  senderRole?: 'buyer' | 'seller';
  verified: boolean;
  /** Null when the message does not decrypt with the key the party handed over; the rest of the chat still does. */
  plaintext: string | null;
  createdAt: number;
}

/** The seller's payment details as the arbiter reads them in a dispute. */
export interface ArbiterPaymentDetails {
  /** The seller's session key signed them. Only buy offers have that signature; on a sell offer it is null. */
  signedBySeller: boolean | null;
  /**
   * What each key opened, apart: the cipher does not tie a text to one key, so a party could hand over a made-up key
   * that opens something else. `text` is null when the key opens nothing.
   */
  opened: { keyFrom: 'buyer' | 'seller'; text: string | null }[];
}

export const REPUTATION_HONESTY_NOTICE =
  'Computed and attested by the service. It cannot be recomputed from the chain by a third party, and a user can inflate it by trading with a second wallet of their own.';

export interface ReputationSummary {
  identity: string;
  completedAsSeller: number;
  completedAsBuyer: number;
  firstCompletedAt: number | null;
  notice: string;
}

export interface OfferView extends Omit<StoredOffer, 'status'> {
  status: OfferStatus;
}

// The coin a settlement spends: the deposit recorded when the trade was funded, never just any coin of the right
// value at the escrow address (anyone can send one there). Trades recorded before the outpoint was kept fall back
// to the first coin that matches the terms.
function escrowUtxoOf<U extends SpendableUtxo>(trade: StoredTrade, utxos: U[]): U | undefined {
  if (trade.fundingTxid !== undefined && trade.fundingVout !== undefined) {
    return utxos.find((u) => u.txid === trade.fundingTxid && u.vout === trade.fundingVout && matchesEscrowFunding(u, trade.terms!));
  }
  return utxos.find((u) => matchesEscrowFunding(u, trade.terms!));
}

// The receive extended public key must derive addresses: every payout and marker address comes from it, and an
// identity registered with one that does not would be unusable. (verifyDerivedPayoutPkh returns false instead of
// throwing, so it cannot check this on its own.)
function assertReceiveXpub(receiveXpub: string): void {
  try {
    derivePayoutPkhFromXpub(receiveXpub.trim(), 0);
  } catch {
    throw new Error('receiveXpub is not a valid extended public key');
  }
}

// Campfire once ran a demo seller that paid with a made-up fiat method. Its offers, and the buy offers that asked it
// for an answer, are shown as closed: nobody answers them any more, and a real seller would lock coins for nothing.
// Compared without case or surrounding spaces, so that "Simulated" or " SIMULATED " is the same retired method.
const RETIRED_DEMO_PAYMENT_METHOD = 'simulated';
const hasRetiredMethod = (methods: readonly string[] | undefined): boolean =>
  methods?.some((m) => typeof m === 'string' && m.trim().toLowerCase() === RETIRED_DEMO_PAYMENT_METHOD) === true;
function isRetiredDemoOffer(offer: Pick<StoredOffer, 'isDemo' | 'document'>): boolean {
  return offer.isDemo === true || hasRetiredMethod(offer.document.paymentMethods);
}
function assertNoRetiredMethod(document: Pick<OfferDocument, 'paymentMethods'>): void {
  if (hasRetiredMethod(document.paymentMethods)) {
    throw new Error(`"${RETIRED_DEMO_PAYMENT_METHOD}" is not a payment method: the demo seller it was for is gone`);
  }
}

// New offers have no end date (protocol section 2.1): an offer that ended on a date would leave its marker NFT in
// the publisher's wallet marking nothing. Offers listed before this rule keep their date and still expire.
function assertNoEndDate(document: Pick<OfferDocument, 'expiresAt'>): void {
  if (document.expiresAt !== undefined) {
    throw new Error('Offers stay open until their publisher closes them: leave out expiresAt');
  }
}

// A deposit the buyer cannot pay for yet is looked up at most this often, however many people read the trade.
const DEPOSIT_CHECK_SEC = 10;
/** A deposit that is neither in a block nor waiting for one this long after it was sent is not coming back. */
export const DEPOSIT_LOST_SEC = 24 * 60 * 60;

// How many times a change is tried again when another request saved the same trade in between.
const MAX_SAVE_ATTEMPTS = 10;

/** Runs `action`, which reads the trade itself and has no effect before saving it, again if the trade changed meanwhile. */
async function retryIfChanged<T>(action: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await action();
    } catch (err) {
      if (!(err instanceof TradeChangedError) || attempt >= MAX_SAVE_ATTEMPTS) throw err;
    }
  }
}

export class CampfireService {
  readonly arbiterPublicKeyHex: string;

  /** The token category of format-2 offer markers, or null while the service accepts only format 1. */
  get offerCategory(): string | null {
    return this.options.offerCategory?.toLowerCase() ?? null;
  }
  readonly sponsorshipLimits: SponsorshipLimits;
  private readonly arbiterPrivateKey: Uint8Array;
  // Key of the sign-in challenge MACs, derived from the arbiter key so every instance shares it without new config.
  private readonly signInSecret: Uint8Array;
  // Key of the session token MACs, derived the same way: tokens are checked, never stored.
  private readonly sessionSecret: Uint8Array;
  private readonly nowSeconds: () => number;
  // When each open offer's marker was last found unspent, so listings do not ask the network every time.
  private readonly markerCheckedAt = new Map<string, number>();
  private markerSweep: Promise<StoredOffer[] | null> | null = null;
  private readonly spenderLookedUp = new Set<string>();

  constructor(
    private readonly options: {
      storage: StorageAdapter;
      provider: NetworkProvider;
      oracle: OracleService;
      arbiterPrivateKey: Uint8Array | string;
      nowSeconds?: () => number;
      // Delay between escrow lookups after broadcasting a funding transaction (the indexer may lag the mempool).
      fundingLookupDelayMs?: number;
      // Asks several nodes whether they have a deposit (protocol/depositNodes.ts). Without it every buyer waits for a block.
      askNodes?: (txid: string) => Promise<NodeReport>;
      sponsorshipLimits?: Partial<SponsorshipLimits>;
      // The token category of format-2 offer markers (protocol section 3.4). Without it only format 1 is accepted.
      offerCategory?: string;
      // Push notifications for the moments a trade waits for someone (src/server/push.ts). Off without it.
      notifier?: TradeNotifier;
    },
  ) {
    this.arbiterPrivateKey = toBytes(options.arbiterPrivateKey, 'arbiterPrivateKey');
    if (!secp256k1.validatePrivateKey(this.arbiterPrivateKey)) {
      throw new Error('Invalid arbiter private key');
    }
    const pub = secp256k1.derivePublicKeyCompressed(this.arbiterPrivateKey);
    if (typeof pub === 'string') {
      throw new Error(`Failed to derive arbiter public key: ${pub}`);
    }
    this.arbiterPublicKeyHex = binToHex(pub).toLowerCase();
    this.signInSecret = sha256.hash(Uint8Array.from([...utf8ToBin('CMPF-SIGNIN-KEY-v1'), ...this.arbiterPrivateKey]));
    this.sessionSecret = sha256.hash(Uint8Array.from([...utf8ToBin('CMPF-SESSION-KEY-v1'), ...this.arbiterPrivateKey]));
    this.nowSeconds = options.nowSeconds ?? (() => Math.floor(Date.now() / 1000));
    this.sponsorshipLimits = { ...DEFAULT_SPONSORSHIP_LIMITS, ...options.sponsorshipLimits };
  }

  get oraclePublicKeyHex(): string {
    return this.options.oracle.publicKeyHex;
  }

  // Coins at an address, for the balances of the service's own accounts (accounts.ts).
  getAddressUtxos(address: string): Promise<Utxo[]> {
    return this.options.provider.getUtxos(address);
  }

  // --- Identity & Reputation (Section 1) ---

  // A challenge for the wallet to sign with defi/0 (protocol section 1). It is bound to both keys, so the
  // signed answer registers exactly these keys, and it expires after a few minutes or when the identity closes its
  // sessions.
  async createSignInChallenge(params: { defiXpub: string; receiveXpub: string }): Promise<SignInChallenge> {
    const identity = identityFromDefiXpub(params.defiXpub);
    assertReceiveXpub(params.receiveXpub);
    const expiresAt = this.nowSeconds() + SIGNIN_LIFETIME_SEC;
    const salt = randomBytes(16).toString('hex');
    const epoch = await this.options.storage.sessionEpoch(identity);
    const nonce = signInNonce(this.epochSecret(this.signInSecret, epoch), { identity, receiveXpub: params.receiveXpub, expiresAt, salt });
    return { nonce, expiresAt, salt };
  }

  // Every dapp a wallet connects to receives the same extended public keys, so presenting them proves nothing.
  // Signing in takes either a signed sign-in challenge or a session token from an earlier sign-in with the same
  // keys, so a returning visitor is not asked to sign again on the same browser. Either way the answer carries a
  // fresh session token, which every request that acts for the identity must carry (protocol section 1).
  async registerIdentity(params: {
    defiXpub: string;
    receiveXpub: string;
    proof?: SignInProof;
    sessionToken?: string | null;
  }): Promise<{ record: UserIdentityRecord; sessionToken: string }> {
    const identity = identityFromDefiXpub(params.defiXpub);
    assertReceiveXpub(params.receiveXpub);
    const now = this.nowSeconds();
    // Read once: if the sessions are closed while this runs, the token below belongs to the old epoch and is worthless.
    const epoch = await this.options.storage.sessionEpoch(identity);
    const existing = await this.options.storage.getIdentity(identity);
    const unchanged = existing?.receiveXpub === params.receiveXpub.trim();
    const resumed = unchanged && (await this.sessionIdentity(params.sessionToken)) === identity;
    if (params.proof || !resumed) {
      this.checkSignInProof(identity, epoch, params);
    }
    const record: UserIdentityRecord = {
      identity,
      defiXpub: params.defiXpub.trim(),
      receiveXpub: params.receiveXpub.trim(),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      // Every visit with a connected wallet passes here, so this is when the identity was last around.
      lastSeenAt: now,
    };
    await this.options.storage.saveIdentity(record);
    return { record, sessionToken: this.issueSessionToken(identity, epoch) };
  }

  // A session token is `identity.expiresAt.mac`, with an HMAC by a key only the service has. It is checked by
  // recomputing the MAC, so the service stores no sessions and every instance accepts the tokens of the others.
  private issueSessionToken(identity: string, epoch: number): string {
    const expiresAt = this.nowSeconds() + SESSION_LIFETIME_SEC;
    return `${identity}.${expiresAt}.${this.sessionMac(identity, epoch, expiresAt)}`;
  }

  /** The identity a session token was issued to, or null when it is missing, forged, expired or closed. */
  async sessionIdentity(token: string | null | undefined): Promise<string | null> {
    const match = typeof token === 'string' ? SESSION_TOKEN_RE.exec(token.trim()) : null;
    if (!match) return null;
    const [, identity, expiresText, mac] = match;
    const expiresAt = Number(expiresText);
    if (this.nowSeconds() > expiresAt) return null;
    const epoch = await this.options.storage.sessionEpoch(identity);
    const expected = Buffer.from(this.sessionMac(identity, epoch, expiresAt), 'hex');
    const given = Buffer.from(mac, 'hex');
    return expected.length === given.length && timingSafeEqual(expected, given) ? identity : null;
  }

  // The key of an identity's MACs changes each time it closes its sessions, so everything issued before stops matching.
  // Until the first time it is the secret itself: tokens issued before this existed stay valid.
  private epochSecret(secret: Uint8Array, epoch: number): Uint8Array {
    return epoch === 0 ? secret : hmacSha256(secret, utf8ToBin(`CMPF-SESSION-EPOCH-v1|${epoch}`));
  }

  private sessionMac(identity: string, epoch: number, expiresAt: number): string {
    return binToHex(hmacSha256(this.epochSecret(this.sessionSecret, epoch), utf8ToBin(`CMPF-SESSION-v1|${identity}|${expiresAt}`)));
  }

  /**
   * Signs the identity out everywhere, for someone who thinks another person is using their account: every session
   * token stops working, a sign-in already signed cannot be used again, and no browser gets its notifications. The
   * one who asks is signed out too: a thief could ask as well, and only the wallet can sign in again.
   */
  async closeSessions(identity: string): Promise<void> {
    const { storage } = this.options;
    await storage.advanceSessionEpoch(identity);
    for (const sub of await storage.listPushSubscriptions(identity)) await storage.deletePushSubscription(sub.endpoint);
  }

  private checkSignInProof(identity: string, epoch: number, params: { defiXpub: string; receiveXpub: string; proof?: SignInProof }): void {
    const proof = params.proof;
    if (!proof) {
      throw new SignInRequiredError('Confirm the sign-in in your wallet to continue');
    }
    if (!Number.isInteger(proof.expiresAt) || typeof proof.salt !== 'string' || typeof proof.signedTransaction !== 'string') {
      throw new Error('Invalid sign-in proof');
    }
    if (this.nowSeconds() > proof.expiresAt) {
      throw new SignInRequiredError('The sign-in request expired. Connect your wallet again.');
    }
    const nonce = signInNonce(this.epochSecret(this.signInSecret, epoch), { identity, receiveXpub: params.receiveXpub, expiresAt: proof.expiresAt, salt: proof.salt });
    const verdict = verifySignInTransaction(proof.signedTransaction, { nonce, defiPubkey: derivePubkeyFromXpub(params.defiXpub, 0) });
    if (verdict !== true) {
      throw new SignInRequiredError(verdict);
    }
  }

  async getIdentityRecord(identity: string): Promise<UserIdentityRecord | null> {
    return this.options.storage.getIdentity(identity);
  }

  async getReputation(identity: string): Promise<ReputationSummary> {
    const trades = await this.options.storage.listTrades({ identity });
    let completedAsSeller = 0;
    let completedAsBuyer = 0;
    let firstCompletedAt: number | null = null;

    const recordCompletion = (timestamp?: number) => {
      if (timestamp !== undefined && (firstCompletedAt === null || timestamp < firstCompletedAt)) {
        firstCompletedAt = timestamp;
      }
    };

    // Trades against the former demo seller had a simulated fiat payment, so they prove nothing about a person.
    for (const t of trades.filter((trade) => !trade.isDemo)) {
      // Section 1: "A trade counts when its escrow was spent by release, or by arbitrate in favour of that party."
      if (t.sellerIdentity === identity) {
        if (t.status === 'Released' || t.status === 'ResolvedSeller') {
          completedAsSeller += 1;
          recordCompletion(t.completedAt ?? t.updatedAt);
        }
      }
      if (t.buyerIdentity === identity) {
        if (t.status === 'Released' || t.status === 'ResolvedBuyer') {
          completedAsBuyer += 1;
          recordCompletion(t.completedAt ?? t.updatedAt);
        }
      }
    }

    return {
      identity,
      completedAsSeller,
      completedAsBuyer,
      firstCompletedAt,
      notice: REPUTATION_HONESTY_NOTICE,
    };
  }

  // --- Offers (Section 2.1 & 3) ---

  // `publisherSeenAt` is when the publisher was last around; left out, the publisher counts as present (the views
  // returned to the publisher themself after an action they just took).
  private toOfferView(offer: StoredOffer, publisherSeenAt?: number): OfferView {
    const now = this.nowSeconds();
    // An offer listed before the arbiter was checked, with another one, is shown as closed: nobody can take it.
    const status: OfferStatus =
      offer.status === 'Closed' || isRetiredDemoOffer(offer) || !this.namesCampfireArbiter(offer.document)
        ? 'Closed'
        : offer.document.expiresAt !== undefined && now >= offer.document.expiresAt
          ? 'Expired'
          : publisherSeenAt !== undefined && now - publisherSeenAt >= DORMANT_AFTER_SEC
            ? 'Dormant'
            : 'Published';
    return { ...offer, status };
  }

  // Whoever holds the arbiter key can give the escrow to either party. Until there are independent arbiters, an offer
  // with another key could be the publisher's own, who would then take the coins back after being paid.
  private namesCampfireArbiter(document: Pick<OfferDocument, 'arbiter'>): boolean {
    return document.arbiter.toLowerCase() === this.arbiterPublicKeyHex;
  }

  /** Views of these offers, with each publisher's last visit looked up in one query. */
  private async toOfferViews(offers: StoredOffer[]): Promise<OfferView[]> {
    const open = offers.filter((o) => o.status !== 'Closed');
    const seen = await this.options.storage.lastSeen([...new Set(open.map((o) => o.sellerIdentity))]);
    return offers.map((o) => this.toOfferView(o, o.status === 'Closed' ? undefined : seen.get(o.sellerIdentity)));
  }

  async publishOffer(params: {
    sellerIdentity: string;
    offerJson: string;
    offerTxHex: string;
    markerReceiveIndex: number;
    // Set only by the service's own paid publication of a buy offer, never from a request.
    sponsored?: boolean;
  }): Promise<OfferView> {
    // Every listed offer is broadcast by the service itself, so a listing always matches a transaction the network
    // has seen. An offer transaction that is already listed is returned as it is: publishing it again (a retry after
    // a lost answer) must never overwrite the record, which would reopen an offer that was closed.
    const offerTxid = hashTransaction(hexToBin(params.offerTxHex));
    const known = await this.options.storage.getOffer(offerTxid);
    if (known) {
      if (known.sellerIdentity !== params.sellerIdentity) {
        throw new Error('This offer transaction is already listed for another identity');
      }
      return this.toOfferView(known);
    }

    const seller = await this.options.storage.getIdentity(params.sellerIdentity);
    if (!seller) {
      throw new Error('Seller identity is not registered');
    }

    const decodedTx = decodeTransactionUnsafe(hexToBin(params.offerTxHex));
    if (decodedTx.outputs.length < 2) {
      throw new Error('Offer transaction must have at least 2 outputs (OP_RETURN and marker)');
    }

    const opReturnOut = decodedTx.outputs[0];
    const markerOut = decodedTx.outputs[1];
    if (opReturnOut.valueSatoshis !== 0n) {
      throw new Error('Offer output 0 (OP_RETURN) must have 0 satoshis');
    }
    if (markerOut.valueSatoshis !== MARKER_SATOSHIS) {
      throw new Error(`Offer marker output 1 must carry ${MARKER_SATOSHIS} satoshis`);
    }

    const verified = verifyOfferAgainstOpReturn(params.offerJson, opReturnOut.lockingBytecode);
    // Buy offers are built and paid for by the service, which applies the limits (see publishSponsoredOffer).
    if (verified.document.side === 'buy' && !params.sponsored) {
      throw new Error('Buy offers are published through the sponsored route, which Campfire pays for');
    }
    assertNoRetiredMethod(verified.document);
    if (!this.namesCampfireArbiter(verified.document)) {
      throw new Error('Offers must name the Campfire arbiter');
    }

    // Check that the marker output pays the seller's receive/<markerReceiveIndex> address.
    const markerLockHex = binToHex(markerOut.lockingBytecode);
    if (!markerLockHex.startsWith('76a914') || !markerLockHex.endsWith('88ac') || markerLockHex.length !== 50) {
      throw new Error('Offer marker output must be P2PKH');
    }
    const markerPkhHex = markerLockHex.slice(6, 46);
    if (!verifyDerivedPayoutPkh(seller.receiveXpub, params.markerReceiveIndex, markerPkhHex)) {
      throw new Error('Offer marker output does not belong to the seller receive path at the stated index');
    }

    // Format 2: the marker is an NFT of the Campfire offer category tied to this offer (section 3.4). The minter
    // covenant enforces the same rules on-chain; the service checks them again so that a marker of another category,
    // or one minted for another offer, is never listed.
    const nft = verified.onChain.version === FORMAT_VERSION_NFT;
    if (nft) {
      const category = this.options.offerCategory?.toLowerCase();
      if (!category) {
        throw new Error('This service does not accept NFT-marker offers yet');
      }
      const token = markerOut.token;
      if (!token || binToHex(token.category) !== category || token.amount !== 0n || token.nft?.capability !== 'none') {
        throw new Error('Offer marker output 1 must hold an immutable NFT of the Campfire offer category');
      }
      if (binToHex(token.nft.commitment) !== markerCommitment(verified.document.side, verified.contentHash)) {
        throw new Error('Offer marker NFT commitment does not match the offer side and hash');
      }
      // Every NFT marker goes to the publisher's identity address, so that all of their offers are linked.
      if (params.markerReceiveIndex !== IDENTITY_RECEIVE_INDEX) {
        throw new Error('An NFT offer marker must go to the publisher identity address (receive/0)');
      }
    } else if (markerOut.token) {
      throw new Error('A format-1 offer marker must not carry tokens');
    }

    // Checked before broadcasting, so the publisher never pays for an offer the service then refuses to list.
    assertNoEndDate(verified.document);

    let broadcastTxid: string;
    try {
      broadcastTxid = await this.options.provider.sendRawTransaction(params.offerTxHex);
    } catch (err) {
      throw new OfferBroadcastError(`The network refused the offer transaction: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (broadcastTxid.toLowerCase() !== offerTxid) {
      throw new Error('The network returned another txid for the offer transaction');
    }

    const now = this.nowSeconds();
    const stored: StoredOffer = {
      offerTxid,
      sellerIdentity: params.sellerIdentity,
      contentHash: verified.contentHash,
      offerJson: params.offerJson,
      document: verified.document,
      onChain: verified.onChain,
      markerVout: 1,
      markerAddress: pkhToCashAddress(markerPkhHex, { tokenAware: nft }),
      markerReceiveIndex: params.markerReceiveIndex,
      ...(nft ? { markerCategory: this.options.offerCategory!.toLowerCase() } : {}),
      status: 'Published',
      ...(params.sponsored ? { sponsored: true } : {}),
      createdAt: now,
      updatedAt: now,
    };
    await this.options.storage.saveOffer(stored);
    return this.toOfferView(stored);
  }

  // How much of the paid-publication allowance is used, for the screen that offers it and for the check itself.
  async sponsorshipStatus(identity?: string): Promise<SponsorshipStatus> {
    const now = this.nowSeconds();
    const sponsored = (await this.options.storage.listOffers()).filter((o) => o.sponsored);
    const recent = sponsored.filter((o) => o.createdAt > now - 86_400).sort((a, b) => a.createdAt - b.createdAt);
    const limits = this.sponsorshipLimits;
    const full = recent.length >= limits.dailyOffers;
    return {
      ...limits,
      usedToday: recent.length,
      remainingToday: Math.max(0, limits.dailyOffers - recent.length),
      // The slot that frees up first belongs to the oldest publication still inside the 24 hours.
      nextSlotAt: full ? recent[recent.length - limits.dailyOffers].createdAt + 86_400 : null,
      openNow: identity
        ? sponsored.filter((o) => o.sellerIdentity === identity && ['Published', 'Dormant'].includes(this.toOfferView(o).status)).length
        : 0,
    };
  }

  // Throws a plain Error for an offer that Campfire would not pay for. It looks only at the offer (and asks the
  // oracle whether it signs the pair), so the caller runs it before taking the publication wallet's lock: a refused
  // offer never makes valid ones wait.
  async assertSponsorable(document: OfferDocument, markerReceiveIndex: number): Promise<void> {
    if (document.side !== 'buy') {
      throw new Error('Campfire only pays for buy offers');
    }
    assertNoRetiredMethod(document);
    assertNoEndDate(document);
    // The service pays only for offers it can serve: its own arbiter (which also issues the verdict when a payment
    // window ends) and, for a market price, its own oracle and a pair it signs. Any other choice would leave a
    // paid offer that cannot be taken or whose disputes cannot be settled.
    if (!this.namesCampfireArbiter(document)) {
      throw new Error('Offers that Campfire pays for use the Campfire arbiter');
    }
    if (document.price.type === 'floating') {
      if (document.oracle?.toLowerCase() !== this.oraclePublicKeyHex.toLowerCase()) {
        throw new Error('Offers that Campfire pays for use the Campfire price oracle');
      }
      const coin = document.asset === BCH_ASSET ? 'BCH' : document.asset.toLowerCase() === PUSD_CATEGORY ? 'PUSD' : null;
      if (!coin || document.price.pair !== `${coin}/${document.fiat}`) {
        throw new Error(`A market price for this offer must use the pair ${coin ?? 'BCH or PUSD'}/${document.fiat}`);
      }
      // Throws if the oracle does not sign this pair.
      await this.options.oracle.createQuote(document.price.pair);
    }
    // The same rule publishOffer applies to every NFT marker, checked here before any coin is picked.
    if (this.offerCategory && markerReceiveIndex !== IDENTITY_RECEIVE_INDEX) {
      throw new Error('An NFT offer marker must go to the publisher identity address (receive/0)');
    }
  }

  // Throws SponsorshipLimitError when the day's or the identity's allowance is used up. Checked once before the
  // publication wallet's lock, to refuse early, and again inside it, so two requests cannot both take the last slot.
  async assertSponsorshipLeft(identity: string): Promise<void> {
    const status = await this.sponsorshipStatus(identity);
    if (status.remainingToday <= 0) {
      throw new SponsorshipLimitError(
        `Today's free offers are used up. Campfire pays the network fee for ${status.dailyOffers} buy offers per day across all users. Please try again later.`,
      );
    }
    if (status.openNow >= status.openOffersPerIdentity) {
      throw new SponsorshipLimitError(
        `You already have ${status.openOffersPerIdentity} open offers paid for by Campfire. Close one to publish another.`,
      );
    }
  }

  async closeOffer(params: {
    sellerIdentity: string;
    offerTxid: string;
    closeTxHex?: string;
  }): Promise<OfferView> {
    const offer = await this.options.storage.getOffer(params.offerTxid);
    if (!offer) {
      throw new Error('Offer not found');
    }
    if (offer.sellerIdentity !== params.sellerIdentity) {
      throw new Error('Only the seller can close this offer');
    }
    if (offer.status === 'Closed') {
      return this.toOfferView(offer);
    }

    let closeTxid: string | undefined;
    if (params.closeTxHex) {
      // A transaction that spends the marker closes the offer once the network takes it, so its txid is recorded
      // right away: the indexer may list the spent marker only seconds later.
      if (!this.spendsMarker(params.closeTxHex, offer)) {
        throw new Error('Close transaction does not spend the offer marker');
      }
      closeTxid = await this.options.provider.sendRawTransaction(params.closeTxHex);
    } else {
      // Without a transaction, verify on-chain that the marker UTXO is no longer unspent.
      const utxos = await this.options.provider.getUtxos(offer.markerAddress);
      const markerStillUnspent = utxos.some(
        (u) => u.txid === offer.offerTxid && u.vout === offer.markerVout,
      );
      if (markerStillUnspent) {
        throw new Error('Offer marker output is still unspent on-chain');
      }
      closeTxid = await this.findMarkerSpender(offer);
    }

    offer.status = 'Closed';
    offer.closeTxid = closeTxid;
    offer.updatedAt = this.nowSeconds();
    await this.options.storage.saveOffer(offer);
    return this.toOfferView(offer);
  }

  private spendsMarker(txHex: string, offer: Pick<StoredOffer, 'offerTxid' | 'markerVout'>): boolean {
    try {
      return decodeTransactionUnsafe(hexToBin(txHex)).inputs.some(
        (i) => binToHex(i.outpointTransactionHash) === offer.offerTxid && i.outpointIndex === offer.markerVout,
      );
    } catch {
      return false;
    }
  }

  /**
   * The txid of the transaction that spent the offer's marker, read from the marker address's history; undefined
   * when the provider keeps no history or the lookup fails. Only the transactions after the offer's are read, the
   * newest first, at most MARKER_SPENDER_LOOKUPS of them.
   */
  private async findMarkerSpender(offer: Pick<StoredOffer, 'offerTxid' | 'markerAddress' | 'markerVout'>): Promise<string | undefined> {
    const provider = this.options.provider as NetworkProvider & Partial<WithHistory>;
    if (typeof provider.performRequest !== 'function') return undefined;
    try {
      const history = await provider.performRequest('blockchain.address.get_history', offer.markerAddress);
      if (!Array.isArray(history)) return undefined;
      const txids = (history as { tx_hash?: unknown }[])
        .map((h) => h.tx_hash)
        .filter((h): h is string => typeof h === 'string');
      const after = txids.slice(txids.indexOf(offer.offerTxid) + 1).reverse().slice(0, MARKER_SPENDER_LOOKUPS);
      for (const txid of after) {
        if (this.spendsMarker(await provider.getRawTransaction(txid), offer)) return txid;
      }
    } catch {
      // A missing link is better than a failed close.
    }
    return undefined;
  }

  async getOffer(offerTxid: string): Promise<OfferView | null> {
    const offer = await this.options.storage.getOffer(offerTxid);
    if (!offer) return null;
    return (await this.toOfferViews([offer]))[0];
  }

  async getOfferDocumentByHash(contentHash: string): Promise<string | null> {
    const offer = await this.options.storage.getOfferByHash(contentHash);
    return offer ? offer.offerJson : null;
  }

  /**
   * Null when the lookup failed: an unreachable indexer must never close an offer. Grouped by address, so each
   * address is asked once however many offers it holds.
   */
  private async spentMarkers(offers: Pick<StoredOffer, 'offerTxid' | 'markerAddress' | 'markerVout'>[]): Promise<Set<string> | null> {
    const spent = new Set<string>();
    try {
      const byAddress = new Map<string, typeof offers>();
      for (const o of offers) byAddress.set(o.markerAddress, [...(byAddress.get(o.markerAddress) ?? []), o]);
      await Promise.all(
        [...byAddress].map(async ([address, group]) => {
          const utxos = await this.options.provider.getUtxos(address);
          for (const o of group) {
            if (!utxos.some((u) => u.txid === o.offerTxid && u.vout === o.markerVout)) spent.add(o.offerTxid);
          }
        }),
      );
    } catch {
      return null;
    }
    return spent;
  }

  /**
   * Records as closed the offers whose marker is gone, among those not looked at for a while. Returns every offer
   * as it left them, so the listing that asked for the check need not read them again.
   */
  private async closeOffersWithSpentMarkers(): Promise<StoredOffer[]> {
    const now = this.nowSeconds();
    const offers = await this.options.storage.listOffers();
    // Offers closed before their closing txid was recorded get it filled in, each tried once per process.
    const unlinked = offers
      .filter((o) => o.status === 'Closed' && o.markerAddress && !o.closeTxid && !this.spenderLookedUp.has(o.offerTxid))
      .slice(0, MARKER_BACKFILL_PER_SWEEP);
    for (const offer of unlinked) {
      this.spenderLookedUp.add(offer.offerTxid);
      const closeTxid = await this.findMarkerSpender(offer);
      if (closeTxid) {
        offer.closeTxid = closeTxid;
        await this.options.storage.saveOffer(offer);
      }
    }
    const due = offers.filter(
      (o) =>
        o.status !== 'Closed' &&
        o.markerAddress &&
        now - o.createdAt >= MARKER_GRACE_SEC &&
        now - (this.markerCheckedAt.get(o.offerTxid) ?? 0) >= MARKER_RECHECK_SEC,
    );
    if (due.length === 0) return offers;
    const spent = await this.spentMarkers(due);
    if (!spent) return offers;
    for (const offer of due) {
      if (!spent.has(offer.offerTxid)) {
        this.markerCheckedAt.set(offer.offerTxid, now);
        continue;
      }
      this.markerCheckedAt.delete(offer.offerTxid);
      offer.status = 'Closed';
      offer.closeTxid = await this.findMarkerSpender(offer);
      offer.updatedAt = now;
      await this.options.storage.saveOffer(offer);
    }
    return offers;
  }

  /**
   * Runs the marker check, joined if one is under way, and waits for it at most the listing's budget. Returns the
   * offers it read, or null when they have to be read again: the check was slow or failed, or it had started before
   * this call and may have missed an offer published since.
   */
  private async refreshOfferMarkers(): Promise<StoredOffer[] | null> {
    const joined = this.markerSweep !== null;
    if (!this.markerSweep) {
      this.markerSweep = this.closeOffersWithSpentMarkers()
        .catch(() => null)
        .finally(() => {
          this.markerSweep = null;
        });
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>((r) => (timer = setTimeout(() => r(null), MARKER_CHECK_BUDGET_MS)));
    const offers = await Promise.race([this.markerSweep, late]);
    clearTimeout(timer);
    return joined ? null : offers;
  }

  async listOffers(options?: { onlyOpen?: boolean }): Promise<OfferView[]> {
    const offers = (await this.refreshOfferMarkers()) ?? (await this.options.storage.listOffers());
    const views = await this.toOfferViews(offers);
    if (options?.onlyOpen) {
      return views.filter((v) => v.status === 'Published');
    }
    return views;
  }

  // --- Trades (Section 2.2, 3.3, 4, 5, 6 & 7) ---

  private sanitizeTrade(trade: StoredTrade, viewerIdentity?: string, isArbiter = false): StoredTrade {
    const copy = structuredClone(trade);
    // Until the deposit is checked it could be spent another way, so the buyer has nothing to pay to: neither now nor in
    // a dispute opened before.
    const unchecked = (copy.status === 'Funded' || copy.status === 'Disputed') && copy.paymentDeadline === undefined;
    const revealedStates = new Set([
      'Funded',
      'Paid',
      'Disputed',
      'Released',
      'Cancelled',
      'ResolvedBuyer',
      'ResolvedSeller',
      'Refunded',
    ]);
    // Payment details are revealed only once the deposit is checked (sections 2.2 and 6).
    if (!revealedStates.has(copy.status) || (unchecked && !isArbiter)) {
      delete copy.encryptedPaymentDetails;
    }
    // The shared trade key is only visible to the arbiter in a dispute (section 6).
    if (!isArbiter) {
      delete copy.sharedTradeKeyHex;
      delete copy.disputeKeys;
      delete copy.disputeDetailsKeys;
      delete copy.pendingFundingTxHex;
    }
    return copy;
  }

  // --- Push subscriptions (src/server/push.ts) ---

  static readonly MAX_PUSH_SUBSCRIPTIONS = 10;

  async savePushSubscription(params: {
    identity: string;
    endpoint: string;
    p256dh: string;
    auth: string;
    lang?: string;
  }): Promise<void> {
    if (!isPushEndpoint(params.endpoint)) {
      throw new Error("The push endpoint is not one of the browsers' push services");
    }
    // A P-256 public key (65 bytes) and a 16-byte secret, in base64url.
    if (!/^[A-Za-z0-9_-]{86,88}={0,2}$/.test(params.p256dh) || !/^[A-Za-z0-9_-]{22,24}={0,2}$/.test(params.auth)) {
      throw new Error('The push subscription keys are not valid');
    }
    const storage = this.options.storage;
    const existing = (await storage.listPushSubscriptions(params.identity)).filter((s) => s.endpoint !== params.endpoint);
    // A handful of browsers per person; the oldest goes when another one arrives.
    const surplus = existing.sort((a, b) => a.createdAt - b.createdAt).slice(0, Math.max(0, existing.length - CampfireService.MAX_PUSH_SUBSCRIPTIONS + 1));
    for (const old of surplus) await storage.deletePushSubscription(old.endpoint);
    await storage.savePushSubscription({
      endpoint: params.endpoint,
      identity: params.identity,
      p256dh: params.p256dh,
      auth: params.auth,
      lang: params.lang === 'es' ? 'es' : 'en',
      createdAt: this.nowSeconds(),
    });
  }

  // Only the identity a browser subscribed for can remove it.
  async deletePushSubscription(params: { identity: string; endpoint: string }): Promise<void> {
    const mine = await this.options.storage.listPushSubscriptions(params.identity);
    if (mine.some((s) => s.endpoint === params.endpoint)) await this.options.storage.deletePushSubscription(params.endpoint);
  }

  // Tells whoever should hear about a trade event. A notification that fails is lost, never the action behind it.
  private async notify(trade: StoredTrade, event: TradeEvent, by?: TradeRole): Promise<void> {
    if (!this.options.notifier) return;
    try {
      await this.options.notifier.notify(trade, event, by);
    } catch {
      // Notifications are a convenience: the trade page shows the same state.
    }
  }

  /**
   * Records something that already happened (a transaction was broadcast), so it cannot be given up when another
   * request saved the trade in between: `change` is applied again to the record as it is now. It returns false when
   * there is nothing left to record. `changed` says whether this call was the one that recorded it.
   */
  private async recordOnTrade(
    trade: StoredTrade,
    change: (trade: StoredTrade) => boolean,
  ): Promise<{ trade: StoredTrade; changed: boolean }> {
    for (let attempt = 1; ; attempt++) {
      if (!change(trade)) return { trade, changed: false };
      try {
        await this.options.storage.saveTrade(trade);
        return { trade, changed: true };
      } catch (err) {
        if (!(err instanceof TradeChangedError) || attempt >= MAX_SAVE_ATTEMPTS) throw err;
        trade = (await this.options.storage.getTrade(trade.id)) ?? trade;
      }
    }
  }

  // Evaluates quote expiry, funding-window expiry and payment-window expiry (lazy evaluation on read/action).
  // If another request changed the trade meanwhile, the deadlines are evaluated again on what it left.
  // `fresh` looks a waiting deposit up now, even if it was looked up a moment ago.
  private async evaluateDeadlines(trade: StoredTrade, fresh = false): Promise<StoredTrade> {
    let current: StoredTrade | null = trade;
    return retryIfChanged(async () => {
      const read: StoredTrade = current ?? (await this.options.storage.getTrade(trade.id)) ?? trade;
      current = null;
      return this.applyDeadlines(read, fresh);
    });
  }

  private async applyDeadlines(trade: StoredTrade, fresh: boolean): Promise<StoredTrade> {
    const now = this.nowSeconds();

    if (trade.status === 'Funded' && trade.paymentDeadline === undefined) {
      return this.followDeposit(trade, now, fresh);
    }

    const requestEnds = trade.requestExpiresAt ?? trade.quoteExpiresAt;
    if (trade.status === 'Requested' && requestEnds && now > requestEnds) {
      trade.status = 'Dropped';
      trade.updatedAt = now;
      await this.options.storage.saveTrade(trade);
      return trade;
    }

    if (trade.status === 'Accepted' && trade.fundingDeadline && now > trade.fundingDeadline) {
      trade.status = 'Dropped';
      trade.updatedAt = now;
      await this.options.storage.saveTrade(trade);
      return trade;
    }

    // Section 2.2 & 7.3: When the payment window ends and the buyer has not marked the trade as paid,
    // the arbiter automatically issues a signed verdict for the seller (`0x02`) and broadcasts `arbitrate`.
    if (trade.status === 'Funded' && trade.paymentDeadline && now > trade.paymentDeadline && trade.tradeId && trade.terms) {
      const sig = signVerdict(this.arbiterPrivateKey, trade.tradeId, VERDICT_SELLER);
      trade.verdict = VERDICT_SELLER;
      trade.verdictSignature = binToHex(sig);
      trade.verdictReason = 'Payment window expired without buyer marking fiat as sent';
      trade.verdictIssuedAt = now;
      trade.status = 'ResolvedSeller';
      trade.updatedAt = now;
      trade.completedAt = now;
      // Saved before it is broadcast: if the buyer marked the payment as sent meanwhile, saving fails and the coins
      // stay in the escrow. A broadcast that fails afterwards is retried below, on the next read.
      await this.options.storage.saveTrade(trade);
      trade = await this.broadcastStoredVerdict(trade, now);
      await this.notify(trade, 'resolved');
      return trade;
    }

    // A verdict whose `arbitrate` broadcast failed earlier is retried on every read, so the escrow
    // never stays locked until `refundTime` because of a transient network error.
    if (
      (trade.status === 'ResolvedSeller' || trade.status === 'ResolvedBuyer') &&
      trade.verdict &&
      trade.verdictSignature &&
      !trade.settlementTxid
    ) {
      return this.broadcastStoredVerdict(trade, now);
    }

    return trade;
  }

  private readonly depositChecks = new Map<string, number>();

  /**
   * The payment window starts when the deposit is in a block or, for a payment up to FAST_PAYMENT_MAX_USD, when
   * several nodes have it. Until then the seller could still spend the same coins another way, and nothing would warn
   * the buyer: nodes make no double-spend proof for the signatures of WizardConnect wallets, which use SIGHASH_UTXOS
   * (section 2.2).
   */
  private async followDeposit(trade: StoredTrade, now: number, fresh: boolean): Promise<StoredTrade> {
    const checkedAt = this.depositChecks.get(trade.id);
    if (!fresh && checkedAt !== undefined && now - checkedAt < DEPOSIT_CHECK_SEC) return trade;
    // A look before the deposit had time to reach the nodes must not put off the one that asks them.
    if (now - (trade.fundedAt ?? now) >= DEPOSIT_SPREAD_SEC) this.depositChecks.set(trade.id, now);

    const deposit = await this.lookUpDeposit(trade);
    const seen = deposit === 'waiting' && (await this.seenByNodes(trade, now));
    if (deposit === 'confirmed' || seen) {
      const offer = await this.options.storage.getOffer(trade.offerTxid);
      trade.payableAt = now;
      if (deposit === 'confirmed') trade.fundingConfirmations = 1;
      trade.paymentDeadline = now + (offer?.document.paymentWindowSec ?? 3600);
      trade.updatedAt = now;
      await this.options.storage.saveTrade(trade);
      this.depositChecks.delete(trade.id);
      await this.notify(trade, 'payable');
    } else if (deposit === 'missing' && now - (trade.fundedAt ?? now) > DEPOSIT_LOST_SEC) {
      // The coins went elsewhere. No window is running that would end the trade, so it ends here: nobody has paid.
      trade.status = 'Dropped';
      trade.updatedAt = now;
      await this.options.storage.saveTrade(trade);
      this.depositChecks.delete(trade.id);
    }
    return trade;
  }

  /** Whether a small payment can go ahead before a block: the deposit had time to spread and every node asked has it. */
  private async seenByNodes(trade: StoredTrade, now: number): Promise<boolean> {
    if (trade.waitsForBlock !== false || !trade.fundingTxid || !this.options.askNodes) return false;
    if (now - (trade.fundedAt ?? now) < DEPOSIT_SPREAD_SEC) return false;
    return (await this.options.askNodes(trade.fundingTxid)).clear;
  }

  /** Whether the payment is too large to be made before a block has the deposit. One that cannot be valued is. */
  private async mustWaitForBlock(trade: StoredTrade): Promise<boolean> {
    try {
      const { price } = await this.options.oracle.createQuote(`PUSD/${trade.fiat}`);
      return !(fiatInUsd(trade.fiatAmount, price) <= FAST_PAYMENT_MAX_USD);
    } catch {
      return true;
    }
  }

  /** Where the deposit is, from the history of the escrow address. `unknown` when the chain gave no answer. */
  private async lookUpDeposit(trade: StoredTrade): Promise<'confirmed' | 'waiting' | 'missing' | 'unknown'> {
    const provider = this.options.provider as NetworkProvider & Partial<WithHistory>;
    if (typeof provider.performRequest !== 'function' || !trade.escrowAddress) return 'unknown';
    try {
      const history = await provider.performRequest('blockchain.address.get_history', trade.escrowAddress);
      if (!Array.isArray(history)) return 'unknown';
      const deposit = (history as { tx_hash?: unknown; height?: unknown }[]).find((h) => h.tx_hash === trade.fundingTxid);
      if (!deposit) return 'missing';
      // 0, or -1 when it spends another unconfirmed transaction, until a block has it.
      return typeof deposit.height === 'number' && deposit.height > 0 ? 'confirmed' : 'waiting';
    } catch {
      return 'unknown';
    }
  }

  private async broadcastStoredVerdict(trade: StoredTrade, now: number): Promise<StoredTrade> {
    const txid = await this.tryBroadcastArbitrate(trade);
    if (!txid) return trade;
    const recorded = await this.recordOnTrade(trade, (t) => {
      if (t.settlementTxid) return false;
      t.settlementTxid = txid;
      t.updatedAt = now;
      return true;
    });
    return recorded.trade;
  }

  // Broadcasts `arbitrate` with the stored verdict if the escrow UTXO is unspent; returns undefined on any failure.
  private async tryBroadcastArbitrate(trade: StoredTrade): Promise<string | undefined> {
    if (!trade.terms || !trade.tradeId || !trade.verdict || !trade.verdictSignature) {
      return undefined;
    }
    try {
      const contract = createEscrowContract(trade.terms, trade.tradeId, this.options.provider);
      const utxos = await contract.getUtxos();
      const escrowUtxo = escrowUtxoOf(trade, utxos);
      if (!escrowUtxo) {
        return undefined;
      }
      const arb = buildArbitrateSpend({
        contract,
        utxo: escrowUtxo,
        arbiterSig: trade.verdictSignature,
        verdict: trade.verdict,
        buyerPayoutPkh: trade.terms.buyerPayoutPkh,
        sellerPayoutPkh: trade.terms.sellerPayoutPkh,
        tradeId: trade.tradeId,
        arbiterPk: trade.arbiterPk,
      });
      const details = await arb.builder.send();
      return details.txid;
    } catch {
      // The signed verdict stays stored, so the next read (or anyone else) can broadcast it.
      return undefined;
    }
  }

  // Checks that a party's keys derive from the xpubs it registered, so nobody can name keys it does not control.
  private async verifyParty(
    role: 'buyer' | 'seller',
    keys: { identity: string; pk: string; defiIndex: number; payoutPkh: string; receiveIndex: number; sessionPk: string },
  ): Promise<void> {
    const Role = role === 'buyer' ? 'Buyer' : 'Seller';
    const record = await this.options.storage.getIdentity(keys.identity);
    if (!record) {
      throw new Error(`${Role} identity is not registered`);
    }
    if (!verifyDerivedPubkey(record.defiXpub, keys.defiIndex, keys.pk)) {
      throw new Error(`${role}Pk does not match ${role} defi xpub at ${role}DefiIndex`);
    }
    if (!verifyDerivedPayoutPkh(record.receiveXpub, keys.receiveIndex, keys.payoutPkh)) {
      throw new Error(`${role}PayoutPkh does not match ${role} receive xpub at ${role}ReceiveIndex`);
    }
    if (!isCompressedPubkeyHex(keys.sessionPk)) {
      throw new Error(`Invalid ${role}SessionPk`);
    }
  }

  // --- Service fees (protocol section 5.1) ---

  async getFeeRates(): Promise<FeeRates> {
    const stored = await this.options.storage.getSetting<FeeRates>(FEE_RATES_SETTING);
    return stored ? { arbiterBps: stored.arbiterBps, oracleBps: stored.oracleBps } : { ...DEFAULT_FEE_RATES };
  }

  // Only new trades use the new rates: a trade keeps the fees fixed when it was requested.
  async setFeeRates(rates: FeeRates): Promise<FeeRates> {
    const next = { arbiterBps: rates?.arbiterBps, oracleBps: rates?.oracleBps };
    validateFeeRates(next);
    await this.options.storage.saveSetting(FEE_RATES_SETTING, { ...next, updatedAt: this.nowSeconds() });
    return next;
  }

  // The oracle is paid only when the offer floats with the market, so it signed the trade's price.
  async feesFor(
    doc: Pick<OfferDocument, 'asset' | 'assetDecimals' | 'arbiter' | 'oracle'> & { price: Pick<OfferDocument['price'], 'type'> },
    amount: string,
    rates?: FeeRates,
  ): Promise<TradeFee[]> {
    rates ??= await this.getFeeRates();
    const oraclePk = doc.price.type === 'floating' ? doc.oracle?.toLowerCase() : undefined;
    if (rates.arbiterBps === 0 && (rates.oracleBps === 0 || !oraclePk)) return [];
    const isPusd = doc.asset.toLowerCase() === PUSD_CATEGORY;
    const bchUsd = isPusd ? (await this.options.oracle.createQuote('BCH/USD')).price : undefined;
    const valueSats = tradeValueSats({ asset: doc.asset, amount, assetDecimals: doc.assetDecimals, bchUsd });
    return computeTradeFees({ valueSats, rates, arbiterPk: doc.arbiter.toLowerCase(), oraclePk });
  }

  // The open offer a trade is requested from, with the amount checked against its range.
  private async offerToTake(offerTxid: string, side: 'sell' | 'buy', amount: string, takerIdentity: string): Promise<OfferView> {
    const offerView = await this.getOffer(offerTxid);
    if (!offerView) {
      throw new Error('Offer not found');
    }
    // The page hides the button on one's own offer, but another tab or a direct request would get past it. Checked
    // here too: a trade with oneself would count twice towards reputation without anyone else taking part.
    if (offerView.sellerIdentity === takerIdentity) {
      throw new Error('This is your own offer: someone else has to take it');
    }
    if (offerView.status === 'Dormant') {
      throw new Error(`The publisher has not been to Campfire for ${DORMANT_AFTER_SEC / 86_400} days, so this offer cannot be taken until they come back`);
    }
    if (offerView.status !== 'Published') {
      throw new Error(`Offer is not open (status: ${offerView.status})`);
    }
    // A listing may be up to a minute old: the marker is looked for once more before anyone commits to a trade.
    if (offerView.markerAddress && this.nowSeconds() - offerView.createdAt >= MARKER_GRACE_SEC) {
      const spent = await this.spentMarkers([offerView]);
      if (spent?.has(offerTxid)) {
        const stored = await this.options.storage.getOffer(offerTxid);
        if (stored) await this.options.storage.saveOffer({ ...stored, status: 'Closed', updatedAt: this.nowSeconds() });
        throw new Error('Offer is not open (status: Closed)');
      }
    }
    if (offerView.document.side !== side) {
      throw new Error(
        side === 'sell'
          ? 'This is a buy offer: a seller takes it, not a buyer'
          : 'This is a sell offer: a buyer takes it, not a seller',
      );
    }
    const amountBig = BigInt(amount);
    if (amountBig < BigInt(offerView.document.min) || amountBig > BigInt(offerView.document.max)) {
      throw new Error(`Requested amount ${amount} is outside offer range [${offerView.document.min}, ${offerView.document.max}]`);
    }
    return offerView;
  }

  // The price of the trade: signed quote and margin for a floating offer, the fixed price otherwise. A floating
  // quote taken here is the reference the taker agreed to; the price is quoted again when the publisher accepts.
  // A buyer who takes a sell offer also pays the service fees back, as buyerFeeBps on top of the price.
  private async priceRequest(doc: OfferDocument, amount: string, now: number, buyerFeeBps?: number) {
    const requestExpiresAt = now + REQUEST_WINDOW_SEC;
    if (doc.price.type === 'floating') {
      const quote = await this.options.oracle.createQuote(doc.price.pair);
      const marginBps = doc.price.marginBps;
      return {
        quote,
        marginBps,
        requestExpiresAt,
        fiatAmount: computeFiatAmount({ amount, assetDecimals: doc.assetDecimals, unitPrice: quote.price, marginBps, buyerFeeBps }),
      };
    }
    return {
      quote: undefined,
      marginBps: undefined,
      requestExpiresAt,
      fiatAmount: computeFiatAmount({ amount, assetDecimals: doc.assetDecimals, unitPrice: doc.price.value, buyerFeeBps }),
    };
  }

  /**
   * Quotes a floating price again at acceptance. The trade takes the new quote; if it moved against the taker by more
   * than REQUOTE_MAX_MOVE_BPS since the price the taker last agreed to, the trade is marked as repriced and the
   * publisher cannot accept until the taker confirms. Against the taker means up for a buyer, who pays more fiat,
   * and down for a seller, who receives less. A move in the taker's favour needs no confirmation: the publisher sees
   * the live price as they accept.
   */
  private async requote(trade: StoredTrade, now: number): Promise<'ok' | 'repriced'> {
    if (!trade.quote || trade.marginBps === undefined) return 'ok';
    const previous = trade.quote;
    const quote = await this.options.oracle.createQuote(previous.pair);
    const before = Number(previous.price);
    const after = Number(quote.price);
    const takerIsBuyer = (trade.side ?? 'sell') === 'sell';
    const move = ((after - before) / before) * 10_000;
    const against = takerIsBuyer ? move : -move;
    trade.quote = quote;
    trade.fiatAmount = computeFiatAmount({
      amount: trade.amount,
      assetDecimals: trade.assetDecimals,
      unitPrice: quote.price,
      marginBps: trade.marginBps,
      buyerFeeBps: trade.buyerFeeBps,
    });
    if (against > REQUOTE_MAX_MOVE_BPS) {
      trade.repricedAt = now;
      // The taker gets a fresh hour to confirm, and the publisher another after that.
      trade.requestExpiresAt = now + REQUEST_WINDOW_SEC;
      trade.updatedAt = now;
      await this.options.storage.saveTrade(trade);
      await this.notify(trade, 'repriced');
      return 'repriced';
    }
    return 'ok';
  }

  // A buyer takes a sell offer: the trade starts with the buyer's keys and waits for the seller to accept.
  async requestTrade(params: {
    offerTxid: string;
    buyerIdentity: string;
    amount: string;
    buyerPk: string;
    buyerDefiIndex: number;
    buyerPayoutPkh: string;
    buyerReceiveIndex: number;
    buyerSessionPk: string;
  }): Promise<StoredTrade> {
    const offerView = await this.offerToTake(params.offerTxid, 'sell', params.amount, params.buyerIdentity);
    await this.verifyParty('buyer', {
      identity: params.buyerIdentity,
      pk: params.buyerPk,
      defiIndex: params.buyerDefiIndex,
      payoutPkh: params.buyerPayoutPkh,
      receiveIndex: params.buyerReceiveIndex,
      sessionPk: params.buyerSessionPk,
    });

    const now = this.nowSeconds();
    const doc = offerView.document;
    // The buyer took the offer, so the buyer bears the fees: the seller still pays them in the deposit, and the
    // buyer pays them back inside the fiat amount. The publisher pays nothing for having offered liquidity.
    const rates = await this.getFeeRates();
    const fees = await this.feesFor(doc, params.amount, rates);
    const buyerFeeBps = feeBpsOf(fees, rates) || undefined;
    const trade: StoredTrade = {
      id: binToHex(randomBytes(16)),
      offerTxid: offerView.offerTxid,
      side: 'sell',
      sellerIdentity: offerView.sellerIdentity,
      buyerIdentity: params.buyerIdentity,
      status: 'Requested',
      asset: doc.asset,
      assetDecimals: doc.assetDecimals,
      amount: params.amount,
      fiat: doc.fiat,
      ...(await this.priceRequest(doc, params.amount, now, buyerFeeBps)),
      buyerPk: params.buyerPk.toLowerCase(),
      buyerDefiIndex: params.buyerDefiIndex,
      buyerPayoutPkh: params.buyerPayoutPkh.toLowerCase(),
      buyerReceiveIndex: params.buyerReceiveIndex,
      buyerSessionPk: params.buyerSessionPk.toLowerCase(),
      arbiterPk: doc.arbiter.toLowerCase(),
      oraclePk: doc.oracle?.toLowerCase(),
      fees,
      ...(buyerFeeBps ? { buyerFeeBps } : {}),
      createdAt: now,
      updatedAt: now,
    };

    await this.options.storage.saveTrade(trade);
    await this.notify(trade, 'requested');
    return this.sanitizeTrade(trade, params.buyerIdentity);
  }

  // A seller takes a buy offer and chooses the amount. The trade starts with the seller's keys; the buyer who
  // published the offer accepts with their own, and only then is there an escrow to deposit into.
  async requestBuyOfferTrade(params: {
    offerTxid: string;
    sellerIdentity: string;
    amount: string;
    sellerPk: string;
    sellerDefiIndex: number;
    sellerPayoutPkh: string;
    sellerReceiveIndex: number;
    sellerSessionPk: string;
  }): Promise<StoredTrade> {
    const offerView = await this.offerToTake(params.offerTxid, 'buy', params.amount, params.sellerIdentity);
    await this.verifyParty('seller', {
      identity: params.sellerIdentity,
      pk: params.sellerPk,
      defiIndex: params.sellerDefiIndex,
      payoutPkh: params.sellerPayoutPkh,
      receiveIndex: params.sellerReceiveIndex,
      sessionPk: params.sellerSessionPk,
    });

    const now = this.nowSeconds();
    const doc = offerView.document;
    // The seller took the offer, so the seller bears the fees, paid in the deposit; the buyer pays the price only.
    const trade: StoredTrade = {
      id: binToHex(randomBytes(16)),
      offerTxid: offerView.offerTxid,
      side: 'buy',
      // The publisher of a buy offer is the buyer.
      buyerIdentity: offerView.sellerIdentity,
      sellerIdentity: params.sellerIdentity,
      status: 'Requested',
      asset: doc.asset,
      assetDecimals: doc.assetDecimals,
      amount: params.amount,
      fiat: doc.fiat,
      ...(await this.priceRequest(doc, params.amount, now)),
      sellerPk: params.sellerPk.toLowerCase(),
      sellerDefiIndex: params.sellerDefiIndex,
      sellerPayoutPkh: params.sellerPayoutPkh.toLowerCase(),
      sellerReceiveIndex: params.sellerReceiveIndex,
      sellerSessionPk: params.sellerSessionPk.toLowerCase(),
      arbiterPk: doc.arbiter.toLowerCase(),
      oraclePk: doc.oracle?.toLowerCase(),
      fees: await this.feesFor(doc, params.amount),
      createdAt: now,
      updatedAt: now,
    };

    await this.options.storage.saveTrade(trade);
    await this.notify(trade, 'requested');
    return this.sanitizeTrade(trade, params.sellerIdentity);
  }

  // Fixes the terms once both sets of keys are known, and so the trade id and the escrow address. The same
  // code serves both kinds of offer, so what is hashed cannot drift between them.
  private async settleTerms(
    trade: StoredTrade,
    seller: { pk: string; defiIndex: number; payoutPkh: string; receiveIndex: number; sessionPk: string },
    buyer: { pk: string; defiIndex: number; payoutPkh: string; receiveIndex: number; sessionPk: string },
    options: { refundTime?: number; nonce?: string; encryptedPaymentDetails?: string },
  ): Promise<StoredTrade> {
    const now = this.nowSeconds();
    if (trade.repricedAt) {
      throw new Error('The price moved since the request: the person who took the offer has to confirm the new price first');
    }
    // The party who accepts may set refundTime. Too soon and `refund` would hand the seller the coins back after the
    // buyer paid; too late and the seller's coins stay locked for years if the arbiter disappears.
    if (
      options.refundTime !== undefined &&
      (!Number.isInteger(options.refundTime) ||
        options.refundTime < now + MIN_REFUND_DELAY_SEC ||
        options.refundTime > now + MAX_REFUND_DELAY_SEC)
    ) {
      throw new Error('refundTime must be between 7 and 30 days after acceptance');
    }
    const refundTime = options.refundTime ?? now + DEFAULT_REFUND_DELAY_SEC;
    const nonce = options.nonce ?? binToHex(randomBytes(8));
    // A request may have waited up to an hour: the terms take today's price, not the one quoted at the request.
    if ((await this.requote(trade, now)) === 'repriced') return trade;

    const terms: TradeTerms = {
      v: 1,
      offerTxid: trade.offerTxid,
      asset: trade.asset,
      amount: trade.amount,
      fiat: trade.fiat,
      fiatAmount: trade.fiatAmount,
      ...(trade.quote ? { quote: trade.quote, marginBps: trade.marginBps, oraclePk: trade.oraclePk } : {}),
      sellerPk: seller.pk.toLowerCase(),
      buyerPk: buyer.pk.toLowerCase(),
      arbiterPk: trade.arbiterPk,
      sellerPayoutPkh: seller.payoutPkh.toLowerCase(),
      buyerPayoutPkh: buyer.payoutPkh.toLowerCase(),
      sellerSessionPk: seller.sessionPk.toLowerCase(),
      buyerSessionPk: buyer.sessionPk.toLowerCase(),
      refundTime,
      nonce,
      ...(trade.fees && trade.fees.length > 0 ? { fees: trade.fees } : {}),
      ...(trade.buyerFeeBps ? { buyerFeeBps: trade.buyerFeeBps } : {}),
    };

    const termsJson = JSON.stringify(terms);
    const tradeId = binToHex(computeTradeId(termsJson)).toLowerCase();
    const contract = createEscrowContract(terms, tradeId, this.options.provider);

    trade.tradeId = tradeId;
    trade.status = 'Accepted';
    trade.sellerPk = terms.sellerPk;
    trade.sellerDefiIndex = seller.defiIndex;
    trade.sellerPayoutPkh = terms.sellerPayoutPkh;
    trade.sellerReceiveIndex = seller.receiveIndex;
    trade.sellerSessionPk = terms.sellerSessionPk;
    trade.buyerPk = terms.buyerPk;
    trade.buyerDefiIndex = buyer.defiIndex;
    trade.buyerPayoutPkh = terms.buyerPayoutPkh;
    trade.buyerReceiveIndex = buyer.receiveIndex;
    trade.buyerSessionPk = terms.buyerSessionPk;
    trade.refundTime = refundTime;
    trade.nonce = nonce;
    trade.terms = terms;
    trade.termsJson = termsJson;
    trade.escrowAddress = contract.address;
    trade.escrowTokenAddress = contract.tokenAddress;
    if (options.encryptedPaymentDetails) {
      trade.encryptedPaymentDetails = options.encryptedPaymentDetails;
    }
    trade.fundingDeadline = now + FUNDING_WINDOW_SEC;
    trade.updatedAt = now;

    await this.options.storage.saveTrade(trade);
    await this.notify(trade, 'accepted');
    return trade;
  }

  // The seller of a sell offer accepts a buyer's request, with the payment details for that buyer.
  async acceptTrade(params: {
    tradeRecordId: string;
    sellerIdentity: string;
    sellerPk: string;
    sellerDefiIndex: number;
    sellerPayoutPkh: string;
    sellerReceiveIndex: number;
    sellerSessionPk: string;
    encryptedPaymentDetails: string;
    refundTime?: number;
    nonce?: string;
  }): Promise<StoredTrade> {
    return retryIfChanged(async () => {
      let trade = await this.options.storage.getTrade(params.tradeRecordId);
      if (!trade) {
        throw new Error('Trade not found');
      }
      trade = await this.evaluateDeadlines(trade);
      if (trade.status !== 'Requested') {
        throw new Error(`Trade cannot be accepted in state "${trade.status}"`);
      }
      if (trade.side === 'buy') {
        throw new Error('The request on a buy offer is accepted by the buyer who published it');
      }
      if (trade.sellerIdentity !== params.sellerIdentity) {
        throw new Error('Only the offer seller can accept this trade');
      }
      if (!params.encryptedPaymentDetails || params.encryptedPaymentDetails.trim().length === 0) {
        throw new Error('Seller must provide encryptedPaymentDetails on acceptance');
      }
      await this.verifyParty('seller', {
        identity: params.sellerIdentity,
        pk: params.sellerPk,
        defiIndex: params.sellerDefiIndex,
        payoutPkh: params.sellerPayoutPkh,
        receiveIndex: params.sellerReceiveIndex,
        sessionPk: params.sellerSessionPk,
      });
      if (!trade.buyerPk || trade.buyerDefiIndex === undefined || !trade.buyerPayoutPkh || trade.buyerReceiveIndex === undefined || !trade.buyerSessionPk) {
        throw new Error('The buyer keys of this trade are missing');
      }

      const settled = await this.settleTerms(
        trade,
        { pk: params.sellerPk, defiIndex: params.sellerDefiIndex, payoutPkh: params.sellerPayoutPkh, receiveIndex: params.sellerReceiveIndex, sessionPk: params.sellerSessionPk },
        { pk: trade.buyerPk, defiIndex: trade.buyerDefiIndex, payoutPkh: trade.buyerPayoutPkh, receiveIndex: trade.buyerReceiveIndex, sessionPk: trade.buyerSessionPk },
        { refundTime: params.refundTime, nonce: params.nonce, encryptedPaymentDetails: params.encryptedPaymentDetails },
      );
      return this.sanitizeTrade(settled, params.sellerIdentity);
    });
  }

  // The buyer who published a buy offer accepts a seller's request with their own keys. The payment details
  // come later, with the seller's deposit, because only then does the seller know who they are paying.
  async acceptBuyOfferTrade(params: {
    tradeRecordId: string;
    buyerIdentity: string;
    buyerPk: string;
    buyerDefiIndex: number;
    buyerPayoutPkh: string;
    buyerReceiveIndex: number;
    buyerSessionPk: string;
    refundTime?: number;
    nonce?: string;
  }): Promise<StoredTrade> {
    return retryIfChanged(async () => {
      let trade = await this.options.storage.getTrade(params.tradeRecordId);
      if (!trade) {
        throw new Error('Trade not found');
      }
      trade = await this.evaluateDeadlines(trade);
      if (trade.status !== 'Requested') {
        throw new Error(`Trade cannot be accepted in state "${trade.status}"`);
      }
      if (trade.side !== 'buy') {
        throw new Error('The request on a sell offer is accepted by the seller who published it');
      }
      if (trade.buyerIdentity !== params.buyerIdentity) {
        throw new Error('Only the buyer who published this offer can accept the request');
      }
      await this.verifyParty('buyer', {
        identity: params.buyerIdentity,
        pk: params.buyerPk,
        defiIndex: params.buyerDefiIndex,
        payoutPkh: params.buyerPayoutPkh,
        receiveIndex: params.buyerReceiveIndex,
        sessionPk: params.buyerSessionPk,
      });
      if (!trade.sellerPk || trade.sellerDefiIndex === undefined || !trade.sellerPayoutPkh || trade.sellerReceiveIndex === undefined || !trade.sellerSessionPk) {
        throw new Error('The seller keys of this trade are missing');
      }

      const settled = await this.settleTerms(
        trade,
        { pk: trade.sellerPk, defiIndex: trade.sellerDefiIndex, payoutPkh: trade.sellerPayoutPkh, receiveIndex: trade.sellerReceiveIndex, sessionPk: trade.sellerSessionPk },
        { pk: params.buyerPk, defiIndex: params.buyerDefiIndex, payoutPkh: params.buyerPayoutPkh, receiveIndex: params.buyerReceiveIndex, sessionPk: params.buyerSessionPk },
        { refundTime: params.refundTime, nonce: params.nonce },
      );
      return this.sanitizeTrade(settled, params.buyerIdentity);
    });
  }

  // The publisher of the offer turns a request down: the seller on a sell offer, the buyer on a buy offer.
  async declineTrade(params: {
    tradeRecordId: string;
    identity: string;
  }): Promise<StoredTrade> {
    return retryIfChanged(async () => {
      let trade = await this.options.storage.getTrade(params.tradeRecordId);
      if (!trade) {
        throw new Error('Trade not found');
      }
      if (trade.side === 'buy') {
        if (trade.buyerIdentity !== params.identity) {
          throw new Error('Only the buyer who published this offer can decline this trade');
        }
      } else if (trade.sellerIdentity !== params.identity) {
        throw new Error('Only the seller can decline this trade');
      }
      // A request whose hour has passed has already lapsed: declining it would send a late notification.
      trade = await this.evaluateDeadlines(trade);
      if (trade.status !== 'Requested') {
        throw new Error(`Cannot decline trade in state "${trade.status}"`);
      }
      trade.status = 'Dropped';
      trade.updatedAt = this.nowSeconds();
      await this.options.storage.saveTrade(trade);
      await this.notify(trade, 'declined');
      return this.sanitizeTrade(trade, params.identity);
    });
  }

  // The one who asked takes the request back before it is accepted: the buyer on a sell offer, the seller on a buy
  // offer. Nothing is on-chain yet, so the trade simply ends, as when the publisher declines.
  async withdrawRequest(params: {
    tradeRecordId: string;
    identity: string;
  }): Promise<StoredTrade> {
    return retryIfChanged(async () => {
      const trade = await this.options.storage.getTrade(params.tradeRecordId);
      if (!trade) {
        throw new Error('Trade not found');
      }
      const requester = trade.side === 'buy' ? trade.sellerIdentity : trade.buyerIdentity;
      if (requester !== params.identity) {
        throw new Error('Only the person who sent this request can withdraw it');
      }
      if (trade.status !== 'Requested') {
        throw new Error(`Cannot withdraw a request for a trade in state "${trade.status}"`);
      }
      trade.status = 'Dropped';
      trade.withdrawnAt = this.nowSeconds();
      trade.updatedAt = trade.withdrawnAt;
      await this.options.storage.saveTrade(trade);
      return this.sanitizeTrade(trade, params.identity);
    });
  }

  // The taker agrees to a price that moved against them while the request waited (see requote). The publisher can
  // then accept, and the price is quoted once more; this confirmed price is the new reference for the cap.
  async confirmPrice(params: { tradeRecordId: string; identity: string }): Promise<StoredTrade> {
    return retryIfChanged(async () => {
      let trade = await this.options.storage.getTrade(params.tradeRecordId);
      if (!trade) {
        throw new Error('Trade not found');
      }
      trade = await this.evaluateDeadlines(trade);
      const taker = trade.side === 'buy' ? trade.sellerIdentity : trade.buyerIdentity;
      if (taker !== params.identity) {
        throw new Error('Only the person who took the offer can confirm the new price');
      }
      if (trade.status !== 'Requested' || !trade.repricedAt) {
        throw new Error('There is no new price to confirm');
      }
      const now = this.nowSeconds();
      delete trade.repricedAt;
      trade.requestExpiresAt = now + REQUEST_WINDOW_SEC;
      trade.updatedAt = now;
      await this.options.storage.saveTrade(trade);
      await this.notify(trade, 'priceConfirmed');
      return this.sanitizeTrade(trade, params.identity);
    });
  }

  // Nothing here takes the caller's word for the chain: the deposit is looked up at the escrow address, and how many
  // confirmations it has is not accepted from the request: the buyer pays on that answer (followDeposit).
  async confirmFunding(params: {
    idOrTradeId: string;
    fundingTxHex?: string;
    // Buy offers: the seller sends the payment details, encrypted for the buyer and signed with the seller's
    // session key, along with the deposit.
    encryptedPaymentDetails?: string;
    paymentDetailsSignature?: string;
  }): Promise<StoredTrade> {
    let trade = await this.options.storage.getTrade(params.idOrTradeId);
    if (!trade) {
      throw new Error('Trade not found');
    }
    trade = await this.evaluateDeadlines(trade);
    if (trade.status !== 'Accepted' && trade.status !== 'Funded') {
      throw new Error(`Cannot record funding for trade in state "${trade.status}"`);
    }
    if (!trade.terms || !trade.tradeId) {
      throw new Error('Trade terms are incomplete');
    }
    // The txid of the deposit sent with this request, so the escrow coin that counts is the one it created.
    let sentTxid: string | undefined;
    if (params.fundingTxHex) {
      try {
        sentTxid = hashTransaction(hexToBin(params.fundingTxHex));
      } catch {
        throw new Error('The funding transaction could not be read');
      }
    }
    if (sentTxid && trade.status === 'Funded') {
      // Once funded, the deposit is the one already recorded. The same one again is a retry after a lost answer;
      // any other would only be broadcast for nothing or, worse, be taken for the deposit.
      if (sentTxid !== trade.fundingTxid) throw new Error('The deposit for this trade is already recorded');
      return this.sanitizeTrade(trade);
    }
    const details = params.encryptedPaymentDetails?.trim();
    if (trade.status === 'Funded') {
      // Nothing is left to record, so nothing is saved: this route needs no session, and saving here would let anyone
      // compete with the buyer marking the payment as sent. The details the buyer may already have paid to stay.
      if (details && details !== trade.encryptedPaymentDetails) {
        throw new Error('The payment details cannot change once the deposit is recorded');
      }
      return this.sanitizeTrade(trade);
    }

    // The payment details of a buy offer travel with the deposit. Every check on them comes before anything
    // is broadcast, so a rejected request never leaves a deposit on the network without details to go with it.
    // The arbiter cannot take the service's word for who wrote them, and the buyer can encrypt with the same key as the seller, so only the
    // signature by the seller's session key, committed in the terms, shows that the seller wrote them. Without it the
    // buyer could swap in an account of their own and show it to an arbiter as the one they paid.
    if (details) {
      if (trade.side !== 'buy') {
        throw new Error('The payment details of a sell offer are sent when the seller accepts');
      }
      if (
        !trade.sellerSessionPk ||
        !params.paymentDetailsSignature ||
        !verifyPaymentDetailsSignature(trade.sellerSessionPk, trade.tradeId, details, params.paymentDetailsSignature)
      ) {
        throw new Error("The payment details must be signed with the seller's session key");
      }
    }
    const needsDetails = trade.side === 'buy' && !trade.encryptedPaymentDetails && !details;
    if (needsDetails && params.fundingTxHex) {
      throw new Error('The seller must send the encrypted payment details with the deposit');
    }

    // The fees travel in the same transaction as the escrow output (section 5.1). A deposit without them is refused
    // before it is broadcast: once on the network, the escrow would stay locked until the refund time.
    const fees = trade.terms.fees;
    if (params.fundingTxHex && fees && fees.length > 0) {
      const problem = missingFundingFees(params.fundingTxHex, fees);
      if (problem) {
        throw new Error(`${problem}. Nothing was broadcast.`);
      }
    }

    if (params.fundingTxHex) {
      await this.options.provider.sendRawTransaction(params.fundingTxHex);
    }

    const contract = createEscrowContract(trade.terms, trade.tradeId, this.options.provider);
    // Right after a broadcast the indexer may not list the new UTXO yet, so look a few times.
    const attempts = params.fundingTxHex ? 4 : 1;
    const delayMs = this.options.fundingLookupDelayMs ?? 1000;
    let matchingUtxo: Awaited<ReturnType<typeof contract.getUtxos>>[number] | undefined;
    for (let attempt = 0; attempt < attempts && !matchingUtxo; attempt++) {
      if (attempt > 0 && delayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
      const utxos = await contract.getUtxos();
      // With a deposit in this request, only its own output counts: another coin at the address would not have paid
      // the fees that were checked above.
      matchingUtxo = utxos.find((u) => matchesEscrowFunding(u, trade.terms!) && (sentTxid === undefined || u.txid === sentTxid));
    }
    if (!matchingUtxo) {
      throw new Error(
        sentTxid
          ? 'The funding transaction does not create an escrow output with the required value and token terms'
          : 'No UTXO at the escrow address matches the required value and token terms',
      );
    }
    if (!params.fundingTxHex && fees && fees.length > 0) {
      // A deposit made outside this request: the transaction that created the escrow output must pay the fees too.
      const problem = missingFundingFees(await this.options.provider.getRawTransaction(matchingUtxo.txid), fees);
      if (problem) {
        throw new Error(`${problem}. The trade is not counted as funded.`);
      }
    }
    if (needsDetails) {
      // The deposit is already on the network (it was not sent through this request): the seller sends the
      // details with a second call, and the trade stays Accepted until they arrive.
      throw new Error('The seller must send the encrypted payment details with the deposit');
    }

    const waitsForBlock = await this.mustWaitForBlock(trade);
    const now = this.nowSeconds();

    const deposit = matchingUtxo;
    const { trade: recorded, changed } = await this.recordOnTrade(trade, (t) => {
      // Another request recorded this same deposit first; the buyer may have acted on it since.
      if (t.fundingTxid === deposit.txid && t.fundingVout === deposit.vout) return false;
      // The coins are in the escrow, so a funding window that ended while they were looked for does not end the trade
      // (only that window drops a trade that has terms).
      if (t.status !== 'Accepted' && t.status !== 'Dropped') {
        throw new Error('The deposit for this trade is already recorded');
      }
      if (details) {
        t.encryptedPaymentDetails = details;
        t.paymentDetailsSignature = params.paymentDetailsSignature!.toLowerCase();
      }
      t.status = 'Funded';
      t.fundingTxid = deposit.txid;
      t.fundingVout = deposit.vout;
      t.fundedAt = now;
      t.fundingConfirmations = 0;
      t.waitsForBlock = waitsForBlock;
      t.updatedAt = now;
      return true;
    });
    if (changed) await this.notify(recorded, 'funded');
    return this.sanitizeTrade(recorded);
  }

  async markPaid(params: {
    idOrTradeId: string;
    buyerIdentity: string;
  }): Promise<StoredTrade> {
    return retryIfChanged(async () => {
      let trade = await this.options.storage.getTrade(params.idOrTradeId);
      if (!trade) {
        throw new Error('Trade not found');
      }
      if (trade.buyerIdentity !== params.buyerIdentity) {
        throw new Error('Only the buyer can mark the fiat payment as sent');
      }
      trade = await this.evaluateDeadlines(trade, true);
      if (trade.status !== 'Funded') {
        throw new Error(`Trade cannot be marked as paid in state "${trade.status}"`);
      }
      if (trade.paymentDeadline === undefined) {
        throw new Error('The deposit has not been checked yet. Do not pay until Campfire says you can.');
      }
      const now = this.nowSeconds();
      trade.status = 'Paid';
      trade.paidAt = now;
      trade.updatedAt = now;
      await this.options.storage.saveTrade(trade);
      await this.notify(trade, 'paid');
      return this.sanitizeTrade(trade, params.buyerIdentity);
    });
  }

  async openDispute(params: {
    idOrTradeId: string;
    callerIdentity: string;
    reason?: string;
    sharedTradeKeyHex?: string;
    paymentDetailsKeyHex?: string;
  }): Promise<StoredTrade> {
    return retryIfChanged(async () => {
      let trade = await this.options.storage.getTrade(params.idOrTradeId);
      if (!trade) {
        throw new Error('Trade not found');
      }
      trade = await this.evaluateDeadlines(trade);
      if (trade.buyerIdentity !== params.callerIdentity && trade.sellerIdentity !== params.callerIdentity) {
        throw new Error('Only the buyer or the seller can open a dispute');
      }
      if (trade.status !== 'Funded' && trade.status !== 'Paid' && trade.status !== 'Disputed') {
        throw new Error(`Cannot open a dispute when trade is in state "${trade.status}"`);
      }
      const now = this.nowSeconds();
      // Opening a dispute again (the other party, or a retry) never rewrites who opened it or why: the arbiter reads
      // the opener's account as the opener wrote it.
      const opened = trade.status !== 'Disputed';
      if (opened) {
        trade.status = 'Disputed';
        trade.disputedBy = trade.buyerIdentity === params.callerIdentity ? 'buyer' : 'seller';
        if (params.reason) {
          trade.disputeReason = params.reason;
        }
      }
      const keyHex = (name: 'sharedTradeKeyHex' | 'paymentDetailsKeyHex') => {
        const bytes = params[name] ? toBytes(params[name], name) : undefined;
        if (bytes && bytes.length !== 32) {
          throw new Error(`${name} must be a 32-byte key in hex`);
        }
        return bytes && binToHex(bytes);
      };
      const role = trade.buyerIdentity === params.callerIdentity ? 'buyer' : 'seller';
      const offered = keyHex('sharedTradeKeyHex');
      if (offered) {
        // Each party fills only its own slot, so neither can replace the key the other handed over. Both parties
        // derive the same key, and the arbiter tries every key it holds (see decryptDisputedChatForArbiter).
        trade.disputeKeys = { ...trade.disputeKeys, [role]: offered };
        trade.sharedTradeKeyHex = trade.sharedTradeKeyHex ?? offered;
      }
      const detailsKey = keyHex('paymentDetailsKeyHex');
      if (detailsKey) {
        trade.disputeDetailsKeys = { ...trade.disputeDetailsKeys, [role]: detailsKey };
      }
      trade.disputedAt = trade.disputedAt ?? now;
      trade.updatedAt = now;
      await this.options.storage.saveTrade(trade);
      if (opened) await this.notify(trade, 'disputed', trade.disputedBy);
      return this.sanitizeTrade(trade, params.callerIdentity);
    });
  }

  async issueArbiterVerdict(params: {
    idOrTradeId: string;
    verdict: VerdictHex;
    reason?: string;
    broadcastOnChain?: boolean;
  }): Promise<StoredTrade> {
    const trade = await this.options.storage.getTrade(params.idOrTradeId);
    if (!trade) {
      throw new Error('Trade not found');
    }
    if (trade.status !== 'Disputed' && trade.status !== 'Funded' && trade.status !== 'Paid') {
      throw new Error(`Arbiter cannot issue a verdict for trade in state "${trade.status}"`);
    }
    if (!trade.terms || !trade.tradeId) {
      throw new Error('Trade terms are missing');
    }
    // Section 7.2: Arbiter verifies the oracle quote if floating.
    if (trade.terms.quote && trade.terms.oraclePk) {
      if (!verifyPriceQuote(trade.terms.quote, trade.terms.oraclePk)) {
        throw new Error('Trade quote failed oracle signature verification');
      }
      if (trade.terms.quote.timestamp > this.nowSeconds() + QUOTE_MAX_CLOCK_SKEW_SEC) {
        throw new Error('Trade quote is dated in the future');
      }
    }

    const sig = signVerdict(this.arbiterPrivateKey, trade.tradeId, params.verdict);
    const now = this.nowSeconds();
    let settlementTxid: string | undefined;

    if (params.broadcastOnChain ?? true) {
      const contract = createEscrowContract(trade.terms, trade.tradeId, this.options.provider);
      const utxos = await contract.getUtxos();
      const escrowUtxo = escrowUtxoOf(trade, utxos);
      if (!escrowUtxo) {
        throw new Error('Escrow UTXO not found on-chain for arbitrate broadcast');
      }
      const arb = buildArbitrateSpend({
        contract,
        utxo: escrowUtxo,
        arbiterSig: sig,
        verdict: params.verdict,
        buyerPayoutPkh: trade.terms.buyerPayoutPkh,
        sellerPayoutPkh: trade.terms.sellerPayoutPkh,
        tradeId: trade.tradeId,
        arbiterPk: this.arbiterPublicKeyHex,
      });
      const details = await arb.builder.send();
      settlementTxid = details.txid;
    }

    const { trade: resolved } = await this.recordOnTrade(trade, (t) => {
      // A verdict that was not broadcast has moved nothing: it does not replace how the trade ended meanwhile.
      if (!settlementTxid && TRADE_ENDED_STATES.has(t.status)) {
        throw new Error(`Arbiter cannot issue a verdict for trade in state "${t.status}"`);
      }
      t.verdict = params.verdict;
      t.verdictSignature = binToHex(sig);
      t.verdictReason = params.reason;
      t.verdictIssuedAt = now;
      if (settlementTxid) t.settlementTxid = settlementTxid;
      t.status = params.verdict === VERDICT_BUYER ? 'ResolvedBuyer' : 'ResolvedSeller';
      t.updatedAt = now;
      t.completedAt = now;
      return true;
    });
    await this.notify(resolved, 'resolved');
    return this.sanitizeTrade(resolved, undefined, true);
  }

  // Verifies and broadcasts (or executes) a settlement path: `release`, `cancel`, `arbitrate`, or `refund`.
  async settleEscrow(params: {
    idOrTradeId: string;
    path: 'release' | 'cancel' | 'arbitrate' | 'refund';
    signedTxHex?: string;
  }): Promise<StoredTrade> {
    const trade = await this.options.storage.getTrade(params.idOrTradeId);
    if (!trade || !trade.terms || !trade.tradeId) {
      throw new Error('Trade or trade terms not found');
    }
    // A resolved trade whose `arbitrate` was never broadcast can still be settled with its stored verdict.
    const pendingArbitrate =
      params.path === 'arbitrate' &&
      (trade.status === 'ResolvedSeller' || trade.status === 'ResolvedBuyer') &&
      !trade.settlementTxid;
    if (!['Funded', 'Paid', 'Disputed'].includes(trade.status) && !pendingArbitrate) {
      throw new Error(`Cannot settle escrow in state "${trade.status}"`);
    }

    const contract = createEscrowContract(trade.terms, trade.tradeId, this.options.provider);
    const utxos = await contract.getUtxos();
    const escrowUtxo = escrowUtxoOf(trade, utxos);
    if (!escrowUtxo) {
      throw new Error('Escrow UTXO is not available on-chain');
    }

    const now = this.nowSeconds();
    let txid: string;
    let status: TradeState;

    if (params.path === 'release') {
      if (!params.signedTxHex) {
        throw new Error('release requires signedTxHex from the seller wallet');
      }
      const expected = buildReleaseRequest({
        contract,
        utxo: escrowUtxo,
        buyerPayoutPkh: trade.terms.buyerPayoutPkh,
        sellerDefiIndex: trade.sellerDefiIndex ?? 0,
      });
      const mismatch = settlementMismatch(params.signedTxHex, expected.unsignedHex);
      if (mismatch) {
        throw new Error(`Signed release transaction rejected: ${mismatch}`);
      }
      const check = verifySignedContractSpend(params.signedTxHex, expected.sourceOutputs);
      if (!check.valid) {
        throw new Error(`Signed release transaction failed VM verification: ${check.error}`);
      }
      txid = await this.options.provider.sendRawTransaction(params.signedTxHex);
      status = 'Released';
    } else if (params.path === 'cancel') {
      if (!params.signedTxHex) {
        throw new Error('cancel requires signedTxHex from the buyer wallet');
      }
      const expected = buildCancelRequest({
        contract,
        utxo: escrowUtxo,
        sellerPayoutPkh: trade.terms.sellerPayoutPkh,
        buyerDefiIndex: trade.buyerDefiIndex ?? 0,
      });
      const mismatch = settlementMismatch(params.signedTxHex, expected.unsignedHex);
      if (mismatch) {
        throw new Error(`Signed cancel transaction rejected: ${mismatch}`);
      }
      const check = verifySignedContractSpend(params.signedTxHex, expected.sourceOutputs);
      if (!check.valid) {
        throw new Error(`Signed cancel transaction failed VM verification: ${check.error}`);
      }
      txid = await this.options.provider.sendRawTransaction(params.signedTxHex);
      status = 'Cancelled';
    } else if (params.path === 'arbitrate') {
      if (!trade.verdict || !trade.verdictSignature) {
        throw new Error('No signed arbiter verdict available for this trade');
      }
      const arb = buildArbitrateSpend({
        contract,
        utxo: escrowUtxo,
        arbiterSig: trade.verdictSignature,
        verdict: trade.verdict,
        buyerPayoutPkh: trade.terms.buyerPayoutPkh,
        sellerPayoutPkh: trade.terms.sellerPayoutPkh,
        tradeId: trade.tradeId,
        arbiterPk: trade.arbiterPk,
      });
      const details = await arb.builder.send();
      txid = details.txid;
      status = trade.verdict === VERDICT_BUYER ? 'ResolvedBuyer' : 'ResolvedSeller';
    } else if (params.path === 'refund') {
      if (now < trade.terms.refundTime) {
        throw new Error('refundTime has not been reached yet');
      }
      const ref = buildRefundSpend({
        contract,
        utxo: escrowUtxo,
        sellerPayoutPkh: trade.terms.sellerPayoutPkh,
        refundTime: trade.terms.refundTime,
      });
      const details = await ref.builder.send();
      txid = details.txid;
      status = 'Refunded';
    } else {
      throw new Error(`Unknown settlement path "${String(params.path)}"`);
    }

    const { trade: settled, changed } = await this.recordOnTrade(trade, (t) => {
      if (t.settlementTxid === txid) return false;
      t.status = status;
      t.settlementTxid = txid;
      t.updatedAt = now;
      t.completedAt = t.completedAt ?? now;
      return true;
    });
    if (changed && status === 'Released') await this.notify(settled, 'released');
    if (changed && status === 'Cancelled') await this.notify(settled, 'cancelled');
    return this.sanitizeTrade(settled);
  }

  async getTrade(idOrTradeId: string, viewerIdentity?: string, isArbiter = false): Promise<StoredTrade | null> {
    const trade = await this.options.storage.getTrade(idOrTradeId);
    if (!trade) return null;
    const evaluated = await this.evaluateDeadlines(trade);
    return this.sanitizeTrade(evaluated, viewerIdentity, isArbiter);
  }

  // Trades against the former demo seller are left out of every list and total: their fiat payment was simulated, so
  // showing them next to real trades would pass them off as real. A direct read by id still finds them.
  async listTrades(filter?: { identity?: string; offerTxid?: string }): Promise<StoredTrade[]> {
    const trades = (await this.options.storage.listTrades(filter)).filter((t) => !t.isDemo);
    const results: StoredTrade[] = [];
    for (const t of trades) {
      const evaluated = await this.evaluateDeadlines(t);
      results.push(this.sanitizeTrade(evaluated, filter?.identity));
    }
    return results;
  }

  // --- Encrypted Chat (Section 6) ---

  // A message counts only with a signature by the sender's session key, committed in the trade terms. The arbiter
  // cannot take the service's word for who wrote what, and both parties share the chat key, so without it one party could post messages in the
  // other's name, such as "payment received", and show them to the arbiter.
  async postChatMessage(params: {
    idOrTradeId: string;
    senderIdentity: string;
    ciphertext: string;
    signature?: string;
  }): Promise<StoredChatMessage> {
    const trade = await this.options.storage.getTrade(params.idOrTradeId);
    if (!trade) {
      throw new Error('Trade not found');
    }
    if (
      trade.buyerIdentity !== params.senderIdentity &&
      trade.sellerIdentity !== params.senderIdentity
    ) {
      throw new Error('Only trade participants can post chat messages');
    }
    if (typeof params.ciphertext !== 'string' || !params.ciphertext.includes(':')) {
      throw new Error('Chat message must be an encrypted AES-GCM payload');
    }
    if (params.ciphertext.length > MAX_CHAT_CIPHERTEXT_LENGTH) {
      throw new Error(`Chat messages can be at most ${MAX_CHAT_MESSAGE_CHARS} characters long, and images at most ${MAX_CHAT_IMAGE_BYTES / 1000} KB`);
    }
    if (!trade.tradeId || !trade.buyerSessionPk || !trade.sellerSessionPk) {
      throw new Error('The chat opens once the trade is accepted');
    }
    // A finished trade keeps its chat open for seven days, then as a record that takes nothing new.
    if (TRADE_ENDED_STATES.has(trade.status) && this.nowSeconds() >= chatClosesAt(trade)) {
      throw new Error('The chat closed seven days after the trade ended');
    }
    // The role whose session key signed it; a person trading with themselves holds both roles.
    const roles: ('buyer' | 'seller')[] = [];
    if (trade.buyerIdentity === params.senderIdentity) roles.push('buyer');
    if (trade.sellerIdentity === params.senderIdentity) roles.push('seller');
    const senderRole = params.signature
      ? roles.find((role) =>
          verifyChatMessageSignature(
            role === 'buyer' ? trade.buyerSessionPk! : trade.sellerSessionPk!,
            trade.tradeId!,
            params.ciphertext,
            params.signature!,
          ),
        )
      : undefined;
    if (!senderRole) {
      throw new Error("Chat messages must be signed with the sender's session key");
    }
    const signature = params.signature!.toLowerCase();
    // A signed message cannot be posted twice: anyone who reads it could otherwise repeat it later.
    if (await this.options.storage.hasChatSignature(trade.id, signature)) {
      throw new Error('This message was already posted');
    }
    const msg: StoredChatMessage = {
      id: binToHex(randomBytes(12)),
      tradeRecordId: trade.id,
      senderIdentity: params.senderIdentity,
      senderRole,
      signature,
      ciphertext: params.ciphertext,
      createdAt: this.nowSeconds(),
    };
    await this.options.storage.addChatMessage(msg);
    await this.notify(trade, 'chat', senderRole);
    return msg;
  }

  // `sinceSeconds`: only messages created at or after it, so a client that polls asks for what is new; `exceptIds`
  // leaves out those it already holds. Takes the trade the caller has just read.
  async listChatMessages(trade: Pick<StoredTrade, 'id'>, sinceSeconds?: number, exceptIds?: string[]): Promise<StoredChatMessage[]> {
    return this.options.storage.listChatMessages(trade.id, sinceSeconds, exceptIds);
  }

  /** The payment details, opened with the keys handed over in a dispute; undefined when there is nothing to open. */
  async paymentDetailsForArbiter(idOrTradeId: string): Promise<ArbiterPaymentDetails | undefined> {
    const trade = await this.options.storage.getTrade(idOrTradeId);
    const details = trade?.encryptedPaymentDetails;
    if (!trade || !details || !trade.disputeDetailsKeys) return undefined;
    const opened: ArbiterPaymentDetails['opened'] = [];
    for (const keyFrom of ['buyer', 'seller'] as const) {
      const key = trade.disputeDetailsKeys[keyFrom];
      if (key) opened.push({ keyFrom, text: await decryptWithKey(key, details).catch(() => null) });
    }
    // Checked again here so the arbiter never relies on what was stored.
    const { sellerSessionPk, tradeId, paymentDetailsSignature: signature } = trade;
    const signed = Boolean(sellerSessionPk && tradeId && signature && verifyPaymentDetailsSignature(sellerSessionPk, tradeId, details, signature));
    return { signedBySeller: trade.side === 'buy' ? signed : null, opened };
  }

  // In a dispute where a party handed over its trade key, the arbiter can decrypt the chat log.
  async decryptDisputedChatForArbiter(
    idOrTradeId: string,
    sinceSeconds?: number,
    exceptIds?: string[],
  ): Promise<DecryptedChatMessage[]> {
    const trade = await this.options.storage.getTrade(idOrTradeId);
    if (!trade) {
      throw new Error('Trade not found');
    }
    // Every key a party handed over is tried, so a wrong key from one party cannot hide the chat.
    const keys = [...new Set([trade.sharedTradeKeyHex, trade.disputeKeys?.buyer, trade.disputeKeys?.seller].filter((k): k is string => !!k))];
    if (keys.length === 0) {
      throw new Error('No shared trade key has been handed to the arbiter for this trade');
    }
    const messages = await this.options.storage.listChatMessages(trade.id, sinceSeconds, exceptIds);
    const decrypted: DecryptedChatMessage[] = [];
    for (const m of messages) {
      // One message that does not decrypt (a party can post a signed message encrypted with another key) must not
      // hide the rest of the chat from the arbiter: it is returned as unreadable, with its author and signature.
      let plaintext: string | null = null;
      for (const key of keys) {
        try {
          plaintext = await decryptChatMessage(key, m.ciphertext);
          break;
        } catch {
          // Not encrypted with this key: try the next one.
        }
      }
      // Checked again here so the arbiter never relies on what was stored: a message counts as written by a role
      // only if that role's session key signed it.
      const sessionPk = m.senderRole === 'buyer' ? trade.buyerSessionPk : m.senderRole === 'seller' ? trade.sellerSessionPk : undefined;
      const verified = Boolean(
        sessionPk && trade.tradeId && m.signature && verifyChatMessageSignature(sessionPk, trade.tradeId, m.ciphertext, m.signature),
      );
      decrypted.push({
        id: m.id,
        senderIdentity: m.senderIdentity,
        ...(verified ? { senderRole: m.senderRole } : {}),
        verified,
        plaintext,
        createdAt: m.createdAt,
      });
    }
    return decrypted;
  }
}
