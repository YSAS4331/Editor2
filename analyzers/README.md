# Analyzer System

Analyzers run after parsing and inspect ASTs without changing the parser.
They can build scopes, symbols, references, and semantic diagnostics.

## Scope analysis

```js
import { ScopeAnalyzer } from './analyzers/index.js';

const result = ScopeAnalyzer.analyze(ast, source);
result.symbols;        // JavaScript-facing symbol snapshots (AST links included)
result.scopes;         // hierarchical scope snapshots
result.scopeEngine;    // language-agnostic scope structure
result.variableManager;// language-agnostic declarations and references
result.scopeIndex;     // incremental invalidation index
result.diagnostics;    // semantic errors
```

The initial analyzer supports variable, function, class, parameter, catch, and import declarations; lexical block/function/class scopes; reference resolution; duplicate declarations; and assignments to immutable `const`, class, and import bindings.

This is an initial semantic pass, not a complete ECMAScript static-semantics implementation. It does not yet perform complete TDZ, hoisting, destructuring, module, or control-flow validation.


`ScopeEngine` is the source of truth for scope identity, ranges, and parent/child relationships. `VariableManager` is the source of truth for declarations, resolved references, and unresolved references. The JavaScript analyzer owns name-resolution policy and keeps only AST-specific associations (such as declaration and initializer nodes) needed to produce editor-facing snapshots. Read/write occurrences are coalesced per identifier node before they are registered with `VariableManager`; the returned symbol and scope snapshots are projections of the managers, not separate stores.
