# Highlight System

Highlighting is a presentation layer. It consumes Lexer tokens and may use the Parser AST to refine their visual categories.

## Responsibilities

- Lexer: identifies lexical units and returns source-aligned tokens.
- Parser: interprets token sequences and builds an AST.
- Highlight: styles tokens using lexical categories plus syntax information derived from the AST.

The AST highlighter does not rewrite the source or mutate the original token array. It returns a token array with presentation-only category overrides where syntax requires context, such as:

- `get` and `set` accessor prefixes
- `static` class methods and fields
- `async` method and function prefixes
- `extends` in class declarations and expressions
- `of` in `for...of`
- `using` in resource declarations
- `as` and `from` in supported import/export syntax
- `yield` expressions
- method names that should use function styling

These categories are for rendering only. Parser behavior must continue to depend on token values and AST structure, not on presentation overrides.

## Integration

Editor and Viewer tokenize source first, parse those tokens, then pass the AST and tokens to `applyAstHighlights()` before rendering. The ordinary `parse()` API continues to return the Parser's AST and diagnostics.