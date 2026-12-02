import { useId, type ReactNode } from 'react';
import type { Turn } from '../../trade';
import { useMessages } from '../../lang';
import { text } from '../../messages';
import { Countdown } from '../Timeline';

// The card of a trade step: a night-blue head that says where the trade is and what this step is about, and a light
// body that holds what the person reads or fills in and the one main button. The head takes the landing page's
// vault: night glass, a large figure in Rubik, the brand gradient only on the progress already made. Forms, notices
// and buttons stay on the light body, where the shared components already read well.

export interface StepCardProps {
  /** The four named steps and the one the trade is on, or null on screens outside a trade (taking an offer). */
  rail?: { labels: readonly string[]; current: number } | null;
  /** Whose move it is: the colour of the current step and the words above the title. `done` once the trade ended. */
  turn: Turn | 'done';
  /** "Your turn", "Waiting for the seller": who acts now, in words. */
  turnLabel: string;
  /** Where the trade's money stands (StepTag): on mainnet, or nothing on-chain yet. Always visible. */
  tag?: ReactNode;
  /**
   * A way back to the previous sub-step, in the head where the turn label goes: on a later sub-step the rail
   * already says whose turn it is, and a Back button stacked under the main one would cost a phone 60 px.
   */
  back?: { label: string; onClick: () => void };
  /** What this step is about, as a short sentence. */
  title: string;
  /** 1 when the step's title is the page's heading (a trade page has no other title). */
  level?: 1 | 2;
  /** The one figure the step turns on ("19,209.74 ARS"), large. */
  figure?: ReactNode;
  /** A line under the figure ("≈ 0.05 BCH at 380,390 ARS"). */
  figureNote?: ReactNode;
  /** One line of state: deadline, the escrow check, the deposit (StatusLine). */
  status?: ReactNode;
  /** A problem the status line found, in full: first thing in the body. */
  alert?: ReactNode;
  /** The step's own content on the light body. */
  children?: ReactNode;
  /** The main button and, at most, one quiet one beside it. */
  actions?: ReactNode;
  /** A last line under the actions: the problem sheet, a link back. */
  footer?: ReactNode;
}

export function StepCard(props: StepCardProps) {
  const titleId = useId();
  const body = props.alert || props.children || props.actions || props.footer;
  return (
    <section className="st-card" data-turn={props.turn} aria-labelledby={titleId}>
      <div className="st-head">
        {props.rail && <StepRail labels={props.rail.labels} current={props.rail.current} turn={props.turn} />}
        <div className="st-turnrow">
          {props.back ? (
            <button type="button" className="st-back" onClick={props.back.onClick}>
              {props.back.label}
              <span className="st-sr"> · {props.turnLabel}</span>
            </button>
          ) : (
            <p className="st-turn">{props.turnLabel}</p>
          )}
          {props.tag}
        </div>
        {props.level === 1 ? (
          // Focusable from code, so a multi-screen form can move to the new screen's title for a screen reader.
          <h1 className="st-title" id={titleId} tabIndex={-1}>
            {props.title}
          </h1>
        ) : (
          <h2 className="st-title" id={titleId} tabIndex={-1}>
            {props.title}
          </h2>
        )}
        {props.figure && <p className="st-figure">{props.figure}</p>}
        {props.figureNote && <p className="st-figurenote">{props.figureNote}</p>}
        {props.status}
      </div>
      {body && (
        <div className="st-body">
          {props.alert}
          {props.children}
          {props.actions && <div className="st-actions">{props.actions}</div>}
          {props.footer && <div className="st-footer">{props.footer}</div>}
        </div>
      )}
    </section>
  );
}

/**
 * The trade's four steps as one bar. What is done carries the brand gradient, continuous across the segments; the
 * current step takes the colour of whose move it is; the rest waits in grey. The labels stay short, so four fit on
 * a 375 px phone.
 */
export function StepRail({ labels, current, turn }: { labels: readonly string[]; current: number; turn: Turn | 'done' }) {
  const t = useMessages().steps;
  const last = labels.length - 1;
  return (
    <ol
      className="st-rail"
      aria-label={t.rail}
      data-turn={turn}
      style={{ gridTemplateColumns: `repeat(${labels.length}, minmax(0, 1fr))`, ['--st-n' as string]: labels.length }}
    >
      {labels.map((label, i) => {
        const state = turn === 'done' || i < current ? 'done' : i === current ? 'current' : undefined;
        return (
          <li key={label} data-state={state} aria-current={state === 'current' ? 'step' : undefined}>
            {/* The gradient runs across the whole rail: each segment shows its own slice of it. */}
            <span className="st-rail__bar" aria-hidden="true" style={{ backgroundPosition: `${last ? (i / last) * 100 : 0}% 0` }} />
            <span className="st-rail__label">
              {label}
              {state && <span className="st-sr">, {state === 'current' ? t.current : t.done}</span>}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/**
 * The honesty tag (design principle 2) in the night head: on mainnet is a solid green dot, nothing on-chain a hollow
 * one, the same marks as ProvenanceTag on the light pages.
 */
export function StepTag({ kind, children }: { kind: 'chain' | 'offchain'; children: ReactNode }) {
  return (
    <span className="st-tag" data-kind={kind}>
      {children}
    </span>
  );
}

export type StatusTone ='verified' | 'escrow' | 'attention' | 'danger';

/**
 * One line of state under the step's title: what holds now ("Locked and checked by your browser") and how long is
 * left. Everything that used to be a notice of its own while all is well. A problem keeps its full notice, which
 * the card shows first in its body (`alert`); the line then names it in its own colour.
 */
export function StatusLine({ tone, children, deadline }: { tone: StatusTone; children: ReactNode; deadline?: ReactNode }) {
  return (
    <p className="st-status" data-tone={tone}>
      <span className="st-status__dot" aria-hidden="true" />
      {/* Only the state is announced when it changes: a per-second countdown in a live region would never stop talking. */}
      <span className="st-status__text" role="status">
        {children}
      </span>
      {deadline && <span className="st-status__deadline">{deadline}</span>}
    </p>
  );
}

/** What frames every step of a trade's card: who the other person is and where the money stands. */
export interface StepFrame {
  /** The other person's name, after "Your turn" or "Waiting". */
  name: string;
  /** The honesty tag (StepTag): a real escrow on mainnet, or nothing on-chain yet. */
  tag: ReactNode;
}

/** "Your turn · Merry Cedar", "Waiting · Merry Cedar": whose move it is, and with whom. */
export function turnLabel(turn: Turn, name: string): string {
  const t = text().trade;
  return `${turn === 'you' ? t.turnYou : turn === 'other' ? t.turnOther : t.turnArbiter} · ${name}`;
}

/** A deadline in the status line: the small countdown and what the time is for. */
export function StepDeadline({ deadline, windowSec, label }: { deadline: number; windowSec: number; label: string }) {
  return (
    <>
      <Countdown deadline={deadline} windowSec={windowSec} size="sm" />
      <span>{label}</span>
    </>
  );
}
