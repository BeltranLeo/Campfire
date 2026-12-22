import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

describe('the service worker', () => {
  it('shows a push and tells every open tab that it arrived', async () => {
    const handlers = new Map<string, (event: unknown) => void>();
    const tabs = [{ postMessage: vi.fn() }, { postMessage: vi.fn() }];
    const showNotification = vi.fn(async () => undefined);
    const self = {
      addEventListener: (type: string, handler: (event: unknown) => void) => handlers.set(type, handler),
      registration: { showNotification },
      clients: { matchAll: async () => tabs },
    };
    runInNewContext(readFileSync('public/sw.js', 'utf8'), { self });
    let done: Promise<unknown> | undefined;
    handlers.get('push')!({
      data: { json: () => ({ title: 'Someone took your offer', tag: 'trade-1' }) },
      waitUntil: (p: Promise<unknown>) => (done = p),
    });
    await done;
    expect(showNotification).toHaveBeenCalledWith('Someone took your offer', expect.objectContaining({ tag: 'trade-1' }));
    for (const tab of tabs) expect(tab.postMessage).toHaveBeenCalledWith({ type: 'campfire-push' });
  });
});
