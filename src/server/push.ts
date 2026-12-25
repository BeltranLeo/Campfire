// Push notifications for the moments a trade waits for someone (Web Push: RFC 8030, 8291 and 8292). The browser hands
// us a subscription: an endpoint at its push service (Google, Mozilla, Apple) and two keys. Each notification is
// encrypted for that browser, so the push service carries it without reading it; it sees only that something
// arrived, and when. A notification names the amount and the asset, never the other party, the payment details or
// the chat: those stay behind the session key in the app.

import { parse as legacyParse } from 'node:url';
import webpush from 'web-push';
import { BCH_ASSET, PUSD_CATEGORY } from '../protocol/index.js';
import type { PushSubscriptionRecord, StorageAdapter, StoredTrade } from './storage.js';

/** What happened to a trade. Each event goes to the person who has to act on it, or who waits for it. */
export type TradeEvent =
  | 'requested' // the offer was taken: the publisher accepts or declines
  | 'repriced' // the price moved against the taker: the taker confirms it
  | 'priceConfirmed' // the taker confirmed the new price: the publisher accepts
  | 'accepted' // the publisher accepted: the taker knows the trade goes on
  | 'declined' // the publisher declined: the taker can look for another offer
  | 'funded' // the deposit was sent: the buyer waits until it is checked
  | 'payable' // the deposit is in a block or, for a small payment, seen by several nodes: the buyer pays
  | 'paid' // the buyer marked the payment as sent: the seller checks and releases
  | 'disputed' // one party opened a dispute: the other one
  | 'resolved' // the arbiter decided: both
  | 'released' // the seller released: the buyer has the coins
  | 'cancelled' // the buyer cancelled: the seller has the coins back
  | 'chat'; // a new message: the other party, at most once a minute per trade

export type Role = 'buyer' | 'seller';
export type PushLang = 'en' | 'es';

/** Sends a trade event to whoever should hear about it. Never throws: a notification that fails is only lost. */
export interface TradeNotifier {
  notify(trade: StoredTrade, event: TradeEvent, by?: Role): Promise<void>;
}

/** What the service worker shows (public/sw.js). */
export interface PushMessage {
  title: string;
  body: string;
  /** The app route to open on a click (the app routes with the hash: /#/trade/…). */
  url: string;
  /** Notifications with the same tag replace each other: one per trade. */
  tag: string;
}

export type SendResult = 'sent' | 'gone' | 'failed';

/** Delivers an encrypted payload to one subscription. */
export interface PushSender {
  send(subscription: PushSubscriptionRecord, payload: string): Promise<SendResult>;
}

/** One message per trade and role a minute, so a quick exchange does not ring the phone at every line. */
export const CHAT_PUSH_GAP_SEC = 60;
/** How long a notification waits at the push service for a phone that is off: the trade windows are an hour or less. */
const PUSH_TTL_SEC = 3600;
/** The request that sent the event waits at most this long for the push services. */
const NOTIFY_TIMEOUT_MS = 3000;

const taker = (trade: StoredTrade): Role => ((trade.side ?? 'sell') === 'buy' ? 'seller' : 'buyer');
const publisher = (trade: StoredTrade): Role => (taker(trade) === 'buyer' ? 'seller' : 'buyer');
const other = (role: Role): Role => (role === 'buyer' ? 'seller' : 'buyer');

/** Who hears about an event. `by` is the party who caused it, for a dispute or a chat message. */
export function recipientsOf(trade: StoredTrade, event: TradeEvent, by?: Role): Role[] {
  switch (event) {
    case 'requested':
    case 'priceConfirmed':
      return [publisher(trade)];
    case 'repriced':
    case 'accepted':
    case 'declined':
      return [taker(trade)];
    case 'funded':
    case 'payable':
    case 'released':
      return ['buyer'];
    case 'paid':
    case 'cancelled':
      return ['seller'];
    case 'disputed':
    case 'chat':
      return by ? [other(by)] : [];
    case 'resolved':
      return ['buyer', 'seller'];
  }
}

