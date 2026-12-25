// Which deposits the buyer can pay for before a block has them, and how that is checked.
//
// Until a block has the deposit, the seller could spend the same coins in another transaction. A node keeps the first
// of the two it sees and refuses the other, so asking several nodes, run by different people, shows whether both are
// going around: one that does not have the deposit may have the other. This does not depend on how the coins were
// signed, unlike double-spend proofs, which nodes do not make for SIGHASH_UTXOS signatures.
//
// It lowers the risk, it does not remove it: a transaction handed straight to a miner is seen by none of these nodes.
// So it is only used up to FAST_PAYMENT_MAX_USD; above it the buyer waits for a block. Anything unclear (few answers,
// a node without the deposit) also waits. The service and the buyer's browser both run this check, each on its own.

/** The most a buyer can be asked to send for a deposit that is not in a block, in US dollars. */
export const FAST_PAYMENT_MAX_USD = 50;

/** How long a deposit gets to reach the network before the nodes are asked. */
export const DEPOSIT_SPREAD_SEC = 5;

/** Public Electrum servers, one per operator, each with its own node. */
export const DEPOSIT_NODES = [
  'bch.imaginary.cash',
  'cashnode.bch.ninja',
  'blackie.c3-soft.com',
  'fulcrum.greyh.at',
  'fulcrum.jettscythe.xyz',
  'electroncash.dk',
  'bch.soul-dev.com',
  'fulcrum.criptolayer.net',
];

/** Fewer answers than this say nothing. */
export const MIN_NODE_ANSWERS = 4;

/** A node more blocks behind the best one than this is out of date, so its answer does not count. */
const MAX_BLOCKS_BEHIND = 2;

const NODE_TIMEOUT_MS = 5_000;

export interface NodeAnswer {
  height: number;
  hasDeposit: boolean;
}

export interface NodeReport {
  /** Nodes that answered and are up to date. */
  answered: number;
  /** Those that have the deposit. */
  seen: number;
  /** Enough nodes answered and every one of them has the deposit. */
  clear: boolean;
}

/** The fiat the buyer sends, in dollars, from the price of a dollar token in that currency. */
export const fiatInUsd = (fiatAmount: string, fiatPerUsd: string): number => Number(fiatAmount) / Number(fiatPerUsd);

/** Reads the answers of the nodes; `null` for one that gave none. */
export function readNodes(answers: (NodeAnswer | null)[]): NodeReport {
  const given = answers.filter((a) => a !== null);
  const best = Math.max(0, ...given.map((a) => a.height));
  const current = given.filter((a) => a.height >= best - MAX_BLOCKS_BEHIND);
  const seen = current.filter((a) => a.hasDeposit).length;
  return { answered: current.length, seen, clear: current.length >= MIN_NODE_ANSWERS && seen === current.length };
}

/** Asks every node at once whether it has the transaction. Never rejects: a node that fails gives no answer. */
export async function askNodes(txid: string, ask: typeof askNode = askNode, nodes: readonly string[] = DEPOSIT_NODES): Promise<NodeReport> {
  return readNodes(await Promise.all(nodes.map((host) => ask(host, txid).catch(() => null))));
}

interface RpcAnswer {
  id?: number;
  result?: unknown;
  error?: { message?: string };
}

/** One connection for one question: the node's height and whether it has the transaction, in a block or waiting. */
export function askNode(host: string, txid: string): Promise<NodeAnswer | null> {
  return new Promise((resolve) => {
    const socket = new WebSocket(`wss://${host}:50004`);
    let height: number | undefined;
    let hasDeposit: boolean | undefined;
    let done = false;
    const finish = (answer: NodeAnswer | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      socket.close();
      resolve(answer);
    };
    const timer = setTimeout(() => finish(null), NODE_TIMEOUT_MS);
    socket.onerror = () => finish(null);
    socket.onclose = () => finish(null);
    socket.onopen = () => {
      const calls: [string, unknown[]][] = [
        ['server.version', ['campfire', '1.5.1']],
        ['blockchain.headers.get_tip', []],
        ['blockchain.transaction.get', [txid, true]],
      ];
      calls.forEach(([method, params], id) => socket.send(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`));
    };
    socket.onmessage = (event: { data: unknown }) => {
      let answer: RpcAnswer;
      try {
        answer = JSON.parse(String(event.data)) as RpcAnswer;
      } catch {
        return finish(null);
      }
      if (answer.id === 1) height = (answer.result as { height?: number } | undefined)?.height;
      if (answer.id === 2) hasDeposit = readHasTransaction(answer, txid);
      if (answer.id === 1 && typeof height !== 'number') return finish(null);
      if (answer.id === 2 && hasDeposit === undefined) return finish(null);
      if (height !== undefined && hasDeposit !== undefined) finish({ height, hasDeposit });
    };
  });
}

/** Whether the node has the transaction; `undefined` when it failed for another reason. */
export function readHasTransaction(answer: RpcAnswer, txid: string): boolean | undefined {
  if (answer.error) return /no such mempool or blockchain transaction/i.test(answer.error.message ?? '') ? false : undefined;
  return (answer.result as { txid?: string } | undefined)?.txid === txid ? true : undefined;
}
