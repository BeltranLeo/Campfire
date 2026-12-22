// The service's own accounts, for the administration panel: the wallet that pays for buy offers and the addresses
// where the arbiter and oracle fees are paid (protocol section 5.1). Read-only: nothing here spends (SponsorWallet.send does).

import type { Utxo } from 'cashscript';
import { PUSD_CATEGORY, feePkh, pkhToCashAddress } from '../protocol/index.js';
import type { OracleService } from './oracle.js';
import type { CampfireService } from './service.js';
import type { SponsorWallet } from './sponsor.js';

/** Amounts are strings in base units: sats for BCH, cents for PUSD. */
export interface AccountBalance {
  address: string;
  tokenAddress: string;
  bchSats: string;
  pusdUnits: string;
}

/** The publication wallet also says how much of its BCH it can send: coins that carry tokens are never spent. */
export interface SponsorBalance extends AccountBalance {
  spendableSats: string;
}

/** One account could not be read (for example an Electrum lookup failed); the others are still shown. */
export interface AccountError {
  address: string;
  error: string;
}

export interface ServiceAccounts {
  /** BCH price in USD from the oracle's feed; null when the feed did not answer. */
  bchUsd: string | null;
  /** The wallet that pays for publishing buy offers; null when it is not configured. */
  sponsor: SponsorBalance | AccountError | null;
  oracle: AccountBalance | AccountError;
  arbiter: AccountBalance | AccountError;
}

/** Sats on every coin, sats on the coins without tokens, and PUSD on the fungible PUSD coins. */
export function sumCoins(utxos: readonly Utxo[]): { sats: bigint; spendableSats: bigint; pusdUnits: bigint } {
  let sats = 0n;
  let spendableSats = 0n;
  let pusdUnits = 0n;
  for (const u of utxos) {
    sats += u.satoshis;
    if (!u.token) spendableSats += u.satoshis;
    if (u.token && !u.token.nft && u.token.category.toLowerCase() === PUSD_CATEGORY) {
      pusdUnits += u.token.amount;
    }
  }
  return { sats, spendableSats, pusdUnits };
}

/** The P2PKH address a fee to this public key is paid to (the fee output's pkh is hash160 of the key). */
export function feeAddress(pk: string, tokenAware = false): string {
  return pkhToCashAddress(feePkh(pk), { tokenAware });
}

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

export async function readServiceAccounts(deps: {
  service: CampfireService;
  oracle: OracleService;
  sponsor?: SponsorWallet;
}): Promise<ServiceAccounts> {
  const { service, oracle, sponsor } = deps;

  const feeAccount = async (pk: string): Promise<AccountBalance | AccountError> => {
    const address = feeAddress(pk);
    try {
      const { sats, pusdUnits } = sumCoins(await service.getAddressUtxos(address));
      return { address, tokenAddress: feeAddress(pk, true), bchSats: sats.toString(), pusdUnits: pusdUnits.toString() };
    } catch (err) {
      return { address, error: errorText(err) };
    }
  };

  const sponsorAccount = async (): Promise<SponsorBalance | AccountError | null> => {
    if (!sponsor) return null;
    try {
      const b = await sponsor.balance();
      return {
        address: sponsor.mainAddress,
        tokenAddress: sponsor.mainTokenAddress,
        bchSats: b.sats.toString(),
        spendableSats: b.spendableSats.toString(),
        pusdUnits: b.pusdUnits.toString(),
      };
    } catch (err) {
      return { address: sponsor.mainAddress, error: errorText(err) };
    }
  };

  // Each account is read on its own, so one failed lookup does not blank the whole panel.
  const [sponsorBalance, oracleAccount, arbiter, bchUsd] = await Promise.all([
    sponsorAccount(),
    feeAccount(service.oraclePublicKeyHex),
    feeAccount(service.arbiterPublicKeyHex),
    oracle.createQuote('BCH/USD').then(
      (q) => q.price,
      () => null,
    ),
  ]);
  return { bchUsd, sponsor: sponsorBalance, oracle: oracleAccount, arbiter };
}
