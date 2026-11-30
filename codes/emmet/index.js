import { parseEmmet } from './parser.js';
import { generateHTML } from './generator.js';

export function expandEmmet(abbreviation, {
  indent = '  ',
  options = {}
} = {}) {
  const value = String(abbreviation ?? '').trim();
  if (!value || value.length > 500) return null;
  const snippet = options.snippets?.[value];
  if (snippet && typeof snippet.text === 'string') {
    return Object.freeze({
      text: snippet.text,
      cursorOffset: Number.isInteger(snippet.cursorOffset)
        ? Math.max(0, Math.min(snippet.text.length, snippet.cursorOffset))
        : snippet.text.length
    });
  }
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
