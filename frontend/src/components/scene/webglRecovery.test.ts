import { afterEach, expect, test, vi } from 'vitest';
import { watchWebglLoss } from './webglRecovery';

afterEach(() => vi.useRealTimers());

test('duplicate losses prevent default but recover the same canvas only once', () => {
  vi.useFakeTimers();
  const canvas = document.createElement('canvas');
  const recover = vi.fn();
  const dispose = watchWebglLoss(canvas, recover);
  for (let i = 0; i < 3; i++) {
    expect(canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }))).toBe(false);
  }
  vi.advanceTimersByTime(249);
  expect(recover).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(recover).toHaveBeenCalledTimes(1);
  dispose();
});

test('unmount cancels delayed recovery and leaves the replacement independent', () => {
  vi.useFakeTimers();
  const oldCanvas = document.createElement('canvas');
  const recovery = vi.fn();
  const dispose = watchWebglLoss(oldCanvas, recovery);
  oldCanvas.dispatchEvent(new Event('webglcontextlost'));
  dispose();
  expect(oldCanvas.dispatchEvent(new Event('webglcontextlost', {cancelable:true}))).toBe(true);
  const replacement = document.createElement('canvas');
  const disposeNext = watchWebglLoss(replacement, recovery);
  vi.advanceTimersByTime(250);
  expect(recovery).not.toHaveBeenCalled();
  replacement.dispatchEvent(new Event('webglcontextlost'));
  vi.advanceTimersByTime(250);
  expect(recovery).toHaveBeenCalledTimes(1);
  disposeNext();
});