/** "0.5 BCH", "120 PUSD": the amount from base units, without trailing zeros. */
export function formatTradeAmount(trade: Pick<StoredTrade, 'amount' | 'asset' | 'assetDecimals'>, lang: PushLang): string {
  const units = BigInt(trade.amount);
  const scale = 10n ** BigInt(trade.assetDecimals);
  const fraction = (units % scale).toString().padStart(trade.assetDecimals, '0').replace(/0+$/, '');
  const number = `${units / scale}${fraction ? (lang === 'es' ? ',' : '.') + fraction : ''}`;
  const asset = trade.asset === BCH_ASSET ? 'BCH' : trade.asset.toLowerCase() === PUSD_CATEGORY ? 'PUSD' : 'tokens';
  return `${number} ${asset}`;
}

const TEXT = {
  en: {
    requested: (a: string, f: string, buying: boolean) => [
      'Someone took your offer',
      `${buying ? 'They want to sell you' : 'They want to buy'} ${a} for ${f}. You have an hour to accept.`,
    ],
    repriced: (a: string, f: string) => ['The price moved', `Confirm the new price for ${a} in ${f} so the trade can go on.`],
    priceConfirmed: (a: string) => ['New price confirmed', `You can now accept the trade for ${a}.`],
    accepted: (a: string) => ['Your request was accepted', `The trade for ${a} goes on. Open it to see the next step.`],
    declined: (a: string) => ['Your request was declined', `The trade for ${a} will not go ahead. Nothing was charged.`],
    funded: (a: string) => ['The seller sent the coins', `Don't pay yet: we are checking the deposit of ${a}. We'll tell you when you can.`],
    payable: (a: string) => ['You can pay now', `${a} is locked for you. Send the payment.`],
    paid: (a: string) => ['The buyer says they paid', `Check that the money arrived, then release ${a}.`],
    disputed: (a: string) => ['A dispute was opened', `The arbiter reviews the trade for ${a}. Add what you know in the chat.`],
    resolved: (a: string) => ['The arbiter decided', `The trade for ${a} is resolved. Open it to see the result.`],
    released: (a: string) => ['Coins released', `${a} is on its way to your wallet.`],
    cancelled: (a: string) => ['Trade cancelled', `The buyer cancelled. ${a} is back in your wallet.`],
    chat: () => ['New message', 'You have a new message in a trade.'],
  },
  es: {
    requested: (a: string, f: string, buying: boolean) => [
      'Alguien tomó tu oferta',
      `${buying ? 'Quiere venderte' : 'Quiere comprarte'} ${a} por ${f}. Tienes una hora para aceptar.`,
    ],
    repriced: (a: string, f: string) => ['El precio cambió', `Confirma el precio nuevo de ${a} en ${f} para seguir con la operación.`],
    priceConfirmed: (a: string) => ['Precio nuevo confirmado', `Ya puedes aceptar la operación de ${a}.`],
    accepted: (a: string) => ['Aceptaron tu solicitud', `La operación de ${a} sigue adelante. Ábrela para ver el próximo paso.`],
    declined: (a: string) => ['Rechazaron tu solicitud', `La operación de ${a} no sigue. No se cobró nada.`],
    funded: (a: string) => ['El vendedor envió las monedas', `Todavía no pagues: estamos comprobando el depósito de ${a}. Te avisamos cuando puedas.`],
    payable: (a: string) => ['Ya puedes pagar', `${a} están bloqueados para ti. Envía el pago.`],
    paid: (a: string) => ['El comprador dice que pagó', `Revisa que llegó el dinero y libera ${a}.`],
    disputed: (a: string) => ['Se abrió una disputa', `El árbitro revisa la operación de ${a}. Cuenta en el chat lo que sepas.`],
    resolved: (a: string) => ['El árbitro decidió', `La operación de ${a} está resuelta. Ábrela para ver el resultado.`],
    released: (a: string) => ['Monedas liberadas', `${a} van camino a tu billetera.`],
    cancelled: (a: string) => ['Operación cancelada', `El comprador canceló. ${a} volvieron a tu billetera.`],
    chat: () => ['Mensaje nuevo', 'Tienes un mensaje nuevo en una operación.'],
  },
} as const;

/** The words of one notification, in the language the browser had when it subscribed. */
export function pushMessage(trade: StoredTrade, event: TradeEvent, role: Role, lang: PushLang): PushMessage {
  const text = TEXT[lang];
  const amount = formatTradeAmount(trade, lang);
  // The publisher of a buy offer is the buyer: someone wants to sell them coins.
  const [title, body] =
    event === 'requested'
      ? text.requested(amount, trade.fiat, role === 'buyer')
      : event === 'repriced'
        ? text.repriced(amount, trade.fiat)
        : text[event](amount);
  return { title, body, url: `/trade/${trade.id}`, tag: `trade-${trade.id}` };
}

