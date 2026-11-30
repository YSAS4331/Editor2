import { Lexer } from './lexer.js';

/**
 * HTMLLexer — lightweight, lossless HTML tokenizer.
 *
 * The tokenizer deliberately does not attempt to validate HTML. It identifies
 * markup, attributes, comments, declarations, entities, and text while keeping
 * exact UTF-16 source ranges for the editor renderer.
 */
export class HTMLLexer extends Lexer {
  static langMap = ['html', 'htm', 'xhtml'];

  static styles = Object.freeze({
    tag: 'var(--one-class)',
    'tag-bracket': 'var(--one-punc)',
    attribute: 'var(--one-property)',
    'attribute-equals': 'var(--one-punc)',
    string: 'var(--one-string)',
    'unquoted-attribute': 'var(--one-string)',
    comment: 'var(--one-comment)',
    doctype: 'var(--one-keyword)',
    declaration: 'var(--one-keyword)',
    entity: 'var(--one-number)',
    text: 'var(--one-fg)',
    invalid: 'var(--one-error)'
  });

  static editor = Object.freeze({
    indent: Object.freeze({
      increase: /^\s*<(?!\/|!|\?)[\w:-]+\b[^>]*>\s*$/,
      decrease: /^\s*<\/[\w:-]+\s*>/
    }),
    pairs: Object.freeze({
      enabled: true,
      rules: Object.freeze([
        {
          type: 'function',
          match: ({ before, event }) => {
            if (event.key !== '>') return null;

            const match = before.match(/<([A-Za-z][\\w:-]*)(?:\\s[^<>]*)?$/);
            if (!match || /\\/$/.test(before)) return null;

            const tagName = match[1];
            const voidElements = new Set([
              'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
              'link', 'meta', 'param', 'source', 'track', 'wbr'
            ]);
            if (voidElements.has(tagName.toLowerCase())) return null;

            return {
              open: '>',
              close: `</${tagName}>`,
              cursorOffset: 1
            };
          }
        }
      ])
    }),
    comments: Object.freeze({ line: null, block: Object.freeze(['<!--', '-->']) }),
    completion: Object.freeze({})
  });

  static tokenize(source) {
    if (typeof source !== 'string') throw new TypeError('source must be a string');

    const tokens = [];
    const push = (type, start, end) => {
      if (end <= start) return;
      tokens.push(this.createToken(source, type, start, end));
    };
    const isNameStart = char => !!char && /[A-Za-z_:]/.test(char);
    const isNamePart = char => !!char && /[A-Za-z0-9_.:-]/.test(char);
    const scanName = start => {
      let end = start + 1;
      while (end < source.length && isNamePart(source[end])) end++;
      return end;
    };
    const scanEntity = start => {
      if (source[start] !== '&') return start;
      let end = start + 1;
      if (source[end] === '#') {
        end++;
        if (source[end] === 'x' || source[end] === 'X') {
          end++;
          while (/[0-9a-f]/i.test(source[end] || '')) end++;
        } else {
          while (/[0-9]/.test(source[end] || '')) end++;
        }
      } else {
        while (/[A-Za-z0-9]/.test(source[end] || '')) end++;
      }
      return source[end] === ';' && end > start + 1 ? end + 1 : start;
    };

    let i = 0;
    let inTag = false;
    while (i < source.length) {
      if (!inTag) {
        if (source.startsWith('<!--', i)) {
          const close = source.indexOf('-->', i + 4);
          const end = close < 0 ? source.length : close + 3;
          push('comment', i, end);
          i = end;
          continue;
        }

        if (/^<!doctype\b/i.test(source.slice(i))) {
          const close = source.indexOf('>', i + 2);
          const end = close < 0 ? source.length : close + 1;
          push('doctype', i, end);
          i = end;
          continue;
        }

        if (source.startsWith('<?', i) || source.startsWith('<!', i)) {
          const close = source.indexOf('>', i + 2);
          const end = close < 0 ? source.length : close + 1;
          push('declaration', i, end);
          i = end;
          continue;
        }

        if (source[i] === '<' && (source[i + 1] === '/' || isNameStart(source[i + 1]))) {
          push('tag-bracket', i, i + (source[i + 1] === '/' ? 2 : 1));
          i += source[i + 1] === '/' ? 2 : 1;
          inTag = true;
          continue;
        }

        const entityEnd = scanEntity(i);
        if (entityEnd > i) {
          push('entity', i, entityEnd);
          i = entityEnd;
          continue;
        }

        const start = i++;
        while (i < source.length &&
          !source.startsWith('<!--', i) &&
          !source.startsWith('<!', i) &&
          !source.startsWith('<?', i) &&
          !(source[i] === '<' && (source[i + 1] === '/' || isNameStart(source[i + 1]))) &&
          source[i] !== '&') i++;
        push('text', start, i);
        continue;
      }

      if (/\s/.test(source[i])) {
        const start = i++;
        while (i < source.length && /\s/.test(source[i])) i++;
        push('text', start, i);
        continue;
      }

      if (source[i] === '>') {
        push('tag-bracket', i, i + 1);
        i++;
        inTag = false;
        continue;
      }

      if (source[i] === '/' && source[i + 1] === '>') {
        push('tag-bracket', i, i + 2);
        i += 2;
        inTag = false;
        continue;
      }

      if (source[i] === '=') {
        push('attribute-equals', i, i + 1);
        i++;
        continue;
      }

      if (source[i] === '"' || source[i] === "'") {
        const start = i;
        const quote = source[i++];
        while (i < source.length && source[i] !== quote) {
          const entityEnd = scanEntity(i);
          i = entityEnd > i ? entityEnd : i + 1;
        }
        if (i < source.length) i++;
        push('string', start, i);
        continue;
      }

      if (source[i] === '&') {
        const entityEnd = scanEntity(i);
        if (entityEnd > i) {
          push('entity', i, entityEnd);
          i = entityEnd;
          continue;
        }
      }

      if (isNameStart(source[i])) {
        const start = i;
        const end = scanName(i);
        const hasTagName = tokens.length > 0 &&
          tokens.at(-1).type === 'tag-bracket' &&
          (tokens.at(-1).value === '<' || tokens.at(-1).value === '</');
        push(hasTagName ? 'tag' : 'attribute', start, end);
        i = end;
        continue;
      }

      const start = i++;
      while (i < source.length && !/[\s=>/'"<>]/.test(source[i])) i++;
      push('unquoted-attribute', start, i);
    }

    return this.validateTokens(source, tokens);
  }
}

export default HTMLLexer;
