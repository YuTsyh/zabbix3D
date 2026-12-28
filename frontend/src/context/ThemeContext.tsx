import { createContext, useCallback, useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';

const storageKey = 'ui_theme';
const ThemeContext = createContext({ light: false, toggle: (_instant?: boolean) => {}, scenePainted: (_light: boolean) => {} });

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [light, setLight] = useState(() => {
    try { return localStorage.getItem(storageKey) === 'light'; } catch { return false; }
  });
  const active = useRef<ViewTransition | null>(null);
  const target = useRef(light);
  const frame = useRef<{ light: boolean; finish: () => void } | null>(null);
  const scenePainted = useCallback((mode: boolean) => {
    if (frame.current?.light === mode) frame.current.finish();
  }, []);

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = light ? 'light' : 'dark';
    try { localStorage.setItem(storageKey, light ? 'light' : 'dark'); } catch { /* session only */ }
  }, [light]);

  function finishTransition() {
    active.current = null;
    frame.current?.finish();
    delete document.documentElement.dataset.lampMotion;
  }

  useLayoutEffect(() => () => {
    active.current?.skipTransition();
    finishTransition();
  }, []);

  function toggle(instant = false) {
    const next = !target.current;
    target.current = next;
    const root = document.documentElement;
    if (active.current) {
      active.current.skipTransition();
      finishTransition();
      instant = true;
    }
    if (instant || !document.startViewTransition || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
      || root.dataset.adminMotion || document.hidden) {
      setLight(next);
      return;
    }

    root.dataset.lampMotion = next ? 'on' : 'off';
    const transition = document.startViewTransition(async () => {
      if (active.current !== transition) return;
      // The WebGL renderer commits separately from React DOM. Wait for its first
      // matching draw, with a ceiling for a suspended canvas or lost context.
      const painted = document.querySelector('canvas[data-room-scene]') && new Promise<void>(resolve => {
        const finish = () => {
          clearTimeout(timeout);
          frame.current = null;
          resolve();
        };
        const timeout = setTimeout(finish, 180);
        frame.current = { light: next, finish };
      });
      flushSync(() => setLight(next));
      if (painted) await painted;
    });
    active.current = transition;
    const finish = () => {
      if (active.current === transition) finishTransition();
    };
    transition.finished.then(finish, finish);
  }

  return <ThemeContext.Provider value={{ light, toggle, scenePainted }}>{children}</ThemeContext.Provider>;
}

export const useTheme = () => useContext(ThemeContext);
