import { Parser } from './parser.js';

export class PlainParser extends Parser {
  static langMap = ['plain', 'text', 'txt'];

  static parse(tokens, source) {
    const ast = this.createNode('Document', 0, source.length, {
      children: source.length
        ? [this.createNode('Text', 0, source.length, { value: source })]
        : []
    });
    return this.createResult(ast);
  }
}

export default PlainParser;
