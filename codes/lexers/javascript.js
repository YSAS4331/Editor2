import { Lexer } from './lexer.js';

const KEYWORDS = new Set([
  'break','case','catch','class','const','continue','debugger','default',
  'delete','do','else','export','extends','finally','for','function','if',
  'import','in','instanceof','new','return','super','switch','this','throw',
  'try','typeof','var','void','while','with'
]);
const CONTEXTUAL_KEYWORDS = new Set([
  'as','async','await','from','get','of','set','static','target','using',
  'yield'
]);
const LITERALS = new Set(['true','false','null']);
const OPERATORS = [
  '>>>=','**=','&&=','||=','??=','===','!==','>>>','<<=','>>=','...',
  '=>','==','!=','<=','>=','++','--','&&','||','??','?.','+=','-=',
  '*=','/=','%=','**','<<','>>','&=','|=','^=','+','-','*','/','%',
  '&','|','^','!','~','=','<','>','?'
].sort((a,b)=>b.length-a.length);
const PUNCTUATION = new Set(['(',')','{','}','[',']',';',',','. ','.',':']);
const REGEX_PREFIX_KEYWORDS = new Set([
  'return','throw','case','delete','void','typeof','instanceof','in',
  'of','yield','await','else','do'
]);
const identifierStart = /^[$_\p{ID_Start}]$/u;
const identifierPart = /^[$_\u200C\u200D\p{ID_Continue}]$/u;
const isDigit = c => c >= '0' && c <= '9';
const isHex = c => !!c && /[0-9a-f]/i.test(c);
const isBinary = c => c === '0' || c === '1';
const isOctal = c => c >= '0' && c <= '7';
const canStartRegex = previous => {
  if (!previous) return true;
  if (previous.type === 'identifier' || previous.type === 'number' ||
      previous.type === 'string' || previous.type === 'template' ||
      previous.type === 'regex' || previous.type === 'boolean') return false;
  if (previous.type === 'keyword' && !REGEX_PREFIX_KEYWORDS.has(previous.value)) {
    return previous.value === 'this' || previous.value === 'super' ? false : true;
  }
  return ![')',']','}','++','--'].includes(previous.value);
};

export class JavaScriptLexer extends Lexer {
  static langMap = ['js', 'javascript', 'mjs', 'cjs'];
  static styles = Object.freeze({
    keyword: 'var(--one-keyword)',
    contextualKeyword: 'var(--one-keyword)',
    string: 'var(--one-string)',
    template: 'var(--one-string)',
    number: 'var(--one-number)',
    comment: 'var(--one-comment)',
    operator: 'var(--one-punc)',
    punctuation: 'var(--one-punc)',
    boolean: 'var(--one-keyword)',
    identifier: 'var(--one-fg)',
    regex: 'var(--one-string)',
    invalid: 'var(--one-error)'
  });

