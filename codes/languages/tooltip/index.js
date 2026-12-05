import { TooltipLexer } from '../../lexers/tooltip.js';
import { TooltipParser } from '../../parsers/tooltip.js';

export const TooltipLanguage = Object.freeze({
  id: 'tooltip',
  extends: 'markdown',
  lexer: TooltipLexer,
  parser: TooltipParser,
  styles: Object.freeze({
    'dsl-delimiter': 'var(--one-punc)',
    'dsl-directive': 'var(--one-keyword)',
    'dsl-value': 'var(--one-string)'
  }),
  editor: Object.freeze({
    pairs: Object.freeze({ enabled: false, rules: Object.freeze([]) })
  })
});

export default TooltipLanguage;
