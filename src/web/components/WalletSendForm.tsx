import { useState } from 'react';
import { normalizeMainnetAddress } from '../../protocol/keys.js';
import { ApiError, apiPost, type SentPayment } from '../api';
import { formatBch, toAmountInput } from '../format';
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

function readAddress(input: string): { address: string } | { problem: string } {
  try {
    return { address: normalizeMainnetAddress(input) };
  } catch (err) {
    return { problem: err instanceof Error ? err.message : String(err) };
  }
}

/** Sends BCH from the publication wallet, after a confirmation. */
export function WalletSendForm(props: { token: string; spendableSats: string; bchUsd: string | null; onSent: () => void }) {
  const spendable = BigInt(props.spendableSats);
  const [to, setTo] = useState('');
  const [amount, setAmount] = useState('');
  // Everything is a request of its own, not the balance as a number: the network fee comes out of it.
  const [all, setAll] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ title: string; body: string } | null>(null);
  const [sent, setSent] = useState<SentPayment | null>(null);

  const destination = readAddress(to);
  const sats = all ? spendable : parseAmount(amount, 8);
  const amountProblem =
    !all && amount.trim() === ''
      ? null
      : sats === null
        ? 'Enter an amount in BCH, with at most eight decimals.'
        : sats < MIN_SEND_SATS
          ? `The minimum is ${formatBch(MIN_SEND_SATS)}.`
          : sats > spendable
            ? `The wallet can send up to ${formatBch(spendable)}, less the network fee.`
            : null;
  const addressProblem = to.trim() !== '' && 'problem' in destination ? destination.problem : null;
  const usd = sats !== null && !amountProblem ? bchInUsd(sats, props.bchUsd) : null;
  const ready = 'address' in destination && sats !== null && !amountProblem;

  async function send() {
    if (!('address' in destination) || sats === null) return;
    setBusy(true);
    setError(null);
    try {
      const body = { to: destination.address, amountSats: all ? 'all' : sats.toString() };
      setSent(await apiPost<SentPayment>('/api/admin/wallet/send', body, props.token));
      setTo('');
      setAmount('');
      setAll(false);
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
        <Notice tone="verified" title={`${formatBch(sent.amountSats)} sent`}>
          Network fee: {formatBch(sent.feeSats)}. Transaction <HashLink value={sent.txid} kind="transaction" />
        </Notice>
      )}
    </>
  );

  if (spendable < MIN_SEND_SATS) return notices;

  if (confirming && ready) {
    return (
      <Notice tone="attention" title={all ? 'Send everything the wallet can spend?' : `Send ${formatBch(sats)}?`}>
        <p>
          {formatBch(sats)}
          {usd && ` (≈ ${usd})`}
          {all ? ', less the network fee,' : ''} will go to:
        </p>
        <p className="cf-mono" style={{ overflowWrap: 'anywhere' }}>
          {destination.address}
        </p>
        {(all || spendable - sats < PUBLISHING_NEEDS_SATS) && (
          <p>What is left will not pay for buy offers. Nobody can publish one until you top up the wallet.</p>
        )}
        <p>{!all && 'The network fee is paid on top. '}This is a real payment on mainnet. It cannot be undone.</p>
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
      <h4 className="cf-heading">Send BCH</h4>
      <div className="cf-field" data-invalid={addressProblem ? true : undefined}>
        <label htmlFor="wallet-send-to">Destination address</label>
        <input
          id="wallet-send-to"
          className="cf-input"
          data-mono
          autoComplete="off"
          spellCheck={false}
          placeholder="bitcoincash:q…"
          value={to}
          onChange={(e) => setTo(e.target.value)}
        />
        {addressProblem && <span className="cf-hint">{addressProblem}</span>}
      </div>
      <div className="cf-field" data-invalid={amountProblem ? true : undefined}>
        <label htmlFor="wallet-send-amount">Amount (BCH)</label>
        <input
          id="wallet-send-amount"
          className="cf-input"
          data-mono
          inputMode="decimal"
          autoComplete="off"
          value={all ? toAmountInput(spendable, { decimals: 8, isBch: true }) : amount}
          onChange={(e) => {
            setAll(false);
            setAmount(e.target.value);
          }}
        />
        <span className="cf-hint">
          {amountProblem ?? `${usd ? `≈ ${usd}. ` : ''}${all ? 'Everything, less the network fee.' : `Available: ${formatBch(spendable)}.`}`}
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
