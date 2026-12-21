import { Parser } from './parser.js';

function freezeTree(node) {
  for (const [key, value] of Object.entries(node)) {
    if (Array.isArray(value)) {
      for (const child of value) {
        if (child && typeof child === 'object') freezeTree(child);
      }
      Object.freeze(value);
    } else if (value && typeof value === 'object') freezeTree(value);
  }
  return Object.freeze(node);
}

function scanDelimiter(source, start) {
  let parens = 0, brackets = 0, quote = '', comment = false;
  for (let i = start; i < source.length; i++) {
    const c = source[i], next = source[i + 1];
    if (comment) { if (c === '*' && next === '/') { comment = false; i++; } continue; }
    if (quote) { if (c === '\\') { i++; continue; } if (c === quote) quote = ''; continue; }
    if (c === '/' && next === '*') { comment = true; i++; continue; }
    if (c === '"' || c === "'") { quote = c; continue; }
    if (c === '(') parens++;
    else if (c === ')') parens = Math.max(0, parens - 1);
    else if (c === '[') brackets++;
    else if (c === ']') brackets = Math.max(0, brackets - 1);
    else if (!parens && !brackets && (c === '{' || c === '}' || c === ';')) {
      return { index: i, delimiter: c };
    }
  }
  return { index: source.length, delimiter: '' };
}

function findColon(source, start, end) {
  let parens = 0, brackets = 0, quote = '', comment = false;
  for (let i = start; i < end; i++) {
    const c = source[i], next = source[i + 1];
    if (comment) { if (c === '*' && next === '/') { comment = false; i++; } continue; }
    if (quote) { if (c === '\\') { i++; continue; } if (c === quote) quote = ''; continue; }
    if (c === '/' && next === '*') { comment = true; i++; continue; }
    if (c === '"' || c === "'") { quote = c; continue; }
    if (c === '(') parens++;
    else if (c === ')') parens = Math.max(0, parens - 1);
    else if (c === '[') brackets++;
    else if (c === ']') brackets = Math.max(0, brackets - 1);
    else if (c === ':' && !parens && !brackets) return i;
  }
  return -1;
}


function scanCSSName(source, start, end) {
  let i = start;
  while (i < end) {
    const code = source.charCodeAt(i);
    const c = source[i];
    if (/[a-z0-9_-]/i.test(c) || code >= 0x80) {
      i++;
      continue;
    }
    if (c === '\\' && i + 1 < end) {
      i++;
      if (/[0-9a-f]/i.test(source[i])) {
        let count = 0;
        while (i < end && count < 6 && /[0-9a-f]/i.test(source[i])) {
          i++;
          count++;
        }
        if (/\s/.test(source[i] || '')) i++;
      } else {
        i++;
      }
      continue;
    }
    break;
  }
  return i;
}

