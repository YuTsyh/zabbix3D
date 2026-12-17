import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { PendantLamp } from '../components/PendantLamp';
import { ThemeProvider } from './ThemeContext';

vi.mock('./LanguageContext', () => ({ useLanguage: () => ({ language: 'zh' }) }));

afterEach(() => {
  cleanup();
  localStorage.removeItem('ui_theme');
  vi.unstubAllGlobals();
});

test('dark by default, persists light choice, can switch back', () => {
  localStorage.removeItem('ui_theme');
  const tree = <ThemeProvider><PendantLamp /></ThemeProvider>;
  const first = render(tree);
  expect(document.documentElement.dataset.theme).toBe('dark');
  fireEvent.click(screen.getByRole('button', { name: '切換至亮色模式' }));
  expect(document.documentElement.dataset.theme).toBe('light');
  first.unmount();
  render(tree);
  expect(document.documentElement.dataset.theme).toBe('light');
  fireEvent.click(screen.getByRole('button', { name: '切換至深色模式' }));
  expect(localStorage.getItem('ui_theme')).toBe('dark');
});

test('a cord pull switches once and its native click does not undo it', () => {
  vi.stubGlobal('PointerEvent', MouseEvent);
  render(<ThemeProvider><PendantLamp login /></ThemeProvider>);
  const lamp = screen.getByRole('button');
  expect(lamp).toHaveAttribute('aria-pressed','false');
  fireEvent.pointerDown(lamp, { clientX: 30, clientY: 45 });
  fireEvent.pointerMove(lamp, { clientX: 33, clientY: 70 });
  expect(document.documentElement.dataset.theme).toBe('dark');
  fireEvent.pointerUp(lamp, { clientX: 33, clientY: 70 });
  fireEvent.click(lamp, { detail: 1 });
  expect(lamp).toHaveAttribute('aria-pressed','true');
  expect(localStorage.getItem('ui_theme')).toBe('light');
});

test('short, sideways and cancelled pulls leave the light unchanged', () => {
  vi.stubGlobal('PointerEvent', MouseEvent);
  render(<ThemeProvider><PendantLamp /></ThemeProvider>);
  const lamp = screen.getByRole('button');
  for (const [x,y] of [[1,9],[50,19],[1,-16]]) {
    fireEvent.pointerDown(lamp, { clientX: 0, clientY: 0 });
    fireEvent.pointerUp(lamp, { clientX: x, clientY: y });
    fireEvent.click(lamp, { detail: 1 });
    expect(lamp).toHaveAttribute('aria-pressed','false');
  }
  fireEvent.pointerDown(lamp, { clientX: 0, clientY: 0 });
  fireEvent.pointerMove(lamp, { clientX: 0, clientY: 45 });
  fireEvent.pointerCancel(lamp);
  expect(lamp).toHaveAttribute('aria-pressed','false');
  fireEvent.click(lamp, { detail: 0 });
  expect(lamp).toHaveAttribute('aria-pressed','true');
});

test('reduced motion bypasses snapshots and still remembers the setting', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  const start = vi.fn();
  Object.defineProperty(document, 'startViewTransition', { configurable: true, value: start });
  try {
    render(<ThemeProvider><PendantLamp /></ThemeProvider>);
    fireEvent.click(screen.getByRole('button'));
    expect(start).not.toHaveBeenCalled();
    expect(localStorage.getItem('ui_theme')).toBe('light');
  } finally {
    Reflect.deleteProperty(document,'startViewTransition');
  }
});

test('long pulls reach all corners and the lamp uses a label without a tooltip', () => {
  vi.stubGlobal('PointerEvent', MouseEvent);
  render(<ThemeProvider><PendantLamp /></ThemeProvider>);
  const lamp = screen.getByRole('button');
  expect(lamp).not.toHaveAttribute('title');
  for (const [x,y] of [[1,1],[1200,1],[1,799],[1200,799]]) {
    const previous = lamp.getAttribute('aria-pressed');
    fireEvent.pointerDown(lamp, {clientX:600,clientY:50});
    fireEvent.pointerMove(lamp, {clientX:x,clientY:y});
    expect(lamp.querySelector('svg:last-of-type path')?.getAttribute('d')).toContain('Q');
    fireEvent.pointerUp(lamp, {clientX:x,clientY:y});
    expect(lamp.getAttribute('aria-pressed')).not.toBe(previous);
    fireEvent.click(lamp, {detail:1});
    expect(lamp.getAttribute('aria-pressed')).not.toBe(previous);
  }
});
