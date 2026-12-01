/**
 * ScopeEngine — language-agnostic hierarchical scope storage.
 *
 * The engine stores scope boundaries and relationships only. It does not
 * interpret scope kinds, declarations, visibility rules, or name resolution.
 *
 * Offsets are non-negative UTF-16 code-unit offsets. A known range is inclusive
 * at both ends for getScopeAt() by default; callers can request half-open lookup.
 */

let nextEngineInstanceId = 1;

export class ScopeEngine {
  #instanceId = nextEngineInstanceId++;
  #scopes = new Map();
  #children = new Map();
  #depths = new Map();
  #roots = [];
  #nextId = 1;

  /**
   * Registers a scope.
   *
   * @param {object} options
   * @param {string} [options.type='scope'] Language-defined scope kind.
   * @param {object|string|null} [options.parent=null] Parent scope or ID.
   * @param {object|null} [options.node=null] Optional AST/source node reference.
   * @param {{start:number,end:number}|null} [options.range=null] Absolute offset range.
   * @param {object|null} [options.metadata=null] Plain-data language metadata.
   * @returns {Readonly<object>}
   */
  createScope({
    type = 'scope',
    parent = null,
    node = null,
    range = null,
    metadata = null
  } = {}) {
    if (typeof type !== 'string' || !type.trim() || type !== type.trim()) {
      throw new TypeError('Scope type must be a non-empty, trimmed string');
    }
    if (node != null && (typeof node !== 'object' || Array.isArray(node))) {
      throw new TypeError('Scope node must be an object or null');
    }

    if (parent != null) {
      parent = this.#getScope(parent);
      if (!parent) throw new TypeError('Parent scope does not belong to this engine');
    }

    const sourceRange = range !== null
      ? range
      : node && ('start' in node || 'end' in node) ? node : null;
    const normalizedRange = this.#normalizeOptionalRange(sourceRange, 'Scope');
    const { start, end } = normalizedRange ?? { start: null, end: null };

    // Parentage is semantic, not necessarily textual containment. For example,
    // parameter and function-body environments can be parent/child while their
    // source ranges are adjacent or disjoint. Do not infer hierarchy from ranges.

    const id = `scope:${this.#instanceId}:${this.#nextId++}`;
    const children = this.#children;
    const scope = Object.freeze({
      id,
      type,
      parent,
      node,
      start,
      end,
      metadata: this.#cloneMetadata(metadata),
      get children() {
        return Object.freeze([...(children.get(id) ?? [])]);
      }
    });

    this.#scopes.set(id, scope);
    this.#children.set(id, []);
    this.#depths.set(id, parent ? this.#depths.get(parent.id) + 1 : 0);
    if (parent) this.#children.get(parent.id).push(scope);
    else this.#roots.push(scope);

    return scope;
  }

  /** Returns a scope by object reference or ID. */
  getScope(scopeOrId) {
    return this.#getScope(scopeOrId) ?? null;
  }

