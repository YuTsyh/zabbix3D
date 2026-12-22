import { expect } from '@playwright/test';

// Both screens use the same active-language flag and switch to a list at three packs.
export async function chooseLanguage(page, language) {
  const button = page.locator('button[data-language]');
  await expect(button).toBeVisible();
  if (await button.getAttribute('data-language') !== language) {
    await button.click();
    if (await button.getAttribute('aria-haspopup') === 'menu') {
      await page.locator('[role="menuitemradio"][data-locale="' + language + '"]').click();
    }
  }
  await expect(button).toHaveAttribute('data-language', language);
  await expect(button.locator('[data-flag]')).toHaveAttribute('data-flag', language === 'zh' ? 'TW' : 'US');
}
