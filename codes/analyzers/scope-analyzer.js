import { ScopeEngine } from '../core/scope-engine.js';
import { VariableManager } from '../core/variable-manager.js';

// Reuses member-index results for unchanged top-level AST nodes.
const memberIndexCache = new WeakMap();

// Semantic visit events are cached per top-level AST statement. Incremental
// parsing preserves unchanged statement identities, so only changed statements
// need to be traversed again; cached events are replayed into the fresh symbol table.
const scopeFragmentCache = new WeakMap();

// Stable environment tokens allow unchanged references to reuse their previous
// binding result without walking the scope-parent chain on every analysis.
const scopeEnvironmentCache = new WeakMap();
const referenceResolutionCache = new WeakMap();
const globalEnvironmentKey = Object.freeze({ type: 'global-environment' });

/**
 * Builds lexical scopes and resolves declarations/references from an ESTree-style AST.
 * This is a semantic analysis pass, separate from parsing.
 */
export class ScopeAnalyzer {
  /**
   * Returns the scopes that must be reconsidered after an edit in the previous
   * document. The result includes the narrowest containing scope, its nested
   * scopes, and every scope that depends on declarations resolved from it.
   */
  static getAffectedScopes(analysis, range = {}, options = {}) {
    const index = analysis?.scopeIndex;
    if (!Array.isArray(index) || !index.length) return [];
    const start = Number.isFinite(range.start) ? range.start : 0;
    const end = Number.isFinite(range.end) ? range.end : start;
    const containing = index
      .filter(scope => scope.start <= start && scope.end >= end)
      .sort((a, b) => (a.end - a.start) - (b.end - b.start));
    const target = containing[0] ?? index.find(scope => scope.type === 'global');
    if (!target) return [];

    // A normal expression edit only invalidates its containing scope and its
    // descendants. If a declaration changed, scopes that resolve names through
    // that declaration must also be reconsidered.
    const declarationChanged = options.declarationsChanged === true ||
      index.some(scope => scope.declarationRanges?.some(item =>
        start <= item.end && end >= item.start
      ));

    const byId = new Map(index.map(scope => [scope.id, scope]));
    const affected = new Set([target.id]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const scope of index) {
        if (affected.has(scope.id)) continue;
        const isDescendant = affected.has(scope.parentId);
        const dependsOnChangedDeclaration = declarationChanged &&
          scope.dependsOn.some(id => affected.has(id));
        if (isDescendant || dependsOnChangedDeclaration) {
          affected.add(scope.id);
          changed = true;
        }
      }
    }
    return [...affected].map(id => byId.get(id)).filter(Boolean);
  }

  static analyze(ast, source = '') {
    const scopeEngine = new ScopeEngine();
    const variableManager = new VariableManager();
    const symbolsByVariableId = new Map();
    const symbolIds = new WeakMap();
    const scopeNodes = new Map();
    const accessesBySymbolId = new Map();
    const getScopeNode = scope => getScopeNode(scope) ?? scopeNodes.get(scope.id) ?? null;
    const getScopeSymbols = scope => variableManager.getSymbolsInScope(scope.id).map(record => symbolsByVariableId.get(record.id)).filter(Boolean);
    const getSymbolRecord = symbol => variableManager.getSymbol(symbolIds.get(symbol));
    let createScope = (type = 'block', parent = null, node = null) => {
      const hasRange = Number.isSafeInteger(node?.start) && Number.isSafeInteger(node?.end);
      const scope = scopeEngine.createScope({ type, parent, node: hasRange ? node : null, range: hasRange ? { start: node.start, end: node.end } : null });
      if (!hasRange && node) scopeNodes.set(scope.id, node);
      return scope;
    };
    let registerDeclaration = (scope, name, kind, node, options = {}) => {
      if (!scope || !name) return { symbol: null, duplicate: false };
      const existing = variableManager.getSymbolsInScope(scope.id).find(symbol => symbol.name === name);
      if (existing) return { symbol: symbolsByVariableId.get(existing.id) ?? null, duplicate: true };
      const declaration = Number.isSafeInteger(node?.start) && Number.isSafeInteger(node?.end) && node.end > node.start ? { start: node.start, end: node.end } : null;
      const initializer = options.initializer ?? null;
      const initialization = Number.isSafeInteger(initializer?.start) && Number.isSafeInteger(initializer?.end) && initializer.end > initializer.start ? { start: initializer.start, end: initializer.end } : null;
      const registered = variableManager.registerSymbol({
        name, scopeId: scope.id, declaration, initialization,
        metadata: { kind, initialized: options.initialized ?? false, mutable: options.mutable ?? !['const', 'import', 'function-name'].includes(kind), initialValue: options.initialValue ?? null, bindingPath: options.bindingPath ?? [] }
      });
      const symbol = { scope, declaration: node, initializer };
      symbolsByVariableId.set(registered.id, symbol);
      symbolIds.set(symbol, registered.id);
      accessesBySymbolId.set(registered.id, new Map());
      return { symbol, duplicate: false };
    };
    const resolveSymbol = (scope, name) => {
      for (let current = scope; current; current = current.parent) {
        const match = variableManager.getSymbolsInScope(current.id).find(symbol => symbol.name === name);
        if (match) return symbolsByVariableId.get(match.id) ?? null;
      }
      return null;
    };
    const diagnostics = [];
    const references = [];
    let declare = (scope, name, kind, node, options) => {
      const result = registerDeclaration(scope, name, kind, node, options);
      if (result.duplicate) report(`「${name}」はこのスコープですでに宣言されています。`, node, 'duplicate-declaration');
      return result.symbol;
    };
    const root = createScope('global', null, ast);
    let activeFragment = null;
    const addReference = (node, scope, write = false, writeDetail = null) => {
      const item = { node, scope, write, writeDetail };
      references.push(item);
      activeFragment?.events.push({ type: 'reference', node, scopeId: activeFragment.scopeIds.get(scope), write, writeDetail });
    };

    const report = (message, node, code) => diagnostics.push(Object.freeze({
      message,
      start: node?.start ?? 0,
      end: node?.end ?? node?.start ?? 0,
      severity: 'error',
      code,
      source: 'ScopeAnalyzer'
    }));
    const patternNames = (pattern, callback, path = []) => {
      if (!pattern) return;
      if (pattern.type === 'Identifier') callback(pattern.name, pattern, path);
      else if (pattern.type === 'RestElement') patternNames(pattern.argument, callback, [...path, { type: 'rest' }]);
      else if (pattern.type === 'AssignmentPattern') patternNames(pattern.left, callback, path);
      else if (pattern.type === 'ArrayPattern') pattern.elements?.forEach((item, index) => patternNames(item, callback, [...path, { type: 'index', index }]));
      else if (pattern.type === 'ObjectPattern') pattern.properties?.forEach(property => {
        if (property.type === 'RestElement') patternNames(property.argument, callback, [...path, { type: 'rest' }]);
        else {
          const key = property.computed ? null : property.key?.name ?? property.key?.value ?? null;
          const segment = property.computed
            ? { type: 'computed', key: property.key?.type === 'StringLiteral' || property.key?.type === 'NumericLiteral' ? property.key.value : null }
            : { type: 'property', key };
          patternNames(property.value, callback, [...path, segment]);
        }
      });
    };
    const visitPatternDefaults = (pattern, scope) => {
      if (!pattern) return;
      if (pattern.type === 'AssignmentPattern') {
        visit(pattern.right, scope, pattern, 'right');
        visitPatternDefaults(pattern.left, scope);
      } else if (pattern.type === 'ArrayPattern') {
        pattern.elements?.forEach(item => visitPatternDefaults(item, scope));
      } else if (pattern.type === 'ObjectPattern') {
        pattern.properties?.forEach(property => {
          if (property.type === 'RestElement') visitPatternDefaults(property.argument, scope);
          else {
            if (property.computed) visit(property.key, scope, property, 'key');
            visitPatternDefaults(property.value, scope);
          }
        });
      } else if (pattern.type === 'RestElement') visitPatternDefaults(pattern.argument, scope);
    };
    const getVarScope = scope => {
      let current = scope;
      while (current?.parent && !['function','global','static-block'].includes(current.type)) current = current.parent;
      return current ?? scope;
    };
    const bindPattern = (pattern, scope, kind, initialized = false, initializer = null, lexicalScope = scope) => {
      patternNames(pattern, (name, node, bindingPath) => declare(scope, name, kind, node, {
        initialized,
        initializer,
        initialValue: initializer ? source.slice(initializer.start, initializer.end) : null,
        bindingPath,
        mutable: !['const','using','await using','import','function-name'].includes(kind)
      }));
      visitPatternDefaults(pattern, lexicalScope);
    };
    const reference = (node, scope, write = false, writeDetail = null) => {
      if (node?.type === 'Identifier') addReference(node, scope, write, writeDetail);
      else if (node?.type === 'ArrayPattern' || node?.type === 'ArrayExpression') node.elements?.forEach(item => reference(item?.type === 'RestElement' ? item.argument : item, scope, write, writeDetail));
      else if (node?.type === 'ObjectPattern' || node?.type === 'ObjectExpression') node.properties?.forEach(property => {
        if (property.type === 'RestElement' || property.type === 'SpreadElement') reference(property.argument, scope, write, writeDetail);
        else reference(property.value, scope, write, writeDetail);
      });
      else if (node?.type === 'MemberExpression') {
        visit(node.object, scope, node, 'object');
        if (node.computed) visit(node.property, scope, node, 'property');
      }
    };

    const visitNode = (node, scope, parent = null, key = '') => {
      if (!node || typeof node !== 'object' || typeof node.type !== 'string') return;
      switch (node.type) {
        case 'Program':
          node.body?.forEach(child => visit(child, scope, node, 'body'));
          return;
        case 'BlockStatement': {
          const blockScope = createScope('block', scope, node);
          node.body?.forEach(child => visit(child, blockScope, node, 'body'));
          return;
        }
        case 'StaticBlock': {
          const staticScope = createScope('static-block', scope, node);
          node.body?.forEach(child => visit(child, staticScope, node, 'body'));
          return;
        }
        case 'LabeledStatement':
          visit(node.body, scope, node, 'body');
          return;
        case 'BreakStatement':
        case 'ContinueStatement':
          return;
        case 'MetaProperty':
          return;
        case 'ImportAttribute':
          visit(node.value, scope, node, 'value');
          return;
        case 'ExportSpecifier':
          visit(node.local, scope, node, 'local');
          return;
        case 'ExportNamespaceSpecifier':
          return;
        case 'VariableDeclaration':
          node.declarations?.forEach(declarator => {
            const declarationScope = node.kind === 'var' ? getVarScope(scope) : scope;
            bindPattern(declarator.id, declarationScope, node.kind, !!declarator.init, declarator.init, scope);
            if (declarator.init) visit(declarator.init, scope, declarator, 'init');
          });
          return;
        case 'UsingDeclaration':
          node.declarations?.forEach(declarator => {
            bindPattern(
              declarator.id,
              scope,
              node.await ? 'await using' : 'using',
              !!declarator.init,
              declarator.init,
              scope
            );
            if (declarator.init) visit(declarator.init, scope, declarator, 'init');
          });
          return;
        case 'FunctionDeclaration':
        case 'FunctionExpression':
        case 'ArrowFunctionExpression': {
          if (node.type === 'FunctionDeclaration' && node.id) {
            declare(scope, node.id.name, 'function', node.id, { initialized: true, mutable: true });
          }

          // A named function expression has a private name environment.
          let parameterParent = scope;
          if (node.type === 'FunctionExpression' && node.id) {
            const nameScope = createScope('function-name', scope, node);
            declare(nameScope, node.id.name, 'function-name', node.id, {
              initialized: true,
              mutable: false
            });
            parameterParent = nameScope;
          }

          // Parameter initializers must not see var declarations from the body.
          const parameterNode = {
            start: node.start,
            end: node.body?.start ?? node.end
          };
          const parameterScope = createScope('function-params', parameterParent, parameterNode);
          node.params?.forEach(param => bindPattern(param, parameterScope, 'param', true));

          // The body has its own function var-scope under the parameter scope.
          const bodyScope = createScope('function', parameterScope, node.body ?? node);
          if (node.body?.type === 'BlockStatement') {
            node.body.body?.forEach(child => visit(child, bodyScope, node.body, 'body'));
          } else {
            visit(node.body, bodyScope, node, 'body');
          }
          return;
        }
        case 'ClassDeclaration':
        case 'ClassExpression': {
          if (node.type === 'ClassDeclaration' && node.id) {
            declare(scope, node.id.name, 'class', node.id, { initialized: true, mutable: true });
          }
          const classScope = createScope('class', scope, node);
          if (node.type === 'ClassExpression' && node.id) {
            // A named class expression's name is private to the class body.
            declare(classScope, node.id.name, 'class-name', node.id, {
              initialized: true,
              mutable: false
            });
          }
          if (node.superClass) visit(node.superClass, classScope, node, 'superClass');
          node.body?.body?.forEach(method => visit(method, classScope, node.body, 'body'));
          return;
        }
        case 'CatchClause': {
          const catchScope = createScope('catch', scope, node);
          bindPattern(node.param, catchScope, 'catch', true);
          visit(node.body, catchScope, node, 'body');
          return;
        }
        case 'ForStatement':
        case 'ForInStatement':
        case 'ForOfStatement': {
          const loopScope = createScope('block', scope, node);
          visit(node.init ?? node.left, loopScope, node, node.init ? 'init' : 'left');
          if (node.right) visit(node.right, loopScope, node, 'right');
          if (node.test) visit(node.test, loopScope, node, 'test');
          if (node.update) visit(node.update, loopScope, node, 'update');
          visit(node.body, loopScope, node, 'body');
          return;
        }
        case 'ClassMethod':
        case 'MethodDefinition':
          if (node.computed) visit(node.key, scope, node, 'key');
          if (node.value) visit(node.value, scope, node, 'value');
          else {
            const methodScope = createScope('function', scope, node);
            node.params?.forEach(param => bindPattern(param, methodScope, 'param', true));
            if (node.body?.type === 'BlockStatement') node.body.body?.forEach(child => visit(child, methodScope, node.body, 'body'));
          }
          return;
        case 'ImportDeclaration':
          node.specifiers?.forEach(specifier => {
            const local = specifier.local;
            if (local) declare(scope, local.name, 'import', local, { initialized: true, mutable: false });
          });
          return;
        case 'AssignmentExpression': {
          const detail = Object.freeze({
            operator: node.operator,
            type: 'assignment',
            prefix: null
          });
          if (node.operator !== '=' && node.left?.type === 'Identifier') reference(node.left, scope, false);
          reference(node.left, scope, true, detail);
          visit(node.right, scope, node, 'right');
          return;
        }
        case 'UpdateExpression': {
          const detail = Object.freeze({
            operator: node.operator,
            type: 'update',
            prefix: !!node.prefix
          });
          if (node.argument?.type === 'Identifier') reference(node.argument, scope, false);
          reference(node.argument, scope, true, detail);
          return;
        }
        case 'Identifier':
          if (parent?.type === 'MemberExpression' && key === 'property' && !parent.computed) return;
          if (parent?.type === 'Property' && key === 'key' && !parent.computed && !parent.shorthand) return;
          if (parent?.type === 'VariableDeclarator' && key === 'id') return;
          addReference(node, scope, false, null);
          return;
        case 'Property':
          if (node.computed) visit(node.key, scope, node, 'key');
          visit(node.value, scope, node, 'value');
          return;
        case 'MemberExpression':
          visit(node.object, scope, node, 'object');
          if (node.computed) visit(node.property, scope, node, 'property');
          return;
        default:
          for (const [childKey, value] of Object.entries(node)) {
            if (['type','start','end','name','raw','operator','kind','sourceType','computed','optional','prefix','async','generator','static','shorthand','method'].includes(childKey)) continue;
            if (Array.isArray(value)) value.forEach(child => visit(child, scope, node, childKey));
            else if (value && typeof value === 'object') visit(value, scope, node, childKey);
          }
      }
    };

    // Cache semantic traversal fragments at statement granularity throughout
    // the tree, not only at Program.body. Each fragment is replayed relative to
    // its parent scope; nested statements maintain their own independent cache.
    const isFragmentNode = node => !!node && typeof node.type === 'string' && (
      node.type.endsWith('Statement') ||
      ['VariableDeclaration','UsingDeclaration','FunctionDeclaration',
       'ClassDeclaration','ImportDeclaration','ExportNamedDeclaration',
       'ExportDefaultDeclaration','ExportAllDeclaration','StaticBlock',
       'CatchClause','ClassMethod','MethodDefinition'].includes(node.type)
    );
    const visitFragment = (node, scope, parent, key) => {
      const cached = scopeFragmentCache.get(node);
      const replay = events => {
        const scopes = new Map([[0, scope]]);
        for (const event of events) {
          if (event.type === 'scope') {
            const parentScope = scopes.get(event.parentId) ?? scope;
            const created = originalCreateScope(event.scopeType, parentScope, event.node);
            scopes.set(event.scopeId, created);
          } else if (event.type === 'declare') {
            declare(scopes.get(event.scopeId) ?? scope, event.name, event.kind, event.node, event.options);
          } else if (event.type === 'reference') {
            references.push({
              node: event.node,
              scope: scopes.get(event.scopeId) ?? scope,
              write: event.write,
              writeDetail: event.writeDetail
            });
          }
        }
      };
      if (cached) {
        reusedStatements++;
        replay(cached.events);
        return;
      }

      analyzedStatements++;
      const events = [];
      const scopeIds = new Map([[scope, 0]]);
      let nextScopeId = 1;
      const previousFragment = activeFragment;
      const previousCreateScope = createScope;
      const previousDeclare = registerDeclaration;
      activeFragment = { events, scopeIds };
      createScope = (scopeType = 'block', parentScope = null, scopeNode = null) => {
        const parentId = scopeIds.get(parentScope) ?? 0;
        const created = originalCreateScope(scopeType, parentScope, scopeNode);
        const scopeId = nextScopeId++;
        scopeIds.set(created, scopeId);
        events.push({ type: 'scope', scopeId, parentId, scopeType, node: scopeNode });
        return created;
      };
      registerDeclaration = (targetScope, name, kind, declarationNode, options = {}) => {
        events.push({
          type: 'declare',
          scopeId: scopeIds.get(targetScope) ?? 0,
          name, kind, node: declarationNode,
          options: { ...options, bindingPath: options.bindingPath ? [...options.bindingPath] : [] }
        });
        return originalDeclare(targetScope, name, kind, declarationNode, options);
      };
      try {
        visitNode(node, scope, parent, key);
        scopeFragmentCache.set(node, Object.freeze({ events: Object.freeze(events) }));
      } finally {
        createScope = previousCreateScope;
        registerDeclaration = previousDeclare;
        activeFragment = previousFragment;
      }
    };
    const hasNestedFragment = node => {
      const stack = [];
      for (const [childKey, value] of Object.entries(node ?? {})) {
        if (['type','start','end','name','raw','operator','kind','sourceType','computed','optional','prefix','async','generator','static','shorthand','method'].includes(childKey)) continue;
        if (Array.isArray(value)) stack.push(...value);
        else if (value && typeof value === 'object') stack.push(value);
      }
      while (stack.length) {
        const child = stack.pop();
        if (!child || typeof child !== 'object' || typeof child.type !== 'string') continue;
        if (isFragmentNode(child)) return true;
        for (const [childKey, value] of Object.entries(child)) {
          if (['type','start','end','name','raw','operator','kind','sourceType','computed','optional','prefix','async','generator','static','shorthand','method'].includes(childKey)) continue;
          if (Array.isArray(value)) stack.push(...value);
          else if (value && typeof value === 'object') stack.push(value);
        }
      }
      return false;
    };
    const visit = (node, scope, parent = null, key = '') => {
      if (!node || typeof node !== 'object' || typeof node.type !== 'string') return;
      // Container statements must be traversed to reach their nested cached
      // fragments. Cache only leaf fragments to avoid skipping child replay.
      // A var declaration inside a nested block writes into an ancestor
      // function/global scope. Replaying its fragment relative to the block
      // would incorrectly place that binding in the block, so keep that case
      // on the normal traversal path until external-scope references are encoded.
      const hoistsOutsideParent = node.type === 'VariableDeclaration' &&
        node.kind === 'var' && getVarScope(scope) !== scope;
      if (isFragmentNode(node) && !hoistsOutsideParent && !hasNestedFragment(node)) {
        visitFragment(node, scope, parent, key);
        return;
      }
      visitNode(node, scope, parent, key);
    };

    const originalCreateScope = createScope;
    const originalDeclare = registerDeclaration;
    const analysisTopLevelNodes = ast?.type === 'Program' ? (ast.body ?? []) : [ast];
    let reusedStatements = 0;
    let analyzedStatements = 0;
    for (const statement of analysisTopLevelNodes) {
      if (statement && typeof statement === 'object') visit(statement, root, ast?.type === 'Program' ? ast : null, 'body');
    }
    // Track cross-scope name dependencies while resolving references. This index
    // lets a later incremental pass invalidate only scopes that depend on a
    // changed declaration, rather than treating every edit as globally relevant.
    const scopeDependencies = new Map();
    const scopeDependsOn = new Map();
    const unresolvedAccesses = new Map();
    const declarationSymbols = new Map();
    for (const record of variableManager.getSymbols()) {
      const symbol = symbolsByVariableId.get(record.id);
      if (symbol?.declaration && !declarationSymbols.has(symbol.declaration)) declarationSymbols.set(symbol.declaration, symbol);
    }
    const resolveInSemanticScopes = resolveSymbol;
    const environmentTokens = new Map();
    for (const scope of scopeEngine.scopes) {
      const node = getScopeNode(scope);
      const key = scope.type === 'global' ? globalEnvironmentKey : node;
      const parentToken = scope.parent ? environmentTokens.get(scope.parent) : null;
      const localEntries = variableManager.getSymbolsInScope(scope.id).map(record => ({
        name: record.name, kind: record.metadata.kind,
        declaration: symbolsByVariableId.get(record.id)?.declaration ?? null
      }));
      let token = null;
      if (key && typeof key === 'object') {
        let byType = scopeEnvironmentCache.get(key);
        if (!byType) scopeEnvironmentCache.set(key, byType = new Map());
        const previous = byType.get(scope.type);
        const unchanged = previous && previous.parentToken === parentToken &&
          previous.entries.length === localEntries.length &&
          previous.entries.every((entry, index) => entry.name === localEntries[index].name && entry.kind === localEntries[index].kind && entry.declaration === localEntries[index].declaration);
        token = unchanged ? previous.token : Object.freeze({});
        byType.set(scope.type, { parentToken, entries: localEntries, token });
      } else token = Object.freeze({});
      environmentTokens.set(scope, token);
    }
    let resolvedReferencesReused = 0;
    let resolvedReferencesAnalyzed = 0;
    for (const item of references) {
      const environmentToken = environmentTokens.get(item.scope);
      const cachedBinding = referenceResolutionCache.get(item.node);
      let symbol;
      if (cachedBinding && cachedBinding.name === item.node.name && cachedBinding.environmentToken === environmentToken) {
        symbol = cachedBinding.declaration ? declarationSymbols.get(cachedBinding.declaration) ?? null : null;
        resolvedReferencesReused++;
      } else {
        symbol = resolveInSemanticScopes(item.scope, item.node.name);
        referenceResolutionCache.set(item.node, { name: item.node.name, environmentToken, declaration: symbol?.declaration ?? null });
        resolvedReferencesAnalyzed++;
      }
      if (!symbol) {
        let byNode = unresolvedAccesses.get(item.scope);
        if (!byNode) unresolvedAccesses.set(item.scope, byNode = new Map());
        let access = byNode.get(item.node);
        if (!access) byNode.set(item.node, access = { node: item.node, read: false, write: false, writeDetail: null });
        if (item.write) {
          access.write = true;
          access.writeDetail = item.writeDetail ?? access.writeDetail;
          report(`未宣言の識別子「${item.node.name}」への代入です。`, item.node, 'undefined-assignment');
        } else access.read = true;
        continue;
      }
      if (symbol.scope !== item.scope) {
        let dependents = scopeDependencies.get(symbol.scope);
        if (!dependents) scopeDependencies.set(symbol.scope, dependents = new Set());
        dependents.add(item.scope);
        let dependencies = scopeDependsOn.get(item.scope);
        if (!dependencies) scopeDependsOn.set(item.scope, dependencies = new Set());
        dependencies.add(symbol.scope);
      }
      const symbolId = symbolIds.get(symbol);
      const accesses = accessesBySymbolId.get(symbolId);
      let access = accesses.get(item.node);
      if (!access) accesses.set(item.node, access = { node: item.node, scope: item.scope, read: false, write: false, writeDetail: null });
      if (item.write) {
        access.write = true;
        access.writeDetail = item.writeDetail ?? access.writeDetail;
      } else access.read = true;
      const record = getSymbolRecord(symbol);
      if (item.write && !record.metadata.mutable) report(`「${record.name}」は再代入できません（${record.metadata.kind}）。`, item.node, 'constant-assignment');
    }

    // Build recursive member metadata for dot completion.
    // Parser incremental updates preserve unchanged top-level AST node identities,
    // so their member metadata can be reused without walking those subtrees again.
    const memberName = key => key?.name ?? key?.value ?? null;
    const unwrapExpression = expression => {
      let current = expression;
      while (current?.type === 'ParenthesizedExpression') current = current.expression;
      return current ?? null;
    };
    const objectShape = expression => {
      if (!expression || expression.type !== 'ObjectExpression') return null;
      const members = [];
      for (const property of expression.properties ?? []) {
        if (property.type === 'SpreadElement') continue;
        const name = memberName(property.key);
        if (!name) continue;
        const value = property.value;
        const unwrappedValue = unwrapExpression(value);
        const isFunction = property.kind === 'init' && !!(property.method ||
          unwrappedValue?.type === 'FunctionExpression' ||
          unwrappedValue?.type === 'ArrowFunctionExpression');
        const returnsThis = isFunction && unwrappedValue?.body?.type === 'BlockStatement' &&
          unwrappedValue.body.body?.some(statement =>
            statement.type === 'ReturnStatement' && statement.argument?.type === 'ThisExpression'
          );
        members.push(Object.freeze({
          name,
          kind: isFunction ? 'function' : 'property',
          object: objectShape(value),
          returnsThis,
          className: value?.type === 'NewExpression' && value.callee?.type === 'Identifier'
            ? value.callee.name : null
        }));
      }
      return Object.freeze(members);
    };
    const collectThisMembers = (node, members, functions) => {
      if (!node || typeof node !== 'object') return;
      if (node.type === 'AssignmentExpression' && node.left?.type === 'MemberExpression' &&
          node.left.object?.type === 'ThisExpression' && !node.left.computed) {
        const name = memberName(node.left.property);
        if (name) {
          members.add(name);
          // Function-valued instance fields (for example, this.run = () => {})
          // are callable members just like methods, including through inheritance.
          const assignedValue = unwrapExpression(node.right);
          if (assignedValue?.type === 'FunctionExpression' ||
              assignedValue?.type === 'ArrowFunctionExpression') {
            functions.add(name);
          }
        }
      }
      for (const [key, value] of Object.entries(node)) {
        if (['type','start','end'].includes(key)) continue;
        if (Array.isArray(value)) value.forEach(child => collectThisMembers(child, members, functions));
        else if (value && typeof value === 'object') collectThisMembers(value, members, functions);
      }
    };
    const classShape = (node, name) => {
      const instance = new Set(), statics = new Set(), instanceFields = new Set();
      const instanceFunctions = new Set(), staticFunctions = new Set();
      const instanceMethods = [], staticMethods = [];
      for (const member of node.body?.body ?? []) {
        const key = memberName(member.key);
        if (!key) continue;
        const target = member.static ? statics : instance;
        const functions = member.static ? staticFunctions : instanceFunctions;
        if (member.type === 'PropertyDefinition') {
          (member.static ? statics : instanceFields).add(key);
        } else {
          const isConstructor = !member.static &&
            member.type === 'MethodDefinition' && member.kind === 'constructor';
          if (!isConstructor) target.add(key);
          if (member.kind === 'method' && !isConstructor) {
            functions.add(key);
            (member.static ? staticMethods : instanceMethods).push({ name: key, node: member });
          }
        }
        const methodBody = member.value?.body ?? member.body;
        if (!member.static && methodBody) collectThisMembers(methodBody, instanceFields, instanceFunctions);
      }
      return {
        name, superClass: node.superClass?.name ?? null,
        instance: [...instance], static: [...statics],
        instanceFields: [...instanceFields],
        instanceFunctions: [...instanceFunctions], staticFunctions: [...staticFunctions],
        instanceMethods, staticMethods
      };
    };
    const indexNode = (node, classes, instances, objects) => {
      if (!node || typeof node !== 'object') return;
      if (node.type === 'ClassDeclaration' || node.type === 'ClassExpression') {
        const name = node.id?.name;
        if (name) classes.set(name, classShape(node, name));
      }
      if (node.type === 'VariableDeclarator' && node.id?.type === 'Identifier' && node.init) {
        const name = node.id.name;
        if (node.init.type === 'NewExpression' && node.init.callee?.type === 'Identifier') {
          instances.set(name, node.init.callee.name);
        } else if (node.init.type === 'ObjectExpression') {
          objects.set(name, objectShape(node.init));
        } else if (node.init.type === 'ClassExpression') {
          const className = node.init.id?.name ?? name;
          classes.set(className, classShape(node.init, className));
          instances.set(name, className);
        }
      }
      for (const [key, value] of Object.entries(node)) {
        if (['type','start','end'].includes(key)) continue;
        if (Array.isArray(value)) value.forEach(child => indexNode(child, classes, instances, objects));
        else if (value && typeof value === 'object') indexNode(value, classes, instances, objects);
      }
    };
    const classes = new Map();
    const instances = new Map();
    const objects = new Map();
    const topLevelNodes = ast?.type === 'Program' ? (ast.body ?? []) : [ast];
    for (const statement of topLevelNodes) {
      if (!statement || typeof statement !== 'object') continue;
      let cached = memberIndexCache.get(statement);
      if (!cached) {
        const localClasses = new Map();
        const localInstances = new Map();
        const localObjects = new Map();
        indexNode(statement, localClasses, localInstances, localObjects);
        cached = Object.freeze({
          classes: Object.freeze([...localClasses]),
          instances: Object.freeze([...localInstances]),
          objects: Object.freeze([...localObjects])
        });
        memberIndexCache.set(statement, cached);
      }
      for (const [name, value] of cached.classes) classes.set(name, value);
      for (const [name, value] of cached.instances) instances.set(name, value);
      for (const [name, value] of cached.objects) objects.set(name, value);
    }
    const memberIndex = Object.freeze({
      classes: Object.freeze([...classes.values()].map(item => Object.freeze({
        ...item, instance: Object.freeze(item.instance), static: Object.freeze(item.static),
        instanceFields: Object.freeze(item.instanceFields ?? []),
        instanceFunctions: Object.freeze(item.instanceFunctions ?? []),
        staticFunctions: Object.freeze(item.staticFunctions ?? []),
        instanceMethods: Object.freeze(item.instanceMethods ?? []),
        staticMethods: Object.freeze(item.staticMethods ?? [])
      }))),
      instances: Object.freeze(Object.fromEntries(instances)),
      objects: Object.freeze(Object.fromEntries(objects))
    });
    const referenceNodesById = new Map();
    for (const record of variableManager.getSymbols()) {
      for (const access of accessesBySymbolId.get(record.id)?.values() ?? []) {
        const node = access.node;
        if (!Number.isSafeInteger(node?.start) || !Number.isSafeInteger(node?.end) || node.end <= node.start) continue;
        const reference = variableManager.addReference(record.id, {
          start: node.start, end: node.end,
          access: access.read && access.write ? 'readwrite' : access.write ? 'write' : 'read',
          scopeId: access.scope.id,
          metadata: { operator: access.writeDetail?.operator ?? null, type: access.writeDetail?.type ?? (access.write ? 'write' : 'read'), prefix: access.writeDetail?.prefix ?? null }
        });
        referenceNodesById.set(reference.id, node);
      }
    }
    for (const [scope, byNode] of unresolvedAccesses) {
      for (const access of byNode.values()) {
        const node = access.node;
        if (!Number.isSafeInteger(node?.start) || !Number.isSafeInteger(node?.end) || node.end <= node.start) continue;
        variableManager.addUnresolvedReference({
          name: node.name, start: node.start, end: node.end,
          access: access.read && access.write ? 'readwrite' : access.write ? 'write' : 'read',
          scopeId: scope.id, metadata: access.writeDetail
        });
      }
    }

    const referenceIndex = new Map();
    const unresolvedIndex = new Map();
    const addScopeReference = (scopeId, item) => {
      let items = referenceIndex.get(scopeId);
      if (!items) referenceIndex.set(scopeId, items = []);
      items.push(item);
    };
    for (const record of variableManager.getSymbols()) {
      for (const reference of record.references) addScopeReference(reference.scopeId, {
        name: record.name, start: reference.start, end: reference.end,
        write: reference.access !== 'read', resolvedScopeId: record.scopeId
      });
    }
    for (const reference of variableManager.getUnresolvedReferences()) {
      addScopeReference(reference.scopeId, {
        name: reference.name, start: reference.start, end: reference.end,
        write: reference.access !== 'read', resolvedScopeId: null
      });
      let names = unresolvedIndex.get(reference.scopeId);
      if (!names) unresolvedIndex.set(reference.scopeId, names = new Set());
      names.add(reference.name);
    }
    for (const items of referenceIndex.values()) items.sort((a,b) => a.start-b.start || a.end-b.end);

    const symbols = variableManager.getSymbols().map(record => {
      const symbol = symbolsByVariableId.get(record.id);
      const metadata = record.metadata ?? {};
      const accesses = record.references.map(reference => Object.freeze({
        node: referenceNodesById.get(reference.id),
        read: reference.access !== 'write', write: reference.access !== 'read',
        operator: reference.metadata?.operator ?? null,
        type: reference.metadata?.type ?? (reference.access === 'read' ? 'read' : 'write'),
        prefix: reference.metadata?.prefix ?? null
      }));
      const references = record.references.filter(reference => reference.access !== 'write').map(reference => referenceNodesById.get(reference.id)).filter(Boolean);
      const writes = record.writes.map(reference => referenceNodesById.get(reference.id)).filter(Boolean);
      const writeDetails = record.writes.filter(reference => reference.metadata?.type).map(reference => Object.freeze({ node: referenceNodesById.get(reference.id), ...reference.metadata }));
      return Object.freeze({
        name: record.name, kind: metadata.kind,
        scope: scopeEngine.getScope(record.scopeId)?.type ?? null, scopeId: record.scopeId,
        declaration: symbol?.declaration ?? null,
        references: Object.freeze(references), writes: Object.freeze(writes),
        writeDetails: Object.freeze(writeDetails), accesses: Object.freeze(accesses),
        mutable: metadata.mutable, initialValue: metadata.initialValue,
        initializer: symbol?.initializer ?? null,
        bindingPath: Object.freeze([...(metadata.bindingPath ?? [])])
      });
    });
    const symbolViewsById = new Map(variableManager.getSymbols().map((record,index) => [record.id,symbols[index]]));
    const scopes = Object.freeze(scopeEngine.scopes.map(scope => ({
      id: scope.id, type: scope.type, parent: scope.parent?.id ?? null,
      symbols: variableManager.getSymbolsInScope(scope.id).map(record => {
        const symbol = symbolViewsById.get(record.id);
        return {
          name:symbol.name, kind:symbol.kind, declaration:symbol.declaration,
          references:[...symbol.references], writes:[...symbol.writes],
          writeDetails:[...symbol.writeDetails], accesses:symbol.accesses.map(access=>({...access})),
          initialValue:symbol.initialValue, bindingPath:symbol.bindingPath, mutable:symbol.mutable
        };
      })
    })));
    const scopeIndex = Object.freeze(scopeEngine.scopes.map(scope => {
      const declared = variableManager.getSymbolsInScope(scope.id);
      const dependedBy = [...(scopeDependencies.get(scope) ?? [])].map(item => item.id);
      const node = getScopeNode(scope);
      return Object.freeze({
        id:scope.id, type:scope.type, parentId:scope.parent?.id ?? null,
        start:node?.start ?? scope.start ?? 0,
        end:node?.end ?? scope.end ?? node?.start ?? scope.start ?? 0,
        declarations:Object.freeze(declared.map(record=>record.name)),
        declarationRanges:Object.freeze(declared.map(record=>Object.freeze({
          name:record.name, start:record.declaration?.start ?? node?.start ?? scope.start ?? 0,
          end:record.declaration?.end ?? record.declaration?.start ?? node?.start ?? scope.start ?? 0
        }))),
        references:Object.freeze((referenceIndex.get(scope.id) ?? []).map(item=>Object.freeze(item))),
        unresolved:Object.freeze([...(unresolvedIndex.get(scope.id) ?? [])]),
        dependsOn:Object.freeze([...(scopeDependsOn.get(scope) ?? [])].map(item=>item.id)),
        dependedBy:Object.freeze(dependedBy)
      });
    }));

    return Object.freeze({
        id: scope.id,
        type: scope.type,
        parentId: scope.parent?.id ?? null,
        start: getScopeNode(scope)?.start ?? 0,
        end: getScopeNode(scope)?.end ?? getScopeNode(scope)?.start ?? 0,
        declarations: Object.freeze(declared.map(symbol => symbol.name)),
        declarationRanges: Object.freeze(declared.map(symbol => Object.freeze({
          name: symbol.name,
          start: symbol.declaration?.start ?? getScopeNode(scope)?.start ?? 0,
          end: symbol.declaration?.end ?? symbol.declaration?.start ?? getScopeNode(scope)?.start ?? 0
        }))),
        references: Object.freeze((referencesByScope.get(scope) ?? [])
          .map(item => Object.freeze({
            name: item.node.name,
            start: item.node.start,
            end: item.node.end,
            write: item.write,
            resolvedScopeId: resolvedReferenceScopes.get(item)
          }))),
        unresolved: Object.freeze([...(unresolvedReferences.get(scope) ?? [])]),
        dependsOn: Object.freeze([...(scopeDependsOn.get(scope) ?? [])].map(item => item.id)),
        dependedBy: Object.freeze(dependedBy)
      });
    }));
    const symbols = variableManager.getSymbols().map(record => symbolsByVariableId.get(record.id)).filter(Boolean).map(symbol => Object.freeze({
      name: symbol.name,
      kind: symbol.kind,
      scope: symbol.scope.type,
      scopeId: symbol.scope.id,
      declaration: symbol.declaration,
      references: Object.freeze([...symbol.references]),
      writes: Object.freeze([...symbol.writes]),
      writeDetails: Object.freeze([...symbol.writeDetails]),
      accesses: Object.freeze(symbol.accesses.map(access => Object.freeze({ ...access }))),
      mutable: symbol.mutable,
      initialValue: symbol.initialValue,
      initializer: symbol.initializer,
      bindingPath: Object.freeze([...(symbol.bindingPath ?? [])])
    }));

    // Register resolved and unresolved occurrences after JavaScript's
    // analyzer-specific resolution policy has selected their declarations.
    for (const registered of variableManager.getSymbols()) {
      const symbol = symbolsByVariableId.get(registered.id);
      if (!symbol) continue;
      for (const access of symbol.accesses) {
        const node = access.node;
        if (!Number.isSafeInteger(node?.start) || !Number.isSafeInteger(node?.end) ||
            node.end <= node.start) continue;
        variableManager.addReference(registered.id, {
          start: node.start,
          end: node.end,
          access: access.read && access.write ? 'readwrite' : access.write ? 'write' : 'read',
          scopeId: (accessScopes.get(access) ?? symbol.scope).engineScope.id,
          metadata: {
            operator: access.operator,
            type: access.type,
            prefix: access.prefix
          }
        });
      }
    }

    const unresolvedByNode = new Map();
    for (const item of unresolvedReferenceItems) {
      let access = unresolvedByNode.get(item.node);
      if (!access) {
        access = { ...item, read: false, write: false };
        unresolvedByNode.set(item.node, access);
      }
      if (item.write) {
        access.write = true;
        access.writeDetail = item.writeDetail ?? access.writeDetail;
      } else {
        access.read = true;
      }
    }
    for (const item of unresolvedByNode.values()) {
      if (!Number.isSafeInteger(item.node?.start) || !Number.isSafeInteger(item.node?.end) ||
          item.node.end <= item.node.start) continue;
      variableManager.addUnresolvedReference({
        name: item.node.name,
        start: item.node.start,
        end: item.node.end,
        access: item.read && item.write ? 'readwrite' : item.write ? 'write' : 'read',
        scopeId: item.scope?.engineScope.id ?? null,
        metadata: item.writeDetail
      });
    }

    return Object.freeze({
      symbols: Object.freeze(symbols),
      scopeEngine,
      variableManager,
      scopes: Object.freeze(table.toJSON()),
      scopeIndex,
      diagnostics: Object.freeze(diagnostics),

      memberIndex,
      incremental: Object.freeze({
        totalStatements: analysisTopLevelNodes.length,
        reusedStatements,
        analyzedStatements,
        resolvedReferencesReused,
        resolvedReferencesAnalyzed
      })
    });
  }
}

export default ScopeAnalyzer;
