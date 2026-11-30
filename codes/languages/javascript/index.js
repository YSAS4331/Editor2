import { JavaScriptLexer } from '../../lexers/javascript.js';
import { JavaScriptParser } from '../../parsers/javascript.js';

export const JavaScriptLanguage = Object.freeze({
  id: 'javascript',
  aliases: Object.freeze(['js', 'mjs', 'cjs']),
  lexer: JavaScriptLexer,
  parser: JavaScriptParser,
  styles: Object.freeze({
    keyword: 'var(--one-keyword)', contextualKeyword: 'var(--one-keyword)',
    function: 'var(--one-function)', className: 'var(--one-class)',
    property: 'var(--one-property)', constant: 'var(--one-constant)',
    number: 'var(--one-number)', string: 'var(--one-string)',
    template: 'var(--one-string)', regex: 'var(--one-string)',
    comment: 'var(--one-comment)', punctuation: 'var(--one-punc)',
    operator: 'var(--one-punc)', boolean: 'var(--one-keyword)',
    null: 'var(--one-keyword)', invalid: 'var(--one-error)'
  }),
  editor: Object.freeze({
    indent: Object.freeze({
      enabled: true,
      tabSize: 2,
      insertSpaces: true,
      rules: Object.freeze(
        ...['{', '[', '('].map(open => Object.freeze({
          type: 'string',
          open,
          close: ({ '{': '}', '[': ']', '(': ')' })[open],
          indent: 1
        }))
      )
    }),
    pairs: Object.freeze({
      enabled: true,
      rules: Object.freeze([
        Object.freeze({
          type: 'function',
          match: context => context.event?.key === '{' &&
            context.before.endsWith('
  completion: Object.freeze({
    getContext: JavaScriptLexer.getCompletionContext,
    rules: JavaScriptLexer.completionRules,
    keywords: JavaScriptLexer.keywords,
    contextualKeywords: JavaScriptLexer.contextualKeywords,
    literals: JavaScriptLexer.literals,
    globals: JavaScriptLexer.globals
  })
});

export default JavaScriptLanguage;
) && context.token?.type === 'template'
              ? { open: '{', close: '}', cursorOffset: 1 }
              : null
        }),
        ...['(', '[', '{'].map(open => Object.freeze({
          type: 'string',
          open,
          close: ({ '(': ')', '[': ']', '{': '}' })[open],
          notIn: Object.freeze(['string', 'template', 'comment', 'regex'])
        })),
        ...['"', "'", '`'].map(open => Object.freeze({
          type: 'string',
          open,
          close: open,
          skipIfNext: true,
          notIn: Object.freeze(['string', 'template', 'comment', 'regex'])
        }))
      ])
    }),
    completion: Object.freeze({}),
    comments: Object.freeze({}),
    formatting: Object.freeze({})
  }),
  completion: Object.freeze({
    getContext: JavaScriptLexer.getCompletionContext,
    rules: JavaScriptLexer.completionRules,
    keywords: JavaScriptLexer.keywords,
    contextualKeywords: JavaScriptLexer.contextualKeywords,
    literals: JavaScriptLexer.literals,
    globals: JavaScriptLexer.globals
  })
});

export default JavaScriptLanguage;
