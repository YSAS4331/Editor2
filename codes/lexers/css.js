import { Lexer } from './lexer.js';

function scanName(source, start) {
  let i = start;
  while (i < source.length) {
    if (/[-_a-z0-9]/i.test(source[i]) || source.charCodeAt(i) >= 0x80) { i++; continue; }
    if (source[i] === '\\' && i + 1 < source.length) {
      i++;
      if (/[0-9a-f]/i.test(source[i])) {
        let count = 0;
        while (i < source.length && count < 6 && /[0-9a-f]/i.test(source[i])) { i++; count++; }
        if (/\s/.test(source[i] || '')) i++;
      } else i++;
      continue;
    }
    break;
  }
  return i;
}

function scanSegmentEnd(source, start) {
  let parens = 0, brackets = 0, quote = '', comment = false;
  for (let i = start; i < source.length; i++) {
    const c = source[i], next = source[i + 1];
    if (comment) {
      if (c === '*' && next === '/') { comment = false; i++; }
      continue;
    }
    if (quote) {
      if (c === '\\') { i++; continue; }
      if (c === quote) quote = '';
      continue;
    }
    if (c === '/' && next === '*') { comment = true; i++; continue; }
    if (c === '"' || c === "'") { quote = c; continue; }
    if (c === '(') parens++;
    else if (c === ')') parens = Math.max(0, parens - 1);
    else if (c === '[') brackets++;
    else if (c === ']') brackets = Math.max(0, brackets - 1);
    else if (!parens && !brackets && (c === '{' || c === '}' || c === ';')) return { end: i, delimiter: c };
  }
  return { end: source.length, delimiter: '' };
}

function hasTopLevelColon(source, start, end) {
  let parens = 0, brackets = 0, quote = '', comment = false;
  for (let i = start; i < end; i++) {
    const c = source[i], next = source[i + 1];
    if (comment) { if (c === '*' && next === '/') { comment = false; i++; } continue; }
    if (quote) { if (c === '\\\\') { i++; continue; } if (c === quote) quote = ''; continue; }
    if (c === '/' && next === '*') { comment = true; i++; continue; }
    if (c === '"' || c === "'") { quote = c; continue; }
    if (c === '(') parens++;
    else if (c === ')') parens = Math.max(0, parens - 1);
    else if (c === '[') brackets++;
    else if (c === ']') brackets = Math.max(0, brackets - 1);
    else if (c === ':' && !parens && !brackets) return true;
  }
  return false;
}

export class CSSLexer extends Lexer {
  static langMap = ['css'];

