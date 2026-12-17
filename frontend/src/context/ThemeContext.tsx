import { createContext, useCallback, useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';

const storageKey = 'ui_theme';
const ThemeContext = createContext({ light: false, toggle: () => {}, scenePainted: (_light: boolean) => {} });

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [light, setLight] = useState(() => {
    try { return localStorage.getItem(storageKey) === 'light'; } catch { return false; }
  });
  const active = useRef<ViewTransition | null>(null);
  const pending = useRef(false);
  const frame = useRef<{ light: boolean; finish: () => void } | null>(null);
  const scenePainted = useCallback((mode: boolean) => {
    if (frame.current?.light === mode) frame.current.finish();
  }, []);

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = light ? 'light' : 'dark';
    try { localStorage.setItem(storageKey, light ? 'light' : 'dark'); } catch { /* session only */ }
  }, [light]);

  useLayoutEffect(() => () => {
    pending.current = false;
    frame.current?.finish();
    active.current?.skipTransition();
  }, []);

  function toggle() {
    // A second pull reverses the pending change without exposing a half-painted scene.
    if (active.current) { pending.current = !pending.current; return; }
    const root = document.documentElement;
    if (!document.startViewTransition || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
      || root.dataset.adminMotion || document.hidden) {
      setLight(prev => !prev);
      return;
    }

    const next = root.dataset.theme !== 'light';
    root.dataset.lampMotion = next ? 'on' : 'off';
    const transition = document.startViewTransition(async () => {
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
      delete root.dataset.lampMotion;
      active.current = null;
      frame.current?.finish();
      if (pending.current) { pending.current = false; toggle(); }
    };
    transition.finished.then(finish, finish);
  }

  return <ThemeContext.Provider value={{ light, toggle, scenePainted }}>{children}</ThemeContext.Provider>;
}

export const useTheme = () => useContext(ThemeContext);
