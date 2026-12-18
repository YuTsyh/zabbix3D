import { act, renderHook, screen } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import { useLayoutHistory } from './useLayoutHistory';

test('failed undo and redo retain the same operation for retry', async () => {
  const { result } = renderHook(() => useLayoutHistory());
  const failOnce = () => vi.fn<() => Promise<void>>()
    .mockRejectedValueOnce(new Error('Busy')).mockResolvedValue(undefined);
  const entry = { undo: failOnce(), redo: failOnce() };
  vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    act(() => result.current.pushAction(entry));
    for (const operation of ['undo', 'redo'] as const) {
      const before = [result.current.canUndo, result.current.canRedo];
      await act(async () => { expect(await result.current[operation]()).toBe(false); });
      expect(screen.getByRole('alert').textContent).toContain('Busy');
      screen.getByRole('button', { name: /Dismiss message|關閉提示/ }).click();
      expect(screen.queryByRole('alert')).toBeNull();
      expect([result.current.canUndo, result.current.canRedo]).toEqual(before);
      await act(async () => { expect(await result.current[operation]()).toBe(true); });
      expect([result.current.canUndo, result.current.canRedo]).toEqual(before.reverse());
    }
  } finally {
    vi.restoreAllMocks();
  }
});
