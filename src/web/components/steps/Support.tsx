import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { useMessages } from '../../lang';

// What stays in reach on every step without stacking under it: the chat, the details (story, on-chain data, terms,
// fees explained) and the ways out of a trade. On a computer the chat and the details sit in a column beside the
// step, always visible; on a phone they are two buttons under the step that open a sheet over the page. The ways
// out (ask the arbiter, cancel, withdraw) sit behind one quiet button on every step, in a sheet of their own.

/** Two columns from this width: the step and, beside it, the chat and the details. */
const SIDE_QUERY = '(min-width: 960px)';

/** A step and its support panel, side by side on a computer and stacked on a phone. */
export function StepLayout({ card, support }: { card: ReactNode; support?: ReactNode }) {
  return (
    <div className="st-layout" data-support={support ? true : undefined}>
      <div className="st-main">{card}</div>
      {support}
    </div>
  );
}

export interface SupportPanelProps {
  /** The chat, or a function that draws it knowing whether it is on screen (a hidden chat marks nothing read). */
  chat: ReactNode | ((visible: boolean) => ReactNode);
  details: ReactNode;
  /** Unread chat messages, shown on the Chat tab or button. */
  unread?: number;
  /** Show the chat first (a link to /trade/:id?chat): its tab on a computer, its sheet open on a phone. */
  showChat?: boolean;
}

export function SupportPanel({ chat, details, unread = 0, showChat = false }: SupportPanelProps) {
  const wide = useMediaQuery(SIDE_QUERY);
  const t = useMessages().steps;
  const [tab, setTab] = useState<'chat' | 'details'>('chat');
  const [sheet, setSheet] = useState<'chat' | 'details' | null>(null);
  // A link to the chat (?chat) shows it: its tab on a computer, its sheet on a phone. Also when the link is followed
  // on a page already open, so it runs whenever the request appears, not only on the first draw.
  useEffect(() => {
    if (!showChat) return;
    if (wide) setTab('chat');
    else setSheet('chat');
  }, [showChat, wide]);
  const drawChat = (visible: boolean) => (typeof chat === 'function' ? chat(visible) : chat);
  const ids = { chat: useId(), details: useId(), chatPanel: useId(), detailsPanel: useId() };
  const badge = unread > 0 && (
    <span className="st-badge">
      {unread}
      <span className="st-sr"> · {t.unread(unread)}</span>
    </span>
  );

  if (!wide) {
    return (
      <>
        <div className="st-supportbar" role="group" aria-label={t.support}>
          <button type="button" className="cf-btn" onClick={() => setSheet('chat')}>
            {t.chat}
            {badge}
          </button>
          <button type="button" className="cf-btn" onClick={() => setSheet('details')}>
            {t.details}
          </button>
        </div>
        {/* One sheet each, always mounted: the chat keeps its draft, its unread count and its decrypted messages. */}
        <Sheet open={sheet === 'chat'} title={t.chat} onClose={() => setSheet(null)}>
          {drawChat(sheet === 'chat')}
        </Sheet>
        <Sheet open={sheet === 'details'} title={t.details} onClose={() => setSheet(null)}>
          {details}
        </Sheet>
      </>
    );
  }

  // Tabs as the ARIA pattern has them: arrows move between the two, the panel names its tab.
  const choose = (next: 'chat' | 'details') => {
    setTab(next);
    document.getElementById(ids[next])?.focus();
  };
  return (
    <aside className="st-aside" aria-label={t.support}>
      <div className="st-tabs" role="tablist" aria-label={t.support}>
        {(['chat', 'details'] as const).map((name) => (
          <button
            key={name}
            id={ids[name]}
            type="button"
            role="tab"
            aria-selected={tab === name}
            aria-controls={ids[`${name}Panel`]}
            tabIndex={tab === name ? 0 : -1}
            onClick={() => setTab(name)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') choose(name === 'chat' ? 'details' : 'chat');
            }}
          >
            {name === 'chat' ? t.chat : t.details}
            {name === 'chat' && badge}
          </button>
        ))}
      </div>
      {/* Both panels stay mounted and the other one is hidden, so switching never resets the chat. */}
      <div className="st-tabpanel" id={ids.chatPanel} role="tabpanel" aria-labelledby={ids.chat} tabIndex={0} hidden={tab !== 'chat'}>
        {drawChat(tab === 'chat')}
      </div>
      <div className="st-tabpanel" id={ids.detailsPanel} role="tabpanel" aria-labelledby={ids.details} tabIndex={0} hidden={tab !== 'details'}>
        {details}
      </div>
    </aside>
  );
}

/** The ways out of a trade behind one quiet button: the sheet holds the options the step allows. */
export function ProblemButton({ children, label }: { children: ReactNode; label?: string }) {
  const t = useMessages().steps;
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="cf-btn" data-variant="ghost" data-size="sm" onClick={() => setOpen(true)}>
        {label ?? t.problem}
      </button>
      <Sheet open={open} title={label ?? t.problem} onClose={() => setOpen(false)}>
        {children}
      </Sheet>
    </>
  );
}

/**
 * A sheet over the page: the browser's modal dialog, so focus stays inside, Escape closes it and the page behind is
 * inert. Full height on a phone, a centred panel on a computer. A click on the backdrop closes it too.
 */
export function Sheet({ open, title, onClose, children }: { open: boolean; title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const t = useMessages().steps;
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      className="st-sheet"
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="st-sheet__head">
        <h2 className="cf-heading" id={titleId}>
          {title}
        </h2>
        <button type="button" className="cf-btn" data-variant="ghost" data-size="sm" onClick={onClose}>
          {t.close}
        </button>
      </div>
      {/* Mounted while closed too: a closed dialog is not drawn, and what it holds keeps its state. */}
      <div className="st-sheet__body">{children}</div>
    </dialog>
  );
}
