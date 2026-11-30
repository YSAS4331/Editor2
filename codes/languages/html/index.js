import { HTMLLexer } from '../../lexers/html.js';
import { HTMLParser } from '../../parsers/html.js';

export const HTMLLanguage = Object.freeze({
  id: 'html',
  extends: 'markup',
  embeddedLanguages: Object.freeze({
    script: Object.freeze({
      default: 'javascript',
      types: Object.freeze({
        'application/json': 'json',
        'application/ld+json': 'json',
        'importmap': 'json'
      })
    }),
    style: Object.freeze({ default: 'css' })
  }),
  aliases: Object.freeze(['htm', 'xhtml']),
  lexer: HTMLLexer,
  parser: HTMLParser,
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
        match: ({ before, event }) => {
          if (event.key !== '>') return null;
          const match = before.match(/<([A-Za-z][\w:-]*)(?:\s[^<>]*)?$/);
          if (!match || /\/$/.test(before)) return null;
          const tagName = match[1];
          const voidElements = new Set(['area','base','br','col','embed','hr','img','input','link','meta','param','source','track','wbr']);
          if (voidElements.has(tagName.toLowerCase())) return null;
          return { open: '>', close: `</${tagName}>`, cursorOffset: 1 };
        }
      }])
    }),
    comments: Object.freeze({ line: null, block: Object.freeze(['<!--', '-->']) }),
    completion: Object.freeze({}), formatting: Object.freeze({})
  }),
  completion: Object.freeze({ rules: Object.freeze([]) })
});

export default HTMLLanguage;
