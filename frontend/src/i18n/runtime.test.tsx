import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { LanguageProvider, useLanguage } from '../context/LanguageContext';
import { DEFAULT_GUIDE_FEATURES } from '../data/userGuideFeatures';
import { adminShellText } from './adminShell';
import { monitoringText } from './monitoring';
import { localTimestamp, numericFormat } from './format';
import { i18n } from './runtime';
import en from './en/handbook.json';
import zh from './zh-TW/handbook.json';

afterEach(() => {
  localStorage.removeItem('app_language');
});

it('restores the saved language and switches common copy and document language together', () => {
  localStorage.setItem('app_language', 'en');
  const { result, unmount } = renderHook(useLanguage, { wrapper: LanguageProvider });
  expect(result.current.t('loginView.password')).toBe('Password');
  act(() => result.current.setLanguage('zh'));
  expect(result.current.t('loginView.password')).toBe('密碼');
  expect(document.documentElement.lang).toBe('zh-Hant');
  expect(i18n.language).toBe('zh-TW');
  expect(localStorage.getItem('app_language')).toBe('zh');
  unmount();
  const restored = renderHook(useLanguage, { wrapper: LanguageProvider });
  expect(restored.result.current.language).toBe('zh');
  act(() => restored.result.current.setLanguage('en'));
  expect(restored.result.current.t('loginView.password')).toBe('Password');
  expect(document.documentElement.lang).toBe('en');
});

it('resolves plural rules independently of the current UI language', () => {
  expect(monitoringText(false, 'contract.upcoming', { count: 1 })).toBe('Expires in 1 day');
  expect(monitoringText('en', 'contract.upcoming', { count: 0 })).toBe('Expires in 0 days');
  expect(monitoringText(true, 'contract.expired', { count: 2 })).toBe('已到期 2 天');
  expect(monitoringText(false, 'metricHistory.samples', { count: 1, total: '1' })).toBe('1 sample');
});

it('keeps user-provided names and Zabbix syntax literal for React to escape', () => {
  const sample = 'Rack <A&B> "Δ" {{name}} $t(loading) {$VMWARE.URL}';
  expect(adminShellText('en', 'backup.example', { sample })).toBe('Example: ' + sample);
  expect(adminShellText('en', 'backup.example', { sample: 'B' })).toBe('Example: B');
});

it('keeps both handbook catalogs aligned with the persisted guide IDs', () => {
  const ids = DEFAULT_GUIDE_FEATURES.map(row => row.id).sort();
  expect(ids).toEqual(Object.keys(en).sort());
  expect(ids).toEqual(Object.keys(zh).sort());
});

it('reuses chart formatters and handles missing dates without throwing', () => {
  expect(numericFormat('en', 2)).toBe(numericFormat(false, 2));
  expect(numericFormat('zh', 2).format(1234.567)).toBe('1,234.57');
  expect(localTimestamp('zh', 'invalid')).toBe('—');
});
