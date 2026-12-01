/**
 * SymbolTable — hierarchical declaration storage.
 */
export class SymbolTable {
  #scopes = [];
  #nextId = 1;

  createScope(type = 'block', parent = null, node = null) {
    const scope = {
      id: this.#nextId++,
      type,
      parent,
      node,
      symbols: new Map(),
      children: []
    };
    if (parent) parent.children.push(scope);
    this.#scopes.push(scope);
    return scope;
  }

  declare(scope, name, kind, node, options = {}) {
    if (!scope || !name) return { symbol: null, duplicate: false };
    const existing = scope.symbols.get(name);
    if (existing) return { symbol: existing, duplicate: true };
    const symbol = {
      name,
      kind,
      scope,
      declaration: node,
      declarations: [node],
      references: [],
      writes: [],
      writeDetails: [],
      accesses: [],
      accessMap: new Map(),
      initialized: options.initialized ?? false,
      initializer: options.initializer ?? null,
      initialValue: options.initialValue ?? null,
      bindingPath: options.bindingPath ?? [],
      mutable: options.mutable ?? !['const','import','function-name'].includes(kind)
    };
    scope.symbols.set(name, symbol);
    return { symbol, duplicate: false };
  }

  resolve(scope, name) {
    for (let current = scope; current; current = current.parent) {
      const symbol = current.symbols.get(name);
      if (symbol) return symbol;
    }
    return null;
  }

  get scopes() { return [...this.#scopes]; }

  get symbols() {
    return this.#scopes.flatMap(scope => [...scope.symbols.values()]);
  }

  toJSON() {
    return this.#scopes.map(scope => ({
      id: scope.id,
      type: scope.type,
      parent: scope.parent?.id ?? null,
      symbols: [...scope.symbols.values()].map(symbol => ({
        name: symbol.name,
        kind: symbol.kind,
        declaration: symbol.declaration,
        references: [...symbol.references],
        writes: [...symbol.writes],
        writeDetails: [...symbol.writeDetails],
        accesses: symbol.accesses.map(access => ({ ...access })),
        initialValue: symbol.initialValue,
        bindingPath: symbol.bindingPath,
        mutable: symbol.mutable
      }))
    }));
  }
}

export default SymbolTable;
