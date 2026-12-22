import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { LanguageProvider, useLanguage } from '../context/LanguageContext';
import { browserLanguage, packs, preferredLanguage, resolveLanguage } from './packs';
import * as runtime from './runtime';

const languages = [
  { id: 'zh', tag: 'zh-TW', name: '繁體中文' },
  { id: 'en', tag: 'en', name: 'English' },
  { id: 'pt-BR', tag: 'pt-BR', name: 'Português' },
  { id: 'ja', tag: 'ja', name: '日本語' },
];

afterEach(() => {
  localStorage.removeItem('app_language');
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it('matches exact and regional language tags while preserving the original zh preference', () => {
  expect(resolveLanguage('zh', languages)).toBe('zh');
  expect(resolveLanguage('zh-TW', languages)).toBe('zh');
  expect(resolveLanguage('pt_BR', languages)).toBe('pt-BR');
  expect(browserLanguage(['invalid tag', 'ja-JP', 'en'], languages)).toBe('ja');
  expect(browserLanguage(['fr-FR', 'pt'], languages)).toBe('pt-BR');
  expect(browserLanguage(['fr-FR'], languages)).toBeUndefined();
});

it('ignores removed packs and prioritizes a saved choice over the build default', () => {
  vi.stubEnv('VITE_DEFAULT_LANGUAGE', 'en');
  localStorage.setItem('app_language', 'removed-pack');
  expect(preferredLanguage()).toBe('en');
  localStorage.setItem('app_language', 'zh');
  expect(preferredLanguage()).toBe('zh');
  localStorage.removeItem('app_language');
  vi.stubEnv('VITE_DEFAULT_LANGUAGE', '');
  expect(preferredLanguage()).toBe('zh');
});

it('does not lose the selected language on a failed or stale import', async () => {
  localStorage.setItem('app_language', 'zh');
  const { result } = renderHook(useLanguage, { wrapper: LanguageProvider });
  // A test-only manifest avoids shipping an incomplete example in live builds.
  packs.push({ id: 'qaa', tag: 'qaa', name: 'Test' });
  try {
    const load = vi.spyOn(runtime, 'prepareLanguage');
    load.mockRejectedValueOnce(new Error('unavailable'));
    await act(async () => result.current.setLanguage('qaa'));
    expect(result.current.languageError).toBe(true);
    expect(result.current.language).toBe('zh');
    expect(localStorage.getItem('app_language')).toBe('zh');
    let finish!: () => void;
    load.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve; }));
    act(() => result.current.setLanguage('qaa'));
    expect(result.current.loadingLanguage).toBe(true);
    act(() => result.current.setLanguage('en'));
    await act(async () => finish());
    expect(result.current.language).toBe('en');
    expect(result.current.languageError).toBe(false);
    expect(result.current.loadingLanguage).toBe(false);
    expect(localStorage.getItem('app_language')).toBe('en');
  } finally {
    packs.pop();
  }
});

it('loads every installed locale using the folder registry', async () => {
  expect(packs.map(pack => pack.id)).toEqual(expect.arrayContaining(['en', 'zh']));
  for (const pack of packs) {
    await runtime.prepareLanguage(pack.id);
    expect(runtime.locale(pack.id)).toBe(pack.tag);
    expect(runtime.i18n.t('loginView.signIn', { lng: pack.tag })).not.toBe('loginView.signIn');
  }
});
