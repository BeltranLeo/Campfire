// Campfire's service worker. It only shows push notifications (src/server/push.ts), tells the open tabs that one
// arrived, and opens the trade on a click: it caches nothing and never answers a request, so the app always loads from the network as before.

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    // An unreadable payload still shows a notification: browsers expect one for every push.
  }
  const shown = self.registration.showNotification(data.title || 'Campfire', {
    body: data.body || '',
    // One notification per trade: a newer one replaces the older and rings again.
    tag: data.tag,
    renotify: Boolean(data.tag),
    icon: '/icon-192.png',
    badge: '/badge-96.png',
    data: { url: data.url || '/' },
  });
  // Open tabs read their trades again now, so they need not keep asking the service (src/web/push.ts).
  const told = self.clients
    .matchAll({ type: 'window', includeUncontrolled: true })
    .then((windows) => windows.forEach((w) => w.postMessage({ type: 'campfire-push' })));
  event.waitUntil(Promise.all([shown, told]));
});

// The app routes with the hash (#/trade/…), so a click opens or focuses the app at that route.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const route = (event.notification.data && event.notification.data.url) || '/';
  const target = new URL(`/#${route}`, self.location.origin).href;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const open = windows.find((w) => new URL(w.url).origin === self.location.origin);
      if (open) {
        await open.focus();
        try {
          await open.navigate(target);
          return;
        } catch {
          // A window this worker does not control cannot be navigated from here: open a new one.
        }
      }
      await self.clients.openWindow(target);
    })(),
  );
});
