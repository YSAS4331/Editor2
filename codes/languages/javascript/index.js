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
  editor: JavaScriptLexer.editor,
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
