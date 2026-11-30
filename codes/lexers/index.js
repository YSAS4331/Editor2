/**
 * Built-in language lexers.
 * Add a Lexer class here to make its aliases available to Editor and Viewer.
 */
import { lexerRegistry } from './registry.js';
import { PlainLexer } from './plain.js';
import { JavaScriptLexer } from './javascript.js';
import { JSONLexer } from './json.js';
import { HTMLLexer } from './html.js';

export { Lexer } from './lexer.js';
export { LexerRegistry, lexerRegistry } from './registry.js';
export { PlainLexer } from './plain.js';
export { JavaScriptLexer } from './javascript.js';
export { JSONLexer } from './json.js';
export { HTMLLexer } from './html.js';

export const lexers = [PlainLexer, JavaScriptLexer, JSONLexer, HTMLLexer];

for (const LexerClass of lexers) {
  if (!lexerRegistry.has(LexerClass.langMap[0])) lexerRegistry.register(LexerClass);
}

export default lexers;
