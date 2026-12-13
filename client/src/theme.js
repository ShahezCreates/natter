// Light, dark, or follow the phone ("auto"). Saved on this device.
const KEY = 'pingd.theme';
export const THEMES = [['auto', 'Auto'], ['light', 'Light'], ['dark', 'Dark']];
export const getTheme = () => localStorage.getItem(KEY) || 'auto';
export function applyTheme(theme = getTheme()) {
  const root = document.documentElement;
  if (theme === 'auto') delete root.dataset.theme; else root.dataset.theme = theme;
}
export function setTheme(theme) {
  localStorage.setItem(KEY, theme);
  applyTheme(theme);
}
