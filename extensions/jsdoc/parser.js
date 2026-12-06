import { JSDocTypeParser } from './type-parser.js';

const TAG_PATTERN = /^\s*\*?\s*@([\w-]+)\b(.*)$/;

function extractType(body) {
  const source = String(body ?? '');
  const leading = source.match(/^\s*/)?.[0].length ?? 0;
  if (source[leading] !== '{') return null;
  let depth = 0;
  let quote = null;
  let escaped = false;
  for (let index = leading; index < source.length; index++) {
    const char = source[index];
    if (quote) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === quote) quote = null;
      continue;
    }
    if (char === "'" || char === '"' || char === '`') { quote = char; continue; }
    if (char === '{') depth++;
    else if (char === '}' && --depth === 0) {
      return { expression: source.slice(leading + 1, index).trim(), rest: source.slice(index + 1).trimStart() };
    }
  }
  return null;
}

function parseNameAndDescription(body) {
  const source = String(body ?? '').trimStart();
  if (source.startsWith('[')) {
    let depth = 0;
    let quote = null;
    let escaped = false;
    for (let index = 0; index < source.length; index++) {
      const char = source[index];
      if (quote) {
        if (escaped) escaped = false;
        else if (char === '\\') escaped = true;
        else if (char === quote) quote = null;
        continue;
      }
      if (char === "'" || char === '"' || char === '`') { quote = char; continue; }
      if (char === '[') depth++;
      else if (char === ']' && --depth === 0) {
        const inner = source.slice(1, index);
        const equals = inner.indexOf('=');
        return {
          namePath: (equals < 0 ? inner : inner.slice(0, equals)).trim(),
          optional: true,
          defaultValue: equals < 0 ? null : inner.slice(equals + 1).trim(),
          description: source.slice(index + 1).replace(/^\s*-?\s*/, '').trim()
        };
      }
    }
  }
  const match = /^([\w$.-]+)(?:\s+-\s*|\s+)?([\s\S]*)$/.exec(source);
  return match
    ? { namePath: match[1], optional: false, defaultValue: null, description: match[2].trim() }
    : { namePath: null, optional: false, defaultValue: null, description: source };
}

function parseTag(name, body, start, end, diagnostics) {
  const tag = { name, description: '', start, end };
  const typed = extractType(body);
  if (typed) {
    const parsed = JSDocTypeParser.parse(typed.expression);
    tag.type = parsed.type;
    for (const item of parsed.diagnostics) diagnostics.push({
      message: item.message, start: start + item.offset, end: Math.min(end, start + item.offset + 1),
      severity: 'warning', code: 'jsdoc-invalid-type', source: 'JSDoc'
    });
    body = typed.rest;
  }
  if (['param','arg','argument','property','prop'].includes(name)) {
    Object.assign(tag, parseNameAndDescription(body));
  } else if (['typedef','callback','template'].includes(name)) {
    const match = /^([\w$.-]+)?(?:\s+-\s*)?([\s\S]*)$/.exec(body.trim());
    if (match) { tag.namePath = match[1] || null; tag.description = match[2].trim(); }
  } else tag.description = String(body ?? '').trim();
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
    docs.push(Object.freeze({ start: match.index, end: match.index + raw.length, raw, description, tags: Object.freeze(tags) }));
  }
  return Object.freeze({ docs: Object.freeze(docs), diagnostics: Object.freeze(diagnostics) });
}

export default parseJSDoc;
