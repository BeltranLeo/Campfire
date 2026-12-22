// When Home reminds a person to turn notifications on, and what they have to do about it. No DOM beyond
// localStorage here, so test/notifyReminder.test.ts can check every case.

/** What the browser lets this page do with system notifications. Written out, since the tests compile without the DOM. */
export type AlertPermission = 'default' | 'granted' | 'denied' | 'unsupported';

/** ask: one click turns them on. blocked: only the browser's settings can. install: iPhone and iPad, Home Screen first. */
export type ReminderKind = 'ask' | 'blocked' | 'install';

/** Null when notifications already work here, or when this browser has none to offer. */
export function reminderFor(on: boolean, permission: AlertPermission, push: 'yes' | 'install' | 'no'): ReminderKind | null {
  if (push === 'install') return 'install';
  if (permission === 'unsupported') return null;
  // A page cannot ask again after a "Block", so a button would do nothing.
  if (permission === 'denied') return 'blocked';
  return on && permission === 'granted' ? null : 'ask';
}

const KEY = 'notify-reminder-until';
export const SNOOZE_MS = 24 * 3600 * 1000;

/** A stored time further ahead than one snooze (a clock that moved back, a broken value) does not silence it. */
export function isSnoozed(raw: string | null, now: number): boolean {
  const until = Number(raw);
  return until > now && until <= now + SNOOZE_MS;
}

export function readSnoozed(now = Date.now()): boolean {
  try {
    return isSnoozed(localStorage.getItem(KEY), now);
  } catch {
    return false;
  }
}

export function snooze(now = Date.now()): void {
  try {
    localStorage.setItem(KEY, String(now + SNOOZE_MS));
  } catch {
    // Without storage it stays hidden until Home is opened again.
  }
}
