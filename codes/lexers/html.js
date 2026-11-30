import { MarkupLexer } from './markup.js';

/**
 * HTMLLexer — HTML-specific raw-text handling layered over the shared Markup lexer.
 */
export class HTMLLexer extends MarkupLexer {
  static langMap = ['html', 'htm', 'xhtml'];
  static rawTextElements = new Set(['script', 'style']);
}

export default HTMLLexer;
