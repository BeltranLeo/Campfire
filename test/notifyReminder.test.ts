import { describe, expect, it } from 'vitest';
import { isSnoozed, reminderFor, SNOOZE_MS } from '../src/web/notifyReminder.js';

describe('the notifications reminder on Home', () => {
  it('stays away once notifications work, or where the browser has none', () => {
    expect(reminderFor(true, 'granted', 'yes')).toBeNull();
    expect(reminderFor(true, 'unsupported', 'no')).toBeNull();
  });

  it('offers the button while the browser can still be asked, or the bell is off', () => {
    expect(reminderFor(true, 'default', 'yes')).toBe('ask');
    expect(reminderFor(false, 'granted', 'yes')).toBe('ask');
  });

  it('points to the settings after a block, and to the Home Screen on iPhone', () => {
    expect(reminderFor(true, 'denied', 'yes')).toBe('blocked');
    expect(reminderFor(true, 'unsupported', 'install')).toBe('install');
  });

  it('comes back a day after it was put off', () => {
    const now = 1_800_000_000_000;
    const until = String(now + SNOOZE_MS);
    expect(isSnoozed(until, now)).toBe(true);
    expect(isSnoozed(until, now + SNOOZE_MS)).toBe(false);
    expect(isSnoozed(null, now)).toBe(false);
    expect(isSnoozed('garbage', now)).toBe(false);
    expect(isSnoozed(String(now + 2 * SNOOZE_MS), now)).toBe(false);
  });
});
