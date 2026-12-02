import { useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { verifyPriceQuote } from '../../protocol/trades.js';
import { expectedEscrowFunding } from '../../protocol/escrow.js';
import { aliasFor } from '../alias';
import { ApiError, apiGet, apiPost, type FeeRatesInfo, type Offer, type PriceQuote, type Reputation, type TradeSummary } from '../api';
import { assetInfo, type AssetInfo } from '../assets';
import { Button } from '../components/Button';
import { CoinIcon } from '../components/CoinIcon';
import { Details } from '../components/Details';
import { noWalletNote } from '../components/NoWalletNote';
import { Term } from '../components/Term';
import { HashLink, ProvenanceTag } from '../components/Provenance';
import { EmptyState, Notice, RetryNotice, Skeleton } from '../components/States';
import { reversibleWarning } from '../paymentMethods';
import { useConfig } from '../config';
import { applyMargin, formatAmount, formatBch, formatClock, formatFiat, formatFiatAmount, formatPaymentWindow, formatRange, paymentMethodLabel, toAmountInput } from '../format';
import { fiatForUnits } from '../fiatAmount';
import { useFindingAddressNote } from '../hooks/useBusyStep';
import { prepareIndices } from '../indices';
import { canDeposit, checkDeposit } from '../seller';
import { spendableBch, tokenBalance } from '../coins';
import { useWalletCoins } from '../walletCoins';
import { useNow } from '../hooks/useNow';
import { useCompletedWith } from '../hooks/useCompletedWith';
import { usePoll } from '../hooks/usePoll';
import {
  browserStore,
  buildSellerTakeRequest,
  buildTakeRequest,
  commitSession,
  findStartedTrade,
  generateSessionKeyPair,
  parseAmount,
  payoutAddress,
  savePendingSession,
} from '../take';
import { DORMANT_DAYS } from '../sell';
import { effectiveMode, fiatDifference, resolveAmount, takerFeeBps, usablePrice, type AmountMode } from '../takeAmount';
import { useWallet } from '../wallet';
import { StatusLine, StepCard, StepTag } from '../components/steps/StepCard';
import { StepLayout } from '../components/steps/Support';
import { useMessages } from '../lang';

// Taking an offer (Take-* screens). On a sell offer the buyer chooses an amount, sees an indicative signed quote and
// takes the offer without signing anything. On a buy
// offer (Take-Buy) the seller chooses the amount and sends a request, also unsigned: the seller signs only when
// locking the coins, after the buyer accepts.

const QUOTE_INTERVAL_MS = 30_000;
/** The indicative quote is not trusted after this long without a refresh (Take-Expired). */
const QUOTE_MAX_AGE_SEC = 10 * 60;

export function Take() {
  const { offerTxid = '' } = useParams();
  const offer = usePoll(() => apiGet<{ offer: Offer }>(`/api/offers/${offerTxid}`).then((r) => r.offer), offerTxid);
  const config = useConfig();
  const symbol = offer.data ? assetInfo(offer.data.document.asset, offer.data.document.assetDecimals, config).symbol : null;
  const buyOffer = offer.data?.document.side === 'buy';
  const m = useMessages();
  const t = m.take;

  // A sell offer is one step card whose title is the page's heading (TakeOffer); every other screen keeps its own.
  const stepCard = offer.data !== undefined && !buyOffer;
  return (
    <main className="s-main" data-narrow>
      <div className="s-pagehead">
        <Link className="s-back" to="/offers">
          {t.back}
        </Link>
        {!stepCard && <h1 className="cf-title">{symbol ? (buyOffer ? t.titleSellTo(symbol) : t.titleBuy(symbol)) : t.titleLoading}</h1>}
      </div>
      {offer.data ? (
        buyOffer ? <TakeBuyOffer offer={offer.data} /> : <TakeOffer offer={offer.data} />
      ) : offer.loading ? (
        <section className="cf-card" aria-busy="true">
          <div className="cf-stack" data-gap="2">
            <Skeleton width="60%" />
            <Skeleton width="80%" />
            <Skeleton width="45%" />
          </div>
        </section>
      ) : offer.error instanceof ApiError && offer.error.status === 404 ? (
        <section className="cf-card">
          <EmptyState title={t.notFound} action={<Button to="/offers">{t.backToOffers}</Button>}>
            {t.notFoundBody}
          </EmptyState>
        </section>
      ) : (
        <section className="cf-card">
          <div className="cf-stack">
            <Notice tone="danger" title={t.loadError}>
              {offer.error instanceof ApiError ? offer.error.message : t.noAnswer}
            </Notice>
            <div className="s-actions">
              <Button variant="primary" onClick={offer.reload}>
                {m.common.tryAgain}
              </Button>
            </div>
          </div>
        </section>
      )}
    </main>
  );
}

function TakeOffer({ offer }: { offer: Offer }) {
  const doc = offer.document;
  const config = useConfig();
  const asset = assetInfo(doc.asset, doc.assetDecimals, config);
  const wallet = useWallet();
  const navigate = useNavigate();
  const m = useMessages();
  const t = m.take;

  const reputation = usePoll(() => apiGet<Reputation>(`/api/identities/${offer.sellerIdentity}/reputation`), offer.sellerIdentity);
  const withYou = useCompletedWith(offer.sellerIdentity);

  // --- Indicative quote, verified against the offer's oracle key ---
  const price = doc.price;
  const quote = usePoll(
    () =>
      price.type === 'floating'
        ? apiGet<{ quote: PriceQuote }>(`/api/oracle/quote?pair=${encodeURIComponent(price.pair)}`).then((r) => r.quote)
        : Promise.resolve(null),
    price.type === 'floating' ? price.pair : 'fixed',
    price.type === 'floating' ? QUOTE_INTERVAL_MS : undefined,
  );
  const now = useNow(15_000);
  const verified =
    price.type === 'floating' && quote.data && doc.oracle && quote.data.pair === price.pair && verifyPriceQuote(quote.data, doc.oracle)
      ? quote.data
      : null;
  const expired = verified !== null && now / 1000 - verified.timestamp > QUOTE_MAX_AGE_SEC;
  const unitPrice = price.type === 'fixed' ? price.value : verified?.price ?? null;
  const marginBps = price.type === 'floating' ? price.marginBps : 0;

  // --- The service fee: the buyer took the offer, so the buyer pays it, on top of the price ---
  const rates = usePoll(() => apiGet<FeeRatesInfo>('/api/fees'), 'fees');
  const buyerFeeBps = takerFeeBps(rates.data, doc.asset, price.type === 'floating');

  // --- Amount: money by default, because that is what the buyer has in mind. Every fiat figure includes the fee ---
  const asked = { min: BigInt(doc.min), max: BigInt(doc.max), assetDecimals: doc.assetDecimals, unitPrice, marginBps, buyerFeeBps };
  const priced = usablePrice(unitPrice, marginBps, doc.assetDecimals);
  const [wanted, setWanted] = useState<AmountMode>('fiat');
  const [fiatInput, setFiatInput] = useState<string | null>(null);
  const [coinInput, setCoinInput] = useState(() => toAmountInput(doc.min, asset));
  const mode = effectiveMode(wanted, { hasPrice: priced });
  const priceArgs = unitPrice ? { unitPrice, marginBps, buyerFeeBps, assetDecimals: doc.assetDecimals } : null;
  // Until the rates arrive the fee is unknown, so no fiat figure is shown rather than one that would grow.
  const fiatOf = (units: bigint) => (priceArgs && priced && rates.data ? fiatForUnits({ units, ...priceArgs }) : null);
  // Until the buyer types, the field offers the fiat price of the smallest amount.
  const input = mode === 'fiat' ? (fiatInput ?? fiatOf(BigInt(doc.min)) ?? '') : coinInput;
  const result = resolveAmount({ ...asked, mode, input });
  const amount = result.units;
  const inRange = result.state === 'ok';
  const coinRange = t.rangeEnds(toAmountInput(doc.min, asset), formatAmount(doc.max, asset));
  const fiatRange = (() => {
    const lo = fiatOf(BigInt(doc.min));
    const hi = fiatOf(BigInt(doc.max));
    return lo && hi ? t.rangeEnds(formatFiatAmount(lo, '').trim(), `${formatFiatAmount(hi, '').trim()} ${doc.fiat}`) : coinRange;
  })();
  // What the buyer pays is recomputed from the units that will be sent, never from the number typed.
  const payFiat = amount !== null && amount > 0n ? fiatOf(amount) : null;
  const youPay = payFiat ? formatFiatAmount(payFiat, doc.fiat) : null;
  const feeFiat = payFiat && priceArgs && buyerFeeBps > 0 ? fiatDifference(payFiat, fiatForUnits({ units: amount!, ...priceArgs, buyerFeeBps: 0 }) ?? payFiat) : null;
  const feeLine = feeFiat && inRange ? t.feeIncluded(buyerFeeBps / 100, formatFiatAmount(feeFiat, doc.fiat)) : null;

  function chooseMode(next: AmountMode) {
    // Carry the amount across so switching does not lose what was typed.
    if (amount !== null && amount > 0n) {
      if (next === 'coin') setCoinInput(toAmountInput(amount, asset));
      else if (fiatOf(amount)) setFiatInput(fiatOf(amount));
    }
    setWanted(next);
  }

  // --- The buyer's keys: next Campfire indices, and a payout address never used on-chain ---
  const identity = wallet.status === 'connected' ? wallet.identity : null;
  const xpubs = wallet.xpubs;
  const findingNote = useFindingAddressNote();
  const prep = usePoll(() => (identity && xpubs ? prepareIndices(identity, xpubs, 'buyer') : Promise.resolve(null)), identity ?? 'none');
  const payout = prep.data && xpubs ? payoutAddress(xpubs.receive, prep.data.receive, !asset.isBch) : null;

  // --- Taking ---
  const [taking, setTaking] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  async function take() {
    if (!identity || !xpubs || !prep.data || amount === null) return;
    setTaking(true);
    setFailure(null);
    const store = browserStore();
    const session = generateSessionKeyPair();
    if (store) savePendingSession(store, offer.offerTxid, session);
    const body = buildTakeRequest({
      offerTxid: offer.offerTxid,
      identity,
      amount,
      defiXpub: xpubs.defi,
      receiveXpub: xpubs.receive,
      defiIndex: prep.data.defi,
      receiveIndex: prep.data.receive,
      session,
    });
    try {
      const { trade } = await apiPost<{ trade: TradeSummary }>('/api/trades', body);
      if (store) commitSession(store, trade.id, session);
      navigate(`/trade/${trade.id}`);
      return;
    } catch (err) {
      // A failure may have come after the trade was recorded: look for it before reporting an error.
      try {
        const { trades } = await apiGet<{ trades: TradeSummary[] }>(`/api/trades?identity=${identity}`);
        const started = findStartedTrade(trades, session.publicKey);
        if (started) {
          if (store) commitSession(store, started.id, session);
          navigate(`/trade/${started.id}`);
          return;
        }
      } catch {
        // Fall through to the original error.
      }
      setFailure(err instanceof ApiError ? err.message : t.somethingWrong);
      setTaking(false);
      prep.reload();
    }
  }

  const ownOffer = identity !== null && identity === offer.sellerIdentity;
  const rep = reputation.data;

  const party = t.sellerRecord(aliasFor(offer.sellerIdentity).name, rep ? rep.completedAsSeller : null, withYou);
  const loading = (price.type === 'floating' && quote.loading && !quote.data) || (rates.loading && !rates.data);
  // An amount the offer does not accept gets no answer: a figure here would read as a quote for it.
  const big = !inRange ? null : mode === 'fiat' ? (amount !== null && amount > 0n ? `≈ ${formatAmount(amount, asset)}` : null) : youPay && `≈ ${youPay}`;
  const details = (
    <OfferDetails
      offer={offer}
      party="seller"
      quote={verified}
      payout={identity ? { address: payout, fresh: prep.data?.fresh !== false } : null}
      // What used to sit under the button: still one tap away, so the step and its button fit on a phone.
      notes={
        <>
          {unitPrice && <p className="cf-small cf-muted">{t.priceHeldTake}</p>}
          {feeLine && <p className="cf-small cf-muted">{feeLine}</p>}
          <p className="cf-small cf-muted">
            <strong>{t.noBchNeeded}</strong> {identity ? t.freeWithWallet(prep.data?.fresh !== false, asset.symbol) : t.freeNoWallet}
          </p>
          <p className="cf-small cf-muted">
            <strong>{t.nextTitle}</strong> {t.nextTake(asset.symbol)}
          </p>
        </>
      }
    />
  );

  if (offer.status !== 'Published') {
    return (
      <>
        <h1 className="cf-title">{t.titleBuy(asset.symbol)}</h1>
        <OfferSummary
          asset={asset}
          title={asset.symbol}
          tag={null}
          range={formatRange(doc.min, doc.max, asset)}
          methods={doc.paymentMethods}
          window={formatPaymentWindow(doc.paymentWindowSec)}
          party={party}
          terms={doc.terms}
        />
        <section className="cf-card">
          <EmptyState title={offer.status === 'Dormant' ? t.dormant : t.closed} action={<Button to="/offers">{t.backToOffers}</Button>}>
            {offer.status === 'Dormant' ? t.dormantBody(DORMANT_DAYS) : t.closedBySeller}
          </EmptyState>
        </section>
        {details}
      </>
    );
  }

  // One step card (components/steps/): who sells and that the offer is on mainnet, how much the money buys at the
  // price the trade will use, the escrow's promise in one line, then the amount and the one button. The offer's
  // methods and window close the card; the price rules, the fee explained and what taking starts are in the details.
  return (
    <>
      <StepLayout
        card={
          <StepCard
            level={1}
            turn="you"
            turnLabel={party}
            tag={<StepTag kind="chain">{t.offerOnMainnet}</StepTag>}
            title={t.titleBuy(asset.symbol)}
            figure={expired ? undefined : (big ?? (loading ? '…' : '—'))}
            // The figure answers "what do I get" (or "what do I pay", typing in coins), so the line under it says which.
            figureNote={
              expired
                ? undefined
                : unitPrice
                  ? `${mode === 'fiat' ? t.youGet : t.youPay} · 1 ${asset.symbol} = ${formatFiat(applyMargin(unitPrice, marginBps), doc.fiat)}`
                  : loading
                    ? undefined
                    : t.priceUnavailable
            }
            status={<StatusLine tone="escrow">{m.steps.payAfterLock}</StatusLine>}
            alert={
              <>
                {expired && (
                  <Notice tone="attention" title={t.expired}>
                    {t.expiredBody}
                  </Notice>
                )}
                {/* Without the fee no amount can be priced, so Take offer stays off: say why, and offer to load it again. */}
                {rates.error && !rates.data ? <RetryNotice title={t.feesError} error={rates.error} onRetry={rates.reload} /> : null}
                {prep.error && !prep.data ? <RetryNotice title={t.prepError} error={prep.error} onRetry={prep.reload} /> : null}
                {failure && (
                  <Notice tone="danger" title={t.notTaken}>
                    {failure}
                  </Notice>
                )}
              </>
            }
            actions={
              wallet.status !== 'connected' ? (
                <Button
                  variant="primary"
                  busy={wallet.status === 'pairing' || wallet.status === 'connecting'}
                  onClick={wallet.connect}
                  note={noWalletNote}
                >
                  {t.connectToTake}
                </Button>
              ) : ownOffer ? (
                <Notice>{t.ownOffer}</Notice>
              ) : expired ? (
                <Button variant="primary" onClick={quote.reload}>
                  {t.newQuote}
                </Button>
              ) : !inRange || !youPay ? (
                <Button variant="primary" disabled>
                  {t.takeOffer}
                </Button>
              ) : (
                <Button
                  variant="primary"
                  busy={taking}
                  disabled={!prep.data}
                  onClick={take}
                  // Say why the button waits: a long-used wallet takes a few seconds to find a fresh address.
                  note={!prep.data ? findingNote : t.noSignature}
                >
                  {/* Only the coins: the fiat is re-quoted when the offer is taken, so the figure above gives it with ≈. */}
                  {t.takeBuy(formatAmount(amount!, asset))}
                </Button>
              )
            }
            footer={
              <span className="cf-small cf-muted">
                {doc.paymentMethods.map(paymentMethodLabel).join(' · ')} · {formatPaymentWindow(doc.paymentWindowSec)}
              </span>
            }
          >
            <div className="cf-field" data-invalid={!inRange || undefined}>
              {/* Pesos or coins for every coin: a PUSD buyer thinks in their own money as much as a BCH buyer. */}
              <div className="tk-label">
                <label htmlFor="amount">{mode === 'fiat' ? t.youPay : t.youGet}</label>
                <div className="cf-seg" role="group" aria-label={t.typeIn}>
                  <button type="button" aria-pressed={mode === 'fiat'} disabled={!priced} title={priced ? undefined : t.priceUnavailable} onClick={() => chooseMode('fiat')}>
                    {doc.fiat}
                  </button>
                  <button type="button" aria-pressed={mode === 'coin'} onClick={() => chooseMode('coin')}>
                    {asset.symbol}
                  </button>
                </div>
              </div>
              <div className="cf-inputgroup">
                <input
                  id="amount"
                  className="cf-input"
                  data-mono={mode === 'coin' || undefined}
                  inputMode="decimal"
                  value={input}
                  aria-invalid={!inRange || undefined}
                  aria-describedby="amount-hint"
                  onChange={(e) => (mode === 'fiat' ? setFiatInput(e.target.value) : setCoinInput(e.target.value))}
                />
                <span className="cf-addon">{mode === 'fiat' ? doc.fiat : asset.symbol}</span>
              </div>
              {/* Tied to the field and announced when it turns into an error, so the limits are heard as well as seen.
                  The fee's amount stays here, beside the money it is part of; its explanation is in the details. */}
              <span className="cf-hint" id="amount-hint" aria-live="polite">
                {mode === 'fiat'
                  ? inRange
                    ? t.between(fiatRange)
                    : result.state === 'invalid'
                      ? t.enterMoney(fiatRange)
                      : t.outside(fiatRange)
                  : inRange
                    ? t.betweenDot(coinRange)
                    : t.enterBetween(coinRange)}
                {inRange && feeFiat && ` · ${m.steps.feeShort(buyerFeeBps / 100, formatFiatAmount(feeFiat, doc.fiat))}`}
              </span>
            </div>
            {doc.terms && (
              <details className="tk-terms cf-small cf-muted">
                <summary>
                  {t.terms} {doc.terms}
                </summary>
              </details>
            )}
          </StepCard>
        }
      />
      {details}
    </>
  );
}

// --- Selling to a buy offer (Take-Buy) ---

function TakeBuyOffer({ offer }: { offer: Offer }) {
  const doc = offer.document;
  const config = useConfig();
  const asset = assetInfo(doc.asset, doc.assetDecimals, config);
  const wallet = useWallet();
  const navigate = useNavigate();
  const reputation = usePoll(() => apiGet<Reputation>(`/api/identities/${offer.sellerIdentity}/reputation`), offer.sellerIdentity);
  const withYou = useCompletedWith(offer.sellerIdentity);
  const m = useMessages();
  const t = m.take;

  const [input, setInput] = useState(() => toAmountInput(doc.min, asset));
  const amount = parseAmount(input, doc.assetDecimals);
  const inRange = amount !== null && amount >= BigInt(doc.min) && amount <= BigInt(doc.max);
  const range = t.rangeEnds(toAmountInput(doc.min, asset), formatAmount(doc.max, asset));

  const price = doc.price;
  const quote = usePoll(
    () =>
      price.type === 'floating'
        ? apiGet<{ quote: PriceQuote }>(`/api/oracle/quote?pair=${encodeURIComponent(price.pair)}`).then((r) => r.quote)
        : Promise.resolve(null),
    price.type === 'floating' ? price.pair : 'fixed',
    price.type === 'floating' ? QUOTE_INTERVAL_MS : undefined,
  );
  const now = useNow(15_000);
  const verified =
    price.type === 'floating' && quote.data && doc.oracle && quote.data.pair === price.pair && verifyPriceQuote(quote.data, doc.oracle)
      ? quote.data
      : null;
  const expired = verified !== null && now / 1000 - verified.timestamp > QUOTE_MAX_AGE_SEC;
  const unitPrice = price.type === 'fixed' ? price.value : verified?.price ?? null;
  const marginBps = price.type === 'floating' ? price.marginBps : 0;
  const receiveFiat =
    unitPrice && amount !== null && amount > 0n && usablePrice(unitPrice, marginBps, doc.assetDecimals)
      ? fiatForUnits({ units: amount, unitPrice, marginBps, assetDecimals: doc.assetDecimals })
      : null;
  const youReceive = receiveFiat ? formatFiatAmount(receiveFiat, doc.fiat) : null;

  // The seller took the offer, so the seller pays the service fee, in BCH with the deposit. Shown here as its
  // share of what the seller receives, so it can be weighed before sending the request.
  const rates = usePoll(() => apiGet<FeeRatesInfo>('/api/fees'), 'fees');
  const sellerFeeBps = takerFeeBps(rates.data, doc.asset, price.type === 'floating');
  const feeLine = (() => {
    if (sellerFeeBps === 0 || !receiveFiat) return null;
    const cents = parseAmount(receiveFiat, 2);
    if (cents === null) return null;
    const feeCents = (cents * BigInt(sellerFeeBps)) / 10_000n;
    const fee = `${feeCents / 100n}.${(feeCents % 100n).toString().padStart(2, '0')}`;
    return t.feeYouPay(sellerFeeBps / 100, formatFiatAmount(fee, doc.fiat));
  })();

  // The seller deposits once the buyer accepts, so the wallet must already hold the deposit: a request the seller
  // cannot fund would only make the buyer wait for nothing.
  const identity = wallet.status === 'connected' ? wallet.identity : null;
  const xpubs = wallet.xpubs;
  const coins = useWalletCoins(identity ? 15_000 : undefined);
  const findingNote = useFindingAddressNote();
  const prep = usePoll(() => (identity && xpubs ? prepareIndices(identity, xpubs, 'seller') : Promise.resolve(null)), identity ?? 'none');
  const have = coins.data ? spendableBch(coins.data.coins) : null;
  const haveToken = coins.data && !asset.isBch ? tokenBalance(coins.data.coins, doc.asset) : null;
  // The fees are not known until the buyer accepts, so this checks the escrow and the deposit's own fee only.
  const check = amount !== null && amount > 0n && coins.data ? checkDeposit({ asset: doc.asset, amount: amount.toString() }, coins.data.coins) : null;
  const escrowSats = amount !== null && amount > 0n ? expectedEscrowFunding({ asset: doc.asset, amount: amount.toString() }).satoshis : null;
  const lock =
    amount === null || escrowSats === null ? null : asset.isBch ? formatAmount(escrowSats, asset) : t.plus(formatAmount(amount, asset), formatBch(escrowSats));
  const shortToken = check?.token !== undefined && check.token.have < check.token.need;
  const short = check !== null && !canDeposit(check);

  const [taking, setTaking] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  async function take() {
    if (!identity || !xpubs || !prep.data || amount === null) return;
    setTaking(true);
    setFailure(null);
    const store = browserStore();
    const session = generateSessionKeyPair();
    if (store) savePendingSession(store, offer.offerTxid, session);
    const body = buildSellerTakeRequest({
      offerTxid: offer.offerTxid,
      identity,
      amount,
      defiXpub: xpubs.defi,
      receiveXpub: xpubs.receive,
      defiIndex: prep.data.defi,
      receiveIndex: prep.data.receive,
      session,
    });
    try {
      const { trade } = await apiPost<{ trade: TradeSummary }>('/api/trades', body);
      if (store) commitSession(store, trade.id, session);
      navigate(`/trade/${trade.id}`);
    } catch (err) {
      // The request may have been recorded before the answer was lost: look for it by this browser's session key.
      try {
        const { trades } = await apiGet<{ trades: TradeSummary[] }>(`/api/trades?identity=${identity}`);
        const started = findStartedTrade(trades, session.publicKey);
        if (started) {
          if (store) commitSession(store, started.id, session);
          navigate(`/trade/${started.id}`);
          return;
        }
      } catch {
        // Fall through to the original error.
      }
      setFailure(err instanceof ApiError ? err.message : t.somethingWrong);
      setTaking(false);
      prep.reload();
    }
  }

  const ownOffer = identity !== null && identity === offer.sellerIdentity;
  const rep = reputation.data;

  return (
    <>
      <OfferSummary
        asset={asset}
        title={t.buyerWants(asset.symbol)}
        tag={<ProvenanceTag kind="chain">{t.offerOnMainnet}</ProvenanceTag>}
        range={formatRange(doc.min, doc.max, asset)}
        methods={doc.paymentMethods}
        window={t.within(Math.round(doc.paymentWindowSec / 60))}
        party={t.buyerRecord(aliasFor(offer.sellerIdentity).name, rep ? rep.completedAsBuyer : null, withYou)}
        terms={doc.terms}
      />
      {/* Invented copy: answering a buy offer makes you the one paid in fiat, so the risk of a reversed payment is yours. */}
      {reversibleWarning(doc.paymentMethods, doc.fiat) && <Notice tone="attention">{reversibleWarning(doc.paymentMethods, doc.fiat)}</Notice>}

      {offer.status !== 'Published' ? (
        <section className="cf-card">
          {/* Invented copy: the closed state of a buy offer. */}
          <EmptyState title={offer.status === 'Dormant' ? t.dormant : t.closed} action={<Button to="/offers?side=sell">{t.backToOffers}</Button>}>
            {offer.status === 'Dormant' ? t.dormantBody(DORMANT_DAYS) : t.closedByBuyer}
          </EmptyState>
        </section>
      ) : (
        <section className="cf-card" data-pad>
          <div className="s-form">
            <div className="cf-field" data-invalid={!inRange || undefined}>
              <label htmlFor="amount">{t.amountToSell}</label>
              <div className="cf-inputgroup">
                <input
                  id="amount"
                  className="cf-input"
                  data-mono
                  inputMode="decimal"
                  value={input}
                  aria-invalid={!inRange || undefined}
                  aria-describedby="amount-hint"
                  onChange={(e) => setInput(e.target.value)}
                />
                <span className="cf-addon">{asset.symbol}</span>
              </div>
              <span className="cf-hint" id="amount-hint" aria-live="polite">
                {inRange ? t.betweenDot(range) : t.enterBetween(range)}
                {have !== null && t.walletHas(haveToken !== null ? t.rangeEnds(formatAmount(haveToken, asset), formatBch(have)) : formatBch(have))}
              </span>
            </div>

            {expired ? (
              <Notice tone="attention" title={t.expired}>
                {t.expiredBody}
              </Notice>
            ) : (
              <TakeWell
                label={t.youGet}
                big={inRange ? youReceive && `≈ ${youReceive}` : null}
                unitPrice={unitPrice}
                marginBps={marginBps}
                fiat={doc.fiat}
                asset={asset}
                holds={t.priceHeldRequest}
                fee={feeLine}
                loading={price.type === 'floating' && quote.loading && !quote.data}
              />
            )}

            {Boolean(coins.error) && !coins.data && identity && (
              <Notice tone="danger" title={t.coinsError}>
                {t.networkNoAnswer}{' '}
                <button type="button" className="cf-copy" onClick={coins.reload}>
                  {m.common.tryAgain}
                </button>
              </Notice>
            )}
            {short && check && (
              // Invented copy: the design does not show a seller without enough coins here.
              <Notice tone="attention" title={t.notEnough(shortToken ? asset.symbol : 'BCH')}>
                {shortToken && check.token
                  ? t.needsToken(formatAmount(check.token.need, asset), formatAmount(check.token.have, asset))
                  : t.needsBch(formatBch(check.bch.need), asset.isBch ? null : asset.symbol, formatBch(check.bch.have))}{' '}
                {t.buyerWouldWait}
              </Notice>
            )}
            {/* Without the rates the fee line is missing: the seller would send a request without seeing the fee. */}
            {rates.error && !rates.data ? <RetryNotice title={t.feesError} error={rates.error} onRetry={rates.reload} /> : null}
            {prep.error && !prep.data ? <RetryNotice title={t.prepError} error={prep.error} onRetry={prep.reload} /> : null}
            {failure && (
              <Notice tone="danger" title={t.notSent}>
                {failure}
              </Notice>
            )}

            <div className="s-actions">
              {wallet.status !== 'connected' ? (
                <Button
                  variant="primary"
                  busy={wallet.status === 'pairing' || wallet.status === 'connecting'}
                  onClick={wallet.connect}
                  note={noWalletNote}
                >
                  {t.connectToSell}
                </Button>
              ) : ownOffer ? (
                <Notice>{t.ownBuyOffer}</Notice>
              ) : expired ? (
                <Button variant="primary" onClick={quote.reload}>
                  {t.newQuote}
                </Button>
              ) : (
                <Button
                  variant="primary"
                  busy={taking}
                  disabled={!inRange || !youReceive || !prep.data || short || have === null}
                  onClick={take}
                  note={!prep.data ? findingNote : t.signLater}
                >
                  {t.offerToSell(inRange && amount !== null ? formatAmount(amount, asset) : null)}
                </Button>
              )}
            </div>
            <p className="cf-small cf-muted">
              <strong>{t.nextTitle}</strong> {t.next(lock)}
            </p>
          </div>
        </section>
      )}

      <OfferDetails offer={offer} party="buyer" quote={verified} payout={null} />
    </>
  );
}

// The offer at a glance in three short lines, so the amount field and the button fit on a phone's first screen.
function OfferSummary(props: {
  asset: AssetInfo;
  title: string;
  tag: ReactNode;
  range: string;
  methods: string[];
  /** The payment window, already worded. */
  window: string;
  /** Who published it and their record. */
  party: string;
  terms?: string;
}) {
  const t = useMessages().take;
  return (
    <section className="cf-card" data-flush>
      <div className="cf-card__section tk-summary">
        <div className="cf-row" data-between>
          <span className="s-asset">
            <CoinIcon asset={props.asset} />
            {props.title}
          </span>
          {props.tag}
        </div>
        <span className="s-chips">
          <span className="cf-mono">{props.range}</span>
          {props.methods.map((method) => (
            <span key={method} className="s-chip">
              {paymentMethodLabel(method)}
            </span>
          ))}
        </span>
        <span className="cf-small cf-muted">
          {props.window} · {props.party}
        </span>
        {/* Long terms show two lines; a tap opens the rest. */}
        {props.terms && (
          <details className="tk-terms cf-small cf-muted">
            <summary>
              {t.terms} {props.terms}
            </summary>
          </details>
        )}
      </div>
    </section>
  );
}

// The big figure is the answer to "what do I get / pay"; the small line says which price made it and how long it holds.
function TakeWell(props: {
  label: string;
  big: string | null;
  unitPrice: string | null;
  marginBps: number;
  fiat: string;
  asset: AssetInfo;
  /** When the final price is signed and how long it holds, worded for this side. */
  holds: string;
  /** The service fee the one taking the offer pays, when there is one. */
  fee?: string | null;
  loading: boolean;
}) {
  const t = useMessages().take;
  return (
    <div className="cf-well cf-stack" data-gap="2">
      <span className="cf-label">{props.label}</span>
      <span className="tk-big">{props.big ?? (props.loading ? <Skeleton width={140} height={28} /> : '—')}</span>
      {props.unitPrice ? (
        <p className="cf-small cf-muted">
          1 {props.asset.symbol} = {formatFiat(applyMargin(props.unitPrice, props.marginBps), props.fiat)} · {props.holds}
        </p>
      ) : props.loading ? null : (
        <p className="cf-small cf-muted">{t.priceUnavailable}</p>
      )}
      {props.fee && <p className="cf-small cf-muted">{props.fee}</p>}
    </div>
  );
}

// Technical identifiers, folded: the On-chain tag stays visible in the summary.
function OfferDetails(props: {
  offer: Offer;
  /** The seller on a sell offer, the buyer on a buy offer: whoever published it, and so set a fixed price. */
  party: 'seller' | 'buyer';
  quote: PriceQuote | null;
  payout: { address: string | null; fresh: boolean } | null;
  /** Lines about taking the offer (the price rule, the fee, what taking starts), above the identifiers. */
  notes?: ReactNode;
}) {
  const { offer } = props;
  const doc = offer.document;
  const m = useMessages();
  const t = m.take;
  return (
    <Details summary={t.offerDetails} tag={<ProvenanceTag kind="chain">{m.common.onChain}</ProvenanceTag>}>
      {props.notes && <div className="cf-stack" data-gap="2">{props.notes}</div>}
      <dl className="cf-dl">
        <dt>{t.offer}</dt>
        <dd>
          <HashLink value={offer.offerTxid} kind="transaction" />
          {offer.sponsored && <span className="cf-small cf-subtle">{t.sponsored}</span>}
        </dd>
        <dt>{props.party === 'seller' ? t.sellerId : t.buyerId}</dt>
        <dd>
          <HashLink value={offer.sellerIdentity} kind="plain" />
        </dd>
        <dt>
          <Term word="arbiter">{t.arbiter}</Term>
        </dt>
        <dd>
          <HashLink value={doc.arbiter} kind="plain" />
        </dd>
        <dt>{t.priceSource}</dt>
        <dd>
          {doc.price.type === 'fixed' ? (
            props.party === 'seller' ? t.fixedBySeller : t.fixedByBuyer
          ) : doc.oracle ? (
            <>
              <Term word="oracle">{t.oracle}</Term> <HashLink value={doc.oracle} kind="plain" />
              {props.quote && t.signedAt(formatClock(new Date(props.quote.timestamp * 1000)))}
            </>
          ) : (
            '—'
          )}
        </dd>
        {props.payout && (
          <>
            <dt>{t.payoutAddress}</dt>
            <dd>
              {props.payout.address ? <HashLink value={props.payout.address} kind="address" /> : <Skeleton width={160} style={{ display: 'inline-block' }} />}
              <span className="cf-small cf-subtle">{props.payout.fresh ? t.freshAddress : t.anAddress}</span>
            </dd>
          </>
        )}
      </dl>
    </Details>
  );
}
