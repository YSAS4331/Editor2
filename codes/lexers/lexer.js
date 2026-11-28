/**
 * Lexer — shared contract for language tokenizers.
 *
 * Subclasses define static langMap, optional static styles, and static tokenize().
 * Tokens use UTF-16 offsets and half-open [start, end) ranges.
 */
export class Lexer {
  static langMap = [];
  static keywords = Object.freeze([]);
  static contextualKeywords = Object.freeze([]);
  static completionRules = Object.freeze([]);
  static editor = Object.freeze({
    indent: Object.freeze({}),
    pairs: Object.freeze({ enabled: false, rules: Object.freeze([]) }),
    completion: Object.freeze({}),
    comments: Object.freeze({}),
    formatting: Object.freeze({})
  });
  static styles = Object.freeze({});

  static tokenize() {
    throw new TypeError(`${this.name} must implement static tokenize(source, context)`);
  }

  static createToken(source, type, start, end, extra = {}) {
    return Object.freeze({
      type: String(type || 'plain'),
      value: source.slice(start, end),
      start,
      end,
      ...extra
    });
  }

  static validateTokens(source, tokens) {
    if (!Array.isArray(tokens)) {
      throw new TypeError(`${this.name}.tokenize() must return an array`);
    }

    let previousEnd = 0;
    for (const token of tokens) {
      if (!token || typeof token !== 'object') {
        throw new TypeError('A token must be an object');
      }
      if (!Number.isInteger(token.start) || !Number.isInteger(token.end) ||
          token.start !== previousEnd || token.end <= token.start ||
          token.end > source.length) {
        throw new RangeError('Tokens must have ordered, non-empty UTF-16 ranges');
      }
      if (typeof token.type !== 'string' || !token.type || typeof token.value !== 'string') {
        throw new TypeError('Tokens require string type and value fields');
      }
      if (source.slice(token.start, token.end) !== token.value) {
        throw new TypeError('Token value must match its source range');
      }
      previousEnd = token.end;
    }
    if (previousEnd !== source.length) {
      throw new RangeError('Tokens must cover the complete source without gaps');
    }
    return tokens;
  }
}

export default Lexer;
