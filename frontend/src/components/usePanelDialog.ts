import { useLayoutEffect, useRef, type SyntheticEvent } from 'react';

/** Keep the native modal and its backdrop together until the exit finishes. */
export function usePanelDialog(close: () => void, open = true, busy = false) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const el = dialog.current;
    if (!open || !el) return;
    const trigger = document.activeElement;
    el.dataset.panelMotion = 'open';
    el.inert = false;
    el.showModal();
    return () => {
      delete el.dataset.panelMotion;
      el.close();
      if (trigger instanceof HTMLElement && trigger.isConnected && (document.activeElement === document.body || el.contains(document.activeElement))) {
        trigger.focus({ preventScroll: true });
      }
    };
  }, [open]);

  const dismiss = () => {
    const el = dialog.current;
    if (busy || !el?.open || el.dataset.panelMotion === 'closing') return;
    el.dataset.panelMotion = 'closing';
    el.inert = true;
    // Only wait for the dialog itself, never a spinner or animation inside it.
    const animations = el.getAnimations?.() ?? [];
    if (!animations.length) return close();
    void Promise.allSettled(animations.map(a => a.finished)).then(() => {
      if (el.dataset.panelMotion === 'closing') close();
    });
  };
  const onCancel = (event: SyntheticEvent) => {
    event.preventDefault();
    dismiss();
  };
  return { dialog, dismiss, onCancel };
}
