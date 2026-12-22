import { useState } from 'react';
import { acceptsTokens, normalizeMainnetAddress } from '../../protocol/keys.js';
import { ApiError, apiPost, type SentPayment, type SponsorBalance } from '../api';
import { assetInfo } from '../assets';
import { useConfig } from '../config';
import { formatAmount, formatBch, toAmountInput } from '../format';
import { parseAmount } from '../take';
import { Button } from './Button';
import { HashLink } from './Provenance';
import { bchInUsd } from './ServiceAccounts';
import { Notice } from './States';

// Invented copy: the design has no administration screen. The service signs with the wallet's key, so nothing here
// asks for a signature: the confirmation step is the only stop before the money leaves.

const MIN_SEND_SATS = 546n;
/** Below this the service stops publishing buy offers (publishSponsored in src/server/sponsor.ts). */
const PUBLISHING_NEEDS_SATS = 3_000n;

function readAddress(input: string, forTokens: boolean): { address: string } | { problem: string } {
  try {
    const address = normalizeMainnetAddress(input);
    if (forTokens && !acceptsTokens(address)) {
      return { problem: "This address does not accept tokens. Use the wallet's token address, which starts with z." };
    }
    return { address };
  } catch (err) {
    return { problem: err instanceof Error ? err.message : String(err) };
  }
}

