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
- `CSSLexer`: CSS tokenization for selectors, declarations, at-rules, strings, comments, dimensions, functions, and punctuation. It tracks nested style-rule and group-at-rule contexts, including mixed declaration/rule blocks used by CSS Nesting.

Context-sensitive words such as `get`, `set`, `static`, `async`, `of`, `from`, `as`, `using`, `let`, `await`, and `yield` are tokenized as identifiers. The meta-property names `meta` and `target` are exposed separately as special identifiers. Strict-mode future-reserved words are exposed separately from unconditional keywords; legacy future-reserved words from ECMAScript 1–3 are not treated as reserved by modern JavaScript. The Lexer does not decide their grammatical role from surrounding syntax. The Parser builds the AST, and the AST-driven Highlight layer applies contextual styling afterward.

The JavaScript tokenizer is a practical lexical foundation, not yet a complete ECMAScript conformance implementation. In particular, ambiguous slash contexts and newer grammar additions may require parser-informed refinement. Parser and AST support remain a separate layer.


## Language editor configuration

A Lexer may expose a static `editor` object for language-specific editor behavior.
The configuration is grouped by feature:

- `indent`: indentation behavior
- `pairs`: paired insertion rules
- `completion`: completion behavior
- `comments`: comment commands and syntax
- `formatting`: formatting behavior

For example:

```js
static editor = {
  pairs: {
    enabled: true,
    rules: [
      { type: 'string', open: '{', close: '}' },
      {
        type: 'function',
        match: ({ before, after, cursor, source }) => {
          // Return a pair result when the current input needs one.
          return null;
        }
      }
    ]
  }
};
```

A `string` pair rule inserts `open + selection + close` when `open` is typed.
A `function` rule receives the edit context and may return:

- `{ open, close }` to insert a pair around the current selection
- `{ insert, cursorOffset }` to insert custom text and place the caret at an offset
- `{ open, close, skipIfNext: true }` to skip an existing closing string

Returning `null` means the rule does not apply. The context includes `before`,
`after`, `cursor`, `start`, `end`, `selection`, `source`, `event`,
`tokens`, `token`, and `lexer`.

Rules may also define `notIn` token types and a `when(context)` predicate.
The Editor handles selection wrapping, caret placement, skipping existing closers,
and paired deletion for static string rules.


## Indentation configuration

The `editor.indent` configuration controls Enter, Tab, Shift+Tab, and Backspace
indentation behavior.

```js
indent: {
  enabled: true,
  tabSize: 2,
  insertSpaces: true,
  rules: [
    { type: 'string', open: '{', close: '}', indent: 1 },
    {
      type: 'function',
      match: ({ action, before, after, cursor, source, side }) => {
        // Return { amount: 1 } when this context changes indentation.
        return null;
      }
    }
  ]
}
```

String rules increase indentation after `open` and decrease it before `close`.
Function rules receive the current edit context plus `side` (`increase` or
`decrease`) and may return a number or `{ amount }`. The Editor applies the
rules for Enter, handles paired-line indentation, and supports Tab/Shift+Tab
and Backspace indentation editing.
