import { fireEvent, render, screen } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import { ThemeProvider, ThemeToggle } from './ThemeContext';

vi.mock('./LanguageContext', () => ({ useLanguage: () => ({ language: 'zh' }) }));

test('dark by default, persists light choice, can switch back', () => {
  localStorage.removeItem('ui_theme');
  const tree = <ThemeProvider><ThemeToggle /></ThemeProvider>;
  const first = render(tree);
  expect(document.documentElement.dataset.theme).toBe('dark');
  fireEvent.click(screen.getByRole('button', { name: '切換至亮色模式' }));
  expect(document.documentElement.dataset.theme).toBe('light');
  first.unmount();
  render(tree);
  expect(document.documentElement.dataset.theme).toBe('light');
  fireEvent.click(screen.getByRole('button', { name: '切換至深色模式' }));
  expect(localStorage.getItem('ui_theme')).toBe('dark');
});
