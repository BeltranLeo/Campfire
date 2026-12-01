import { apiPost, type Trade } from '../api';
import { useTradeAction } from '../hooks/useTradeAction';
import { useMessages } from '../lang';
import { actionProgress, requestWindow } from '../trade';
import { useWallet } from '../wallet';
import { ActionCard } from './ActionCard';
import { Button } from './Button';
import { Notice } from './States';
import { Countdown } from './Timeline';

// A floating price is quoted again when the publisher accepts. If it moved more than 2% against the person who took
// the offer since they last agreed to it, the trade waits for them to confirm the new price (protocol section 2.2):
// one card for the taker, who confirms or cancels, and one for the publisher, who waits.

function Deadline({ trade, label }: { trade: Trade; label: string }) {
  const window = requestWindow(trade);
  if (!window) return null;
  return (
    <>
      <Countdown deadline={window.deadline} windowSec={window.windowSec} />
      <span className="cf-small cf-muted">{label}</span>
    </>
  );
}

/** The taker's card: the new fiat amount, with confirm and cancel. `fiat` is the amount as the page shows it. */
export function ConfirmNewPrice(props: { trade: Trade; fiat: string; role: 'buyer' | 'seller'; onUpdate: (t: Trade) => void }) {
  const { trade } = props;
  const { identity } = useWallet();
  const { busy, error, run } = useTradeAction<'confirm' | 'withdraw'>(trade, identity, props.onUpdate);
  const t = useMessages().tradePage;

  const confirm = () =>
    run('confirm', t.notConfirmed, () =>
      apiPost<{ trade: Trade }>(`/api/trades/${trade.id}/confirm-price`, { identity }).then((r) => r.trade),
    );
  // Nothing is on-chain before acceptance, so taking the request back needs no signature.
  const withdraw = () =>
    run('withdraw', t.notWithdrawn, () =>
      apiPost<{ trade: Trade }>(`/api/trades/${trade.id}/withdraw`, { identity }).then((r) => r.trade),
    );

  return (
    <ActionCard
      turn="you"
      progress={actionProgress(trade.status, props.role, trade.side)}
      title={t.newPriceTitle}
      reassurance={t.nothingCharged}
      deadline={<Deadline trade={trade} label={t.leftToConfirm} />}
    >
      <p className="cf-muted">{t.newPriceBody(props.fiat, props.role === 'buyer')}</p>
      {error && (
        <Notice tone="danger" title={error.title}>
          {error.message}
        </Notice>
      )}
      <div className="s-actions">
        <Button variant="primary" busy={busy === 'confirm'} disabled={busy !== null && busy !== 'confirm'} onClick={confirm}>
          {t.confirmPrice}
        </Button>
        <Button busy={busy === 'withdraw'} disabled={busy !== null && busy !== 'withdraw'} onClick={withdraw}>
          {t.cancelRequest}
        </Button>
      </div>
    </ActionCard>
  );
}

/** The publisher's card while the taker decides. */
export function WaitingNewPrice(props: { trade: Trade; role: 'buyer' | 'seller' }) {
  const t = useMessages().tradePage;
  return (
    <ActionCard
      turn="other"
      progress={actionProgress(props.trade.status, props.role, props.trade.side)}
      title={t.waitingNewPriceTitle}
      deadline={<Deadline trade={props.trade} label={t.leftForConfirm} />}
    >
      <p className="cf-muted">{t.waitingNewPriceBody}</p>
    </ActionCard>
  );
}
