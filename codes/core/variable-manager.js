/**
 * VariableManager — language-agnostic symbol and reference storage.
 *
 * The manager stores symbols, resolved references, and unresolved references.
 * It does not interpret declaration kinds, mutability, visibility, or perform
 * name resolution. Those decisions belong to language-specific analyzers.
 */
export class VariableManager {
  #symbols = new Map();
  #references = new Map();
  #unresolvedReferences = new Map();
  #nextSymbolId = 1;
  #nextReferenceId = 1;
  #nextUnresolvedId = 1;

  /** Number of registered symbols. */
  get size() {
    return this.#symbols.size;
  }

  /** Number of resolved references across all symbols. */
  get referenceCount() {
    return this.#references.size;
  }

  /** Number of unresolved references. */
  get unresolvedReferenceCount() {
    return this.#unresolvedReferences.size;
  }

  /**
   * Registers a declared symbol.
   *
   * @param {object} data
   * @param {string} data.name
   * @param {number|string|null} [data.scopeId=null]
   * @param {{start:number,end:number}|null} [data.declaration=null]
   * @param {object|null} [data.metadata=null] Opaque language-owned metadata.
   * @returns {Readonly<object>} Registered symbol snapshot.
   */
  registerSymbol({
    name,
    scopeId = null,
    declaration = null,
    metadata = null
  } = {}) {
    if (typeof name !== 'string' || !name.trim()) {
      throw new TypeError('Symbol name must be a non-empty string');
    }
    if (scopeId != null && !['string', 'number'].includes(typeof scopeId)) {
      throw new TypeError('scopeId must be a string, number, or null');
    }

    const normalizedDeclaration = declaration == null
      ? null
      : this.#normalizeRange(declaration, 'Declaration');

    const id = this.#nextSymbolId++;
    const symbol = {
      id,
      name,
      scopeId,
      declaration: normalizedDeclaration,
      references: [],
      writes: [],
      metadata: this.#freezeMetadata(metadata)
    };

    this.#symbols.set(id, symbol);
    return this.#snapshotSymbol(symbol);
  }

  /** Returns a symbol snapshot by ID, or null. */
  getSymbol(id) {
    const symbol = this.#symbols.get(id);
    return symbol ? this.#snapshotSymbol(symbol) : null;
  }

