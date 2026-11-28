import { Lexer } from './lexer.js';

export class JSONLexer extends Lexer {
  static langMap = ['json', 'jsonc'];
  static keywords = Object.freeze(['true', 'false', 'null']);
  static editor = Object.freeze({
    indent: Object.freeze({
      enabled: true,
      tabSize: 2,
      insertSpaces: true,
      rules: Object.freeze([
        ...['{', '[', '('].map(open => Object.freeze({
          type: 'string',
          open,
          close: ({ '{': '}', '[': ']', '(': ')' })[open],
          indent: 1
        }))
      ])
    }),
    pairs: Object.freeze({
      enabled: true,
      rules: Object.freeze([
        ...['{', '['].map(open => Object.freeze({
          type: 'string',
          open,
          close: open === '{' ? '}' : ']'
        })),
        Object.freeze({
          type: 'string',
          open: '"',
          close: '"',
          skipIfNext: true,
          notIn: Object.freeze(['string', 'property', 'comment'])
        })
      ])
    }),
    completion: Object.freeze({}),
    comments: Object.freeze({}),
    formatting: Object.freeze({})
  });
  static styles = Object.freeze({
    property: 'var(--one-ident)',
    string: 'var(--one-string)',
    number: 'var(--one-number)',
    boolean: 'var(--one-keyword)',
    punctuation: 'var(--one-punc)',
    comment: 'var(--one-comment)'
  });

  static tokenize(source) {
    const tokens = [];
    let i = 0;
    while (i < source.length) {
      const start = i;
      const char = source[i];
      if (/\s/.test(char)) {
        i++;
        while (i < source.length && /\s/.test(source[i])) i++;
        tokens.push(this.createToken(source, 'plain', start, i));
        continue;
      }

      if (char === '/' && source[i + 1] === '/' ) {
        i += 2;
        while (i < source.length && source[i] !== '\n') i++;
        tokens.push(this.createToken(source, 'comment', start, i));
        continue;
      }
      if (char === '/' && source[i + 1] === '*') {
        i += 2;
        while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) i++;
        i = Math.min(source.length, i + 2);
        tokens.push(this.createToken(source, 'comment', start, i));
        continue;
      }
      if (char === '"') {
        i++;
        while (i < source.length) {
          if (source[i] === '\\') { i += 2; continue; }
          if (source[i] === '"') { i++; break; }
          i++;
        }
        i = Math.min(i, source.length);
        let lookahead = i;
        while (/\s/.test(source[lookahead] || '') && lookahead < source.length) lookahead++;
        const type = source[lookahead] === ':' ? 'property' : 'string';
        tokens.push(this.createToken(source, type, start, i));
        continue;
      }
      if (char === '-' || /[0-9]/.test(char)) {
        const match = source.slice(i).match(/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/);
        if (match?.[0]) {
          i += match[0].length;
          tokens.push(this.createToken(source, 'number', start, i));
          continue;
        }
      }
      if (/[A-Za-z]/.test(char)) {
        i++;
        while (/[A-Za-z]/.test(source[i] || '')) i++;
        const word = source.slice(start, i);
        tokens.push(this.createToken(source,
          word === 'true' || word === 'false' || word === 'null' ? 'boolean' : 'plain',
          start, i));
        continue;
      }
      i++;
      tokens.push(this.createToken(source,
        '{}[]:,'.includes(char) ? 'punctuation' : 'plain', start, i));
    }
    return tokens;
  }
}

export default JSONLexer;
