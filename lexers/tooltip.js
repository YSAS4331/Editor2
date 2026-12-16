import { MarkdownLexer } from './markdown.js';

/**
 * TooltipLexer — Markdown plus the safe inline Tooltip DSL.
 *
 * DSL delimiters are highlighted only in ordinary Markdown text. Code spans
 * and fenced code blocks retain their Markdown tokenization.
 */
export class TooltipLexer extends MarkdownLexer {
  static langMap = ['tooltip'];

  static tokenize(source, context) {
    const markdownTokens = super.tokenize(source, context);
    const tokens = [];

    for (const token of markdownTokens) {
      if (token.type !== 'text') {
        tokens.push(token);
        continue;
      }

      const pattern = /\{\/([a-z][\w-]*)?\}|\{([a-z][\w-]*):([a-z][\w-]*)\}/gi;
      let cursor = 0;
      let match;

      const push = (type, start, end) => {
        if (end > start) tokens.push(this.createToken(source, type, start, end));
      };

      while ((match = pattern.exec(token.value))) {
        const start = token.start + match.index;
        const end = start + match[0].length;
        push('text', token.start + cursor, start);

        if (match[1]) {
          push('dsl-delimiter', start, start + 2);
          push('dsl-directive', start + 2, end - 1);
          push('dsl-delimiter', end - 1, end);
        } else if (match[0] === '{/}') {
          push('dsl-delimiter', start, end);
        } else {
          const nameStart = start + 1;
          const colon = start + match[2].length + 1;
          push('dsl-delimiter', start, nameStart);
          push('dsl-directive', nameStart, colon);
          push('dsl-delimiter', colon, colon + 1);
          push('dsl-value', colon + 1, end - 1);
          push('dsl-delimiter', end - 1, end);
        }
        cursor = match.index + match[0].length;
      }

      push('text', token.start + cursor, token.end);
    }

    return this.validateTokens(source, tokens);
  }
}

export default TooltipLexer;
