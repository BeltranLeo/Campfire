import type { ReactNode } from 'react';
import { useMessages } from '../lang';
import type { Messages } from '../messages';

// The honesty rule (design principle 2): what is on-chain and what is not must never be confused.
// On-chain is solid, green and links to the explorer; off-chain has a hollow dot.

export type Provenance = 'chain' | 'offchain';

const DEFAULT_LABEL: Record<Provenance, keyof Messages['common']> = {
  chain: 'onChain',
  offchain: 'offChain',
};

/** Says where a piece of data comes from. Stays visible even when the technical details are folded. */
export function ProvenanceTag({ kind, children }: { kind: Provenance; children?: ReactNode }) {
  const t = useMessages().common;
  return (
    <span className="cf-tag" data-kind={kind}>
      {children ?? (t[DEFAULT_LABEL[kind]] as string)}
    </span>
  );
}

const EXPLORER = 'https://blockchair.com/bitcoin-cash';

/** A transaction's page in the block explorer. */
export const explorerTxUrl = (txid: string) => `${EXPLORER}/transaction/${txid}`;

/**
 * A chain reference: a transaction id or an address, shortened in the middle and linked to the
 * block explorer in a new tab. `plain` shows a value that is not on-chain (an identity, a key) without a link.
 */
export function HashLink({ value, kind }: { value: string; kind: 'transaction' | 'address' | 'plain' }) {
  const t = useMessages().common;
  const text = shorten(value);
  if (kind === 'plain') {
    return (
      <span className="cf-hash" data-plain title={value}>
        {text}
      </span>
    );
  }
  return (
    <a
      className="cf-hash"
      href={`${EXPLORER}/${kind}/${value}`}
      target="_blank"
      rel="noreferrer"
      title={value}
      aria-label={t.openInExplorer(value)}
    >
      {text}
    </a>
  );
}

/** First 6 and last 4 characters. An address keeps its prefix: "bitcoincash:qz8k4n…w3ue". */
export function shorten(value: string): string {
  const colon = value.indexOf(':');
  const prefix = colon >= 0 ? value.slice(0, colon + 1) : '';
  const body = value.slice(prefix.length);
  return body.length > 12 ? `${prefix}${body.slice(0, 6)}…${body.slice(-4)}` : value;
}
