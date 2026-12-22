import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { writePreference } from '../lib/preferences';
import { i18n, locale, preferredLanguage, type Language } from '../i18n/runtime';
import { commonText } from '../i18n/common';

export type CommonTranslator = (key: Parameters<typeof commonText>[1]) => string;

interface LanguageContextType {
  language: Language;
  setLanguage: (lang: Language) => void;
  t: CommonTranslator;
}

const LanguageContext = createContext<LanguageContextType | null>(null);

export function LanguageProvider({ children }: { children: ReactNode }) {
  // Keep the visible language synchronous even if storage is blocked or a
  // languageChanged notification arrives after this render.
  const [language, select] = useState<Language>(preferredLanguage);
  const { i18n: engine } = useTranslation('common', { i18n, lng: locale(language) });
  useLayoutEffect(() => {
    document.documentElement.lang = language === 'zh' ? 'zh-Hant' : 'en';
    if (engine.language !== locale(language)) void engine.changeLanguage(locale(language));
  }, [engine, language]);
  const setLanguage = useCallback((next: Language) => {
    select(next);
    writePreference('app_language', next);
  }, []);
  const value = useMemo(() => ({
    language, setLanguage,
    t: (key: Parameters<typeof commonText>[1]) => commonText(language, key),
  }), [language, setLanguage]);
  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useLanguage(): LanguageContextType {
  const ctx = useContext(LanguageContext);
  if (!ctx) throw new Error('useLanguage must be used within a LanguageProvider');
  return ctx;
}
