# Parser System

A Parser consumes tokens produced by a Lexer and builds a language structure (AST). It is separate from tokenization and from the editor UI.

## Contract

Each Parser declares `static langMap` and implements:

```js
static parse(tokens, source, context) {
  return {
    ast,
    diagnostics
  };
}
```

AST nodes share `type`, `start`, and `end` metadata. Offsets are UTF-16 code units and ranges are half-open `[start, end)`. Child relationships are represented by each node type's semantic fields (such as `body`, `declarations`, `id`, `init`, `left`, and `right`); parsers should not duplicate those references in a generic `children` array.

`JavaScriptParser` follows the ESTree-style node layout: for example, `Program.body`, `VariableDeclaration.declarations`, and `VariableDeclarator.id/init`. This keeps the AST compact and makes it compatible in shape with common JavaScript tooling. The current implementation is still a partial parser and does not yet guarantee full ESTree or ECMAScript conformance.

Diagnostics use this shape:

```js
{
  message: 'Unexpected token',
  start: 4,
  end: 5,
  severity: 'error',
  code: 'parse-error',
  source: 'ParserName'
}
```

A resource declaration is represented by a `UsingDeclaration` node with `kind` (`using` or `await using`), an `await` flag, and a `declarations` array of `VariableDeclarator` nodes. `using` bindings are block-scoped and immutable in semantic analysis.

The JavaScript parser also recognizes labeled statements, `with`, class static initialization blocks, `new.target`, `import.meta`, dynamic `import()`, the `import.defer()` and `import.source()` forms, static `import defer` / `import source` phase modifiers, and import attributes (`with { ... }`). These are syntax/AST features; the editor does not execute module loading or resource disposal. Context-sensitive `let`, `await`, and `yield` remain identifier-like at the Lexer layer and are interpreted by the Parser.

`CSSParser` represents a style rule with `Rule.children`. A `NestedDeclarations` node contains a consecutive run of declarations that occurs after a nested rule or inside a nested group at-rule; its `declarations` array preserves declaration order and source ranges. This models the CSS Nesting nested-declarations behavior without rewriting declarations as synthetic `&` rules.\n\nA parse result is always `{ ast, diagnostics }`. A successful parse may still produce warnings or informational diagnostics. Parsers should not mutate the source or token list. The Highlight layer may inspect the AST to style context-sensitive syntax; it does not change the Lexer's original tokens.

## Registration

Add a Parser class to `codes/parsers/index.js` and include it in the exported `parsers` array. The registry maps its `langMap` aliases to the class.

## Initial parsers

- `PlainParser`: wraps source text in a simple Document/Text AST.
- `JSONParser`: recursive-descent parser for JSON and JSONC comments. Trailing commas are diagnosed.
- `CSSParser`: tolerant stylesheet parser for qualified rules, declarations, nested rules, at-rules, comments, and recoverable syntax diagnostics. Nested style rules preserve source order; declarations following nested rules and declarations inside nested group at-rules are represented by `NestedDeclarations` nodes.
- `JavaScriptParser`: recursive-descent statement parser with Pratt expression parsing, partial AST recovery, and common modern JavaScript syntax, including `using` and `await using` declarations. This is an initial implementation, not complete ECMAScript specification conformance.


## Semantic analysis

The optional analyzer layer lives in `codes/analyzers/`. After parsing, call `editor.analyze()` or `viewer.analyze()` to receive the AST, symbol list, scope snapshots, and combined parser/semantic diagnostics. `getSymbols()` returns only the symbol list.

A `const` binding reassignment such as `const x = 1; x = 5;` is reported with the `constant-assignment` diagnostic code.
