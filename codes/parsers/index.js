/**
 * Built-in language parsers.
 */
import { parserRegistry } from './registry.js';
import { PlainParser } from './plain.js';
import { JSONParser } from './json.js';

export { Parser } from './parser.js';
export { ParserRegistry, parserRegistry } from './registry.js';
export { PlainParser } from './plain.js';
export { JSONParser } from './json.js';

export const parsers = [PlainParser, JSONParser];

for (const ParserClass of parsers) {
  if (!parserRegistry.has(ParserClass.langMap[0])) parserRegistry.register(ParserClass);
}

export default parsers;
