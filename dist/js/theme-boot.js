// Single source of truth for Textkit themes.
// Loaded as a blocking script in <head> so the saved theme is applied before first paint.
(() => {
  const THEMES = Object.freeze({
    light: { label: '라이트', themeColor: '#fafafa' },
    dark: { label: '다크', themeColor: '#181818' },
    pink: { label: '핑크', themeColor: '#FAF3F6' },
    green: { label: '그린', themeColor: '#F1F7F2' }
  });
  const STORAGE_KEY = 'textkit.theme';
  const DEFAULT_THEME = 'light';

  // Older versions stored only 'light' or 'dark', which are still valid values.
  const normalize = (value) => (Object.hasOwn(THEMES, value) ? value : DEFAULT_THEME);
  const read = () => {
    try { return normalize(localStorage.getItem(STORAGE_KEY)); } catch { return DEFAULT_THEME; }
  };

  window.TEXTKIT_THEME = Object.freeze({ THEMES, STORAGE_KEY, DEFAULT_THEME, normalize, read });
  document.documentElement.dataset.theme = read();
})();