  static tokenize(source, context = {}) {
    if (typeof source !== 'string') throw new TypeError('source must be a string');
    const tokens = [];
    let previous = null;

    const push = (type, start, end) => {
      if (end <= start) return null;
      const token = this.createToken(source, type, start, end);
      tokens.push(token);
      if (!['plain','comment'].includes(type)) previous = token;
      return token;
    };

    const scanString = (start, quote) => {
      let i = start + 1;
      while (i < source.length) {
        const c = source[i];
        if (c === quote) return { end: i + 1, valid: true };
        if (c === '\\\\') {
          i++;
          if (i < source.length && source[i] === '\\r' && source[i + 1] === '\\n') i += 2;
          else if (i < source.length) i++;
          continue;
        }
        if (c === '\\n' || c === '\\r') return { end: i, valid: false };
        i++;
      }
      return { end: source.length, valid: false };
    };

    const scanNumber = start => {
      let i = start;
      const consumeDigits = predicate => {
        let count = 0;
        while (i < source.length) {
          if (predicate(source[i])) { i++; count++; }
          else if (source[i] === '_' && count > 0 && predicate(source[i + 1])) i++;
          else break;
        }
        return count;
      };
      if (source[i] === '0' && /[xX]/.test(source[i + 1] || '')) {
        i += 2; const n = consumeDigits(isHex);
        return { end: i, valid: n > 0 && !/[\w$]/.test(source[i] || '') };
      }
      if (source[i] === '0' && /[bB]/.test(source[i + 1] || '')) {
        i += 2; const n = consumeDigits(isBinary);
        return { end: i, valid: n > 0 && !/[\w$]/.test(source[i] || '') };
      }
      if (source[i] === '0' && /[oO]/.test(source[i + 1] || '')) {
        i += 2; const n = consumeDigits(isOctal);
        return { end: i, valid: n > 0 && !/[\w$]/.test(source[i] || '') };
      }
      if (source[i] !== '.') consumeDigits(isDigit);
      if (source[i] === '.') { i++; consumeDigits(isDigit); }
      if (/[eE]/.test(source[i] || '')) {
        const exponent = i++;
        if (/[+-]/.test(source[i] || '')) i++;
        if (!isDigit(source[i])) return { end: Math.max(i, exponent + 1), valid: false };
        consumeDigits(isDigit);
      }
      if (source[i] === 'n') {
        i++;
        return { end: i, valid: !source.slice(start,i-1).includes('.') &&
          !/[eE]/.test(source.slice(start,i-1)) };
      }
      return { end: i, valid: true };
    };

    const scanRegex = start => {
      let i = start + 1;
      let inClass = false;
      while (i < source.length) {
        const c = source[i];
        if (c === '\\\\') { i += 2; continue; }
        if (c === '\\n' || c === '\\r') return null;
        if (c === '[') inClass = true;
        else if (c === ']') inClass = false;
        else if (c === '/' && !inClass) {
          i++;
          while (i < source.length && identifierPart.test(source[i])) i++;
          return i;
        }
        i++;
      }
      return null;
    };

    const scanTemplate = start => {
      let i = start + 1;
      while (i < source.length) {
        if (source[i] === '\\\\') { i += 2; continue; }
        if (source[i] === '`') return { end: i + 1, closed: true };
        if (source[i] === '$' && source[i + 1] === '{') return { end: i, expression: true };
        i++;
      }
      return { end: source.length, closed: false };
    };

    const scanCode = (start, stopAtTemplateBrace = false) => {
      let i = start;
      let braceDepth = 0;
      while (i < source.length) {
        const begin = i;
        const c = source[i];
        const n = source[i + 1];

        if (/\s/u.test(c)) {
          i++;
          while (i < source.length && /\s/u.test(source[i])) i++;
          push('plain', begin, i);
          continue;
        }
        if (stopAtTemplateBrace && c === '}' && braceDepth === 0) {
          push('punctuation', i, i + 1);
          return i + 1;
        }
        if (c === '/' && n === '/') {
          i += 2;
          while (i < source.length && source[i] !== '\\n' && source[i] !== '\\r') i++;
          push('comment', begin, i);
          continue;
        }
        if (c === '/' && n === '*') {
          i += 2;
          while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) i++;
          const closed = i < source.length;
          if (closed) i += 2;
          push(closed ? 'comment' : 'invalid', begin, i);
          continue;
        }
        if (c === "'" || c === '"') {
          const result = scanString(i, c);
          i = result.end;
          push(result.valid ? 'string' : 'invalid', begin, i);
          continue;
        }
        if (c === '`') {
          let cursor = i;
          let closed = false;
          while (cursor < source.length) {
            const part = scanTemplate(cursor);
            if (part.end > cursor) push('template', cursor, part.end);
            cursor = part.end;
            if (part.closed) { closed = true; break; }
            if (!part.expression) break;
            push('punctuation', cursor, cursor + 2);
            cursor += 2;
            cursor = scanCode(cursor, true);
          }
          i = cursor;
          if (!closed && i >= source.length && tokens.at(-1)?.type !== 'invalid') {
            // The final template segment is marked invalid when its closing backtick is absent.
            const last = tokens.at(-1);
            if (last?.type === 'template') tokens[tokens.length - 1] =
              Object.freeze({ ...last, type: 'invalid' });
          }
          continue;
        }
        if (c === '/' && canStartRegex(previous)) {
          const end = scanRegex(i);
          if (end !== null) {
            i = end;
            push('regex', begin, i);
            continue;
          }
        }
        if (isDigit(c) || (c === '.' && isDigit(n))) {
          const result = scanNumber(i);
          i = Math.max(result.end, i + 1);
          push(result.valid ? 'number' : 'invalid', begin, i);
          continue;
        }
        if (c === '#' && identifierStart.test(n || '')) {
          i += 2;
          while (i < source.length && identifierPart.test(source[i])) i++;
          push('identifier', begin, i);
          continue;
        }
        if (identifierStart.test(c)) {
          i++;
          while (i < source.length && identifierPart.test(source[i])) i++;
          const word = source.slice(begin, i);
          const type = LITERALS.has(word) ? 'boolean' :
            KEYWORDS.has(word) ? 'keyword' :
            CONTEXTUAL_KEYWORDS.has(word) ? 'contextualKeyword' : 'identifier';
          push(type, begin, i);
          continue;
        }
        const operator = OPERATORS.find(value => source.startsWith(value, i));
        if (operator) {
          i += operator.length;
          push('operator', begin, i);
          continue;
        }
        if (PUNCTUATION.has(c)) {
          i++;
          push('punctuation', begin, i);
          if (c === '{') braceDepth++;
          else if (c === '}' && braceDepth > 0) braceDepth--;
          continue;
        }
        i++;
        push('invalid', begin, i);
      }
      return i;
    };

    scanCode(0);
    return this.validateTokens(source, tokens);
  }
}

export default JavaScriptLexer;