/** Sends BCH or PUSD from the publication wallet, after a confirmation. */
export function WalletSendForm(props: { token: string; wallet: SponsorBalance; bchUsd: string | null; onSent: () => void }) {
  const config = useConfig();
  const bch = BigInt(props.wallet.spendableSats);
  const pusd = config ? BigInt(props.wallet.pusdUnits) : 0n;
  const [coin, setCoin] = useState<'BCH' | 'PUSD'>('BCH');
  const isBch = coin === 'BCH';
  const asset = isBch || !config ? 'BCH' : config.pusdCategory;
  const info = assetInfo(asset, isBch || !config ? 8 : config.pusdDecimals, config);
  const spendable = isBch ? bch : pusd;
  const minimum = isBch ? MIN_SEND_SATS : 1n;
  const show = (units: bigint) => formatAmount(units, info);
  const [to, setTo] = useState('');
  const [amount, setAmount] = useState('');
  // Everything is a request of its own, not the balance as a number: in BCH, the network fee comes out of it.
  const [all, setAll] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ title: string; body: string } | null>(null);
  const [sent, setSent] = useState<SentPayment | null>(null);

  const destination = readAddress(to, !isBch);
  const units = all ? spendable : parseAmount(amount, info.decimals);
  const amountProblem =
    !all && amount.trim() === ''
      ? null
      : units === null
        ? `Enter an amount in ${coin}, with at most ${info.decimals} decimals.`
        : units < minimum
          ? `The minimum is ${show(minimum)}.`
          : units > spendable
            ? `The wallet can send up to ${show(spendable)}${isBch ? ', less the network fee' : ''}.`
            : null;
  const addressProblem = to.trim() !== '' && 'problem' in destination ? destination.problem : null;
  const usd = isBch && units !== null && !amountProblem ? bchInUsd(units, props.bchUsd) : null;
  const ready = 'address' in destination && units !== null && !amountProblem;

  async function send() {
    if (!('address' in destination) || units === null) return;
    setBusy(true);
    setError(null);
    try {
      const body = { to: destination.address, asset, amount: all ? 'all' : units.toString() };
      setSent(await apiPost<SentPayment>('/api/admin/wallet/send', body, props.token));
      setTo('');
      setAmount('');
      setAll(false);
      setCoin('BCH');
    } catch (err) {
      // A 4xx is the service's own answer. Without one, the payment may have gone out and only the answer was lost.
      const answered = err instanceof ApiError && err.status >= 400 && err.status < 500;
      const message = err instanceof Error ? err.message : String(err);
      setError(
        answered
          ? { title: 'The payment was not completed', body: message }
          : { title: 'The payment may have been sent', body: `${message} Check the balance and the address in the explorer before trying again.` },
      );
    } finally {
      setBusy(false);
      setConfirming(false);
      props.onSent();
    }
  }

  const notices = (
    <>
      {error && (
        <Notice tone="danger" title={error.title}>
          {error.body}
        </Notice>
      )}
      {sent && (
        <Notice tone="verified" title={`${formatAmount(sent.amount, sent.asset === 'BCH' ? assetInfo('BCH', 8, config) : assetInfo(sent.asset, config?.pusdDecimals ?? 2, config))} sent`}>
          Network fee: {formatBch(sent.feeSats)}. Transaction <HashLink value={sent.txid} kind="transaction" />
        </Notice>
      )}
    </>
  );

  if (bch < MIN_SEND_SATS && pusd === 0n) return notices;

  if (confirming && ready) {
    return (
      <Notice tone="attention" title={all ? `Send all the ${coin}?` : `Send ${show(units)}?`}>
        <p>
          {show(units)}
          {usd && ` (≈ ${usd})`}
          {all && isBch ? ', less the network fee,' : ''} will go to:
        </p>
        <p className="cf-mono" style={{ overflowWrap: 'anywhere' }}>
          {destination.address}
        </p>
        {isBch && (all || bch - units < PUBLISHING_NEEDS_SATS) && (
          <p>
            What is left will not pay for buy offers. Nobody can publish one until you top up the wallet.
            {pusd > 0n && ' The PUSD stays in the wallet, and moving it needs BCH for the network fee.'}
          </p>
        )}
        <p>
          {isBch ? !all && 'The network fee is paid on top. ' : "The wallet's BCH pays the network fee and the 0.00001 BCH that travels with the tokens. "}
          This is a real payment on mainnet. It cannot be undone.
        </p>
        <div className="s-actions">
          <Button variant="danger" busy={busy} busyLabel="Sending…" onClick={() => void send()}>
            Send now
          </Button>
          <Button disabled={busy} onClick={() => setConfirming(false)}>
            Back
          </Button>
        </div>
      </Notice>
    );
  }

  return (
    <form
      className="cf-stack"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ready) return;
        setSent(null);
        setError(null);
        setConfirming(true);
      }}
    >
      <h4 className="cf-heading">Send funds</h4>
      {pusd > 0n && (
        <div className="cf-seg" role="group" aria-label="Coin to send" style={{ alignSelf: 'flex-start' }}>
          {(['BCH', 'PUSD'] as const).map((c) => (
            <button
              key={c}
              type="button"
              aria-pressed={coin === c}
              onClick={() => {
                setCoin(c);
                setAmount('');
                setAll(false);
              }}
            >
              {c}
            </button>
          ))}
        </div>
      )}
      <div className="cf-field" data-invalid={addressProblem ? true : undefined}>
        <label htmlFor="wallet-send-to">Destination address</label>
        <input
          id="wallet-send-to"
          className="cf-input"
          data-mono
          autoComplete="off"
          spellCheck={false}
          placeholder={isBch ? 'bitcoincash:q…' : 'bitcoincash:z…'}
          value={to}
          onChange={(e) => setTo(e.target.value)}
        />
        {addressProblem && <span className="cf-hint">{addressProblem}</span>}
      </div>
      <div className="cf-field" data-invalid={amountProblem ? true : undefined}>
        <label htmlFor="wallet-send-amount">Amount ({coin})</label>
        <input
          id="wallet-send-amount"
          className="cf-input"
          data-mono
          inputMode="decimal"
          autoComplete="off"
          value={all ? toAmountInput(spendable, info) : amount}
          onChange={(e) => {
            setAll(false);
            setAmount(e.target.value);
          }}
        />
        <span className="cf-hint">
          {amountProblem ?? `${usd ? `≈ ${usd}. ` : ''}${all ? (isBch ? 'Everything, less the network fee.' : 'Everything.') : `Available: ${show(spendable)}.`}`}
        </span>
      </div>
      {notices}
      <div className="s-actions">
        <Button type="submit" disabled={!ready}>
          Review payment
        </Button>
        <Button variant="ghost" onClick={() => setAll(true)} disabled={all}>
          Send everything
        </Button>
      </div>
    </form>
  );
}
