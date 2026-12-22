import { describe, expect, it, vi } from 'vitest';
import { createSharedReads } from '../src/web/sharedReads.js';

function setup() {
  let time = 0;
  let n = 0;
  const get = vi.fn(async () => ++n);
  const reads = createSharedReads(get as <T>(path: string) => Promise<T>, () => time);
  return { get, reads, wait: (ms: number) => (time += ms) };
}

describe('shared reads', () => {
  it('serves several callers with one request while the answer is recent', async () => {
    const { get, reads, wait } = setup();
    expect(await Promise.all([reads.read('/a', 1000), reads.read('/a', 1000)])).toEqual([1, 1]);
    wait(999);
    expect(await reads.read('/a', 1000)).toBe(1);
    wait(1);
    expect(await reads.read('/a', 1000)).toBe(2);
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('asks anew after something changed, for a read that must be fresh, and for another session', async () => {
    const { reads } = setup();
    expect(await reads.read('/a', 1000, 'me')).toBe(1);
    expect(await reads.read('/a', 1000, 'other')).toBe(2);
    expect(await reads.read('/a', 0, 'me')).toBe(3);
    reads.forget();
    expect(await reads.read('/a', 1000, 'me')).toBe(4);
  });

  it('does not keep a failure', async () => {
    const { get, reads } = setup();
    get.mockRejectedValueOnce(new Error('offline'));
    await expect(reads.read('/a', 1000)).rejects.toThrow('offline');
    expect(await reads.read('/a', 1000)).toBe(1);
  });
});
