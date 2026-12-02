import { Link } from 'react-router';
import { useMessages } from '../lang';
import { useNotificationCounts } from './Notifications';

// The three lists of the Trades section: the trades going on, the ones that ended, and the chats of all of them. The
// chats left the main navigation (each trade's chat is on its page); this tab keeps the inbox one tap away, with the
// count of unread messages that the Trades counter in the navigation also includes.

export function TradesTabs({ current, activeCount }: { current: 'active' | 'history' | 'chats'; activeCount?: number }) {
  const m = useMessages();
  const t = m.mytrades;
  const { chats } = useNotificationCounts();
  return (
    <nav className="s-tabs" aria-label={t.sections}>
      <Link to="/trades" aria-current={current === 'active' ? 'page' : undefined}>
        {t.active}
        {activeCount ? <span className="cf-badge">{activeCount}</span> : null}
      </Link>
      <Link to="/trades?tab=history" aria-current={current === 'history' ? 'page' : undefined}>
        {t.history}
      </Link>
      <Link to="/chats" aria-current={current === 'chats' ? 'page' : undefined}>
        {m.nav.chats}
        {chats > 0 && (
          <span className="cf-badge">
            {chats}
            <span className="nt-sronly">{m.notify.unread}</span>
          </span>
        )}
      </Link>
    </nav>
  );
}
