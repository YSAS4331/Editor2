/**
 * VariableManager — language-agnostic symbol and reference storage.
 *
 * The manager stores symbols, resolved references, and unresolved references.
 * It does not interpret declaration kinds, mutability, visibility, or perform
 * name resolution. Those decisions belong to language-specific analyzers.
 *
 * Offsets are non-negative UTF-16 code-unit offsets.
 */

let nextManagerInstanceId = 1;

export class VariableManager {
  #instanceId = nextManagerInstanceId++;
  #symbols = new Map();
  #symbolsByScope = new Map();
  #references = new Map();
  #unresolvedReferences = new Map();
  #nextSymbolId = 1;
  #nextReferenceId = 1;
  #nextUnresolvedId = 1;

  get size() { return this.#symbols.size; }
  get referenceCount() { return this.#references.size; }
  get unresolvedReferenceCount() { return this.#unresolvedReferences.size; }

  /**
   * Registers a declared symbol.
   *
   * declaration is the binding identifier range. initialization, when present,
   * is the initializer expression range; it is deliberately not a reference.
   */
  registerSymbol({
    name,
    scopeId = null,
    declaration = null,
    initialization = null,
    metadata = null
  } = {}) {
    this.#assertName(name, 'Symbol name');
    this.#assertScopeId(scopeId);

    const normalizedDeclaration = this.#normalizeOptionalRange(declaration, 'Declaration');
    const normalizedInitialization = this.#normalizeOptionalRange(initialization, 'Initialization');
    if (normalizedDeclaration && normalizedInitialization &&
        normalizedDeclaration.start < normalizedInitialization.end &&
        normalizedInitialization.start < normalizedDeclaration.end) {
      throw new RangeError('Declaration and initialization ranges must not overlap');
    }

    const id = `symbol:${this.#instanceId}:${this.#nextSymbolId++}`;
    const symbol = {
      id,
      name,
      scopeId,
      declaration: normalizedDeclaration,
      initialization: normalizedInitialization,
      references: [],
      writes: [],
      metadata: this.#cloneMetadata(metadata)
    };

    this.#symbols.set(id, symbol);

    let scopeSymbols = this.#symbolsByScope.get(scopeId);
    if (!scopeSymbols) {
      scopeSymbols = new Map();
      this.#symbolsByScope.set(scopeId, scopeSymbols);
    }
    scopeSymbols.set(id, symbol);

    return this.#snapshotSymbol(symbol);
  }

  getSymbol(id) {
    const symbol = this.#symbols.get(id);
    return symbol ? this.#snapshotSymbol(symbol) : null;
  }

  getSymbols() {
    return [...this.#symbols.values()].map(symbol => this.#snapshotSymbol(symbol));
  }

  /** Returns symbols whose scopeId exactly matches the supplied ID. */
  getSymbolsInScope(scopeId) {
    this.#assertScopeId(scopeId);
    const scopeSymbols = this.#symbolsByScope.get(scopeId);
    if (!scopeSymbols) return [];
    return [...scopeSymbols.values()].map(symbol => this.#snapshotSymbol(symbol));
  }

  /** Returns resolved references for one symbol in registration order. */
  getReferences(symbolId) {
    const symbol = this.#symbols.get(symbolId);
    return symbol ? [...symbol.references] : [];
  }

  /**
   * Adds a resolved reference.
   * access: 'read' | 'write' | 'readwrite'. writes is the subset containing
   * both write and readwrite references. scopeId is the reference's source scope.
   */
  addReference(symbolId, {
    start,
    end,
    access = 'read',
    scopeId = null,
    metadata = null
  } = {}) {
    const symbol = this.#symbols.get(symbolId);
    if (!symbol) throw new TypeError('Symbol does not belong to this manager');
    this.#assertAccess(access);
    this.#assertScopeId(scopeId);
    const range = this.#normalizeRange({ start, end }, 'Reference');

    const reference = Object.freeze({
      id: `reference:${this.#instanceId}:${this.#nextReferenceId++}`,
      symbolId,
      start: range.start,
      end: range.end,
      access,
      scopeId,
      metadata: this.#cloneMetadata(metadata)
    });

    this.#references.set(reference.id, reference);
    symbol.references.push(reference);
    if (access === 'write' || access === 'readwrite') symbol.writes.push(reference);
    return reference;
  }

  getReference(id) {
    return this.#references.get(id) ?? null;
  }

  removeReference(id) {
    const reference = this.#references.get(id);
    if (!reference) return false;

    this.#references.delete(id);
    const symbol = this.#symbols.get(reference.symbolId);
    if (symbol) {
      this.#removeById(symbol.references, id);
      if (reference.access === 'write' || reference.access === 'readwrite') {
        this.#removeById(symbol.writes, id);
      }
    }
    return true;
  }

  /** Adds an identifier occurrence that the analyzer has not resolved yet. */
  addUnresolvedReference({
    name,
    start,
    end,
    access = 'read',
    scopeId = null,
    metadata = null
  } = {}) {
    this.#assertName(name, 'Unresolved reference name');
    this.#assertAccess(access);
    this.#assertScopeId(scopeId);
    const range = this.#normalizeRange({ start, end }, 'Unresolved reference');

    const reference = Object.freeze({
      id: `unresolved:${this.#instanceId}:${this.#nextUnresolvedId++}`,
      name,
      start: range.start,
      end: range.end,
      access,
      scopeId,
      metadata: this.#cloneMetadata(metadata)
    });

    this.#unresolvedReferences.set(reference.id, reference);
    return reference;
  }

  getUnresolvedReference(id) {
    return this.#unresolvedReferences.get(id) ?? null;
  }

  getUnresolvedReferences() {
    return [...this.#unresolvedReferences.values()];
  }

  /**
   * Resolves an unresolved occurrence to a symbol while preserving all
   * occurrence data (range, access, source scope, and metadata).
   * Returns the new resolved reference, or null for an invalid ID.
   */
  resolveReference(unresolvedId, symbolId) {
    const unresolved = this.#unresolvedReferences.get(unresolvedId);
    if (!unresolved || !this.#symbols.has(symbolId)) return null;

    const reference = this.addReference(symbolId, {
      start: unresolved.start,
      end: unresolved.end,
      access: unresolved.access,
      scopeId: unresolved.scopeId,
      metadata: unresolved.metadata
    });
    this.#unresolvedReferences.delete(unresolvedId);
    return reference;
  }

  removeUnresolvedReference(id) {
    return this.#unresolvedReferences.delete(id);
  }

  /**
   * Removes a symbol and its resolved references.
   * Unresolved references remain untouched: resolution policy belongs to the analyzer.
   */
  removeSymbol(id) {
    const symbol = this.#symbols.get(id);
    if (!symbol) return false;

    for (const reference of symbol.references) this.#references.delete(reference.id);
    this.#symbols.delete(id);

    const scopeSymbols = this.#symbolsByScope.get(symbol.scopeId);
    scopeSymbols?.delete(id);
    if (scopeSymbols?.size === 0) this.#symbolsByScope.delete(symbol.scopeId);

    return true;
  }

  /** Removes all data. Generated IDs are not reused during this instance's lifetime. */
  clear() {
    this.#symbols.clear();
    this.#symbolsByScope.clear();
    this.#references.clear();
    this.#unresolvedReferences.clear();
  }

  #assertName(value, label) {
    if (typeof value !== 'string' || !value.trim() || value !== value.trim()) {
      throw new TypeError(`${label} must be a non-empty, trimmed string`);
    }
  }

  #assertAccess(access) {
    if (!['read', 'write', 'readwrite'].includes(access)) {
      throw new TypeError("Reference access must be 'read', 'write', or 'readwrite'");
    }
  }

  #assertScopeId(scopeId) {
    if (scopeId == null) return;
    if (typeof scopeId === 'string') {
      if (!scopeId.trim()) throw new TypeError('scopeId must not be an empty string');
      return;
    }
    if (typeof scopeId === 'number' && Number.isSafeInteger(scopeId) && scopeId >= 0) return;
    throw new TypeError('scopeId must be a non-empty string, non-negative safe integer, or null');
  }

  #normalizeOptionalRange(range, label) {
    if (range == null) return null;
    return this.#normalizeRange(range, label);
  }

  #normalizeRange(range, label) {
    if (!range || typeof range !== 'object' || Array.isArray(range)) {
      throw new TypeError(`${label} range must be an object`);
    }
    const { start, end } = range;
    if (!Number.isSafeInteger(start) || start < 0) {
      throw new RangeError(`${label} start must be a non-negative integer offset`);
    }
    if (!Number.isSafeInteger(end) || end <= start) {
      throw new RangeError(`${label} end must be an integer greater than start`);
    }
    return Object.freeze({ start, end });
  }

  #cloneMetadata(metadata) {
    if (metadata == null) return null;
    if (typeof metadata !== 'object' || Array.isArray(metadata)) {
      throw new TypeError('Metadata must be a plain object or null');
    }
    return this.#cloneMetadataValue(metadata, new WeakSet());
  }

  #cloneMetadataValue(value, active) {
    if (value === null || ['string', 'number', 'boolean', 'undefined'].includes(typeof value)) {
      if (typeof value === 'number' && !Number.isFinite(value)) {
        throw new TypeError('Metadata numbers must be finite');
      }
      return value;
    }
    if (typeof value !== 'object') {
      throw new TypeError('Metadata must contain only plain data values');
    }
    if (active.has(value)) throw new TypeError('Metadata must not contain circular references');

    const isArray = Array.isArray(value);
    const prototype = Object.getPrototypeOf(value);
    if (!isArray && prototype !== Object.prototype && prototype !== null) {
      throw new TypeError('Metadata must contain only plain objects and arrays');
    }

    const clone = isArray ? [] : Object.create(prototype);
    active.add(value);
    for (const key of Reflect.ownKeys(value)) {
      if (typeof key !== 'string') throw new TypeError('Metadata symbol keys are not supported');
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor.enumerable) continue;
      if (!('value' in descriptor)) throw new TypeError('Metadata accessors are not supported');
      Object.defineProperty(clone, key, {
        value: this.#cloneMetadataValue(descriptor.value, active),
        enumerable: true,
        configurable: false,
        writable: false
      });
    }
    active.delete(value);
    return Object.freeze(clone);
  }

  #snapshotSymbol(symbol) {
    return Object.freeze({
      id: symbol.id,
      name: symbol.name,
      scopeId: symbol.scopeId,
      declaration: symbol.declaration,
      initialization: symbol.initialization,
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
