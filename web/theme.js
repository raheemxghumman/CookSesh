'use strict';
// Runs before the page is drawn. In the app, the app says which look to use
// (in the page address at first, then through setAppTheme). The guest page
// follows the device until the guest picks one.
(() => {
  const device = matchMedia('(prefers-color-scheme: dark)');
  const valid = (t) => (t === 'light' || t === 'dark' ? t : null);
  const saved = () => { try { return valid(localStorage.getItem('theme')); } catch { return null; } };
  let fromApp = valid(new URLSearchParams(location.search).get('theme'));
  let picked = null;
  const show = () => {
    document.documentElement.dataset.theme = fromApp || picked || saved() || (device.matches ? 'dark' : 'light');
    window.dispatchEvent(new Event('themechange'));
  };
  window.setAppTheme = (theme) => { fromApp = valid(theme) || fromApp; show(); };
  window.setGuestTheme = (theme) => { picked = valid(theme); try { localStorage.setItem('theme', theme); } catch { /* private mode */ } show(); };
  window.isDark = () => document.documentElement.dataset.theme === 'dark';
  device.addEventListener('change', show);
  show();
})();
