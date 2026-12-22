// The keys a new trade will use, chosen in the browser: the next signing key, and payout and change addresses
// that were never used on-chain, so a payout does not land on an address the owner already shared.

import { IDENTITY_RECEIVE_INDEX } from '../protocol/marker.js';
import { apiGet, type TradeSummary } from './api';
import type { WalletScan } from './coins';
import { nextDefiIndex } from './take';
import type { WalletXpubs } from './wallet';
import { latestWalletScan } from './walletCoins';

/**
 * The first index on a path that was never used on-chain, filling holes (see `WalletScan.paths`), so the money shows
 * up in any wallet: one that lands far past the used addresses can be missed.
 */
export function unusedIndex(scan: WalletScan, path: 'receive' | 'change'): number | null {
  return scan.paths.find((p) => p.name === path)?.firstUnused ?? null;
}

export interface TradeIndices {
  /** The `defi` key index the trade signs with. */
  defi: number;
  /** The `receive` index of the payout address. */
  receive: number;
  /** False when the chain lookup failed: the address may have been used before, so the page does not call it fresh. */
  fresh: boolean;
  /** The `change` index for change from a deposit, or null without a change path or without a lookup. */
  change: number | null;
}

/**
 * The payout is the first unused receive address, so two trades still open may share one, which does no harm to the
 * funds. If the chain cannot be read it falls back to `receive/1`: possibly used before, but never out of sight.
 */
export async function prepareIndices(identity: string, xpubs: WalletXpubs, role: 'buyer' | 'seller'): Promise<TradeIndices> {
  const { trades } = await apiGet<{ trades: TradeSummary[] }>(`/api/trades?identity=${identity}`);
  const defi = nextDefiIndex(trades, identity);
  try {
    // The shared scan already knows each path's first unused address: no address-by-address search.
    const scan = await latestWalletScan({ receive: xpubs.receive, change: xpubs.change });
    const receive = unusedIndex(scan, 'receive');
    if (receive === null) throw new Error('No receive path in the scan');
    // Only a seller deposits, so only a seller has change to send somewhere.
    const change = role === 'seller' ? unusedIndex(scan, 'change') : null;
    return { defi, receive, fresh: true, change };
  } catch {
    return { defi, receive: IDENTITY_RECEIVE_INDEX + 1, fresh: false, change: null };
  }
}
