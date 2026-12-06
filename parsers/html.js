import { Parser } from './parser.js';

const VOID_ELEMENTS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link',
  'meta', 'param', 'source', 'track', 'wbr'
]);

// These elements may be implicitly closed when another element of the
// same group begins. This is intentionally a small HTML tree-builder subset.
const OPTIONAL_CLOSE = new Map([
  ['li', new Set(['li'])],
  ['dt', new Set(['dt', 'dd'])],
  ['dd', new Set(['dt', 'dd'])],
  ['rt', new Set(['rt', 'rp'])],
  ['rp', new Set(['rt', 'rp'])],
  ['option', new Set(['option', 'optgroup'])],
  ['optgroup', new Set(['optgroup'])],
  ['tr', new Set(['tr'])],
  ['td', new Set(['td', 'th'])],
  ['th', new Set(['td', 'th'])],
  ['thead', new Set(['tbody', 'tfoot'])],
  ['tbody', new Set(['tbody', 'tfoot'])],
  ['tfoot', new Set(['tbody'])],
  ['p', new Set([
    'address', 'article', 'aside', 'blockquote', 'div', 'dl', 'fieldset',
    'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header',
    'hr', 'main', 'menu', 'nav', 'ol', 'p', 'pre', 'section', 'table', 'ul'
  ])]
]);

function freezeTree(node) {
  if (Array.isArray(node.children)) {
    for (const child of node.children) freezeTree(child);
    Object.freeze(node.children);
  }
  if (Array.isArray(node.attributes)) {
    for (const attribute of node.attributes) Object.freeze(attribute);
    Object.freeze(node.attributes);
  }
  return Object.freeze(node);
}

export class HTMLParser extends Parser {
  static langMap = ['html', 'htm', 'xhtml'];

