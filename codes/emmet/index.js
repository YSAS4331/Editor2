import { parseEmmet } from './parser.js';
import { generateHTML } from './generator.js';

export function expandEmmet(abbreviation, { indent = '  ' } = {}) {
  const value = String(abbreviation ?? '').trim();
  if (!value || value.length > 500) return null;
  try {
    const ast = parseEmmet(value);
    return generateHTML(ast, { indent });
  } catch {
    return null;
  }
}

export { parseEmmet } from './parser.js';
export { generateHTML } from './generator.js';
