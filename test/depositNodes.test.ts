import { describe, expect, it } from 'vitest';
import { DEPOSIT_NODES, FAST_PAYMENT_MAX_USD, MIN_NODE_ANSWERS, askNodes, fiatInUsd, readHasTransaction, readNodes, type NodeAnswer } from '../src/protocol/depositNodes.js';

const has = (height = 900_000): NodeAnswer => ({ height, hasDeposit: true });
const lacks = (height = 900_000): NodeAnswer => ({ height, hasDeposit: false });

describe('asking several nodes about a deposit', () => {
  it('clears it only when enough nodes answer and all of them have it', () => {
    expect(readNodes([has(), has(), has(), has(), null])).toEqual({ answered: 4, seen: 4, clear: true });
    expect(readNodes([has(), has(), has(), null, null])).toMatchObject({ clear: false });
    expect(readNodes([])).toEqual({ answered: 0, seen: 0, clear: false });
  });

  it('does not go by the majority: one node without it may have its replacement', () => {
    expect(readNodes([...Array(7).fill(has()), lacks()])).toEqual({ answered: 8, seen: 7, clear: false });
  });

  it('leaves out a node that is far behind the others, whatever it says', () => {
    expect(readNodes([has(), has(), has(), has(), lacks(899_990)])).toMatchObject({ answered: 4, clear: true });
    expect(readNodes([has(), has(), has(), has(899_990)])).toMatchObject({ answered: 3, clear: false });
    // Two blocks are a normal delay between nodes.
    expect(readNodes([has(), has(), has(), has(), lacks(899_998)])).toMatchObject({ clear: false });
  });

  it('asks every node, and counts a failure as no answer', async () => {
    const asked: string[] = [];
    const report = await askNodes('ab'.repeat(32), async (host) => {
      asked.push(host);
      if (asked.length > MIN_NODE_ANSWERS) throw new Error('unreachable');
      return has();
    });
    expect(asked).toEqual(DEPOSIT_NODES);
    expect(report).toEqual({ answered: MIN_NODE_ANSWERS, seen: MIN_NODE_ANSWERS, clear: true });
  });

  it('tells "I do not have it" from any other failure', () => {
    const txid = 'cd'.repeat(32);
    expect(readHasTransaction({ result: { txid } }, txid)).toBe(true);
    expect(readHasTransaction({ result: { txid: 'ef'.repeat(32) } }, txid)).toBeUndefined();
    expect(readHasTransaction({ error: { message: "daemon error: DaemonError({'code': -5, 'message': 'No such mempool or blockchain transaction. Use gettransaction for wallet transactions.'})" } }, txid)).toBe(false);
    expect(readHasTransaction({ error: { message: 'server busy' } }, txid)).toBeUndefined();
  });

  it('values a payment in dollars', () => {
    expect(fiatInUsd('55000', '1100.00')).toBe(FAST_PAYMENT_MAX_USD);
    expect(fiatInUsd('46', '0.9200')).toBeCloseTo(50);
  });
});
