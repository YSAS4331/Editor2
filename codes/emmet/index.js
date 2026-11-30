import { parseEmmet } from './parser.js';
import { generateHTML } from './generator.js';

export function expandEmmet(abbreviation, {
  indent = '  ',
  options = {}
} = {}) {
  const value = String(abbreviation ?? '').trim();
  if (!value || value.length > 500) return null;
  try {
    const ast = parseEmmet(value, options);
    return generateHTML(ast, {
      indent,
      tags: options.tags,
      classAttrName: options.classAttrName,
      selfClosingSlash: options.selfClosingSlash
    });
  } catch {
    return null;
  }
}

export { parseEmmet } from './parser.js';
export { generateHTML } from './generator.js';
