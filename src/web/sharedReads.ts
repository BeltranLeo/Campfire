// Reads that several parts of a page make at once: the notifications, the page itself and the wallet balance all ask
// for the same trades or offers. One answer serves them all while it is recent, so the database is asked once.
// Never for a read that a signature depends on (which key index is free, which coins may be spent): those ask anew.

import { apiGet, currentSessionToken, onApiWrite, type Offer, type Reputation, type Trade } from './api';

export function createSharedReads(get: <T>(path: string) => Promise<T>, now: () => number = Date.now) {
  const reads = new Map<string, { at: number; answer: Promise<unknown> }>();
  return {
    /** The answer to `path` if it was asked for less than `maxAgeMs` ago, else a new one. `scope` is who asks. */
    read<T>(path: string, maxAgeMs: number, scope = ''): Promise<T> {
      const key = `${scope} ${path}`;
      const held = reads.get(key);
      if (held && now() - held.at < maxAgeMs) return held.answer as Promise<T>;
      const answer = get<T>(path);
      const entry = { at: now(), answer };
      reads.set(key, entry);
      // A failure is not kept, so "Try again" does.
      answer.catch(() => {
        if (reads.get(key) === entry) reads.delete(key);
      });
      return answer;
    },
    forget: () => reads.clear(),
  };
}

const shared = createSharedReads((path) => apiGet(path));
// Whatever this page changes shows at once.
onApiWrite(shared.forget);

/** Drops what is held, for when the service is known to have something new. */
export const forgetSharedReads = shared.forget;

const read = <T>(path: string, maxAgeMs: number) => shared.read<T>(path, maxAgeMs, currentSessionToken() ?? '');

/** The signed-in person's trades. Shorter than the pages' own refresh, so each refresh still brings news. */
export const readMyTrades = (identity: string) =>
  read<{ trades: Trade[] }>(`/api/trades?identity=${identity}`, 8_000).then((r) => r.trades);

export const readOpenOffers = () => read<{ offers: Offer[] }>('/api/offers?onlyOpen=true', 25_000).then((r) => r.offers);

/** Every offer, closed ones included. */
export const readAllOffers = (maxAgeMs: number) => read<{ offers: Offer[] }>('/api/offers', maxAgeMs).then((r) => r.offers);

/** A track record changes only when a trade ends. */
export const readReputation = (identity: string) => read<Reputation>(`/api/identities/${identity}/reputation`, 5 * 60_000);
