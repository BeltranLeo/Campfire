// Whether someone is looking at the page. The database sleeps only after a few minutes without a query, so a tab left
// open and polling keeps it awake, and billed, all day. Screens stop polling while the tab is hidden or nobody has
// touched it for a while, and read again as soon as the person is back (hooks/usePoll.ts, components/Notifications.tsx).

/** No pointer, key or scroll for this long, and the page counts as unattended. */
export const IDLE_MS = 2 * 60_000;
/** This long, and even the poll that rings for a request stops: the tab was most likely forgotten. */
export const AWAY_MS = 30 * 60_000;

const INPUT_EVENTS = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart', 'scroll'];

export interface PresenceState {
  hidden: boolean;
  idle: boolean;
  away: boolean;
}

/**
 * A screen's own poll: never in a hidden tab, and in an unattended one only for a trade in progress (`live`), until
 * the page is left for AWAY_MS. With push active (`push`) not even then: the other party's next step arrives as a
 * push, which wakes the page (components/Notifications.tsx).
 */
export const shouldPoll = ({ hidden, idle, away }: PresenceState, live: boolean, push: boolean) =>
  !hidden && (!idle || (live && !push && !away));

/** What the notification poll knows about this person when it decides how often to read. */
export interface Waiting {
  /** A trade is in progress. */
  live: boolean;
  /** An offer of theirs is open, so a request can arrive at any time. */
  offer: boolean;
  /** A chat still takes messages. */
  chat: boolean;
  /** Alerts are on: the page should ping. */
  alerts: boolean;
  /** This browser receives push notifications. */
  push: boolean;
}

/** The database sleeps after about five minutes, so a poll slower than that lets it sleep between two reads. */
const SLOW_POLL_MS = 10 * 60_000;

/**
 * How often the notification poll reads now, or null for not at all. Polling is the fallback for browsers without
 * push: with it, the other party's action is what brings the page up to date, and the poll only covers a lost push.
 */
export function notificationPollMs({ hidden, idle, away }: PresenceState, w: Waiting): number | null {
  const attended = !hidden && !idle;
  if (w.push) return attended ? (w.live || w.chat ? 60_000 : SLOW_POLL_MS) : null;
  if (attended) return w.live || w.offer || w.chat ? 10_000 : SLOW_POLL_MS;
  // Without push this poll is the only way to hear about a request or a turn.
  if (!away && w.alerts && (w.live || w.offer)) return 15_000;
  if (!hidden && w.live) return away ? SLOW_POLL_MS : 10_000;
  return null;
}

export interface Presence {
  get: () => PresenceState;
  /** Calls `listener` when someone comes back to a hidden or unattended page. */
  onReturn: (listener: () => void) => () => void;
  /** Counts the page as attended from now, and has every screen read again: something happened. */
  wake: () => void;
}

export function createPresence(doc: EventTarget & { hidden: boolean }, now: () => number = Date.now): Presence {
  const listeners = new Set<() => void>();
  let lastInput = now();
  const quietFor = (ms: number) => now() - lastInput >= ms;
  const idle = () => quietFor(IDLE_MS);
  const back = () => listeners.forEach((l) => l());

  const onInput = () => {
    const returning = idle();
    lastInput = now();
    if (returning && !doc.hidden) back();
  };
  for (const type of INPUT_EVENTS) doc.addEventListener(type, onInput, { capture: true, passive: true });
  doc.addEventListener('visibilitychange', () => {
    if (doc.hidden) return;
    lastInput = now();
    back();
  });

  return {
    get: () => ({ hidden: doc.hidden, idle: idle(), away: quietFor(AWAY_MS) }),
    onReturn(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    wake() {
      lastInput = now();
      if (!doc.hidden) back();
    },
  };
}

/** Whether this tab is in the background; false where there is no page (tests). */
export const pageHidden = () => (globalThis as unknown as { document?: { hidden: boolean } }).document?.hidden === true;

let page: Presence | undefined;
/** The presence of this page, created on first use so tests can import this module without a DOM. */
export const pagePresence = () =>
  // Read from globalThis because the tests are type-checked without the DOM library.
  (page ??= createPresence((globalThis as unknown as { document: EventTarget & { hidden: boolean } }).document));

/** Someone is looking at this page. */
export const pageAttended = () => shouldPoll(pagePresence().get(), false, false);
