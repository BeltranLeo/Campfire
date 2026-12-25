import { describe, expect, it } from 'vitest';
import { encryptPaymentDetails, generateSessionKeyPair, signPaymentDetails } from '../src/protocol/crypto.js';
import { openPayTo } from '../src/web/payTo.js';

const seller = generateSessionKeyPair();
const buyer = generateSessionKeyPair();
const tradeId = 'ab'.repeat(32);

const memory = () => {
  const held = new Map<string, string>();
  return {
    held,
    getItem: (key: string) => held.get(key) ?? null,
    setItem: (key: string, value: string) => void held.set(key, value),
    removeItem: (key: string) => void held.delete(key),
  };
};

/** The trade as the service returns it, with these details signed by `signer`. */
async function trade(details: string, { side = 'buy' as 'buy' | 'sell', signer = seller } = {}) {
  const encryptedPaymentDetails = await encryptPaymentDetails(seller.privateKey, buyer.publicKey, details);
  return {
    id: 'record',
    side,
    tradeId,
    sellerSessionPk: seller.publicKey,
    encryptedPaymentDetails,
    ...(side === 'buy' && { paymentDetailsSignature: signPaymentDetails(signer.privateKey, tradeId, encryptedPaymentDetails) }),
  };
}
const text = (value: string) => ({ kind: 'text', text: value });

describe('the payment details the buyer sees', () => {
  for (const side of ['buy', 'sell'] as const) {
    it(`warns when they are not the first ones (${side} offer)`, async () => {
      const store = memory();
      expect(await openPayTo(await trade('ALIAS A', { side }), buyer.privateKey, store)).toEqual({ kind: 'ok', view: text('ALIAS A') });
      const changed = { kind: 'changed', first: text('ALIAS A'), now: text('ALIAS B') };
      expect(await openPayTo(await trade('ALIAS B', { side }), buyer.privateKey, store)).toEqual(changed);
      // Seeing the new ones does not make them the first ones.
      expect(await openPayTo(await trade('ALIAS B', { side }), buyer.privateKey, store)).toEqual(changed);
      expect((await openPayTo(await trade('ALIAS A', { side }), buyer.privateKey, store)).kind).toBe('ok');
    });
  }

  it('takes the same details encrypted again as the same details', async () => {
    const store = memory();
    await openPayTo(await trade('ALIAS A'), buyer.privateKey, store);
    expect((await openPayTo(await trade('ALIAS A'), buyer.privateKey, store)).kind).toBe('ok');
  });

  it('keeps showing the first ones when the new ones are not signed by the seller', async () => {
    const store = memory();
    await openPayTo(await trade('ALIAS A'), buyer.privateKey, store);
    expect(await openPayTo(await trade('ALIAS B', { signer: buyer }), buyer.privateKey, store)).toEqual({ kind: 'changed', first: text('ALIAS A'), now: null });
  });

  it('does not remember details the seller did not sign', async () => {
    const store = memory();
    expect(await openPayTo(await trade('ALIAS B', { signer: buyer }), buyer.privateKey, store)).toEqual({ kind: 'unsigned' });
    expect((await openPayTo(await trade('ALIAS A'), buyer.privateKey, store)).kind).toBe('ok');
  });

  it('keeps nothing readable in the browser storage', async () => {
    const store = memory();
    await openPayTo(await trade('ALIAS A'), buyer.privateKey, store);
    expect(store.held.size).toBe(1);
    expect([...store.held.values()].join()).not.toContain('ALIAS');
  });

  it('ignores a damaged memory, and works without a store or a key', async () => {
    const store = memory();
    store.setItem('campfire.payTo.record', '{"encryptedPaymentDetails":"zz"}');
    expect((await openPayTo(await trade('ALIAS A'), buyer.privateKey, store)).kind).toBe('ok');
    expect((await openPayTo(await trade('ALIAS A'), buyer.privateKey, null)).kind).toBe('ok');
    expect((await openPayTo(await trade('ALIAS A'), null, store)).kind).toBe('nokey');
    expect((await openPayTo(await trade('ALIAS A'), generateSessionKeyPair().privateKey, null)).kind).toBe('failed');
  });
});
