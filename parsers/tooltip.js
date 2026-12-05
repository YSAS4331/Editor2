import { MarkdownParser } from './markdown.js';

/**
 * TooltipParser — Markdown-derived parser for Tooltip-specific syntax.
 * Tooltip DSL nodes will be added here without changing Markdown semantics.
 */
export class TooltipParser extends MarkdownParser {
  static langMap = ['tooltip'];
}

export default TooltipParser;