  static parseEmbedded(parsed, source, context = {}) {
    if (!parsed?.ast ||
        typeof context.getEmbeddedLanguageAt !== 'function' ||
        typeof context.getLanguageServices !== 'function') return parsed;

    const diagnostics = [...(parsed.diagnostics ?? [])];
    let hasEmbeddedAst = false;

    const attach = node => {
      if (!node || typeof node !== 'object') return node;

      let embedded = null;
      if (node.type === 'Element') {
        const bodyStart = Number.isFinite(node.openEnd) ? node.openEnd : node.start;
        const bodyEnd = Number.isFinite(node.endTagStart)
          ? node.endTagStart
          : (Number.isFinite(node.end) ? node.end : bodyStart);

        if (bodyEnd >= bodyStart) {
          const languageId = context.getEmbeddedLanguageAt(source, bodyStart);
          const services = languageId
            ? context.getLanguageServices(languageId)
            : null;
          const EmbeddedLexer = services?.lexer;
          const EmbeddedParser = services?.parser;

          if (EmbeddedLexer?.tokenize && EmbeddedParser?.parse) {
            try {
              const embeddedSource = source.slice(bodyStart, bodyEnd);
              const scriptType = node.normalizedName === 'script'
                ? String(node.attributes?.find(attribute =>
                    attribute.name?.toLowerCase() === 'type'
                  )?.value ?? '').split(';', 1)[0].trim().toLowerCase()
                : '';
              const sourceType = languageId === 'javascript' && scriptType === 'module'
                ? 'module'
                : 'script';
              const embeddedTokens = EmbeddedLexer.tokenize(embeddedSource, {
                ...context,
                language: languageId,
                sourceType,
                embedded: true
              });
              const embeddedContext = {
                ...context,
                language: languageId,
                sourceType,
                embedded: true,
                parentLanguage: context.language,
                getEmbeddedLanguageAt: (text, position) =>
                  typeof EmbeddedLexer.getEmbeddedLanguageAt === 'function'
                    ? EmbeddedLexer.getEmbeddedLanguageAt(text, position)
                    : null
              };
              let embeddedResult = EmbeddedParser.parse(
                embeddedTokens, embeddedSource, embeddedContext
              );
              if (typeof EmbeddedParser.parseEmbedded === 'function') {
                embeddedResult = EmbeddedParser.parseEmbedded(
                  embeddedResult, embeddedSource, embeddedContext
                );
              }

              const embeddedDiagnostics = [];
              for (const diagnostic of embeddedResult?.diagnostics ?? []) {
                const start = diagnostic?.start;
                const end = diagnostic?.end;
                if (!Number.isInteger(start) || !Number.isInteger(end) ||
                    start < 0 || end < start ||
                    start > embeddedSource.length || end > embeddedSource.length) {
                  continue;
                }
                const mapped = Object.freeze({
                  ...diagnostic,
                  start: bodyStart + start,
                  end: bodyStart + end
                });
                diagnostics.push(mapped);
                embeddedDiagnostics.push(mapped);
              }

              if (embeddedResult?.ast) {
                hasEmbeddedAst = true;
                embedded = Object.freeze({
                  language: languageId,
                  start: bodyStart,
                  end: bodyEnd,
                  ast: embeddedResult.ast,
                  diagnostics: Object.freeze(embeddedDiagnostics)
                });
              }
            } catch (error) {
              context.onEmbeddedError?.(languageId, error);
            }
          }
        }
      }

      const children = Array.isArray(node.children)
        ? node.children.map(attach)
        : node.children;
      if (!embedded && children === node.children) return node;
      return {
        ...node,
        ...(children !== node.children ? { children } : {}),
        ...(embedded ? { embedded } : {})
      };
    };

    const ast = attach(parsed.ast);
    if (!hasEmbeddedAst && diagnostics.length === (parsed.diagnostics ?? []).length) {
      return parsed;
    }

    return Object.freeze({
      ...parsed,
      ast: freezeTree(ast),
      diagnostics: Object.freeze(diagnostics)
    });
  }
  static parse(tokens = [], source = '') {
    if (typeof source !== 'string') throw new TypeError('source must be a string');
    if (!Array.isArray(tokens)) throw new TypeError('tokens must be an array');

    const diagnostics = [];
    const root = {
      type: 'Document',
      start: 0,
      end: source.length,
      children: []
    };
    const stack = [root];

    const report = (message, start, end, code, severity = 'error') => {
      diagnostics.push(this.createDiagnostic(message, start, end, { code, severity }));
    };
    const current = () => stack[stack.length - 1];
    const append = node => current().children.push(node);
    const closeElement = (element, end, closeStart = end) => {
      if (element.endTagStart == null) {
        element.end = end;
        element.closeStart = closeStart;
      }
    };
    const implicitlyCloseFor = (tagName, position) => {
      const top = current();
      const closes = OPTIONAL_CLOSE.get(top.tagName);
      if (closes?.has(tagName)) {
        closeElement(top, position, position);
        stack.pop();
      }
    };

    let i = 0;
    while (i < tokens.length) {
      const token = tokens[i];

      if (token.type === 'comment') {
        append({
          type: 'Comment', start: token.start, end: token.end,
          value: source.slice(token.start, token.end)
        });
        i++;
        continue;
      }
      if (token.type === 'doctype') {
        append({
          type: 'Doctype', start: token.start, end: token.end,
          value: source.slice(token.start, token.end)
        });
        i++;
        continue;
      }
      if (token.type === 'declaration') {
        append({
          type: 'Declaration', start: token.start, end: token.end,
          value: source.slice(token.start, token.end)
        });
        i++;
        continue;
      }
      if (token.type === 'text' || token.type === 'entity') {
        const type = token.type === 'entity' ? 'Entity' : 'Text';
        append({
          type, start: token.start, end: token.end,
          value: source.slice(token.start, token.end)
        });
        i++;
        continue;
      }

      if (token.type !== 'tag-bracket' ||
          (token.value !== '<' && token.value !== '</')) {
        append({
          type: token.type === 'invalid' ? 'Invalid' : 'Text',
          start: token.start, end: token.end,
          value: source.slice(token.start, token.end)
        });
        i++;
        continue;
      }

      const isClosing = token.value === '</';
      const tagToken = tokens[i + 1];
      if (!tagToken || tagToken.type !== 'tag') {
        report('タグ名が必要です。', token.start, token.end, 'html-missing-tag-name');
        i++;
        continue;
      }

      const tagName = tagToken.value;
      const normalizedName = tagName.toLowerCase();
      let cursor = i + 2;
      let bracket = null;
      while (cursor < tokens.length) {
        const candidate = tokens[cursor];
        if (candidate.type === 'tag-bracket' &&
            (candidate.value === '>' || candidate.value === '/>')) {
          bracket = candidate;
          break;
        }
        cursor++;
      }

      const tagEnd = bracket?.end ?? tagToken.end;
      const selfClosing = bracket?.value === '/>';
      if (!bracket) {
        report(
          `<${tagName}> の開始タグが閉じられていません。`,
          token.start, tagEnd, 'html-unclosed-start-tag'
        );
      }

      if (isClosing) {
        let matchIndex = -1;
        for (let index = stack.length - 1; index > 0; index--) {
          if (stack[index].tagName.toLowerCase() === normalizedName) {
            matchIndex = index;
            break;
          }
        }
        if (matchIndex < 0) {
          report(
            `対応する開始タグのない </${tagName}> です。`,
            token.start, tagEnd, 'html-unexpected-end-tag'
          );
        } else {
          if (matchIndex !== stack.length - 1) {
            report(
              `</${tagName}> の前に、内側の要素が閉じられていません。`,
              token.start, tagEnd, 'html-misnested-tag'
            );
          }
          while (stack.length > matchIndex) {
            const element = stack.pop();
            if (element.tagName.toLowerCase() === normalizedName) {
              element.endTagStart = token.start;
              element.endTagEnd = tagEnd;
              element.end = tagEnd;
              break;
            }
            closeElement(element, token.start, token.start);
          }
        }
        i = bracket ? cursor + 1 : cursor;
        continue;
      }

      implicitlyCloseFor(normalizedName, token.start);

      const attributes = [];
      const seenAttributes = new Set();
      let j = i + 2;
      while (j < (bracket ? cursor : tokens.length)) {
        const attributeToken = tokens[j];
        if (attributeToken.type !== 'attribute') {
          j++;
          continue;
        }

        const name = attributeToken.value;
        const normalizedAttribute = name.toLowerCase();
        let value = null;
        let valueStart = null;
        let valueEnd = null;
        let quote = null;
        let attributeEnd = attributeToken.end;

        let equalsIndex = j + 1;
        while (equalsIndex < (bracket ? cursor : tokens.length) &&
          tokens[equalsIndex].type === 'text' &&
          /^\s*$/.test(source.slice(tokens[equalsIndex].start, tokens[equalsIndex].end))) {
          equalsIndex++;
        }

        if (tokens[equalsIndex]?.type === 'attribute-equals') {
          let valueIndex = equalsIndex + 1;
          while (valueIndex < (bracket ? cursor : tokens.length) &&
            tokens[valueIndex].type === 'text' &&
            /^\s*$/.test(source.slice(tokens[valueIndex].start, tokens[valueIndex].end))) {
            valueIndex++;
          }
          const valueToken = tokens[valueIndex];
          if (valueToken &&
              ['string', 'unquoted-attribute', 'entity'].includes(valueToken.type)) {
            valueStart = valueToken.start;
            let valueLast = valueIndex;
            if (valueToken.type === 'string') {
              const rawValue = source.slice(valueToken.start, valueToken.end);
              quote = rawValue[0];
              value = rawValue.slice(1, rawValue.endsWith(quote) ? -1 : undefined);
            } else {
              while (valueLast + 1 < (bracket ? cursor : tokens.length)) {
                const next = tokens[valueLast + 1];
                if (!['unquoted-attribute', 'entity'].includes(next.type) ||
                    next.start !== tokens[valueLast].end) break;
                valueLast++;
              }
              value = source.slice(valueToken.start, tokens[valueLast].end);
            }
            valueEnd = tokens[valueLast].end;
            attributeEnd = valueEnd;
            j = valueLast + 1;
          } else {
            report(
              `属性 "${name}" に値がありません。`,
              attributeToken.start, tokens[equalsIndex].end,
              'html-missing-attribute-value'
            );
            attributeEnd = tokens[equalsIndex].end;
            j = equalsIndex + 1;
          }
        } else {
          j++;
        }

        if (seenAttributes.has(normalizedAttribute)) {
          report(
            `属性 "${name}" が重複しています。`,
            attributeToken.start, attributeEnd,
            'html-duplicate-attribute', 'warning'
          );
        }
        seenAttributes.add(normalizedAttribute);
        attributes.push({
          type: 'Attribute',
          name,
          value,
          quote,
          start: attributeToken.start,
          end: attributeEnd,
          valueStart,
          valueEnd
        });
      }

      const isVoid = VOID_ELEMENTS.has(normalizedName);
      const element = {
        type: 'Element',
        tagName,
        normalizedName,
        start: token.start,
        openStart: token.start,
        openEnd: tagEnd,
        end: tagEnd,
        closeStart: null,
        endTagStart: null,
        endTagEnd: null,
        selfClosing,
        void: isVoid,
        attributes,
        children: []
      };
      append(element);

      if (selfClosing && !isVoid) {
        element.selfClosing = true;
      } else if (!isVoid) {
        stack.push(element);
      }
      i = bracket ? cursor + 1 : cursor;
    }

    while (stack.length > 1) {
      const element = stack.pop();
      closeElement(element, source.length, source.length);
      const optional = OPTIONAL_CLOSE.has(element.normalizedName);
      if (!optional) {
        report(
          `<${element.tagName}> に対応する終了タグがありません。`,
          element.openStart, element.openEnd,
          'html-missing-end-tag', 'warning'
        );
      }
    }

    return this.createResult(freezeTree(root), diagnostics);
  }
}

export default HTMLParser;
