import light from './builtin/light.js';
import dark from './builtin/dark.js';
import dracula from './builtin/dracula.js';
import nord from './builtin/nord.js';

const themes = new Map([
  ['light', light],
  ['dark', dark],
  ['dracula', dracula],
  ['nord', nord]
]);

function normalizeTheme(theme) {
  if (!theme || typeof theme !== 'object' || Array.isArray(theme)) {
    throw new TypeError('A theme must be a color-variable object');
  }
  const entries = Object.entries(theme);
  if (!entries.length || entries.some(([key, value]) =>
    !/^--one-[a-z0-9-]+$/.test(key) || typeof value !== 'string' || !value.trim()
  )) {
    throw new TypeError('Theme colors must be non-empty strings keyed by --one-* CSS variables');
  }
  return Object.freeze({ ...light, ...Object.fromEntries(entries) });
}

export class ThemeRegistry {
  static register(id, theme, { overwrite = false } = {}) {
    const name = String(id ?? '').trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9._-]*$/.test(name)) throw new TypeError('Invalid theme id');
    if (themes.has(name) && !overwrite) throw new Error(`Theme "${name}" is already registered`);
    themes.set(name, normalizeTheme(theme));
    return name;
  }

  static unregister(id) {
    const name = String(id ?? '').trim().toLowerCase();
    if (['light', 'dark'].includes(name)) throw new Error(`Built-in theme "${name}" cannot be removed`);
    return themes.delete(name);
  }

  static get(id) {
    return themes.get(String(id ?? '').trim().toLowerCase()) ?? null;
  }

  static list() {
    return Object.freeze([...themes.keys()]);
  }
}

export const themeRegistry = ThemeRegistry;
export default themeRegistry;
