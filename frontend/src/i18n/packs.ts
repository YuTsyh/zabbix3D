import { readPreference } from '../lib/preferences';

export type Language = string;
export type Pack = { id: Language; tag: string; name: string; region?: string };
export type Article = { title: string; control: string; points: string[] };
type Bundle = Record<string, string>;

// Only the small display names enter the initial chunk. English and Traditional
// Chinese stay bundled with their features for the existing instant toggle.
const manifests = import.meta.glob<{ name: string; region?: string }>('./*/locale.json', { eager: true, import: 'default' });
const imports = import.meta.glob<Bundle | Record<string, Article>>(
  ['./*/*.json', '!./*/locale.json', '!./zh-TW/*.json', '!./en/*.json'], { import: 'default' },
);
export const packs: Pack[] = Object.entries(manifests).map(([path, { name, region }]) => {
  const tag = path.split('/')[1];
  // Preserve saved preferences and deployed zh/en defaults.
  return { id: tag === 'zh-TW' ? 'zh' : tag, name, tag, region };
});

export function resolveLanguage(value: string | null | undefined, available = packs) {
  if (!value) return undefined;
  const tag = value.toLowerCase().replaceAll('_', '-');
  return available.find(p => p.id.toLowerCase() === tag || p.tag.toLowerCase() === tag)?.id;
}

export function browserLanguage(languages: readonly string[], available = packs) {
  for (const candidate of languages) {
    const exact = resolveLanguage(candidate, available);
    if (exact) return exact;
    try {
      const language = new Intl.Locale(candidate.replaceAll('_', '-'));
      const match = resolveLanguage(language.baseName, available)
        ?? resolveLanguage(language.language, available)
        ?? available.find(pack => pack.tag.split('-')[0] === language.language)?.id;
      if (match) return match;
    } catch { /* Ignore malformed browser preferences. */ }
  }
  return undefined;
}

export function preferredLanguage(): Language {
  return resolveLanguage(readPreference('app_language'))
    ?? resolveLanguage(import.meta.env.VITE_DEFAULT_LANGUAGE)
    ?? browserLanguage(navigator.languages?.length ? navigator.languages : [navigator.language])
    ?? 'zh';
}

const handbooks = new Map<Language, Record<string, Article>>();
const pending = new Map<Language, Promise<void>>();
export const ready = (id: Language) => id === 'zh' || id === 'en' || handbooks.has(id);

export function article(id: Language, section: string) {
  return handbooks.get(id)?.[section];
}

export function loadPack(id: Language, register: (id: string, ns: string, data: Bundle) => void) {
  if (ready(id)) return Promise.resolve();
  const active = pending.get(id);
  if (active) return active;
  const files = Object.entries(imports).filter(([path]) => path.split('/')[1] === id);
  const task = Promise.all(files.map(async ([path, load]) => {
    const name = path.split('/')[2].slice(0, -5);
    return [name, await load()] as const;
  })).then(entries => {
    let handbook: Record<string, Article> = {};
    for (const [ns, data] of entries) {
      if (ns === 'handbook') handbook = data as Record<string, Article>;
      else register(id, ns, data as Bundle);
    }
    handbooks.set(id, handbook);
  }).finally(() => pending.delete(id));
  pending.set(id, task);
  return task;
}
