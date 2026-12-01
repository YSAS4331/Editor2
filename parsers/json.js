import { Parser } from './parser.js';

/**
 * Recursive-descent JSON/JSONC parser with error recovery.
 *
 * JSONC line and block comments are ignored. JSON syntax remains strict:
 * comments are accepted for JSONC input, but trailing commas are rejected.
 */
export class JSONParser extends Parser {

  static parse(tokens, source, context = {}) {
    const diagnostics = [];
    const allowComments = context.language === 'jsonc';
    const allowTrailingCommas = context.language === 'jsonc';
    const stream = tokens.filter(token =>
      !(token.type === 'plain' && /^\s*$/.test(token.value)) &&
      !(allowComments && token.type === 'comment')
    );
    let index = 0;

    const current = (offset = 0) => stream[index + offset] ?? null;
    const take = () => stream[index++] ?? null;
    const is = (value, offset = 0) =>
      current(offset)?.type === 'punctuation' && current(offset)?.value === value;
    const node = (type, start, end, properties = {}) =>
      this.createNode(type, start, end, properties);
    const report = (message, token = current(), code = 'json-syntax') => {
      const start = token?.start ?? source.length;
      const end = token?.end ?? start;
      const previous = diagnostics.at(-1);
      // Recovery must never emit the same diagnostic twice at the same span.
      if (previous?.message === message && previous.start === start && previous.end === end) return;
      diagnostics.push(this.createDiagnostic(message, start, end, { code }));
    };
    const isStringToken = token =>
      token?.type === 'string' || token?.type === 'property';
    const isKeyStart = token =>
      isStringToken(token) || token?.type === 'plain';
    const isValueStart = token =>
      isStringToken(token) ||
      ['number', 'boolean'].includes(token?.type) ||
      token?.type === 'punctuation' && (token.value === '{' || token.value === '[');

    const isValidJSONString = raw => {
      if (raw.length < 2 || raw[0] !== '"' || raw.at(-1) !== '"') return false;
      for (let i = 1; i < raw.length - 1; i++) {
        const code = raw.charCodeAt(i);
        if (code < 0x20) return false;
        if (raw[i] !== '\\') continue;
        const escaped = raw[++i];
        if ('"\\/bfnrt'.includes(escaped)) continue;
        if (escaped !== 'u' || !/^[0-9a-fA-F]{4}$/.test(raw.slice(i + 1, i + 5))) return false;
        i += 4;
      }
      return true;
    };

    const makeString = token => {
      const closed = token.value.length >= 2 && token.value.endsWith('"');
      if (!closed) report('文字列が閉じられていません。', token, 'json-unclosed-string');
      else if (!isValidJSONString(token.value)) {
        report('文字列に不正なエスケープまたは制御文字があります。', token, 'json-invalid-string');
      }
      const value = token.value.startsWith('"')
        ? token.value.slice(1, closed ? -1 : undefined)
        : token.value;
      return node('String', token.start, token.end, { value });
    };

    const parseValue = () => {
      const token = current();
      if (!token) {
        report('値が必要です。');
        return null;
      }

      if (is('{')) return parseObject();
      if (is('[')) return parseArray();

      if (isStringToken(token)) {
        take();
        return makeString(token);
      }
      if (token.type === 'number') {
        take();
        return node('Number', token.start, token.end, { value: token.value });
      }
      if (token.type === 'boolean') {
        take();
        return node(token.value === 'null' ? 'Null' : 'Boolean',
          token.start, token.end, {
            value: token.value === 'null' ? null : token.value === 'true'
          });
      }

      report('JSONの値として認識できません。', token);
      take();
      return node('Invalid', token.start, token.end, { value: token.value });
    };

    const parseObject = () => {
      const open = take();
      const properties = [];
      let lastEnd = open.end;

      while (current() && !is('}')) {
        if (is(',')) {
          report('オブジェクト内に余分なカンマがあります。', current(), 'json-unexpected-comma');
          take();
          continue;
        }

        const keyToken = current();
        if (!isKeyStart(keyToken)) {
          report('オブジェクトのキーには文字列が必要です。', keyToken);
          take();
          lastEnd = keyToken.end;
          continue;
        }

        take();
        const quoted = isStringToken(keyToken);
        if (!quoted) report('オブジェクトのキーはダブルクォーテーションで囲む必要があります。', keyToken);
        const keyNode = quoted
          ? makeString(keyToken)
          : node('Invalid', keyToken.start, keyToken.end, { value: keyToken.value });

        if (!is(':')) {
          report('キーの後に「:」が必要です。');
          // Keep the key in the partial tree and recover at the next property boundary.
          properties.push(node('Property', keyToken.start, keyToken.end, {
            key: keyNode,
            value: null
          }));
          lastEnd = keyToken.end;
          if (is(',')) take();
          else if (isKeyStart(current()) && current(1)?.value === ':') {
            report('プロパティの間に「,」が必要です。');
          } else {
            while (current() && !is(',') && !is('}')) take();
            if (is(',')) take();
          }
          continue;
        }

        take();
        let value = null;
        if (!current() || is(',') || is('}')) {
          report('キーの後に値が必要です。');
        } else {
          value = parseValue();
        }

        const propertyEnd = value?.end ?? keyToken.end;
        properties.push(node('Property', keyToken.start, propertyEnd, {
          key: keyNode,
          value
        }));
        lastEnd = propertyEnd;

        if (is(',')) {
          const comma = take();
          if (is('}')) {
            if (!allowTrailingCommas) report('末尾のカンマは使用できません。', comma);
            break;
          }
          continue;
        }

        if (is('}')) break;

        if (isKeyStart(current()) && (isStringToken(current()) || current(1)?.value === ':')) {
          report('プロパティの間に「,」が必要です。');
          continue;
        }

        report('プロパティの後に「,」または「}」が必要です。');
        // Skip malformed material, but stop before a recognizable next property.
        while (current() && !is(',') && !is('}') &&
          !(isKeyStart(current()) && (isStringToken(current()) || current(1)?.value === ':'))) {
          take();
        }
        if (is(',')) take();
      }

      const close = is('}') ? take() : null;
      if (!close) report('オブジェクトが閉じられていません。', open, 'json-unclosed-object');
      return node('Object', open.start, close?.end ?? Math.max(lastEnd, open.end), {
        children: properties
      });
    };

    const parseArray = () => {
      const open = take();
      const elements = [];
      let lastEnd = open.end;

      while (current() && !is(']')) {
        if (is(',')) {
          report('配列内に余分なカンマがあります。', current(), 'json-unexpected-comma');
          take();
          continue;
        }

        const before = index;
        const value = parseValue();
        if (value) {
          elements.push(value);
          lastEnd = value.end;
        }

        if (is(',')) {
          const comma = take();
          if (is(']')) {
            if (!allowTrailingCommas) report('末尾のカンマは使用できません。', comma);
            break;
          }
          continue;
        }
        if (is(']')) break;

        if (isValueStart(current())) {
          report('配列の要素の間に「,」が必要です。');
          continue;
        }

        report('配列の要素の後に「,」または「]」が必要です。');
        while (current() && !is(',') && !is(']') && !isValueStart(current())) take();
        if (is(',')) take();
        if (index === before) take();
      }

      const close = is(']') ? take() : null;
      if (!close) report('配列が閉じられていません。', open, 'json-unclosed-array');
      return node('Array', open.start, close?.end ?? lastEnd, { children: elements });
    };

    let astValue = null;
    if (!current()) {
      report('JSONの値が必要です。', null);
    } else {
      astValue = parseValue();
    }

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
