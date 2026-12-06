import { Range } from './range.js';

/**
 * Immutable description of a text replacement.
 *
 * The range is interpreted against the original Document state of the
 * operation batch. Numeric ranges are UTF-16 offsets; Position ranges use
 * zero-based line/character coordinates.
 */
export class Edit {
  constructor(range, text = '') {
    if (range == null) {
      throw new TypeError('Edit requires a range');
    }

    this.range = range instanceof Range
      ? range
      : Array.isArray(range)
        ? Object.freeze([...range])
        : Range.from(range);
    this.text = String(text ?? '');
    Object.freeze(this);
  }

  static insert(positionOrOffset, text) {
    const range = typeof positionOrOffset === 'number'
      ? [positionOrOffset, positionOrOffset]
      : new Range(positionOrOffset, positionOrOffset);
    return new Edit(range, text);
  }

  static delete(range) {
    return new Edit(range, '');
  }

  static replace(range, text) {
    return new Edit(range, text);
  }

  get isInsertion() {
    return Array.isArray(this.range)
      ? this.range[0] === this.range[1]
      : this.range.isEmpty;
  }

  get isDeletion() {
    return this.text.length === 0 && !this.isInsertion;
  }

  toJSON() {
    return {
      range: this.range instanceof Range ? this.range.toJSON() : [...this.range],
      text: this.text
    };
  }
}

export default Edit;
