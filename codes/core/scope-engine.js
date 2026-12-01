/**
 * ScopeEngine — language-agnostic hierarchical scope storage.
 *
 * The engine stores scope boundaries and relationships only. It does not
 * interpret scope kinds, declarations, visibility rules, or name resolution.
 */
export class ScopeEngine {
  #scopes = new Map();
  #children = new Map();
  #roots = [];
  #nextId = 1;

  /**
   * Registers a scope.
   *
   * @param {object} options
   * @param {string} [options.type='scope'] Language-defined scope kind.
   * @param {object|number|string|null} [options.parent=null] Parent scope or ID.
   * @param {object|null} [options.node=null] Optional source/AST node.
   * @param {{start:number,end:number}} [options.range] Explicit source range.
   * @param {object|null} [options.metadata=null] Opaque language-owned metadata.
   */
  createScope({
    type = 'scope',
    parent = null,
    node = null,
    range = null,
    metadata = null
  } = {}) {
    if (typeof type !== 'string' || !type.trim()) {
      throw new TypeError('Scope type must be a non-empty string');
    }

    if (parent != null) {
      parent = this.#getScope(parent);
      if (!parent) throw new TypeError('Parent scope does not belong to this engine');
    }

    const sourceRange = range ?? node;
    const start = sourceRange?.start ?? null;
    const end = sourceRange?.end ?? start;

    if (start != null && (!Number.isFinite(start) || start < 0)) {
      throw new RangeError('Scope range start must be a non-negative finite number');
    }
    if (end != null && (!Number.isFinite(end) || end < 0)) {
      throw new RangeError('Scope range end must be a non-negative finite number');
    }
    if (start != null && end != null && end < start) {
      throw new RangeError('Scope range end must not be before start');
    }

    const id = this.#nextId++;
    const scope = Object.freeze({
      id,
      type,
      parent,
      node,
      start,
      end,
      metadata: metadata == null
        ? null
        : Object.freeze({ ...metadata }),
      get children() {
        return Object.freeze([...(thisEngine.#children.get(id) ?? [])]);
      }
    });
    const thisEngine = this;

    this.#scopes.set(id, scope);
    this.#children.set(id, []);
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

  /** Returns descendants in depth-first order. */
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
   * Finds the narrowest/deepest scope containing a source offset.
   * Unbounded scopes are ignored. End offsets are inclusive by default so
   * cursor positions at the end of a document remain addressable.
   */
  getScopeAt(position, { includeEnd = true } = {}) {
    if (!Number.isFinite(position) || position < 0) {
      throw new RangeError('Position must be a non-negative finite number');
    }

    let match = null;
    let matchWidth = Infinity;
    let matchDepth = -1;

    for (const scope of this.#scopes.values()) {
      if (scope.start == null || scope.end == null) continue;
      const containsPosition = position >= scope.start &&
        (includeEnd ? position <= scope.end : position < scope.end);
      if (!containsPosition) continue;

      const width = scope.end - scope.start;
      let depth = 0;
      for (let current = scope.parent; current; current = current.parent) depth++;

      if (width < matchWidth || (width === matchWidth && depth > matchDepth)) {
        match = scope;
        matchWidth = width;
        matchDepth = depth;
      }
    }
    return match;
  }

  /** Removes a scope and all descendants. */
  removeScope(scopeOrId) {
    const scope = this.#getScope(scopeOrId);
    if (!scope) return false;

    const descendants = this.getDescendants(scope);
    for (const item of descendants.reverse()) {
      this.#scopes.delete(item.id);
      this.#children.delete(item.id);
    }
    this.#scopes.delete(scope.id);
    this.#children.delete(scope.id);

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

  /** Removes every scope and resets generated IDs. */
  clear() {
    this.#scopes.clear();
    this.#children.clear();
    this.#roots = [];
    this.#nextId = 1;
  }

  toJSON() {
    return this.#roots.map(scope => this.#serialize(scope));
  }

  #serialize(scope) {
    return {
      id: scope.id,
      type: scope.type,
      parentId: scope.parent?.id ?? null,
      start: scope.start,
      end: scope.end,
      metadata: scope.metadata,
      children: (this.#children.get(scope.id) ?? []).map(child => this.#serialize(child))
    };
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
