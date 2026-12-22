// Push notifications with the tab closed: the service worker (public/sw.js) receives what the service sends when a
// trade waits for this person (src/server/push.ts). They follow the bell in the footer: with alerts on and the
// browser's permission granted, this browser subscribes for the signed-in identity; with alerts off, it unsubscribes.
//
// The subscription is the browser's own: an address at its push service (Google, Mozilla, Apple) and the keys each
// notification is encrypted with. Campfire stores it under the identity, nothing else: no email, no phone number.

import { apiDelete, apiPost, currentSessionToken } from './api';
import { onSignOut } from './wallet';

/** What this browser can do: push works, works only once installed on the Home Screen (iPhone, iPad), or not at all. */
export type PushSupport = 'yes' | 'install' | 'no';

const isAppleMobile = () =>
  /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isStandalone = () =>
  window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;

export function pushSupport(): PushSupport {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return 'no';
  const capable = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  // Safari on iPhone and iPad (16.4 and later) offers push only to a site added to the Home Screen.
  if (isAppleMobile() && !isStandalone()) return 'install';
  return capable ? 'yes' : 'no';
}

// Remembers which identity, endpoint and language the service already has, so a page load sends nothing new.
const KEY = 'push-subscribed';
const readSent = () => {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
};
const writeSent = (value: string | null) => {
  try {
    if (value === null) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, value);
  } catch {
    // Storage can be blocked (private mode): the subscription is sent again on the next load, which is harmless.
  }
};

let active = false;
/** This browser is subscribed, so the in-page system notifications step aside and an unattended page does not poll. */
export const pushActive = () => active;

const signalListeners = new Set<() => void>();
/**
 * Calls `listener` when a push arrives while this page is open: the other party did something, so there is news to
 * read. This is what lets an unattended page stop polling and still update.
 */
export function onPushSignal(listener: () => void): () => void {
  signalListeners.add(listener);
  return () => signalListeners.delete(listener);
}
if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('message', (event) => {
    if ((event.data as { type?: unknown } | null)?.type === 'campfire-push') signalListeners.forEach((l) => l());
  });
}

/** VAPID keys travel as base64url; PushManager wants the raw bytes. */
function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const base64 = (base64url + '='.repeat((4 - (base64url.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

// A worker registered a moment ago is still installing, and PushManager.subscribe() refuses a registration without
// an active worker ("no active Service Worker"). So this waits until it is active.
async function registration(): Promise<ServiceWorkerRegistration> {
  if (!(await navigator.serviceWorker.getRegistration('/'))) await navigator.serviceWorker.register('/sw.js', { scope: '/' });
  return navigator.serviceWorker.ready;
}

/**
 * Subscribes this browser for `identity`, if the browser can and the person already allowed notifications. Never
 * asks for the permission itself: that takes a click on the bell (alerts.ts). Returns whether push is now active.
 */
export async function enablePush(identity: string, publicKey: string, lang: string): Promise<boolean> {
  if (pushSupport() !== 'yes' || Notification.permission !== 'granted') return (active = false);
  try {
    const reg = await registration();
    const existing = await reg.pushManager.getSubscription();
    const subscription =
      existing ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) }));
    const json = subscription.toJSON();
    const sent = `${identity}|${json.endpoint}|${lang}`;
    if (readSent() !== sent) {
      await apiPost('/api/push/subscriptions', { identity, endpoint: json.endpoint, keys: json.keys, lang });
      writeSent(sent);
    }
    return (active = true);
  } catch {
    // A push service that cannot be reached, or a key that changed: the page keeps polling while it is open.
    return (active = false);
  }
}

/**
 * Stops push for this browser: the service forgets it and the browser drops the subscription. The session token is
 * taken when called, so signing out can forget it right after.
 */
export async function disablePush(identity: string | null, session: string | null = currentSessionToken()): Promise<void> {
  active = false;
  writeSent(null);
  if (pushSupport() !== 'yes') return;
  try {
    const reg = await navigator.serviceWorker.getRegistration('/');
    const subscription = await reg?.pushManager.getSubscription();
    if (!subscription) return;
    if (identity) await apiDelete('/api/push/subscriptions', { identity, endpoint: subscription.endpoint }, session).catch(() => undefined);
    await subscription.unsubscribe();
  } catch {
    // Nothing to undo.
  }
}

// Whoever uses this browser after a disconnect must not get the previous identity's notifications.
onSignOut((identity) => void disablePush(identity));
