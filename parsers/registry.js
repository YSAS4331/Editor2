import { debug } from '../debug.js';

/**
 * ParserRegistry — resolves language IDs and aliases to Parser classes.
 */
export class ParserRegistry {
  #languages = new Map();
  #classes = new Set();

  get languages() { return this.#languages; }

  register(ParserClass, aliasesOverride = null) {
    if (typeof ParserClass !== 'function' ||
        typeof ParserClass.parse !== 'function') {
      throw new TypeError('A Parser class must implement static parse()');
    }

    const aliases = aliasesOverride ?? (Array.isArray(ParserClass.langMap) && ParserClass.langMap.length
      ? ParserClass.langMap
      : ParserClass.langs);
    if (!Array.isArray(aliases) || aliases.length === 0) {
      throw new TypeError('A Parser class must declare static langMap');
    }

    const ids = aliases.map(alias => String(alias).trim().toLowerCase()).filter(Boolean);
    for (const id of ids) {
      const existing = this.#languages.get(id);
      if (existing && existing !== ParserClass) {
        throw new Error(`Language alias "${id}" is already registered`);
      }
    }
    for (const id of ids) this.#languages.set(id, ParserClass);
    this.#classes.add(ParserClass);
    debug.log('ParserRegistry', 'registered', { name: ParserClass.name, aliases: ids });
    return ParserClass;
  }

  get(language) {
    return this.#languages.get(String(language ?? '').trim().toLowerCase()) ?? null;
  }

  has(language) { return this.get(language) !== null; }

  unregister(ParserClass) {
    if (!this.#classes.has(ParserClass)) return false;
    for (const [id, value] of this.#languages) {
      if (value === ParserClass) this.#languages.delete(id);
    }
    this.#classes.delete(ParserClass);
    return true;
  }

  clear() {
    this.#languages.clear();
    this.#classes.clear();
  }

  list() { return [...this.#classes]; }
}

export const parserRegistry = new ParserRegistry();
export default ParserRegistry;
