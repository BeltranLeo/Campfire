// Whether several nodes have a deposit that is not in a block yet, asked from this browser (protocol/depositNodes.ts).

import { useEffect, useState } from 'react';
import { DEPOSIT_SPREAD_SEC, type NodeReport } from '../../protocol/depositNodes.js';
import { askDepositNodes } from '../electrum';
import { QUICK_CHECK_SEC } from '../trade';

const SOON_MS = 5_000;
const LATER_MS = 30_000;

/**
 * What the nodes say about `txid`, or `undefined` until they were asked. While `follow` is set it keeps asking, also
 * after a good answer: the buyer may take a while to pay, and a deposit that was replaced disappears from the nodes.
 */
export function useDepositNodes(txid: string | undefined, fundedAt: number | undefined, follow: boolean): NodeReport | undefined {
  const [report, setReport] = useState<NodeReport>();

  useEffect(() => {
    setReport(undefined);
    if (!txid || !follow) return;
    let current = true;
    const age = () => Date.now() / 1000 - (fundedAt ?? 0);
    const ask = async () => {
      const answer = await askDepositNodes(txid);
      if (!current) return;
      setReport(answer);
      timer = setTimeout(ask, answer.clear || age() > QUICK_CHECK_SEC ? LATER_MS : SOON_MS);
    };
    let timer = setTimeout(ask, Math.max(0, DEPOSIT_SPREAD_SEC - age()) * 1000);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [txid, fundedAt, follow]);

  return report;
}
