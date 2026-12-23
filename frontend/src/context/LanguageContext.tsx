import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { writePreference } from '../lib/preferences';
import { i18n, locale, prepareLanguage } from '../i18n/runtime';
import { preferredLanguage, ready, resolveLanguage, type Language } from '../i18n/packs';
import { appTitle, commonText } from '../i18n/common';

export type CommonTranslator = (key: Parameters<typeof commonText>[1]) => string;

interface LanguageContextType {
  language: Language;
  setLanguage: (lang: Language) => void;
  loadingLanguage: boolean;
  languageError: boolean;
  t: CommonTranslator;
}

const LanguageContext = createContext<LanguageContextType | null>(null);

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [initial] = useState(preferredLanguage);
  const [language, select] = useState(() => ready(initial) ? initial : 'en');
  const [loadingLanguage, setLoading] = useState(!ready(initial));
  const [languageError, setError] = useState(false);
  const request = useRef(0);
  const { i18n: engine } = useTranslation('common', { i18n, lng: locale(language) });
  useLayoutEffect(() => {
    document.documentElement.lang = language === 'zh' ? 'zh-Hant' : locale(language);
    document.title = appTitle(language);
    if (engine.language !== locale(language)) void engine.changeLanguage(locale(language));
  }, [engine, language]);

  const change = useCallback((next: Language, persist: boolean) => {
    const id = resolveLanguage(next);
    if (!id) return;
    const current = ++request.current;
    setError(false);
    const finish = () => {
      if (current !== request.current) return;
      if (persist) writePreference('app_language', id);
      select(id);
      setLoading(false);
    };
    if (ready(id)) return finish();
    setLoading(true);
    void prepareLanguage(id).then(finish, () => {
      if (current !== request.current) return;
      setLoading(false);
      setError(true);
    });
  }, []);
  useLayoutEffect(() => {
    change(initial, false);
    return () => { request.current++; };
  }, [initial, change]);
  const value = useMemo(() => ({
    language, setLanguage: (next: Language) => change(next, true), loadingLanguage, languageError,
    t: (key: Parameters<typeof commonText>[1]) => commonText(language, key),
  }), [language, change, loadingLanguage, languageError]);
  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useLanguage(): LanguageContextType {
  const ctx = useContext(LanguageContext);
  if (!ctx) throw new Error('useLanguage must be used within a LanguageProvider');
  return ctx;
}
