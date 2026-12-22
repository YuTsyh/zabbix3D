import { createInstance } from 'i18next';
import { initReactI18next } from 'react-i18next';
import { loadPack, packs, preferredLanguage, ready, type Language } from './packs';

export type { Language } from './packs';
export type Message = (language: Language) => string;
export const locale = (language: Language) => language === 'zh' ? 'zh-TW' : language;

export const i18n = createInstance();
const initial = preferredLanguage();
void i18n.use(initReactI18next).init({
  lng: ready(initial) ? locale(initial) : 'en',
  supportedLngs: packs.map(pack => pack.tag), fallbackLng: 'en',
  load: 'currentOnly', defaultNS: 'common', ns: [], resources: {},
  initAsync: false, keySeparator: false, returnEmptyString: false,
  interpolation: { escapeValue: false, skipOnVariables: true },
  react: { useSuspense: false },
});

export function prepareLanguage(language: Language) {
  return loadPack(language, (tag, ns, data) => i18n.addResourceBundle(tag, ns, data));
}

type Values = Record<string, unknown> & { count?: number };
type Plural<K> = K extends `${infer Base}_other` ? Base : never;

export function defineCatalog<const T extends Record<string, string>>(
  namespace: string, zh: T, en: Record<keyof T, string>,
) {
  type Key = keyof T & string;
  i18n.addResourceBundle('zh-TW', namespace, zh);
  i18n.addResourceBundle('en', namespace, en);
  const caches = new Map<string, Map<string, string>>();
  function translate(language: Language, key: Key | Plural<Key>, values?: Values) {
    const lng = locale(language);
    let cache = caches.get(lng);
    if (!cache) {
      cache = new Map();
      caches.set(lng, cache);
    }
    if (!values && cache.has(key)) return cache.get(key)!;
    const result = i18n.t(String(key), { lng, ns: namespace, replace: values, count: values?.count });
    if (!values && ready(language)) cache.set(key, result);
    return result;
  }
  // Labels in static metadata are evaluated at display time.
  translate.message = (key: Key): Message => language => translate(language, key);
  return translate;
}
