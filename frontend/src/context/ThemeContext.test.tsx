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

test('keyboard activation changes the theme immediately without capturing a transition', () => {
  const start = vi.fn();
  Object.defineProperty(document, 'startViewTransition', { configurable: true, value: start });
  try {
    render(<ThemeProvider><PendantLamp /></ThemeProvider>);
    const lamp = screen.getByRole('button');
    fireEvent.click(lamp, { detail: 0 });
    expect(lamp).toHaveAttribute('aria-pressed', 'true');
    expect(start).not.toHaveBeenCalled();
  } finally {
    Reflect.deleteProperty(document, 'startViewTransition');
  }
});

test('a late pointer transition cannot undo a newer keyboard switch', async () => {
  let paint!: () => Promise<void>;
  const transition = { skipTransition: vi.fn(), finished: new Promise(() => {}) };
  Object.defineProperty(document, 'startViewTransition', { configurable: true, value: (update: typeof paint) => {
    paint = update;
    return transition;
  } });
  try {
    render(<ThemeProvider><PendantLamp /></ThemeProvider>);
    const lamp = screen.getByRole('button');
    fireEvent.click(lamp, { detail: 1 });
    expect(document.documentElement.dataset.lampMotion).toBe('on');
    fireEvent.click(lamp, { detail: 0 });
    await paint();
    expect(lamp).toHaveAttribute('aria-pressed', 'false');
    expect(document.documentElement.dataset.lampMotion).toBeUndefined();
    expect(localStorage.getItem('ui_theme')).toBe('dark');
  } finally {
    Reflect.deleteProperty(document, 'startViewTransition');
  }
});

test('reduced motion bypasses snapshots and still remembers the setting', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  const start = vi.fn();
  Object.defineProperty(document, 'startViewTransition', { configurable: true, value: start });
  try {
    render(<ThemeProvider><PendantLamp /></ThemeProvider>);
    fireEvent.click(screen.getByRole('button'), { detail: 1 });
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

test('long pulls in every direction toggle exactly once and cancelled pulls never toggle', () => {
  vi.stubGlobal('PointerEvent', MouseEvent);
  vi.stubGlobal('matchMedia', () => ({matches:true}));
  render(<ThemeProvider><PendantLamp /></ThemeProvider>);
  const lamp = screen.getByRole('button');
  for (const cancel of [true,false]) for (const distance of [70,200,800]) {
    for (let step=0; step<12; step++) {
      const angle = step*Math.PI/6;
      const end = {clientX:500+distance*Math.cos(angle), clientY:400+distance*Math.sin(angle)};
      const previous = lamp.getAttribute('aria-pressed') === 'true';
      fireEvent.pointerDown(lamp, {clientX:500,clientY:400});
      fireEvent.pointerMove(lamp, end);
      expect(lamp).toHaveAttribute('aria-pressed',String(previous));
      if (cancel) fireEvent.pointerCancel(lamp);
      else fireEvent.pointerUp(lamp, end);
      fireEvent.click(lamp, {detail:1});
      expect(lamp).toHaveAttribute('aria-pressed',String(cancel ? previous : !previous));
    }
  }
});
