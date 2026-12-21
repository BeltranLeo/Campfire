import type { CSSProperties, ReactNode } from 'react';
import { ApiError } from '../api';
import { useMessages } from '../lang';

// Loading, empty and error states. Every screen has all three (the *-Loading, *-Empty and
// *-Error screens of the design).

/** A message box. Every API error is shown in one, with the server's message as written. */
export function Notice({
  tone,
  title,
  children,
}: {
  /** Without a tone, information (blue). attention = a deadline, verified = on-chain, arbiter = a dispute, danger = stop. */
  tone?: 'attention' | 'verified' | 'arbiter' | 'danger';
  title?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="cf-notice" data-tone={tone} role={tone === 'danger' ? 'alert' : undefined}>
      <div>
        {title && <strong>{title}</strong>}
        {children}
      </div>
    </div>
  );
}

/** A load that failed and blocks what comes next: why, and a way to try again right there. */
export function RetryNotice({ title, error, onRetry }: { title: string; error: unknown; onRetry: () => void }) {
  const m = useMessages().common;
  return (
    <Notice tone="danger" title={title}>
      {error instanceof ApiError ? error.message : m.noAnswer}{' '}
      <button type="button" className="cf-copy" onClick={onRetry}>
        {m.tryAgain}
      </button>
    </Notice>
  );
}

/** A grey placeholder bar while data loads. Sizes are CSS lengths or pixels. */
export function Skeleton({ width = '100%', height = 14, style }: { width?: CSSProperties['width']; height?: CSSProperties['height']; style?: CSSProperties }) {
  return <span className="cf-skel" aria-hidden="true" style={{ width, height, ...style }} />;
}

/** Nothing to show yet: a title, one sentence and at most one way forward. */
export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="cf-empty">
      <strong>{title}</strong>
      {children && <span>{children}</span>}
      {action}
    </div>
  );
}

// A page that is not drawn yet (its code is still downloading, or a saved wallet is reconnecting): the page title and
// one card, in the places the page will draw them.
export function PageSkeleton() {
  return (
    <main className="s-main" aria-busy="true">
      <div className="s-pagehead">
        <Skeleton width={180} height={36} />
      </div>
      <section className="cf-card" data-pad>
        <div className="cf-stack" data-gap="2">
          <Skeleton width="35%" height={18} />
          <Skeleton width="55%" height={36} />
        </div>
      </section>
    </main>
  );
}
