import { describe, expect, it, vi } from 'vitest';
import { AWAY_MS, IDLE_MS, createPresence, shouldPoll, shouldPollNotifications } from '../src/web/presence.js';

const here = { hidden: false, idle: false, away: false };
const idle = { hidden: false, idle: true, away: false };
const hidden = { hidden: true, idle: false, away: false };
const away = { hidden: true, idle: true, away: true };

describe('when to poll', () => {
  it('never polls a screen in a hidden tab, not even for a trade in progress', () => {
    expect(shouldPoll(hidden, false)).toBe(false);
    expect(shouldPoll(hidden, true)).toBe(false);
  });

  it('keeps an unattended screen polling only for a trade in progress', () => {
    expect(shouldPoll(here, false)).toBe(true);
    expect(shouldPoll(idle, false)).toBe(false);
    expect(shouldPoll(idle, true)).toBe(true);
  });

  it('keeps ringing hidden or unattended when the poll is the only way to hear', () => {
    expect(shouldPollNotifications(hidden, false, true)).toBe(true);
    expect(shouldPollNotifications(idle, false, true)).toBe(true);
    expect(shouldPollNotifications(hidden, true, false)).toBe(false);
  });

  it('stops ringing once the page is left alone for long', () => {
    expect(shouldPollNotifications(away, false, true)).toBe(false);
    expect(shouldPollNotifications(away, true, true)).toBe(false);
    // A trade in progress on screen is still followed.
    expect(shouldPollNotifications({ ...away, hidden: false }, true, true)).toBe(true);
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
});
