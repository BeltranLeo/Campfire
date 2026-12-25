import { describe, expect, it } from 'vitest';
import { PUSD_CATEGORY } from '../src/protocol/index.js';
import {
  CHAT_PUSH_GAP_SEC,
  PushNotifier,
  WebPushSender,
  formatTradeAmount,
  pushMessage,
  recipientsOf,
  type PushSender,
  type SendResult,
} from '../src/server/push.js';
import { MemoryStorage, type PushSubscriptionRecord, type StoredTrade } from '../src/server/storage.js';

const trade = (over: Partial<StoredTrade> = {}): StoredTrade => ({
  id: 'abc123',
  offerTxid: 'f'.repeat(64),
  side: 'sell',
  sellerIdentity: 'seller-id',
  buyerIdentity: 'buyer-id',
  status: 'Requested',
  asset: 'BCH',
  assetDecimals: 8,
  amount: '50000000',
  fiat: 'ARS',
  fiatAmount: '250000.00',
  arbiterPk: '02'.padEnd(66, '0'),
  createdAt: 1,
  updatedAt: 1,
  ...over,
});

const sub = (identity: string, endpoint: string, lang: 'en' | 'es' = 'en'): PushSubscriptionRecord => ({
  endpoint,
  identity,
  p256dh: 'k',
  auth: 'a',
  lang,
  createdAt: 1,
});

class FakeSender implements PushSender {
  sent: { endpoint: string; payload: { title: string; body: string; url: string; tag: string } }[] = [];
  constructor(private readonly results: Record<string, SendResult> = {}) {}
  async send(s: PushSubscriptionRecord, payload: string): Promise<SendResult> {
    this.sent.push({ endpoint: s.endpoint, payload: JSON.parse(payload) });
    return this.results[s.endpoint] ?? 'sent';
  }
}

describe('Who hears about a trade event', () => {
  it('sends a sell offer request to the seller and a buy offer request to the buyer, the publishers', () => {
    expect(recipientsOf(trade(), 'requested')).toEqual(['seller']);
    expect(recipientsOf(trade({ side: 'buy' }), 'requested')).toEqual(['buyer']);
    expect(recipientsOf(trade(), 'accepted')).toEqual(['buyer']);
    expect(recipientsOf(trade({ side: 'buy' }), 'repriced')).toEqual(['seller']);
  });

  it('sends each step to the one who acts next, and a dispute or message to the other party', () => {
    expect(recipientsOf(trade(), 'funded')).toEqual(['buyer']);
    expect(recipientsOf(trade(), 'payable')).toEqual(['buyer']);
    expect(recipientsOf(trade(), 'paid')).toEqual(['seller']);
    expect(recipientsOf(trade(), 'disputed', 'buyer')).toEqual(['seller']);
    expect(recipientsOf(trade(), 'chat', 'seller')).toEqual(['buyer']);
    expect(recipientsOf(trade(), 'resolved')).toEqual(['buyer', 'seller']);
  });
});

describe('What a notification says', () => {
  it('names the amount, the asset and the fiat currency, in the subscriber\'s language', () => {
    expect(pushMessage(trade(), 'requested', 'seller', 'en')).toEqual({
      title: 'Someone took your offer',
      body: 'They want to buy 0.5 BCH for ARS. You have an hour to accept.',
      url: '/trade/abc123',
      tag: 'trade-abc123',
    });
    expect(pushMessage(trade({ side: 'buy' }), 'requested', 'buyer', 'es').body).toBe(
      'Quiere venderte 0,5 BCH por ARS. Tienes una hora para aceptar.',
    );
  });

  it('asks for the payment only once the deposit is checked', () => {
    expect(pushMessage(trade(), 'funded', 'buyer', 'en').body).toMatch(/Don't pay yet/);
    expect(pushMessage(trade(), 'funded', 'buyer', 'es').body).toMatch(/Todavía no pagues/);
    expect(pushMessage(trade(), 'payable', 'buyer', 'en').title).toBe('You can pay now');
  });

  it('never carries the chat, the other party or the payment details', () => {
    const message = pushMessage(trade({ encryptedPaymentDetails: 'secret' }), 'chat', 'buyer', 'en');
    expect(JSON.stringify(message)).not.toMatch(/secret|seller-id|buyer-id/);
  });

  it('formats token amounts from base units', () => {
    expect(formatTradeAmount({ amount: '12000', asset: PUSD_CATEGORY, assetDecimals: 2 }, 'en')).toBe('120 PUSD');
    expect(formatTradeAmount({ amount: '1', asset: 'BCH', assetDecimals: 8 }, 'es')).toBe('0,00000001 BCH');
  });
});

describe('PushNotifier', () => {
  it('sends to every browser of the recipient and forgets the ones the push service dropped', async () => {
    const storage = new MemoryStorage();
    await storage.savePushSubscription(sub('seller-id', 'https://a', 'es'));
    await storage.savePushSubscription(sub('seller-id', 'https://b'));
    await storage.savePushSubscription(sub('buyer-id', 'https://c'));
    const sender = new FakeSender({ 'https://b': 'gone' });
    await new PushNotifier({ storage, sender }).notify(trade(), 'requested');
    expect(sender.sent.map((s) => s.endpoint).sort()).toEqual(['https://a', 'https://b']);
    expect(sender.sent.find((s) => s.endpoint === 'https://a')!.payload.title).toBe('Alguien tomó tu oferta');
    expect((await storage.listPushSubscriptions('seller-id')).map((s) => s.endpoint)).toEqual(['https://a']);
  });

  it('rings at most once a minute per trade for chat messages', async () => {
    const storage = new MemoryStorage();
    await storage.savePushSubscription(sub('buyer-id', 'https://c'));
    const sender = new FakeSender();
    let now = 1000;
    const notifier = new PushNotifier({ storage, sender, nowSeconds: () => now });
    await notifier.notify(trade(), 'chat', 'seller');
    now += 30;
    await notifier.notify(trade(), 'chat', 'seller');
    expect(sender.sent).toHaveLength(1);
    now += CHAT_PUSH_GAP_SEC;
    await notifier.notify(trade(), 'chat', 'seller');
    expect(sender.sent).toHaveLength(2);
  });

  it('does not hold the request for a push service that does not answer', async () => {
    const storage = new MemoryStorage();
    await storage.savePushSubscription(sub('seller-id', 'https://slow'));
    const sender: PushSender = { send: () => new Promise(() => undefined) };
    const started = Date.now();
    await new PushNotifier({ storage, sender, timeoutMs: 50 }).notify(trade(), 'requested');
    expect(Date.now() - started).toBeLessThan(1000);
  });
});

describe('WebPushSender', () => {
  it('never calls an endpoint that is not a browser push service, even one already stored', async () => {
    const sender = new WebPushSender({ subject: 'mailto:test@example.com', publicKey: 'x', privateKey: 'y' });
    const sub = { endpoint: 'https://127.0.0.1;.push.apple.com/x', identity: 'id', p256dh: 'p', auth: 'a', lang: 'en', createdAt: 0 } as PushSubscriptionRecord;
    expect(await sender.send(sub, '{}')).toBe('gone');
  });
});
