import { MarkdownLexer } from '../../lexers/markdown.js';
import { MarkdownParser } from '../../parsers/markdown.js';

export const MarkdownLanguage = Object.freeze({
  id: 'markdown',
  aliases: Object.freeze(['md']),
  lexer: MarkdownLexer,
  parser: MarkdownParser,
  styles: Object.freeze({
    'heading-marker': 'var(--one-keyword)',
    'list-marker': 'var(--one-punc)',
    'quote-marker': 'var(--one-comment)',
    'code-fence': 'var(--one-keyword)',
    strong: 'var(--one-fg)',
    emphasis: 'var(--one-fg)',
    code: 'var(--one-string)',
    link: 'var(--one-class)',
    image: 'var(--one-class)',
    text: 'var(--one-fg)'
  }),
  editor: Object.freeze({
    indent: Object.freeze({}),
    pairs: Object.freeze({ enabled: false, rules: Object.freeze([]) }),
    comments: Object.freeze({ line: null, block: null }),
    completion: Object.freeze({}),
    formatting: Object.freeze({})
  }),
  completion: Object.freeze({ rules: Object.freeze([]) })
});

export default MarkdownLanguage;
