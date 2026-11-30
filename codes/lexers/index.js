/**
 * Lexer registry entry point.
 *
 * Concrete language lexers are loaded by languages/index.js only when their
 * language is selected. Do not statically import built-in lexers here.
 */
export { Lexer } from './lexer.js';
export { LexerRegistry, lexerRegistry } from './registry.js';
