import { Parser } from './parser.js';

function freezeNode(node) {
  if (Array.isArray(node.children)) {
    for (const child of node.children) freezeNode(child);
    Object.freeze(node.children);
  }
  if (Array.isArray(node.attributes)) {
    for (const attribute of node.attributes) Object.freeze(attribute);
    Object.freeze(node.attributes);
  }
  return Object.freeze(node);
}

/**
 * MarkupParser — tolerant, generic element-tree parser shared by markup formats.
 * Format-specific parsers may replace it while inheriting the language settings.
 */
export class MarkupParser extends Parser {
  static langMap = ['markup'];

  static parse(tokens = [], source = '') {
    if (typeof source !== 'string') throw new TypeError('source must be a string');
    if (!Array.isArray(tokens)) throw new TypeError('tokens must be an array');

    const diagnostics = [];
    const root = { type: 'Document', start: 0, end: source.length, children: [] };
    const stack = [root];
    const current = () => stack[stack.length - 1];
    const append = node => current().children.push(node);
    const report = (message, start, end, code) => diagnostics.push(
      this.createDiagnostic(message, start, end, { code })
    );

    for (let i = 0; i < tokens.length;) {
      const token = tokens[i];
      if (['comment', 'doctype', 'declaration'].includes(token.type)) {
        append({
          type: token.type[0].toUpperCase() + token.type.slice(1),
          start: token.start, end: token.end, value: token.value
        });
        i++;
        continue;
      }
      if (token.type === 'text' || token.type === 'entity' ||
          !['tag-bracket'].includes(token.type)) {
        append({
          type: token.type === 'entity' ? 'Entity' : 'Text',
          start: token.start, end: token.end, value: token.value
        });
        i++;
        continue;
      }

      if (token.value !== '<' && token.value !== '</') {
        append({ type: 'Text', start: token.start, end: token.end, value: token.value });
        i++;
        continue;
      }

      const closing = token.value === '</';
      const nameToken = tokens[i + 1];
      if (nameToken?.type !== 'tag') {
        report('タグ名が必要です。', token.start, token.end, 'markup-missing-tag-name');
        i++;
        continue;
      }

      let endIndex = i + 2;
      while (endIndex < tokens.length &&
        !(tokens[endIndex].type === 'tag-bracket' &&
          (tokens[endIndex].value === '>' || tokens[endIndex].value === '/>'))) {
        endIndex++;
      }
      const endToken = tokens[endIndex];
      const tagEnd = endToken?.end ?? nameToken.end;
      const tagName = nameToken.value;

      if (closing) {
        const matchIndex = stack.findIndex((node, index) =>
          index > 0 && node.tagName === tagName
        );
        if (matchIndex < 0) {
          report(`対応する開始タグのない </${tagName}> です。`,
            token.start, tagEnd, 'markup-unexpected-end-tag');
        } else {
          if (matchIndex !== stack.length - 1) {
            report(`</${tagName}> の前に内側の要素が閉じられていません。`,
              token.start, tagEnd, 'markup-misnested-tag');
          }
          while (stack.length > matchIndex) {
            const node = stack.pop();
            node.end = tagEnd;
            node.endTagStart = token.start;
            node.endTagEnd = tagEnd;
          }
        }
        i = endToken ? endIndex + 1 : endIndex;
        continue;
      }

      const attributes = [];
      for (let j = i + 2; j < endIndex; j++) {
        if (tokens[j].type !== 'attribute') continue;
        const attribute = tokens[j];
        let value = null;
        let valueStart = null;
        let valueEnd = null;
        let attributeEnd = attribute.end;
        let k = j + 1;
        while (k < endIndex && tokens[k].type === 'text' &&
          /^\\s*$/.test(tokens[k].value)) k++;
        if (tokens[k]?.type === 'attribute-equals') {
          k++;
          while (k < endIndex && tokens[k].type === 'text' &&
            /^\\s*$/.test(tokens[k].value)) k++;
          if (tokens[k] && ['string', 'unquoted-attribute', 'entity'].includes(tokens[k].type)) {
            const valueToken = tokens[k];
            valueStart = valueToken.start;
            valueEnd = valueToken.end;
            attributeEnd = valueEnd;
            value = valueToken.type === 'string'
              ? valueToken.value.slice(1, valueToken.value.endsWith(valueToken.value[0]) ? -1 : undefined)
              : valueToken.value;
          }
        }
        attributes.push({
          type: 'Attribute', name: attribute.value, value,
          start: attribute.start, end: attributeEnd, valueStart, valueEnd
        });
      }

      const selfClosing = endToken?.value === '/>';
      const node = {
        type: 'Element', tagName, start: token.start, openStart: token.start,
        openEnd: tagEnd, end: tagEnd, endTagStart: null, endTagEnd: null,
        selfClosing, attributes, children: []
      };
      append(node);
      if (!selfClosing) stack.push(node);
      i = endToken ? endIndex + 1 : endIndex;
    }

    while (stack.length > 1) {
      const node = stack.pop();
      report(`<${node.tagName}> が閉じられていません。`,
        node.start, node.openEnd, 'markup-unclosed-element');
    }

    return this.createResult(freezeNode(root), diagnostics);
  }
}

export default MarkupParser;
