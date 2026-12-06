import { JSONLexer } from '../../lexers/json.js';
import { JSONParser } from '../../parsers/json.js';
import { collectFoldingRanges } from '../folding.js';

const FOLDABLE_NODES = new Set(['Object', 'Array']);

export const JSONLanguage = Object.freeze({
  id: 'json',
  aliases: Object.freeze([]),
  lexer: JSONLexer,
  parser: JSONParser,
  extensions: Object.freeze({
    BracketPairColorizer: Object.freeze({ enabled: true })
  }),
  styles: Object.freeze({
    property: 'var(--one-ident)', string: 'var(--one-string)',
    number: 'var(--one-number)', boolean: 'var(--one-keyword)',
    punctuation: 'var(--one-punc)', comment: 'var(--one-comment)'
  }),
  editor: Object.freeze({
    folding: Object.freeze({
      enabled: true,
      getRanges: ({ ast, source }) =>
        collectFoldingRanges(ast, source, FOLDABLE_NODES)
    }),
    indent: Object.freeze({
      enabled: true, tabSize: 2, insertSpaces: true,
      rules: Object.freeze(['{', '[', '('].map(open => Object.freeze({
        type: 'string', open, close: ({ '{': '}', '[': ']', '(': ')' })[open], indent: 1
      })))
    }),
    pairs: Object.freeze({
      enabled: true,
      rules: Object.freeze([
        ...['{', '['].map(open => Object.freeze({ type: 'string', open, close: open === '{' ? '}' : ']' })),
        Object.freeze({ type: 'string', open: '"', close: '"', skipIfNext: true,
          notIn: Object.freeze(['string', 'property', 'comment']) })
      ])
    }),
    completion: Object.freeze({}), comments: Object.freeze({ enabled: false, rules: Object.freeze([]) }), formatting: Object.freeze({})
  }),
  completion: Object.freeze({
    keywords: Object.freeze(['true', 'false', 'null']),
    contextualKeywords: Object.freeze([]), literals: Object.freeze([]), globals: Object.freeze([]),
    rules: Object.freeze([])
  })
});

export default JSONLanguage;
