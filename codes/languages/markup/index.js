import { MarkupLexer } from '../../lexers/markup.js';
import { MarkupParser } from '../../parsers/markup.js';

export const MarkupLanguage = Object.freeze({
  id: 'markup',
  lexer: MarkupLexer,
  parser: MarkupParser,
  styles: Object.freeze({
    tag: 'var(--one-class)', 'tag-bracket': 'var(--one-punc)',
    attribute: 'var(--one-property)', 'attribute-equals': 'var(--one-punc)',
    string: 'var(--one-string)', 'unquoted-attribute': 'var(--one-string)',
    comment: 'var(--one-comment)', doctype: 'var(--one-keyword)',
    declaration: 'var(--one-keyword)', entity: 'var(--one-number)',
    text: 'var(--one-fg)', invalid: 'var(--one-error)'
  }),
  editor: Object.freeze({
    indent: Object.freeze({
      increase: /^\s*<(?!\/|!|\?)[\w:-]+\b[^>]*>\s*$/,
      decrease: /^\s*<\/[\w:-]+\s*>/
    }),
    pairs: Object.freeze({
      enabled: true,
      rules: Object.freeze([{
        type: 'function',
        keys: Object.freeze(['>']),
        match: ({ before, event }) => {
          if (event.key !== '>') return null;
          const match = before.match(/<([A-Za-z][\w:-]*)(?:\s[^<>]*)?$/);
          if (!match || /\/$/.test(before)) return null;
          return { open: '>', close: `</${match[1]}>`, cursorOffset: 1 };
        }
      }])
    }),
    comments: Object.freeze({
      enabled: true,
      rules: Object.freeze([Object.freeze({
        type: 'function',
        match: () => ({
          block: Object.freeze(['<!--', '-->']),
          blockPadding: ' ',
          emptyBlockContent: ''
        })
      })])
    }),
    completion: Object.freeze({}), formatting: Object.freeze({})
  }),
  completion: Object.freeze({ rules: Object.freeze([]) })
});

export default MarkupLanguage;