  /** Returns all registered symbol snapshots in registration order. */
  getSymbols() {
    return [...this.#symbols.values()].map(symbol => this.#snapshotSymbol(symbol));
  }

  /** Returns symbols whose scopeId exactly matches the supplied ID. */
  getSymbolsInScope(scopeId) {
    return [...this.#symbols.values()]
      .filter(symbol => symbol.scopeId === scopeId)
      .map(symbol => this.#snapshotSymbol(symbol));
  }

  /**
   * Adds a resolved reference to a symbol.
   *
   * access is either 'read' or 'write'. Every reference is stored in
   * references; write references are also stored in writes.
   *
   * @param {number|string} symbolId
   * @param {{start:number,end:number,access?:'read'|'write'}} data
   * @returns {Readonly<object>} Reference snapshot.
   */
  addReference(symbolId, { start, end, access = 'read' } = {}) {
    const symbol = this.#symbols.get(symbolId);
    if (!symbol) throw new TypeError('Symbol does not belong to this manager');
    if (access !== 'read' && access !== 'write') {
      throw new TypeError("Reference access must be 'read' or 'write'");
    }

    const range = this.#normalizeRange({ start, end }, 'Reference');
    const reference = Object.freeze({
      id: this.#nextReferenceId++,
      symbolId,
      start: range.start,
      end: range.end,
      access
    });

    this.#references.set(reference.id, reference);
    symbol.references.push(reference);
    if (access === 'write') symbol.writes.push(reference);
    return reference;
  }

  /** Returns a resolved reference by ID, or null. */
  getReference(id) {
    return this.#references.get(id) ?? null;
  }

  /** Removes a resolved reference by ID. */
  removeReference(id) {
    const reference = this.#references.get(id);
    if (!reference) return false;

    this.#references.delete(id);
    const symbol = this.#symbols.get(reference.symbolId);
    if (symbol) {
      this.#removeById(symbol.references, id);
      if (reference.access === 'write') this.#removeById(symbol.writes, id);
    }
    return true;
  }

  /**
   * Adds an identifier occurrence that the language analyzer could not
   * associate with a declared symbol.
   *
   * @param {{name:string,start:number,end:number,access?:'read'|'write',scopeId?:number|string|null,metadata?:object|null}} data
   * @returns {Readonly<object>} Unresolved reference snapshot.
   */
  addUnresolvedReference({
    name,
    start,
    end,
    access = 'read',
    scopeId = null,
    metadata = null
  } = {}) {
    if (typeof name !== 'string' || !name.trim()) {
      throw new TypeError('Unresolved reference name must be a non-empty string');
    }
    if (access !== 'read' && access !== 'write') {
      throw new TypeError("Reference access must be 'read' or 'write'");
    }
    if (scopeId != null && !['string', 'number'].includes(typeof scopeId)) {
      throw new TypeError('scopeId must be a string, number, or null');
    }

    const range = this.#normalizeRange({ start, end }, 'Unresolved reference');
    const reference = Object.freeze({
      id: this.#nextUnresolvedId++,
      name,
      start: range.start,
      end: range.end,
      access,
      scopeId,
      metadata: this.#freezeMetadata(metadata)
    });

    this.#unresolvedReferences.set(reference.id, reference);
    return reference;
  }

  /** Returns an unresolved reference by ID, or null. */
  getUnresolvedReference(id) {
    return this.#unresolvedReferences.get(id) ?? null;
  }

  /** Returns unresolved reference snapshots in registration order. */
  getUnresolvedReferences() {
    return [...this.#unresolvedReferences.values()];
  }

  /**
   * Moves an unresolved reference into a symbol's resolved references.
   * Returns the new resolved reference, or null if either ID is invalid.
   */
  resolveReference(unresolvedId, symbolId) {
    const unresolved = this.#unresolvedReferences.get(unresolvedId);
    if (!unresolved || !this.#symbols.has(symbolId)) return null;

    const reference = this.addReference(symbolId, {
      start: unresolved.start,
      end: unresolved.end,
      access: unresolved.access
    });
    this.#unresolvedReferences.delete(unresolvedId);
    return reference;
  }

  /** Removes an unresolved reference by ID. */
  removeUnresolvedReference(id) {
    return this.#unresolvedReferences.delete(id);
  }

  /**
   * Removes a symbol and all resolved references attached to it.
   * Unresolved references are kept; deciding whether they resolve to another
   * symbol is the language analyzer's responsibility.
   */
  removeSymbol(id) {
    const symbol = this.#symbols.get(id);
    if (!symbol) return false;

    for (const reference of symbol.references) {
      this.#references.delete(reference.id);
    }
    this.#symbols.delete(id);
    return true;
  }

  /** Removes all symbols and references, and resets generated IDs. */
  clear() {
    this.#symbols.clear();
    this.#references.clear();
    this.#unresolvedReferences.clear();
    this.#nextSymbolId = 1;
    this.#nextReferenceId = 1;
    this.#nextUnresolvedId = 1;
  }

  #normalizeRange(range, label) {
    const { start, end } = range ?? {};
    if (!Number.isFinite(start) || start < 0) {
      throw new RangeError(`${label} start must be a non-negative finite number`);
    }
    if (!Number.isFinite(end) || end < start) {
      throw new RangeError(`${label} end must be a finite number not before start`);
    }
    return Object.freeze({ start, end });
  }

  #freezeMetadata(metadata) {
    return metadata == null ? null : Object.freeze({ ...metadata });
  }

  #snapshotSymbol(symbol) {
    return Object.freeze({
      id: symbol.id,
      name: symbol.name,
      scopeId: symbol.scopeId,
      declaration: symbol.declaration,
      references: Object.freeze([...symbol.references]),
      writes: Object.freeze([...symbol.writes]),
      metadata: symbol.metadata
    });
  }

  #removeById(items, id) {
    const index = items.findIndex(item => item.id === id);
    if (index !== -1) items.splice(index, 1);
  }
}

export default VariableManager;
