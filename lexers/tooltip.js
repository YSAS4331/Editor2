import { MarkdownLexer } from './markdown.js';

/**
 * TooltipLexer — Markdown-derived lexer reserved for Tooltip DSL extensions.
 * The base Markdown token stream is intentionally preserved.
 */
export class TooltipLexer extends MarkdownLexer {
  static langMap = ['tooltip'];
}

export default TooltipLexer;
