import { Lexer } from './lexer.js';

/**
 * MarkdownLexer — lossless Markdown tokenizer.
 * Tokens preserve UTF-16 source ranges and are shared by Markdown-derived languages.
 */
export class MarkdownLexer extends Lexer {
  static langMap = ['markdown', 'md'];

  static tokenize(source) {
    if (typeof source !== 'string') throw new TypeError('source must be a string');
    const tokens = [];
    const push = (type, start, end, extra = {}) => {
      if (end > start) tokens.push(this.createToken(source, type, start, end, extra));
    };

    let offset = 0;
    while (offset < source.length) {
      const newline = source.indexOf('\n', offset);
      const lineEnd = newline < 0 ? source.length : newline;
      const line = source.slice(offset, lineEnd);
      const prefix = line.match(/^( {0,3})(#{1,6})(?=\s|$)/);
      const list = line.match(/^( {0,3})([-+*]|\d+[.)])\s+/);
      const quote = line.match(/^ {0,3}>\s?/);
      const fence = line.match(/^ {0,3}(`{3,}|~{3,})/);
      const thematic = /^ {0,3}(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,})$/.test(line);

      if (prefix) {
        push('heading-marker', offset, offset + prefix[0].length, { level: prefix[2].length });
        this.tokenizeInline(source, offset + prefix[0].length, lineEnd, tokens);
      } else if (list) {
        push('list-marker', offset, offset + list[0].length, { ordered: /^\d/.test(list[2]) });
        this.tokenizeInline(source, offset + list[0].length, lineEnd, tokens);
      } else if (quote) {
        push('quote-marker', offset, offset + quote[0].length);
        this.tokenizeInline(source, offset + quote[0].length, lineEnd, tokens);
      } else if (fence) {
        push('code-fence', offset, offset + fence[0].length, { marker: fence[1] });
        if (lineEnd > offset + fence[0].length) push('text', offset + fence[0].length, lineEnd);
      } else if (thematic) {
        push('thematic-break', offset, lineEnd);
      } else {
        this.tokenizeInline(source, offset, lineEnd, tokens);
      }

      if (newline >= 0) push('newline', newline, newline + 1);
      offset = newline < 0 ? source.length : newline + 1;
    }
    if (!source.length) return [];
    return this.validateTokens(source, tokens);
  }

  static tokenizeInline(source, start, end, tokens) {
    const push = (type, from, to) => {
      if (to > from) tokens.push(this.createToken(source, type, from, to));
    };
    let i = start;
    while (i < end) {
      const patterns = [
        ['code', /^`+[^\n]*?`+/],
        ['strong', /^\*\*[^*\n]+\*\*|^__[^_\n]+__/],
        ['emphasis', /^\*[^*\n]+\*|^_[^_\n]+_/],
        ['link', /^\[[^\]\n]+\]\([^\s)]+(?:\s+"[^"]*")?\)/],
        ['image', /^!\[[^\]\n]*\]\([^\s)]+\)/]
      ];
      let matched = false;
      for (const [type, pattern] of patterns) {
        const match = source.slice(i, end).match(pattern);
        if (match) {
          push(type, i, i + match[0].length);
          i += match[0].length;
          matched = true;
          break;
        }
      }
      if (matched) continue;
      const from = i++;
      while (i < end && !patterns.some(([, pattern]) => pattern.test(source.slice(i, end)))) i++;
      push('text', from, i);
    }
  }
}

export default MarkdownLexer;
