// What the buyer typed on the Take page, turned into the base units the take request carries.
// The request always holds units; fiat is only a way to choose them. No DOM here; see test/takeAmount.test.ts.

import { BCH_ASSET, PUSD_CATEGORY } from '../protocol/offers.js';
import { fiatForUnits, parseFiatCents, unitsForFiat } from './fiatAmount';
import { parseAmount } from './take';

export type AmountMode = 'fiat' | 'coin';

/** A price the fiat maths can use (guards against a malformed quote before computeFiatAmount would throw). */
export function usablePrice(unitPrice: string | null, marginBps: number, assetDecimals: number): boolean {
  return unitPrice !== null && unitsForFiat({ fiatCents: 100n, unitPrice, marginBps, assetDecimals }) !== null;
}

/** Fiat input whenever the offer has a usable price, for BCH and tokens alike; without one, the coin is typed. */
export function effectiveMode(wanted: AmountMode, opts: { hasPrice: boolean }): AmountMode {
  return wanted === 'fiat' && opts.hasPrice ? 'fiat' : 'coin';
}

export interface AmountResult {
  units: bigint | null;
  /** invalid: not a number; range: a number the offer does not accept. */
  state: 'ok' | 'invalid' | 'range';
}

export function resolveAmount(p: {
  mode: AmountMode;
  input: string;
  min: bigint;
  max: bigint;
  assetDecimals: number;
  unitPrice: string | null;
  marginBps: number;
  /** The service fee the buyer pays on top of the price; the fiat typed includes it. */
  buyerFeeBps?: number;
}): AmountResult {
  let units: bigint | null;
  if (p.mode === 'fiat') {
    const cents = parseFiatCents(p.input);
    units = cents !== null && p.unitPrice ? unitsForFiat({ fiatCents: cents, unitPrice: p.unitPrice, marginBps: p.marginBps, buyerFeeBps: p.buyerFeeBps, assetDecimals: p.assetDecimals }) : null;
    // Typing exactly the fiat price of the minimum must be accepted even if rounding down lands one unit short.
    if (cents !== null && units !== null && units < p.min && p.unitPrice) {
      const minFiat = fiatForUnits({ units: p.min, unitPrice: p.unitPrice, marginBps: p.marginBps, buyerFeeBps: p.buyerFeeBps, assetDecimals: p.assetDecimals });
      const minCents = minFiat ? parseAmount(minFiat, 2) : null;
      if (minCents !== null && cents >= minCents) units = p.min;
    }
  } else {
    units = parseAmount(p.input, p.assetDecimals);
  }
  if (units === null) return { units: null, state: 'invalid' };
  return { units, state: units >= p.min && units <= p.max ? 'ok' : 'range' };
}

/**
 * The service fee the one who takes an offer will pay, in basis points of the trade, from the rates the service
 * announces (GET /api/fees). It mirrors how the service charges (protocol section 5.1): the arbiter always, the
 * oracle only when the price floats, and nothing on a token other than PUSD, whose value Campfire cannot tell.
 * A fee too small to be paid (below the dust limit) is not charged either; a preview cannot know that for the
 * tiniest trades, so the trade page shows what the terms say.
 */
export function takerFeeBps(rates: { arbiterBps: number; oracleBps: number } | null | undefined, asset: string, floating: boolean): number {
  if (!rates) return 0;
  if (asset !== BCH_ASSET && asset.toLowerCase() !== PUSD_CATEGORY) return 0;
  return rates.arbiterBps + (floating ? rates.oracleBps : 0);
}

/** `total` − `part`, two decimal strings of money ("1010.00" − "1000.00" → "10.00"); null if either is unreadable. */
export function fiatDifference(total: string, part: string): string | null {
  const a = parseAmount(total, 2);
  const b = parseAmount(part, 2);
  if (a === null || b === null || a < b) return null;
  const cents = a - b;
  return `${cents / 100n}.${(cents % 100n).toString().padStart(2, '0')}`;
}
