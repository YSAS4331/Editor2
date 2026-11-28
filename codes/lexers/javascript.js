import { Lexer } from './lexer.js';

const KEYWORDS = new Set([
  'as','async','await','break','case','catch','class','const','continue',
  'debugger','default','delete','do','else','export','extends','false',
  'finally','for','from','function','get','if','import','in','instanceof',
  'let','new','null','of','return','set','static','super','switch','this',
  'throw','true','try','typeof','var','void','while','with','yield'
]);
const OPERATORS = [
  '===','!==','>>>','**=','&&=','||=','??=','=>','==','!=','<=','>=',
  '++','--','&&','||','??','?.','+=','-=','*=','/=','%=','**','<<','>>',
  '&=','|=','^=','...'
];

export class JavaScriptLexer extends Lexer {
  static langMap = ['js', 'javascript', 'mjs', 'cjs'];
  static styles = Object.freeze({
    keyword: 'var(--one-keyword)',
    string: 'var(--one-string)',
    number: 'var(--one-number)',
    comment: 'var(--one-comment)',
    operator: 'var(--one-punc)',
    punctuation: 'var(--one-punc)',
    boolean: 'var(--one-keyword)'
  });

  static tokenize(source) {
    const tokens = [];
    const push = (type, start, end) => {
      if (end > start) tokens.push(this.createToken(source, type, start, end));
    };

    let i = 0;
    while (i < source.length) {
      const start = i;
      const char = source[i];
      const next = source[i + 1];

      if (/\s/.test(char)) {
        i++;
        while (i < source.length && /\s/.test(source[i])) i++;
        push('plain', start, i);
        continue;
      }

      if (char === '/' && next === '/') {
        i += 2;
        while (i < source.length && source[i] !== '\n') i++;
        push('comment', start, i);
        continue;
      }
      if (char === '/' && next === '*') {
        i += 2;
        while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) i++;
        i = Math.min(source.length, i + 2);
        push('comment', start, i);
        continue;
      }

      if (char === '"' || char === "'" || char === '`') {
        const quote = char;
        i++;
        while (i < source.length) {
          if (source[i] === '\\') { i += 2; continue; }
          if (source[i] === quote) { i++; break; }
          i++;
        }
        push('string', start, Math.min(i, source.length));
        continue;
      }

      if (/[0-9]/.test(char) || (char === '.' && /[0-9]/.test(next || ''))) {
        const match = source.slice(i).match(/^(?:0[xX][\da-fA-F](?:_?[\da-fA-F])*|0[bB][01](?:_?[01])*|0[oO][0-7](?:_?[0-7])*|(?:\d(?:_?\d)*)?(?:\.(?:\d(?:_?\d)*)?)?(?:[eE][+-]?\d(?:_?\d)*)?n?)/);
        if (match?.[0]) {
          i += match[0].length;
          push('number', start, i);
          continue;
        }
      }

      if (/[A-Za-z_$]/.test(char) || char.charCodeAt(0) > 127) {
        i++;
        while (i < source.length && /[\w$]/.test(source[i])) i++;
        const word = source.slice(start, i);
        push(KEYWORDS.has(word) ? (word === 'true' || word === 'false' || word === 'null' ? 'boolean' : 'keyword') : 'identifier', start, i);
        continue;
      }

      const operator = OPERATORS.find(value => source.startsWith(value, i));
      if (operator) {
        i += operator.length;
        push('operator', start, i);
        continue;
      }

      i++;
      push('(){}[];,.'.includes(char) ? 'punctuation' : 'operator', start, i);
    }
    return tokens;
  }
}

export default JavaScriptLexer;
