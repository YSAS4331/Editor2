/**
 * Parser registry entry point.
 *
 * Concrete language parsers are loaded by languages/index.js only when their
 * language is selected. Do not statically import built-in parsers here.
 */
export { Parser } from './parser.js';
export { ParserRegistry, parserRegistry } from './registry.js';