  static tokenize(source) {
    if (typeof source !== 'string') throw new TypeError('source must be a string');
    const tokens = [];
    const push = (type, start, end) => {
      if (end > start) tokens.push(this.createToken(source, type, start, end));
    };

    const emitSegment = (start, end, role) => {
      let i = start;
      const colon = role === 'declaration' ? source.indexOf(':', start) : -1;
      const split = colon >= start && colon < end ? colon : -1;
      while (i < end) {
        const begin = i, c = source[i], next = source[i + 1];
        if (/\s/.test(c)) {
          while (i < end && /\s/.test(source[i])) i++;
          push('whitespace', begin, i);
          continue;
        }
        if (c === '/' && next === '*') {
          const close = source.indexOf('*/', i + 2);
          i = close < 0 || close + 2 > end ? end : close + 2;
          push('comment', begin, i);
          continue;
        }
        if (c === '"' || c === "'") {
          const quote = c; i++;
          while (i < end) {
            if (source[i] === '\\') { i += 2; continue; }
            if (source[i++] === quote) break;
          }
          push('string', begin, Math.min(i, end));
          continue;
        }
        if (role === 'at-rule' && c === '@') {
          i = scanName(source, i + 1);
          push('at-keyword', begin, i);
          continue;
        }
        if (c === '#' && i + 1 < end) {
          i = scanName(source, i + 1);
          push('hash', begin, i);
          continue;
        }
        if (/[0-9.]/.test(c) && (/[0-9]/.test(c) || /[0-9]/.test(next || ''))) {
          i++;
          while (i < end && /[0-9.eE+-]/.test(source[i])) {
            if ((source[i] === '+' || source[i] === '-') && !/[eE]/.test(source[i - 1])) break;
            i++;
          }
          const numberEnd = i;
          if (source[i] === '%') i++;
          else if (/[a-z_-]/i.test(source[i] || '')) i = scanName(source, i);
          push(i > numberEnd ? 'dimension' : 'number', begin, i);
          continue;
        }
        if (c === '!' && /^!\s*important\b/i.test(source.slice(i, end))) {
          const match = source.slice(i, end).match(/^!\s*important\b/i);
          i += match[0].length;
          push('important', begin, i);
          continue;
        }
        if (/[a-z_-]/i.test(c) || source.charCodeAt(i) >= 0x80 || c === '\\') {
          i = scanName(source, i);
          if (source[i] === '(' && i < end) {
            push(role === 'declaration' && split >= 0 && begin > split ? 'function' : 'selector-function', begin, i);
          } else {
            const type = role === 'declaration'
              ? (split >= 0 && begin < split ? 'property' : 'value')
              : role === 'selector' ? 'selector' : 'at-rule-value';
            push(type, begin, i);
          }
          continue;
        }
        i++;
        const type = c === ':' || c === ';' || c === ',' || c === '{' || c === '}' ||
          c === '(' || c === ')' || c === '[' || c === ']' ? 'punctuation' :
          role === 'selector' ? 'selector-punctuation' :
          role === 'declaration' && begin === split ? 'punctuation' : 'operator';
        push(type, begin, i);
      }
    };

    const stack = [{ kind: 'stylesheet' }];
    let i = 0;
    while (i < source.length) {
      const c = source[i];
      if (/\s/.test(c)) {
        const start = i++;
        while (i < source.length && /\s/.test(source[i])) i++;
        push('whitespace', start, i);
        continue;
      }
      if (source.startsWith('/*', i)) {
        const start = i, close = source.indexOf('*/', i + 2);
        i = close < 0 ? source.length : close + 2;
        push('comment', start, i);
        continue;
      }
      if (c === '{') { push('punctuation', i, ++i); stack.push({ kind: 'rule' }); continue; }
      if (c === '}') { push('punctuation', i, ++i); if (stack.length > 1) stack.pop(); continue; }
      if (c === ';') { push('punctuation', i, ++i); continue; }

      const { end, delimiter } = scanSegmentEnd(source, i);
      const raw = source.slice(i, end);
      const trimmed = raw.trimStart();
      const parentKind = stack.at(-1).kind;
      const role = trimmed.startsWith('@') ? 'at-rule' :
        delimiter === '{' || parentKind === 'stylesheet' || parentKind === 'rules'
          ? 'selector'
          : parentKind === 'mixed'
            ? (hasTopLevelColon(source, i, end) ? 'declaration' : 'selector')
            : 'declaration';
      emitSegment(i, end, role);
      i = end;
      if (delimiter === '{') {
        push('punctuation', i, i + 1);
        const isAtRule = trimmed.startsWith('@');
        const atRuleName = isAtRule ? trimmed.match(/^@([\w-]+)/)?.[1]?.toLowerCase() : null;
        const parentKind = stack.at(-1).kind;
        const descriptorRule = ['font-face', 'page', 'property', 'counter-style'].includes(atRuleName);
        stack.push({
          kind: isAtRule
            ? (descriptorRule ? 'declarations' :
              parentKind === 'declarations' || parentKind === 'mixed' ? 'mixed' : 'rules')
            : 'declarations'
        });
        i++;
      } else if (delimiter === ';' || delimiter === '}') {
        if (delimiter === ';') { push('punctuation', i, i + 1); i++; }
      } else break;
    }
    return this.validateTokens(source, tokens);
  }
}

export default CSSLexer;
