/**
 * Immutable, UI-independent decoration attached to UTF-16 document offsets.
 *
 * Rendering details live in options and are interpreted by the UI layer.
 * Core only preserves the range, kind, key, and metadata.
 */
export class Decoration {
  constructor({
    from,
    to = from,
    kind = 'inline',
    key = null,
    options = {}
  } = {}) {
    if (!Number.isInteger(from) || from < 0 ||
        !Number.isInteger(to) || to < from) {
      throw new RangeError('Decoration requires a valid [from, to] range');
    }
    if (typeof kind !== 'string' || kind.length === 0) {
      throw new TypeError('kind must be a non-empty string');
    }
    if (key != null && typeof key !== 'string' && typeof key !== 'number') {
      throw new TypeError('key must be a string, number, or null');
    }
    if (options == null || typeof options !== 'object' || Array.isArray(options)) {
      throw new TypeError('options must be an object');
    }

    this.from = from;
    this.to = to;
    this.kind = kind;
    this.key = key;
    this.options = Object.freeze({ ...options });
    Object.freeze(this);
  }

  static from(value) {
    return value instanceof Decoration ? value : new Decoration(value);
  }

  get isEmpty() {
    return this.from === this.to;
  }

  get length() {
    return this.to - this.from;
  }

  withRange(from, to) {
    return new Decoration({
      from,
      to,
      kind: this.kind,
      key: this.key,
      options: this.options
    });
  }

  withOptions(options) {
    return new Decoration({
      from: this.from,
      to: this.to,
      kind: this.kind,
      key: this.key,
      options: { ...this.options, ...options }
    });
  }

  toJSON() {
    return {
      from: this.from,
      to: this.to,
      kind: this.kind,
      key: this.key,
      options: { ...this.options }
    };
  }
}

export default Decoration;
