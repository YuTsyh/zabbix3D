import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from 'react';
import { useLanguage } from './LanguageContext';

const storageKey = 'ui_theme';
const ThemeContext = createContext({ light: false, toggle: () => {} });

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [light, setLight] = useState(() => {
    try { return localStorage.getItem(storageKey) === 'light'; } catch { return false; }
  });
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = light ? 'light' : 'dark';
    try { localStorage.setItem(storageKey, light ? 'light' : 'dark'); } catch { /* session only */ }
  }, [light]);
  return <ThemeContext.Provider value={{ light, toggle: () => setLight(current => !current) }}>
    {children}
  </ThemeContext.Provider>;
}

export const useTheme = () => useContext(ThemeContext);

export function ThemeToggle() {
  const { light, toggle } = useTheme();
  const zh = useLanguage().language === 'zh';
  const label = light ? (zh ? '切換至深色模式' : 'Switch to dark mode') : (zh ? '切換至亮色模式' : 'Switch to light mode');
  return <button type="button" className="btn-cyber theme-toggle" data-tour="header-theme"
    aria-label={label} title={label} onClick={toggle}>
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {light ? <path d="M20.8 14.1A9 9 0 0 1 9.9 3.2 9 9 0 1 0 20.8 14.1Z"/> : <>
        <circle cx="12" cy="12" r="4.25" />
        <path d="M12 2v2m0 16v2M2 12h2m16 0h2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42m0-14.14-1.42 1.42m-11.3 11.3-1.42 1.42" />
      </>}
    </svg>
  </button>;
}
