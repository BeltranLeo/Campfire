import { useEffect, useRef, type RefObject } from 'react';

// A modal dialog mounted on document.body (outside #root): while it is open everything in #root is inert, so Tab
// and screen readers stay in the dialog; Escape closes it; on close, focus goes back where it was. When that element
// is gone (the Connect button becomes "Pairing…" as the dialog opens), it goes to the header's wallet button instead.
export function useModal(dialogRef: RefObject<HTMLElement | null>, onClose: () => void): void {
  // Read through a ref, so a new onClose on each render does not undo and redo the inert state and the focus.
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const root = document.getElementById('root');
    root?.setAttribute('inert', '');
    dialogRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close.current();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      root?.removeAttribute('inert');
      // After React has replaced the header button, so the fallback finds the new one.
      requestAnimationFrame(() => {
        const target = opener?.isConnected ? opener : document.querySelector<HTMLElement>('[data-wallet-button]');
        target?.focus();
      });
    };
  }, [dialogRef]);
}
