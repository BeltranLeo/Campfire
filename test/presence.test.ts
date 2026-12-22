import { describe, expect, it, vi } from 'vitest';
import { AWAY_MS, IDLE_MS, createPresence, notificationPollMs, shouldPoll, type Waiting } from '../src/web/presence.js';

const here = { hidden: false, idle: false, away: false };
const idle = { hidden: false, idle: true, away: false };
const hidden = { hidden: true, idle: false, away: false };
const away = { hidden: true, idle: true, away: true };

describe('when a screen polls', () => {
  it('never in a hidden tab, not even for a trade in progress', () => {
    expect(shouldPoll(hidden, false, false)).toBe(false);
    expect(shouldPoll(hidden, true, false)).toBe(false);
  });

  it('unattended only for a trade in progress, without push, and not for ever', () => {
    expect(shouldPoll(here, false, true)).toBe(true);
    expect(shouldPoll(idle, false, false)).toBe(false);
    expect(shouldPoll(idle, true, false)).toBe(true);
    expect(shouldPoll(idle, true, true)).toBe(false);
    expect(shouldPoll({ ...away, hidden: false }, true, false)).toBe(false);
  });
});

describe('when the notifications poll', () => {
  const nothing: Waiting = { live: false, offer: false, chat: false, alerts: true, push: false };
  const DB_SLEEPS_MS = 5 * 60_000;

  it('leaves an unattended page to the push notifications', () => {
    const w = { ...nothing, live: true, offer: true, push: true };
    for (const state of [hidden, idle, away]) expect(notificationPollMs(state, w)).toBeNull();
    expect(notificationPollMs(here, w)).toBe(60_000);
  });

  it('keeps ringing hidden or unattended without push, while a request or a turn can arrive', () => {
    for (const w of [{ ...nothing, live: true }, { ...nothing, offer: true }]) {
      expect(notificationPollMs(here, w)).toBe(10_000);
      expect(notificationPollMs(hidden, w)).toBe(15_000);
      expect(notificationPollMs(idle, w)).toBe(15_000);
      expect(notificationPollMs(away, w)).toBeNull();
    }
    expect(notificationPollMs(hidden, { ...nothing, live: true, alerts: false })).toBeNull();
  });

  it('lets the database sleep when there is nothing to wait for', () => {
    for (const push of [true, false]) {
      expect(notificationPollMs(here, { ...nothing, push })).toBeGreaterThan(DB_SLEEPS_MS);
      expect(notificationPollMs(hidden, { ...nothing, push })).toBeNull();
      expect(notificationPollMs(idle, { ...nothing, push })).toBeNull();
    }
  });

  it('still follows a trade in a visible tab left alone for long, slowly', () => {
    const every = notificationPollMs({ ...away, hidden: false }, { ...nothing, live: true });
    expect(every).toBeGreaterThan(DB_SLEEPS_MS);
  });
});

describe('presence', () => {
  function setup() {
    let time = 0;
    const doc = Object.assign(new EventTarget(), { hidden: false });
    const presence = createPresence(doc, () => time);
    const returned = vi.fn();
    presence.onReturn(returned);
    return { doc, presence, returned, wait: (ms: number) => (time += ms) };
  }

  it('turns idle without input and reports the return once', () => {
    const { doc, presence, returned, wait } = setup();
    wait(IDLE_MS - 1);
    expect(presence.get().idle).toBe(false);
    wait(1);
    expect(presence.get().idle).toBe(true);
    doc.dispatchEvent(new Event('pointermove'));
    doc.dispatchEvent(new Event('pointermove'));
    expect(presence.get().idle).toBe(false);
    expect(returned).toHaveBeenCalledTimes(1);
  });

  it('counts as away only after the longer wait', () => {
    const { presence, wait } = setup();
    wait(AWAY_MS - 1);
    expect(presence.get().away).toBe(false);
    wait(1);
    expect(presence.get().away).toBe(true);
  });

  it('reports the return when a hidden tab is shown again', () => {
    const { doc, presence, returned, wait } = setup();
    doc.hidden = true;
    doc.dispatchEvent(new Event('visibilitychange'));
    expect(returned).not.toHaveBeenCalled();
    wait(IDLE_MS * 3);
    doc.hidden = false;
    doc.dispatchEvent(new Event('visibilitychange'));
    expect(returned).toHaveBeenCalledTimes(1);
    expect(presence.get()).toEqual({ hidden: false, idle: false, away: false });
  });

  it('counts as attended again when woken, and has a visible page read', () => {
    const { doc, presence, returned, wait } = setup();
    wait(IDLE_MS);
    presence.wake();
    expect(presence.get().idle).toBe(false);
    expect(returned).toHaveBeenCalledTimes(1);
    doc.hidden = true;
    presence.wake();
    expect(returned).toHaveBeenCalledTimes(1);
  });
});
