import { PlainLexer } from '../../lexers/plain.js';

export const PlainLanguage = Object.freeze({
  id: 'plain',
  aliases: Object.freeze(['text', 'txt']),
  lexer: PlainLexer,
  parser: null,
  styles: Object.freeze({}),
  editor: Object.freeze({}),
  completion: Object.freeze({ rules: Object.freeze([]) })
});

export default PlainLanguage;
