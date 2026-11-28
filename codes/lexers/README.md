# Lexer System

Editor2 uses independent Lexer classes for language tokenization. A Lexer is responsible for converting source text into an ordered token stream; it does not parse syntax or build an AST.

## Contract

A Lexer class declares:

- `static langMap`: language IDs and aliases handled by this Lexer
- `static styles`: token-type to CSS color/style values
- `static tokenize(source, context)`: returns tokens in source order

Example:

```js
import { Lexer } from './lexer.js';

export class ExampleLexer extends Lexer {
  static langMap = ['example', 'ex'];
  static styles = {
    keyword: '#8b5cf6'
  };

  static tokenize(source) {
    const tokens = [];
    // Scan source and append tokens.
    return tokens;
  }
}
```

## Token shape

```js
{
  type: 'keyword',
  value: 'const',
  start: 0,
  end: 5
}
```

- `start` and `end` are UTF-16 offsets.
- The range is half-open: `[start, end)`.
- `value` must exactly equal `source.slice(start, end)`.
- Tokens must be ordered, contiguous, and cover the complete source.
- Whitespace and line breaks must also be represented, usually as `plain` tokens.
- Empty source returns an empty array.

Use `this.createToken(source, type, start, end)` to create a standard token. Use `this.validateTokens(source, tokens)` to validate a result.

## Registration

Add the Lexer class to `codes/lexers/index.js` and include it in the exported `lexers` array. The registry maps every `langMap` alias to that class. Both Editor and Viewer use the same registry.

## Built-in Lexers

- `PlainLexer`: plain text aliases
- `JavaScriptLexer`: JavaScript-family aliases, comments, strings, template interpolation, numeric literals, Unicode identifiers, operators, punctuation, and heuristic regular-expression literals
- `JSONLexer`: JSON and JSONC aliases

The JavaScript tokenizer is a practical lexical foundation, not yet a complete ECMAScript conformance implementation. In particular, ambiguous slash contexts and newer grammar additions may require parser-informed refinement. Parser and AST support remain a separate layer.
