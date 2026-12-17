/**
 * Stores host-provided, language-specific analysis contexts for completion.
 *
 * Editor2 does not interpret project structure or merge language data here.
 * Each language completion provider receives the registered payloads and
 * decides how (or whether) to consume its own language section.
 */
export class CompletionContextRegistry {
  #contexts = new Map();
  #onChange;

  constructor(onChange = null) {
    this.#onChange = typeof onChange === 'function' ? onChange : null;
  }

  addContext(id, context) {
    const key = String(id ?? '').trim();
    if (!key) throw new TypeError('Completion context id is required');
    if (!context || typeof context !== 'object' || Array.isArray(context)) {
      throw new TypeError('Completion context must be an object keyed by language id');
    }

    const languages = {};
    for (const [language, data] of Object.entries(context)) {
      const languageId = String(language).trim().toLowerCase();
      if (!languageId) throw new TypeError('Completion context language id is required');
      if (!data || typeof data !== 'object' || Array.isArray(data)) {
        throw new TypeError(`Completion context for "${languageId}" must be an object`);
      }
      languages[languageId] = Object.freeze({ ...data });
    }

    const entry = Object.freeze({
      id: key,
      languages: Object.freeze(languages)
    });
    this.#contexts.set(key, entry);
    this.#onChange?.();
    return entry;
  }

  removeContext(id) {
    const removed = this.#contexts.delete(String(id ?? '').trim());
    if (removed) this.#onChange?.();
    return removed;
  }

  getContext(id) {
    return this.#contexts.get(String(id ?? '').trim()) ?? null;
  }

  getContexts(language = null) {
    const entries = [...this.#contexts.values()];
    if (language == null) return Object.freeze(entries);
    const languageId = String(language).trim().toLowerCase();
    return Object.freeze(entries.filter(entry => entry.languages[languageId]));
  }

  clear() {
    if (!this.#contexts.size) return false;
    this.#contexts.clear();
    this.#onChange?.();
    return true;
  }

  get size() { return this.#contexts.size; }
}

export default CompletionContextRegistry;
