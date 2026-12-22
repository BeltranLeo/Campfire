// Whether someone is looking at the page. The database sleeps only after a few minutes without a query, so a tab left
// open and polling keeps it awake, and billed, all day. Screens stop polling while the tab is hidden or nobody has
// touched it for a while, and read again as soon as the person is back (hooks/usePoll.ts, components/Notifications.tsx).

/** No pointer, key or scroll for this long, and the page counts as unattended. */
export const IDLE_MS = 5 * 60_000;
/** This long, and even the poll that rings for a request stops: the tab was most likely forgotten. */
export const AWAY_MS = 30 * 60_000;

const INPUT_EVENTS = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart', 'scroll'];

export interface PresenceState {
  hidden: boolean;
  idle: boolean;
  away: boolean;
}

/** A screen's own poll: never in a hidden tab, and in an unattended one only for a trade in progress (`live`). */
export const shouldPoll = ({ hidden, idle }: PresenceState, live: boolean) => !hidden && (!idle || live);

/**
 * The notification poll. `mustRing` means alerts are on and push is not: then this poll is the only way to hear
 * about a new request, so it also runs hidden or unattended, until the page is left for AWAY_MS. Otherwise it runs
 * like a screen's poll.
 */
export const shouldPollNotifications = (state: PresenceState, live: boolean, mustRing: boolean) =>
  (mustRing && !state.away) || shouldPoll(state, live);

export interface Presence {
  get: () => PresenceState;
  /** Calls `listener` when someone comes back to a hidden or unattended page. */
  onReturn: (listener: () => void) => () => void;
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
  };
}

let page: Presence | undefined;
/** The presence of this page, created on first use so tests can import this module without a DOM. */
export const pagePresence = () =>
  // Read from globalThis because the tests are type-checked without the DOM library.
  (page ??= createPresence((globalThis as unknown as { document: EventTarget & { hidden: boolean } }).document));
