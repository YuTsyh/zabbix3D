import { createInstance } from 'i18next';
import { initReactI18next } from 'react-i18next';
import { readPreference } from '../lib/preferences';

export type Language = 'zh' | 'en';
export const locale = (language: string | boolean) =>
  language === 'zh' || language === true || language === 'zh-TW' ? 'zh-TW' : 'en';

export function preferredLanguage(): Language {
  const saved = readPreference('app_language');
  if (saved === 'zh' || saved === 'en') return saved;
  return import.meta.env.VITE_DEFAULT_LANGUAGE === 'en' ? 'en' : 'zh';
}

export const i18n = createInstance();
// Resources arrive with their feature chunks. Never block a render on a translation request.
void i18n.use(initReactI18next).init({
  lng: locale(preferredLanguage()), supportedLngs: ['zh-TW', 'en'], fallbackLng: 'en',
  load: 'currentOnly', defaultNS: 'common', ns: [], resources: {},
  initAsync: false, keySeparator: false, returnEmptyString: true,
  interpolation: { escapeValue: false, skipOnVariables: true },
  react: { useSuspense: false },
});

type Values = Record<string, unknown> & { count?: number };
type Plural<K> = K extends `${infer Base}_other` ? Base : never;

// Explicit locale also works in event handlers, pure formatters and background jobs.
export function defineCatalog<const T extends Record<string, string>>(
  namespace: string, zh: T, en: Record<keyof T, string>,
) {
  type Key = keyof T & string;
  i18n.addResourceBundle('zh-TW', namespace, zh);
  i18n.addResourceBundle('en', namespace, en);
  const cache = { 'zh-TW': new Map<string, string>(), en: new Map<string, string>() };
  function translate(language: string | boolean, key: Key | Plural<Key>, values?: Values) {
    const lng = locale(language);
    if (!values && cache[lng].has(key)) return cache[lng].get(key)!;
    const result = i18n.t(String(key), { lng, ns: namespace, replace: values, count: values?.count });
    if (!values) cache[lng].set(key, result);
    return result;
  }
  // Used by existing typed metadata and by the bilingual guide editor.
  translate.pair = (key: Key) => ({ zh: zh[key], en: en[key] });
  translate.tuple = (key: Key): [string, string] => [zh[key], en[key]];
  return translate;
}
