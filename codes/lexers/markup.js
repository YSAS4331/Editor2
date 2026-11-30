import { Lexer } from './lexer.js';

/**
 * MarkupLexer — lightweight, lossless markup tokenizer.
 *
 * The tokenizer deliberately does not attempt to validate HTML. It identifies
 * markup, attributes, comments, declarations, entities, and text while keeping
 * exact UTF-16 source ranges for the editor renderer.
 */
export class MarkupLexer extends Lexer {
  static langMap = ['markup'];
  static rawTextElements = new Set();

  static tokenize(source, context = {}) {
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
    let tagStart = -1;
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
          tagStart = i;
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

        const opening = source.slice(tagStart, i);
        const openingMatch = opening.match(/^<\s*([A-Za-z][\w:-]*)\b([\s\S]*?)>$/);
        const tagName = openingMatch?.[1]?.toLowerCase();
        if (tagName && this.rawTextElements?.has(tagName) && !/\/\s*>$/.test(opening)) {
          const closePattern = new RegExp('</\\s*' + tagName + '\\s*>', 'ig');
          closePattern.lastIndex = i;
          const closeMatch = closePattern.exec(source);
          const bodyEnd = closeMatch ? closeMatch.index : source.length;
          const body = source.slice(i, bodyEnd);
          let tokenizer = null;
          let embeddedLanguage = null;

          if (tagName === 'script') {
            const typeMatch = opening.match(/\btype\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
            const type = (typeMatch?.[1] ?? typeMatch?.[2] ?? typeMatch?.[3] ?? '').split(';', 1)[0].trim().toLowerCase();
            if (['application/json', 'application/ld+json', 'importmap', 'speculationrules'].includes(type)) {
              tokenizer = context.tokenizeJSON;
              embeddedLanguage = 'json';
            } else if (!type || type === 'module' ||
                /^(text|application)\/(javascript|ecmascript)$/.test(type)) {
              tokenizer = context.tokenizeScript;
              embeddedLanguage = 'javascript';
            }
          } else if (tagName === 'style') {
            tokenizer = context.tokenizeStyle;
            embeddedLanguage = 'css';
          }

          if (body.length) {
            let nested = null;
            if (typeof tokenizer === 'function') {
              try { nested = tokenizer(body); } catch { nested = null; }
            }
            if (Array.isArray(nested)) {
              let expectedStart = 0;
              for (const token of nested) {
                if (!Number.isInteger(token.start) || !Number.isInteger(token.end) ||
                    token.start !== expectedStart || token.end <= token.start ||
                    token.end > body.length || typeof token.type !== 'string' ||
                    body.slice(token.start, token.end) !== token.value) {
                  nested = null;
                  break;
                }
                expectedStart = token.end;
              }
              if (nested && expectedStart !== body.length) nested = null;
            }
            if (Array.isArray(nested)) {
              for (const token of nested) {
                tokens.push(this.createToken(
                  source, `${embeddedLanguage}-${token.type}`,
                  i + token.start, i + token.end,
                  { language: embeddedLanguage }
                ));
              }
            } else {
              push('text', i, bodyEnd);
            }
          }
          i = bodyEnd;
        }
        tagStart = -1;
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

export default MarkupLexer;