function parseCSSValue(source, start, end) {
  const parseSequence = (from, stop = '') => {
    const children = [];
    let i = from;

    const push = (type, nodeStart, nodeEnd, extra = {}) => {
      children.push({
        type,
        start: nodeStart,
        end: nodeEnd,
        raw: source.slice(nodeStart, nodeEnd),
        ...extra
      });
    };

    while (i < end) {
      const nodeStart = i;
      const c = source[i];
      const next = source[i + 1];

      if (stop && c === stop) return { children, end: i + 1, closed: true };

      if (/\s/.test(c)) {
        while (i < end && /\s/.test(source[i])) i++;
        push('Whitespace', nodeStart, i);
        continue;
      }

      if (c === '/' && next === '*') {
        const close = source.indexOf('*/', i + 2);
        i = close < 0 || close + 2 > end ? end : close + 2;
        push('Comment', nodeStart, i, { value: source.slice(nodeStart + 2, Math.max(nodeStart + 2, i - 2)) });
        continue;
      }

      if (c === '"' || c === "'") {
        const quote = c;
        i++;
        while (i < end) {
          if (source[i] === '\\') {
            i = Math.min(end, i + 2);
            continue;
          }
          if (source[i++] === quote) break;
        }
        push('String', nodeStart, i, {
          quote,
          value: source.slice(nodeStart + 1, source[i - 1] === quote ? i - 1 : i)
        });
        continue;
      }

      if (c === '(' || c === '[' || c === '{') {
        const close = c === '(' ? ')' : c === '[' ? ']' : '}';
        const nested = parseSequence(i + 1, close);
        i = nested.end;
        push('SimpleBlock', nodeStart, i, {
          associatedToken: c,
          closed: nested.closed,
          children: nested.children
        });
        continue;
      }

      if (c === ')' || c === ']' || c === '}') {
        push('Delim', i, ++i, { value: c });
        continue;
      }

      if (c === '#' && i + 1 < end) {
        i = scanCSSName(source, i + 1, end);
        if (i === nodeStart + 1) i++;
        push('Hash', nodeStart, i, { value: source.slice(nodeStart + 1, i) });
        continue;
      }

      if (c === '@' && i + 1 < end) {
        i = scanCSSName(source, i + 1, end);
        push('AtKeyword', nodeStart, i, { value: source.slice(nodeStart + 1, i) });
        continue;
      }

      const startsNumber = /[0-9]/.test(c) ||
        ((c === '+' || c === '-') && /[0-9.]/.test(next || '')) ||
        (c === '.' && /[0-9]/.test(next || ''));
      if (startsNumber) {
        const match = source.slice(i, end).match(/^[+-]?(?:\d*\.\d+|\d+\.?\d*)(?:[eE][+-]?\d+)?/);
        if (match) {
          i += match[0].length;
          const numberEnd = i;
          if (source[i] === '%') {
            i++;
            push('Percentage', nodeStart, i, { value: match[0], unit: '%' });
          } else {
            const unitEnd = scanCSSName(source, i, end);
            i = unitEnd;
            push(i > numberEnd ? 'Dimension' : 'Number', nodeStart, i, {
              value: match[0],
              unit: source.slice(numberEnd, i)
            });
          }
          continue;
        }
      }

      const nameEnd = scanCSSName(source, i, end);
      if (nameEnd > i) {
        i = nameEnd;
        const name = source.slice(nodeStart, i);
        if (source[i] === '(') {
          const nested = parseSequence(i + 1, ')');
          i = nested.end;
          push('Function', nodeStart, i, {
            name,
            children: nested.children,
            closed: nested.closed
          });
        } else {
          push('Ident', nodeStart, i, { value: name });
        }
        continue;
      }

      i++;
      push('Delim', nodeStart, i, { value: c });
    }

    return { children, end: i, closed: !stop };
  };

  return {
    type: 'ComponentValueList',
    start,
    end,
    children: parseSequence(start).children
  };
}

export class CSSParser extends Parser {
  static langMap = ['css'];

