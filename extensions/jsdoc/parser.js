import { JSDocTypeParser } from './type-parser.js';

const TAG_PATTERN = /^\s*\*?\s*@([\w-]+)\b(.*)$/;

function parseTag(name, body, start, end, diagnostics) {
  const tag = { name, description: '', start, end };
  const typed = body.match(/^\s*\{([^}]*)\}\s*(.*)$/s);
  if (typed) {
    const parsed = JSDocTypeParser.parse(typed[1].trim());
    tag.type = parsed.type;
    for (const item of parsed.diagnostics) diagnostics.push({
      message: item.message, start: start + item.offset, end: Math.min(end, start + item.offset + 1),
      severity: 'warning', code: 'jsdoc-invalid-type', source: 'JSDoc'
    });
    body = typed[2];
  }
  if (['param','arg','argument','property','prop'].includes(name)) {
    const match = body.match(/^([\[\]\w$.-]+)(?:\s+-\s*)?(.*)$/s);
    if (match) {
      tag.namePath = match[1].replace(/^\[|\]$/g, '');
      tag.optional = match[1].startsWith('[');
      tag.description = match[2].trim();
    } else tag.description = body.trim();
  } else if (['typedef','callback','template'].includes(name)) {
    const match = body.match(/^([\w$.-]+)?(?:\s+-\s*)?(.*)$/s);
    if (match) { tag.namePath = match[1] || null; tag.description = match[2].trim(); }
  } else tag.description = body.trim();
  return Object.freeze(tag);
}

export function parseJSDoc(source) {
  source = String(source ?? '');
  const docs = [];
  const diagnostics = [];
  const pattern = /\/\*\*[\s\S]*?\*\//g;
  let match;
  while ((match = pattern.exec(source))) {
    const raw = match[0];
    const lines = raw.split(/\r?\n/);
    const tags = [];
    let description = '';
    let offset = match.index;
    for (let index = 0; index < lines.length; index++) {
      const line = lines[index];
      const lineOffset = offset;
      const normalized = line.replace(/^\s*\/\*\*?/, '').replace(/\*\/\s*$/, '');
      const found = normalized.match(TAG_PATTERN);
      if (found) {
        const tagStart = lineOffset + line.indexOf('@');
        tags.push(parseTag(found[1], found[2], tagStart, lineOffset + line.length, diagnostics));
      } else if (index > 0 && index < lines.length - 1) {
        const text = normalized.replace(/^\s*\*?\s?/, '').trim();
        if (text && !tags.length) description += (description ? '\n' : '') + text;
      }
      const separator = raw[offset + line.length] === '\r' ? 2 : raw[offset + line.length] === '\n' ? 1 : 0;
      offset += line.length + separator;
    }
    docs.push(Object.freeze({
      start: match.index, end: match.index + raw.length, raw,
      description, tags: Object.freeze(tags)
    }));
  }
  return Object.freeze({
    docs: Object.freeze(docs),
    diagnostics: Object.freeze(diagnostics)
  });
}

export default parseJSDoc;
