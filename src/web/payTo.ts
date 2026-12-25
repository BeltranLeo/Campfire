// Where the buyer sends the payment: the seller's details, opened in this browser and compared with the ones it opened
// the first time.
//
// The seller's signature shows who wrote the details, not when, nor whether there were others before. The service keeps
// the first ones and refuses any change, but the buyer's money goes out on what this page shows, so the browser does
// not leave it at that: it keeps the first details it opened (as it got them, encrypted) and says so if they change.

import { decryptPaymentDetails, verifyPaymentDetailsSignature } from '../protocol/crypto.js';
import type { Trade } from './api';
import type { SessionStore } from './take';
import { readPaymentDetails, type PaymentDetailsView } from './trade';

export type PayTo =
  /** This browser has no key for the trade, or there are no details to open. */
  | { kind: 'nokey' }
  | { kind: 'failed' }
  /** Not signed by the seller of the trade (buy offers). */
  | { kind: 'unsigned' }
  | { kind: 'ok'; view: PaymentDetailsView }
  /** Not the ones this browser opened first. `now` is null when the new ones cannot be opened or are not signed. */
  | { kind: 'changed'; first: PaymentDetailsView; now: PaymentDetailsView | null };

type Sealed = Pick<Trade, 'encryptedPaymentDetails' | 'paymentDetailsSignature'>;
type DetailsTrade = Pick<Trade, 'id' | 'side' | 'tradeId' | 'sellerSessionPk'> & Sealed;

const firstKey = (tradeId: string) => `campfire.payTo.${tradeId}`;

function readFirst(store: SessionStore | null, tradeId: string): Sealed | null {
  try {
    const value = JSON.parse(store?.getItem(firstKey(tradeId)) ?? 'null') as Sealed | null;
    return value && typeof value.encryptedPaymentDetails === 'string' ? value : null;
  } catch {
    return null;
  }
}

/** The text of the details, or why they cannot be used. */
async function open(trade: DetailsTrade, sealed: Sealed, sessionKey: string): Promise<{ text: string } | 'failed' | 'unsigned'> {
  const { encryptedPaymentDetails: details, paymentDetailsSignature: signature } = sealed;
  if (!details || !trade.sellerSessionPk) return 'failed';
  // On a buy offer the buyer shares the encryption key, so only the seller's signature shows who wrote the details.
  if (trade.side === 'buy' && !(trade.tradeId && signature && verifyPaymentDetailsSignature(trade.sellerSessionPk, trade.tradeId, details, signature))) {
    return 'unsigned';
  }
  try {
    return { text: await decryptPaymentDetails(sessionKey, trade.sellerSessionPk, details) };
  } catch {
    return 'failed';
  }
}

/** Opens the details of a trade and remembers the first ones. Without a store nothing is remembered or compared. */
export async function openPayTo(trade: DetailsTrade, sessionKey: string | null, store: SessionStore | null): Promise<PayTo> {
  if (!sessionKey || !trade.encryptedPaymentDetails || !trade.sellerSessionPk) return { kind: 'nokey' };
  const now = await open(trade, trade, sessionKey);
  const kept = readFirst(store, trade.id);
  const first = kept && (await open(trade, kept, sessionKey));
  // Compared as text: the same details encrypted again are the same details.
  if (first && typeof first === 'object' && !(typeof now === 'object' && now.text === first.text)) {
    return { kind: 'changed', first: readPaymentDetails(first.text), now: typeof now === 'object' ? readPaymentDetails(now.text) : null };
  }
  if (typeof now !== 'object') return { kind: now };
  if (!first || typeof first !== 'object') {
    try {
      const { encryptedPaymentDetails, paymentDetailsSignature } = trade;
      store?.setItem(firstKey(trade.id), JSON.stringify({ encryptedPaymentDetails, paymentDetailsSignature }));
    } catch {
      // Storage full: the details are still shown, a later change just goes unnoticed here.
    }
  }
  return { kind: 'ok', view: readPaymentDetails(now.text) };
}