  static parse(tokens = [], source = '') {
    if (typeof source !== 'string') throw new TypeError('source must be a string');
    if (!Array.isArray(tokens)) throw new TypeError('tokens must be an array');
    const diagnostics = [];
    let cursor = 0;

    const skipTrivia = () => {
      while (cursor < source.length) {
        if (/\s/.test(source[cursor])) { cursor++; continue; }
        break;
      }
    };

    const parseList = (parentType, stopAtBrace = false, nestedDeclarationContext = false) => {
      const children = [];
      let sawNestedRule = false;
      let pendingDeclarations = [];

      const flushNestedDeclarations = () => {
        if (!pendingDeclarations.length) return;
        children.push({
          type: 'NestedDeclarations',
          start: pendingDeclarations[0].start,
          end: pendingDeclarations[pendingDeclarations.length - 1].end,
          declarations: pendingDeclarations
        });
        pendingDeclarations = [];
      };

      const append = node => {
        const shouldWrapDeclaration = node.type === 'Declaration' &&
          (nestedDeclarationContext || (parentType === 'Rule' && sawNestedRule));
        if (shouldWrapDeclaration) {
          pendingDeclarations.push(node);
          return;
        }
        flushNestedDeclarations();
        children.push(node);
        if ((node.type === 'Rule' || node.type === 'AtRule') &&
            (parentType === 'Rule' || nestedDeclarationContext)) {
          sawNestedRule = true;
        }
      };

      while (cursor < source.length) {
        skipTrivia();
        if (cursor >= source.length) break;
        if (source[cursor] === '}') {
          flushNestedDeclarations();
          if (stopAtBrace) { cursor++; return children; }
          diagnostics.push(this.createDiagnostic(
            'Unexpected closing brace.', cursor, cursor + 1,
            { code: 'css-unexpected-closing-brace' }
          ));
          cursor++;
          continue;
        }
        if (source.startsWith('/*', cursor)) {
          const start = cursor, close = source.indexOf('*/', cursor + 2);
          cursor = close < 0 ? source.length : close + 2;
          append({ type: 'Comment', start, end: cursor, value: source.slice(start, cursor) });
          continue;
        }
        if (source[cursor] === '@') {
          const start = cursor++;
          const nameStart = cursor;
          while (cursor < source.length && /[\w-]/.test(source[cursor])) cursor++;
          const name = source.slice(nameStart, cursor);
          const preludeStart = cursor;
          const boundary = scanDelimiter(source, cursor);
          const prelude = source.slice(preludeStart, boundary.index).trim();
          if (!name) diagnostics.push(this.createDiagnostic(
            'An at-rule name is required.', start, Math.max(start + 1, cursor),
            { code: 'css-missing-at-rule-name' }
          ));
          if (boundary.delimiter === '{') {
            cursor = boundary.index + 1;
            const nestedContext = parentType === 'Rule' || nestedDeclarationContext;
            const childrenOfRule = parseList('AtRule', true, nestedContext);
            append({
              type: 'AtRule', name, prelude, start,
              preludeStart, preludeEnd: boundary.index, blockStart: boundary.index,
              end: cursor, children: childrenOfRule
            });
          } else {
            cursor = boundary.delimiter === ';' ? boundary.index + 1 : boundary.index;
            append({
              type: 'AtRule', name, prelude, start,
              preludeStart, preludeEnd: boundary.index, end: cursor,
              children: []
            });
          }
          continue;
        }

        const start = cursor;
        const boundary = scanDelimiter(source, cursor);
        if (boundary.delimiter === '{') {
          const selectorEnd = boundary.index;
          const selector = source.slice(start, selectorEnd).trim();
          cursor = selectorEnd + 1;
          const declarations = parseList('Rule', true, false);
          append({
            type: 'Rule', selector, selectorStart: start, selectorEnd,
            start, blockStart: selectorEnd, end: cursor, children: declarations
          });
          continue;
        }

        const segmentEnd = boundary.index;
        const raw = source.slice(start, segmentEnd);
        const colon = findColon(source, start, segmentEnd);
        if (colon >= 0) {
          const property = source.slice(start, colon).trim();
          const valueRaw = source.slice(colon + 1, segmentEnd);
          const value = valueRaw.trim();
          const importantMatch = value.match(/!\s*important\s*$/i);
          const propertyStart = start + source.slice(start, colon).search(/\S|$/);
          const propertyEnd = propertyStart + property.length;
          const valueStart = colon + 1 + valueRaw.search(/\S|$/);
          const valueEnd = valueStart + value.length;
          if (!property) diagnostics.push(this.createDiagnostic(
            'A property name is required.', start, Math.max(start + 1, colon),
            { code: 'css-missing-property' }
          ));
          if (!value) diagnostics.push(this.createDiagnostic(
            'A property value is required.', colon, Math.min(segmentEnd, colon + 1),
            { code: 'css-missing-value' }
          ));
          append({
            type: 'Declaration', property, value,
            valueAst: parseCSSValue(source, valueStart, valueEnd),
            important: Boolean(importantMatch),
            start, propertyStart, propertyEnd, colon,
            valueStart, valueEnd, end: segmentEnd
          });
        } else if (raw.trim()) {
          diagnostics.push(this.createDiagnostic(
            parentType === 'Rule' ? 'A declaration requires a colon.' : 'Invalid top-level CSS rule.',
            start, segmentEnd,
            { code: 'css-missing-colon' }
          ));
        }
        cursor = boundary.delimiter === ';' ? boundary.index + 1 : boundary.index;
        if (boundary.delimiter === '}' && stopAtBrace) {
          flushNestedDeclarations();
          cursor++;
          return children;
        }
        if (boundary.delimiter === '}' && !stopAtBrace) {
          diagnostics.push(this.createDiagnostic(
            'Unexpected closing brace.', cursor, cursor + 1,
            { code: 'css-unexpected-closing-brace' }
          ));
          cursor++;
        }
      }
      flushNestedDeclarations();
      if (stopAtBrace) diagnostics.push(this.createDiagnostic(
        'A closing brace is missing.', Math.max(0, source.length - 1), source.length,
        { code: 'css-unclosed-block' }
      ));
      return children;
    };

    const children = parseList('Stylesheet', false);
    const ast = freezeTree({
      type: 'Stylesheet', start: 0, end: source.length, children
    });
    return this.createResult(ast, diagnostics);
  }
}

export default CSSParser;
