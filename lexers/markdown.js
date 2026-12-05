import { Lexer } from './lexer.js';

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
      const fence = line.match(/^ {0,3}(\`{3,}|~{3,})([^\n]*)$/);
      if (fence) {
        const marker = fence[1];
        const contentStart = newline < 0 ? lineEnd : newline + 1;
        let cursor = contentStart, contentEnd = source.length, blockEnd = source.length, closed = false;
        while (cursor < source.length) {
          const nextNewline = source.indexOf('\n', cursor);
          const nextEnd = nextNewline < 0 ? source.length : nextNewline;
          const candidate = source.slice(cursor, nextEnd);
          const closing = candidate.match(/^ {0,3}(\`{3,}|~{3,})[ \t]*$/);
          if (closing && closing[1][0] === marker[0] && closing[1].length >= marker.length) {
            contentEnd = cursor;
            blockEnd = nextNewline < 0 ? nextEnd : nextNewline + 1;
            closed = true;
            break;
          }
          cursor = nextNewline < 0 ? source.length : nextNewline + 1;
        }
        const info = fence[2].trim();
        push('code-block', offset, blockEnd, {
          marker, info, language: info.split(/[ \t]+/, 1)[0] || null,
          contentStart, contentEnd, closed
        });
        offset = blockEnd;
        continue;
      }

      const heading = line.match(/^ {0,3}(#{1,6})(?=\s|$)/);
      const list = line.match(/^ {0,3}([-+*]|\d+[.)])[ \t]+/);
      const quote = line.match(/^ {0,3}>[ \t]?/);
      const thematic = /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/.test(line);
      if (heading) {
        const markerEnd = offset + heading[0].length;
        push('heading-marker', offset, markerEnd, { level: heading[1].length });
        const contentStart = markerEnd < lineEnd && /[ \t]/.test(source[markerEnd]) ? markerEnd + 1 : markerEnd;
        this.tokenizeInline(source, contentStart, lineEnd, tokens);
      } else if (list) {
        const markerEnd = offset + list[0].length;
        push('list-marker', offset, markerEnd, { ordered: /^\d/.test(list[1]) });
        this.tokenizeInline(source, markerEnd, lineEnd, tokens);
      } else if (quote) {
        const markerEnd = offset + quote[0].length;
        push('quote-marker', offset, markerEnd);
        this.tokenizeInline(source, markerEnd, lineEnd, tokens);
      } else if (thematic) {
        push('thematic-break', offset, lineEnd);
      } else {
        this.tokenizeInline(source, offset, lineEnd, tokens);
      }
      if (newline >= 0) push('newline', newline, newline + 1);
      offset = newline < 0 ? source.length : newline + 1;
    }
    return source.length ? this.validateTokens(source, tokens) : [];
  }

  static tokenizeInline(source, start, end, tokens) {
    const push = (type, from, to) => {
      if (to > from) tokens.push(this.createToken(source, type, from, to));
    };
    let i = start;
    while (i < end) {
      const patterns = [
        ['code', /^\`+[^\n]*?\`+/],
        ['strong', /^\*\*[^*\n]+\*\*|^__[^_\n]+__/],
        ['emphasis', /^\*[^*\n]+\*|^_[^_\n]+_/],
        ['image', /^!\[[^\]\n]*\]\([^\s)]+(?:\s+"[^"]*")?\)/],
        ['link', /^\[[^\]\n]+\]\([^\s)]+(?:\s+"[^"]*")?\)/]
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
