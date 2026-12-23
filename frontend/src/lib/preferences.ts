// A browser can block access to localStorage itself, not just individual writes.
// Preferences must remain optional for sign-in and monitoring.
export function readPreference(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}

export function writePreference(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch { /* This tab still has the in-memory setting. */ }
}

export function readFontScale(): 1 | 2 | 3 {
  const saved = readPreference('ui_font_scale');
  return saved === '3' ? 3 : saved === '2' ? 2 : 1;
}

export const fontScaleEvent = 'twin:font-scale';
export function applyFontScale(scale: 1 | 2 | 3) {
  document.documentElement.dataset.fontScale = String(scale);
  writePreference('ui_font_scale', String(scale));
  window.dispatchEvent(new CustomEvent(fontScaleEvent, {detail:scale}));
}
