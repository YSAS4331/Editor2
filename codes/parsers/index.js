/**
 * Built-in language parsers.
 */
import { parserRegistry } from './registry.js';
import { languages } from '../languages/index.js';
import { PlainParser } from './plain.js';
import { JSONParser } from './json.js';
import { JavaScriptParser } from './javascript.js';
import { HTMLParser } from './html.js';

export { Parser } from './parser.js';
export { ParserRegistry, parserRegistry } from './registry.js';
export { PlainParser } from './plain.js';
export { JSONParser } from './json.js';
export { JavaScriptParser } from './javascript.js';
export { HTMLParser } from './html.js';

export const parsers = [PlainParser, JSONParser, JavaScriptParser, HTMLParser];

for (const language of languages) {
  if (language.parser && !parserRegistry.has(language.id)) {
    parserRegistry.register(language.parser, [language.id, ...(language.aliases ?? [])]);
  }
}

export default parsers;
