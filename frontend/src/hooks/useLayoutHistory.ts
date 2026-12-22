import { commonText } from '../i18n/common';
import { notify } from '../lib/feedback';
import { useCallback, useRef, useState } from 'react';

/** One undo/redo step as inverse API operations (stable — no full layout replace). */
export type HistoryAction = {
  label?: string;
  undo: () => Promise<void>;
  redo: () => Promise<void>;
};

type HistoryEntry = HistoryAction;

const MAX_STACK = 40;

/**
 * Session undo/redo via per-action inverse operations.
 * Avoids full JSON replace which previously duplicated rooms.
 */
export function useLayoutHistory(onRestored?: () => void | Promise<void>) {
  const undoStack = useRef<HistoryEntry[]>([]);
  const redoStack = useRef<HistoryEntry[]>([]);
  const busyRef = useRef(false);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [busy, setBusy] = useState(false);

  const syncFlags = useCallback(() => {
    setCanUndo(undoStack.current.length > 0);
    setCanRedo(redoStack.current.length > 0);
  }, []);

  const runSideEffects = useCallback(async () => {
    await onRestored?.();
  }, [onRestored]);

  const pushAction = useCallback((entry: HistoryAction) => {
    undoStack.current = [...undoStack.current, entry].slice(-MAX_STACK);
    redoStack.current = [];
    syncFlags();
  }, [syncFlags]);

  /**
   * Lightweight single-device field undo (3D drag / slot move).
   */
  const captureDeviceChange = useCallback((
    id: string,
    before: Record<string, unknown>,
    after: Record<string, unknown>,
  ) => {
    pushAction({
      label: 'device-patch',
      undo: async () => {
        const res = await fetch(`/api/devices/${id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(before),
        });
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          throw new Error(err.error || `Undo device failed (${res.status})`);
        }
        await runSideEffects();
      },
      redo: async () => {
        const res = await fetch(`/api/devices/${id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(after),
        });
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          throw new Error(err.error || `Redo device failed (${res.status})`);
        }
        await runSideEffects();
      },
    });
  }, [pushAction, runSideEffects]);

  const undo = useCallback(async () => {
    if (busyRef.current || undoStack.current.length === 0) return false;
    busyRef.current = true;
    setBusy(true);
    try {
      const stack = undoStack.current;
      const entry = stack[stack.length - 1];
      if (!entry) return false;
      await entry.undo();
      // A failed request stays retryable. A new edit invalidates the redo branch.
      const unchanged = stack === undoStack.current;
      undoStack.current = undoStack.current.filter(action => action !== entry);
      if (unchanged) redoStack.current = [...redoStack.current, entry].slice(-MAX_STACK);
      syncFlags();
      return true;
    } catch (e: any) {
      console.error('Undo failed', e);
      notify(commonText(document.documentElement.lang.startsWith('zh'), 'useLayoutHistory.undoFailed'), e?.message, true);
      return false;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, [syncFlags]);

  const redo = useCallback(async () => {
    if (busyRef.current || redoStack.current.length === 0) return false;
    busyRef.current = true;
    setBusy(true);
    try {
      const stack = redoStack.current;
      const entry = stack[stack.length - 1];
      if (!entry) return false;
      await entry.redo();
      // A failed request stays retryable. A new edit invalidates the redo branch.
      const unchanged = stack === redoStack.current;
      redoStack.current = redoStack.current.filter(action => action !== entry);
      if (unchanged) undoStack.current = [...undoStack.current, entry].slice(-MAX_STACK);
      syncFlags();
      return true;
    } catch (e: any) {
      console.error('Redo failed', e);
      notify(commonText(document.documentElement.lang.startsWith('zh'), 'useLayoutHistory.redoFailed'), e?.message, true);
      return false;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, [syncFlags]);

  return {
    pushAction,
    captureDeviceChange,
    undo,
    redo,
    canUndo,
    canRedo,
    busy,
  };
}
