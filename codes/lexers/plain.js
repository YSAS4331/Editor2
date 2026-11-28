import { Lexer } from './lexer.js';

export class PlainLexer extends Lexer {
  static langMap = ['plain', 'text', 'txt'];
  static styles = Object.freeze({});

  static tokenize(source) {
    if (!source.length) return [];
    return [this.createToken(source, 'plain', 0, source.length)];
  }
}

export default PlainLexer;
