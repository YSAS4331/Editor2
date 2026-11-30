# Analyzer System

Analyzers run after parsing and inspect ASTs without changing the parser.
They can build scopes, symbols, references, and semantic diagnostics.

## Scope analysis

```js
import { ScopeAnalyzer } from './analyzers/index.js';

const result = ScopeAnalyzer.analyze(ast, source);
result.symbols;     // declarations, references, and writes
result.scopes;      // hierarchical scope snapshots
result.diagnostics; // semantic errors
```

The initial analyzer supports variable, function, class, parameter, catch, and import declarations; lexical block/function/class scopes; reference resolution; duplicate declarations; and assignments to immutable `const`, class, and import bindings.

This is an initial semantic pass, not a complete ECMAScript static-semantics implementation. It does not yet perform complete TDZ, hoisting, destructuring, module, or control-flow validation.
