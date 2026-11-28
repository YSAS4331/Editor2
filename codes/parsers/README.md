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

AST nodes use this common shape:

```js
{
  type: 'Object',
  start: 0,
  end: 12,
  children: []
}
```

Offsets are UTF-16 code units and ranges are half-open `[start, end)`. Node-specific fields may be added, but `type`, `start`, and `end` are consistent across languages. Parent-child relationships use `children`; semantic fields such as an object's `key` and `value` may also reference child nodes.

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

A parse result is always `{ ast, diagnostics }`. A successful parse may still produce warnings or informational diagnostics. Parsers should not mutate the source or token list.

## Registration

Add a Parser class to `codes/parsers/index.js` and include it in the exported `parsers` array. The registry maps its `langMap` aliases to the class.

## Initial parsers

- `PlainParser`: wraps source text in a simple Document/Text AST.
- `JSONParser`: recursive-descent parser for JSON and JSONC comments. Trailing commas are diagnosed.
- `JavaScriptParser`: recursive-descent statement parser with Pratt expression parsing, partial AST recovery, and common modern JavaScript syntax. This is an initial implementation, not complete ECMAScript specification conformance.

