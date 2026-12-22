import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { LanguageProvider } from '../context/LanguageContext';
import { packs } from '../i18n/packs';
import * as runtime from '../i18n/runtime';
import LanguageSwitcher from './LanguageSwitcher';

const installed = packs.slice();
beforeEach(() => {
  packs.splice(0, packs.length,
    { id: 'en', tag: 'en', name: 'English' },
    { id: 'zh', tag: 'zh-TW', name: '繁體中文' },
    { id: 'ja', tag: 'ja', name: '日本語' });
  localStorage.setItem('app_language', 'zh');
});
afterEach(() => {
  packs.splice(0, packs.length, ...installed);
  localStorage.removeItem('app_language');
  vi.restoreAllMocks();
});

it('shows the active flag and keeps the two-language shortcut', () => {
  packs.pop();
  render(<LanguageProvider><LanguageSwitcher /></LanguageProvider>);
  const trigger = screen.getByRole('button', { name: /繁體中文/ });
  expect(trigger.querySelector('svg')).toHaveAttribute('data-flag', 'TW');
  fireEvent.click(trigger);
  expect(trigger).toHaveAccessibleName(/English/);
  expect(trigger.querySelector('svg')).toHaveAttribute('data-flag', 'US');
  expect(screen.queryByRole('menu')).toBeNull();
  fireEvent.click(trigger);
  expect(trigger.querySelector('svg')).toHaveAttribute('data-flag', 'TW');
});

it('opens on the active language, supports arrows, selection and dismissal without changes', () => {
  render(<LanguageProvider><LanguageSwitcher header /></LanguageProvider>);
  const trigger = screen.getByRole('button', { name: /繁體中文/ });
  fireEvent.click(trigger);
  const active = screen.getByRole('menuitemradio', { checked: true });
  expect(active).toHaveAccessibleName('繁體中文');
  expect(active).toHaveFocus();
  fireEvent.keyDown(active, { key: 'ArrowUp' });
  const english = screen.getByRole('menuitemradio', { name: 'English' });
  expect(english).toHaveFocus();
  expect(trigger.querySelector('svg')).toHaveAttribute('data-flag', 'TW');
  fireEvent.click(english);
  expect(trigger).toHaveFocus();
  expect(trigger.querySelector('svg')).toHaveAttribute('data-flag', 'US');
  expect(trigger).toHaveAttribute('aria-expanded', 'false');
  fireEvent.keyDown(trigger, { key: 'ArrowDown' });
  fireEvent.keyDown(screen.getByRole('menuitemradio', { checked: true }), { key: 'Escape' });
  expect(trigger).toHaveFocus();
  fireEvent.click(trigger);
  fireEvent.pointerDown(document.body);
  expect(trigger).toHaveAttribute('aria-expanded', 'false');
  expect(localStorage.getItem('app_language')).toBe('en');
});

it('keeps the current flag while a pack loads and if it fails', async () => {
  let fail!: () => void;
  vi.spyOn(runtime, 'prepareLanguage').mockReturnValueOnce(new Promise<void>((_, reject) => { fail = reject; }));
  render(<LanguageProvider><LanguageSwitcher /></LanguageProvider>);
  const trigger = screen.getByRole('button', { name: /繁體中文/ });
  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole('menuitemradio', { name: '日本語' }));
  expect(trigger).toHaveAttribute('aria-busy', 'true');
  expect(trigger.querySelector('svg')).toHaveAttribute('data-flag', 'TW');
  await act(async () => fail());
  expect(screen.getByRole('alert')).toBeVisible();
  expect(trigger.querySelector('svg')).toHaveAttribute('data-flag', 'TW');
  expect(localStorage.getItem('app_language')).toBe('zh');
});
