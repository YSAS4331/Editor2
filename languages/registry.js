import { debug } from '../debug.js';

/**
 * LanguageRegistry resolves language IDs and aliases to complete language
 * definitions. Lexer and Parser classes contain implementation only.
 */
export class LanguageRegistry {
  #languages = new Map();
  #definitions = new Set();

  get languages() { return this.#languages; }

  register(definition) {
    if (!definition || typeof definition !== 'object') {
      throw new TypeError('A language definition must be an object');
    }
    if (!definition.id || typeof definition.id !== 'string') {
      throw new TypeError('A language definition requires an id');
    }
    if (definition.lexer && typeof definition.lexer.tokenize !== 'function') {
      throw new TypeError(`Language "${definition.id}" has an invalid Lexer`);
    }
    if (definition.parser && typeof definition.parser.parse !== 'function') {
      throw new TypeError(`Language "${definition.id}" has an invalid Parser`);
    }

    const aliases = [...new Set([definition.id, ...(definition.aliases ?? [])]
      .map(value => String(value).trim().toLowerCase()).filter(Boolean))];
    for (const alias of aliases) {
      const existing = this.#languages.get(alias);
      if (existing && existing !== definition) {
        throw new Error(`Language alias "${alias}" is already registered`);
      }
    }
    for (const alias of aliases) this.#languages.set(alias, definition);
    this.#definitions.add(definition);
    debug.log('LanguageRegistry', 'registered', { id: definition.id, aliases });
    return definition;
  }

  get(id) {
    return this.#languages.get(String(id ?? '').trim().toLowerCase()) ?? null;
  }

  has(id) { return this.get(id) !== null; }

  unregister(definition) {
    if (!this.#definitions.has(definition)) return false;
    for (const [alias, registered] of this.#languages) {
      if (registered === definition) this.#languages.delete(alias);
    }
    this.#definitions.delete(definition);
    return true;
  }

  clear() {
    this.#languages.clear();
    this.#definitions.clear();
  }

  list() { return [...this.#definitions]; }
}

export const languageRegistry = new LanguageRegistry();
export default LanguageRegistry;
