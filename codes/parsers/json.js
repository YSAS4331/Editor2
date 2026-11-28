import { Parser } from './parser.js';

/**
 * Recursive-descent JSON/JSONC parser.
 * JSONC comments are ignored; trailing commas are not accepted.
 */
export class JSONParser extends Parser {
  static langMap = ['json', 'jsonc'];

  static parse(tokens, source) {
    const diagnostics = [];
    const stream = tokens.filter(token =>
      !(token.type === 'plain' && /^\s*$/.test(token.value)) &&
      token.type !== 'comment'
    );
    let index = 0;

    const current = () => stream[index] ?? null;
    const take = () => stream[index++] ?? null;
    const report = (message, token = current(), code = 'json-syntax') => {
      const start = token?.start ?? source.length;
      const end = token?.end ?? start;
      diagnostics.push(this.createDiagnostic(message, start, end, { code }));
    };
    const node = (type, start, end, properties = {}) =>
      this.createNode(type, start, end, properties);

    const parseValue = () => {
      const token = current();
      if (!token) {
        report('値が必要です。');
        return null;
      }

      if (token.type === 'punctuation' && token.value === '{') return parseObject();
      if (token.type === 'punctuation' && token.value === '[') return parseArray();

      if (token.type === 'string') {
        take();
        return node('String', token.start, token.end, { value: token.value.slice(1, -1) });
      }
      if (token.type === 'number') {
        take();
        return node('Number', token.start, token.end, { value: token.value });
      }
      if (token.type === 'boolean') {
        take();
        return node(token.value === 'null' ? 'Null' : 'Boolean',
          token.start, token.end, { value: token.value === 'null' ? null : token.value === 'true' });
      }

      report('JSONの値として認識できません。', token);
      take();
      return node('Invalid', token.start, token.end, { value: token.value });
    };

    const parseObject = () => {
      const open = take();
      const properties = [];
      while (current() && !(current().type === 'punctuation' && current().value === '}')) {
        const key = current();
        if (key.type !== 'property') {
          report('オブジェクトのキーには文字列が必要です。', key);
          take();
          if (current()?.value === ',') take();
          continue;
        }
        take();
        const keyNode = node('String', key.start, key.end, { value: key.value.slice(1, -1) });
        if (current()?.value !== ':') {
          report('キーの後に「:」が必要です。');
          break;
        }
        take();
        const value = parseValue();
        properties.push(node('Property', key.start, value?.end ?? key.end, {
          key: keyNode,
          value
        }));
        if (current()?.value === ',') {
          take();
          if (current()?.value === '}') report('末尾のカンマは使用できません。');
          continue;
        }
        if (current()?.value !== '}') {
          report('プロパティの後に「,」または「}」が必要です。');
          break;
        }
      }
      const close = current()?.value === '}' ? take() : null;
      if (!close) report('オブジェクトが閉じられていません。', open, 'json-unclosed-object');
      return node('Object', open.start, close?.end ?? (properties.at(-1)?.end ?? open.end), {
        children: properties
      });
    };

    const parseArray = () => {
      const open = take();
      const elements = [];
      while (current() && !(current().type === 'punctuation' && current().value === ']')) {
        const before = index;
        const value = parseValue();
        if (value) elements.push(value);
        if (current()?.value === ',') {
          take();
          if (current()?.value === ']') report('末尾のカンマは使用できません。');
          continue;
        }
        if (current()?.value !== ']') {
          report('配列の要素の後に「,」または「]」が必要です。');
          break;
        }
        if (index === before) break;
      }
      const close = current()?.value === ']' ? take() : null;
      if (!close) report('配列が閉じられていません。', open, 'json-unclosed-array');
      return node('Array', open.start, close?.end ?? (elements.at(-1)?.end ?? open.end), {
        children: elements
      });
    };

    const astValue = parseValue();
    if (current()) {
      report('JSONの後に余分な内容があります。');
      while (current()) take();
    }

    const ast = node('Document', 0, source.length, {
      children: astValue ? [astValue] : []
    });
    return this.createResult(ast, diagnostics);
  }
}

export default JSONParser;
