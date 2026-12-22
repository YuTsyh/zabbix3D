import { createElement } from 'react';
import { cleanup, fireEvent, render, act } from '@testing-library/react';
import { test, expect, afterEach, vi } from 'vitest';
import NavigationPractice, { needsPractice, NEXT_DELAY, practiceKey } from './NavigationPractice';

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.useRealTimers();
});

test('a real orbit advances once after feedback and the tour restores controls', () => {
  vi.useFakeTimers();
  const initial = { target: [0,0,0], position: [0,3,4] } as { target: [number,number,number]; position: [number,number,number] };
  const camera = { current: initial };
  const close = vi.fn();
  const { container, unmount } = render(createElement('div', { 'data-dashboard': '' },
    createElement('button', { id: 'outside' }), createElement('div', null,
      createElement('canvas'), createElement(NavigationPractice, { camera, initial, lang: 'en',
        full: true, hasDevices: true, preview: vi.fn(), close }))));
  const canvas = container.querySelector('canvas')!;
  const outside = container.querySelector<HTMLElement>('#outside')!;
  const step = container.querySelector<HTMLElement>('[data-step]')!;
  expect(outside.inert).toBe(true);
  fireEvent.pointerDown(canvas);
  camera.current = { ...initial, position: [4,3,0] };
  fireEvent.pointerUp(canvas);
  act(() => vi.advanceTimersByTime(50));
  expect(step.dataset.done).toBe('true');
  expect(step.dataset.step).toBe('0');
  act(() => vi.advanceTimersByTime(NEXT_DELAY + 1500));
  expect(step.dataset.step).toBe('1');
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(close).toHaveBeenCalledOnce();
  unmount();
  expect(outside.inert).toBe(false);
});

test('the first-run flag is scoped to the signed-in user', () => {
  expect(needsPractice('one')).toBe(true);
  localStorage.setItem(practiceKey('one'), 'seen');
  expect(needsPractice('one')).toBe(false);
  expect(needsPractice('two')).toBe(true);
});