// The service sends a request to the endpoint a browser gives, so only the push services of the browsers are
// accepted: any other URL would let anyone make this server call addresses of their choosing.
export const PUSH_HOSTS = ['fcm.googleapis.com', 'updates.push.services.mozilla.com', '.push.apple.com', '.notify.windows.com'];
const DNS_NAME_RE = /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/;

/**
 * Whether an endpoint is a plain https URL of a browser push service. web-push opens the connection with Node's
 * legacy url.parse(), which reads some hosts differently from new URL(): "https://evil.example;.push.apple.com/"
 * is a push.apple.com name to one and evil.example to the other. So the host must be a plain DNS name, both parsers
 * must agree on it, and the URL must be written the one way new URL() writes it, with no port and no user name.
 */
export function isPushEndpoint(endpoint: string): boolean {
  if (typeof endpoint !== 'string' || endpoint.length > 1024) return false;
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  const host = url.hostname;
  return (
    url.protocol === 'https:' &&
    url.href === endpoint &&
    url.port === '' &&
    url.username === '' &&
    url.password === '' &&
    DNS_NAME_RE.test(host) &&
    legacyParse(endpoint).hostname === host &&
    PUSH_HOSTS.some((h) => (h.startsWith('.') ? host.endsWith(h) : host === h))
  );
}

/** Sends through the push services with the VAPID key pair that identifies Campfire to them (RFC 8292). */
export class WebPushSender implements PushSender {
  constructor(private readonly vapid: { subject: string; publicKey: string; privateKey: string }) {}

  async send(subscription: PushSubscriptionRecord, payload: string): Promise<SendResult> {
    // Checked again here, so that a subscription saved before the check, or by another path, is never called.
    if (!isPushEndpoint(subscription.endpoint)) return 'gone';
    try {
      await webpush.sendNotification(
        { endpoint: subscription.endpoint, keys: { p256dh: subscription.p256dh, auth: subscription.auth } },
        payload,
        { TTL: PUSH_TTL_SEC, urgency: 'high', vapidDetails: this.vapid, timeout: NOTIFY_TIMEOUT_MS },
      );
      return 'sent';
    } catch (err) {
      // 404 and 410: the browser dropped the subscription (permission revoked, site data cleared).
      const status = (err as { statusCode?: number }).statusCode;
      return status === 404 || status === 410 ? 'gone' : 'failed';
    }
  }
}

/** Turns trade events into push notifications for every browser the recipient subscribed. */
export class PushNotifier implements TradeNotifier {
  constructor(
    private readonly options: {
      storage: StorageAdapter;
      sender: PushSender;
      nowSeconds?: () => number;
      timeoutMs?: number;
    },
  ) {}

  private now(): number {
    return this.options.nowSeconds?.() ?? Math.floor(Date.now() / 1000);
  }

  async notify(trade: StoredTrade, event: TradeEvent, by?: Role): Promise<void> {
    // The request that caused the event answers after this, so a slow push service gets a few seconds and no more.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, this.options.timeoutMs ?? NOTIFY_TIMEOUT_MS);
      timer.unref?.();
    });
    try {
      await Promise.race([this.deliver(trade, event, by).catch(() => undefined), timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  private async deliver(trade: StoredTrade, event: TradeEvent, by?: Role): Promise<void> {
    const { storage, sender } = this.options;
    for (const role of recipientsOf(trade, event, by)) {
      const identity = role === 'buyer' ? trade.buyerIdentity : trade.sellerIdentity;
      const subscriptions = await storage.listPushSubscriptions(identity);
      if (subscriptions.length === 0) continue;
      if (event === 'chat' && !(await storage.claimChatPush(trade.id, role, this.now(), CHAT_PUSH_GAP_SEC))) continue;
      await Promise.all(
        subscriptions.map(async (sub) => {
          const result = await sender.send(sub, JSON.stringify(pushMessage(trade, event, role, sub.lang)));
          if (result === 'gone') await storage.deletePushSubscription(sub.endpoint);
        }),
      );
    }
  }
}