  /** Returns all registered scopes in creation order. */
  get scopes() {
    return [...this.#scopes.values()];
  }

  /** Returns all root scopes. */
  get roots() {
    return [...this.#roots];
  }

  /** Returns the direct children of a scope. */
  getChildren(scopeOrId) {
    const scope = this.#getScope(scopeOrId);
    return scope ? [...(this.#children.get(scope.id) ?? [])] : [];
  }

  /** Returns ancestors, nearest parent first. */
  getAncestors(scopeOrId) {
    const scope = this.#getScope(scopeOrId);
    if (!scope) return [];

    const ancestors = [];
    for (let current = scope.parent; current; current = current.parent) {
      ancestors.push(current);
    }
    return ancestors;
  }

  /** Returns descendants in depth-first, creation order. */
  getDescendants(scopeOrId) {
    const scope = this.#getScope(scopeOrId);
    if (!scope) return [];

    const result = [];
    const stack = [...(this.#children.get(scope.id) ?? [])].reverse();
    while (stack.length) {
      const current = stack.pop();
      result.push(current);
      const children = this.#children.get(current.id) ?? [];
      for (let index = children.length - 1; index >= 0; index--) {
        stack.push(children[index]);
      }
    }
    return result;
  }

  /** True when candidate is scope itself or one of its descendants. */
  contains(scopeOrId, candidateOrId) {
    const scope = this.#getScope(scopeOrId);
    let candidate = this.#getScope(candidateOrId);
    if (!scope || !candidate) return false;

    while (candidate) {
      if (candidate === scope) return true;
      candidate = candidate.parent;
    }
    return false;
  }

  /**
   * Finds the narrowest scope containing an offset. If scopes meet at this
   * offset, end-only candidates are excluded when any scope starts here.
   * Remaining ties use greater depth, then creation order (earliest wins).
   *
   * @param {number} position UTF-16 code-unit offset.
   * @param {{includeEnd?:boolean}} [options]
   * @returns {Readonly<object>|null}
   */
  getScopeAt(position, { includeEnd = true } = {}) {
    this.#assertOffset(position, 'Position');
    if (typeof includeEnd !== 'boolean') {
      throw new TypeError('includeEnd must be a boolean');
    }

    const candidates = [];
    let hasStartingScope = false;

    for (const scope of this.#scopes.values()) {
      if (scope.start == null) continue;
      const containsPosition = position >= scope.start &&
        (includeEnd ? position <= scope.end : position < scope.end);
      if (!containsPosition) continue;

      const startsHere = position === scope.start;
      if (startsHere) hasStartingScope = true;
      candidates.push({
        scope,
        width: scope.end - scope.start,
        depth: this.#depths.get(scope.id) ?? 0,
        startsHere,
        endsHere: position === scope.end
      });
    }

    let match = null;
    let matchWidth = Infinity;
    let matchDepth = -1;

    for (const candidate of candidates) {
      // A scope beginning at this shared boundary takes precedence over a
      // scope that only ends here. Interior candidates still compete by width.
      if (hasStartingScope && candidate.endsHere && !candidate.startsHere) continue;

      if (candidate.width < matchWidth ||
          (candidate.width === matchWidth && candidate.depth > matchDepth)) {
        match = candidate.scope;
        matchWidth = candidate.width;
        matchDepth = candidate.depth;
      }
    }
    return match;
  }

  /** Removes a scope and all descendants. Stale scope objects/IDs become invalid. */
  removeScope(scopeOrId) {
    const scope = this.#getScope(scopeOrId);
    if (!scope) return false;

    const descendants = this.getDescendants(scope);
    for (let index = descendants.length - 1; index >= 0; index--) {
      const item = descendants[index];
      this.#scopes.delete(item.id);
      this.#children.delete(item.id);
      this.#depths.delete(item.id);
    }
    this.#scopes.delete(scope.id);
    this.#children.delete(scope.id);
    this.#depths.delete(scope.id);

    if (scope.parent) {
      const siblings = this.#children.get(scope.parent.id);
      const index = siblings?.indexOf(scope) ?? -1;
      if (index !== -1) siblings.splice(index, 1);
    } else {
      const index = this.#roots.indexOf(scope);
      if (index !== -1) this.#roots.splice(index, 1);
    }
    return true;
  }

  /** Removes every scope. IDs are deliberately not reused during this instance's lifetime. */
  clear() {
    this.#scopes.clear();
    this.#children.clear();
    this.#depths.clear();
    this.#roots = [];
  }

  /** Returns a detached, serializable tree; AST node references are intentionally omitted. */
  toJSON() {
    const result = this.#roots.map(scope => this.#createJSONNode(scope));
    const stack = [];
    for (let index = result.length - 1; index >= 0; index--) {
      stack.push({ scope: this.#roots[index], output: result[index] });
    }

    while (stack.length) {
      const { scope, output } = stack.pop();
      const children = this.#children.get(scope.id) ?? [];
      output.children = children.map(child => this.#createJSONNode(child));
      for (let index = children.length - 1; index >= 0; index--) {
        stack.push({ scope: children[index], output: output.children[index] });
      }
    }
    return result;
  }

  #createJSONNode(scope) {
    return {
      id: scope.id,
      type: scope.type,
      parentId: scope.parent?.id ?? null,
      start: scope.start,
      end: scope.end,
      metadata: scope.metadata,
      children: []
    };
  }

  #normalizeOptionalRange(range, label) {
    if (range == null) return null;
    if (typeof range !== 'object' || Array.isArray(range)) {
      throw new TypeError(`${label} range must be an object or null`);
    }
    const { start, end } = range;
    this.#assertOffset(start, `${label} range start`);
    this.#assertOffset(end, `${label} range end`);
    if (end < start) throw new RangeError(`${label} range end must not be before start`);
    return Object.freeze({ start, end });
  }

  #assertOffset(value, label) {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new RangeError(`${label} must be a non-negative integer offset`);
    }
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

  #getScope(scopeOrId) {
    if (scopeOrId == null) return null;
    if (typeof scopeOrId === 'object') {
      return this.#scopes.get(scopeOrId.id) === scopeOrId ? scopeOrId : null;
    }
    return this.#scopes.get(scopeOrId) ?? null;
  }
}

export default ScopeEngine;
