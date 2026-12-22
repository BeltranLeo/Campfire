import { useState } from 'react';
import { setAlertsOn, useAlerts } from '../alerts';
import { useMessages } from '../lang';
import { readSnoozed, reminderFor, snooze, type ReminderKind } from '../notifyReminder';
import { pushSupport } from '../push';
import { Button } from './Button';

// The reminder on Home: why notifications matter in a trade, and the way to turn them on in this browser. It goes
// away by itself once they work; "Remind me tomorrow" hides it for a day, never for good.

export function NotifyReminder() {
  const { on, permission } = useAlerts();
  const [hidden, setHidden] = useState(() => readSnoozed());
  const push = pushSupport();
  const kind = reminderFor(on, permission, push);
  if (!kind || hidden) return null;
  return (
    <ReminderCard
      kind={kind}
      push={push === 'yes'}
      onEnable={() => void setAlertsOn(true)}
      onLater={() => {
        snooze();
        setHidden(true);
      }}
    />
  );
}

/** What it looks like, apart from the browser's state, so the development gallery can show every case. */
export function ReminderCard({
  kind,
  push,
  onEnable,
  onLater,
}: {
  kind: ReminderKind;
  /** This browser can be told with the page closed. */
  push: boolean;
  onEnable: () => void;
  onLater: () => void;
}) {
  const m = useMessages();
  const t = m.home;
  return (
    <section className="cf-notice nt-reminder" data-tone="attention">
      <div className="cf-stack" data-gap="3">
        <div className="cf-stack" data-gap="1">
          <strong>{kind === 'blocked' ? t.remindBlockedTitle : t.remindTitle}</strong>
          <span>{t.remindWhy}</span>
          {kind === 'ask' && push && <span>{t.remindClosed}</span>}
          {kind === 'blocked' && <span>{t.remindUnblock}</span>}
          {kind === 'install' && <span>{m.footer.installForPush}</span>}
        </div>
        {/* Not primary: the one Brasa button on Home belongs to the trade that needs the person now. */}
        <div className="s-actions">
          {kind === 'ask' && (
            <Button size="sm" onClick={onEnable}>
              {t.remindEnable}
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={onLater}>
            {t.remindLater}
          </Button>
        </div>
      </div>
    </section>
  );
}
