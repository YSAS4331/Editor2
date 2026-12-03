import { debug } from '../debug.js';

/**
 * LexerRegistry — resolves language IDs and aliases to Lexer classes.
 */
export class LexerRegistry {
  #languages = new Map();
  #classes = new Set();

  get languages() { return this.#languages; }

  register(LexerClass, aliasesOverride = null) {
    if (typeof LexerClass !== 'function' ||
        typeof LexerClass.tokenize !== 'function') {
      throw new TypeError('A Lexer class must implement static tokenize()');
    }

    const aliases = aliasesOverride ?? (Array.isArray(LexerClass.langMap) && LexerClass.langMap.length
      ? LexerClass.langMap
      : LexerClass.langs);
    if (!Array.isArray(aliases) || aliases.length === 0) {
      throw new TypeError('A Lexer class must declare static langMap');
    }

    for (const alias of aliases) {
      const id = String(alias).trim().toLowerCase();
      if (!id) continue;
      const existing = this.#languages.get(id);
      if (existing && existing !== LexerClass) {
        throw new Error(`Language alias "${id}" is already registered`);
      }
      this.#languages.set(id, LexerClass);
    }

    this.#classes.add(LexerClass);
    debug.log('LexerRegistry', 'registered', { name: LexerClass.name, aliases });
    return LexerClass;
  }

  get(language) {
    return this.#languages.get(String(language ?? '').trim().toLowerCase()) ?? null;
  }

  has(language) {
    return this.get(language) !== null;
  }

  unregister(LexerClass) {
    if (!this.#classes.has(LexerClass)) return false;
    for (const [id, registered] of this.#languages) {
      if (registered === LexerClass) this.#languages.delete(id);
    }
    this.#classes.delete(LexerClass);
    return true;
  }

  clear() {
    this.#languages.clear();
    this.#classes.clear();
  }

  list() {
    return [...this.#classes];
  }
}

export const lexerRegistry = new LexerRegistry();
export default LexerRegistry;
