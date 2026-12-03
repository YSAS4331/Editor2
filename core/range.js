import { Position } from './position.js';

/**
 * Immutable, half-open text range: [start, end).
 */
export class Range {
  constructor(start, end) {
    start = Position.from(start);
    end = Position.from(end);

    if (start.compareTo(end) > 0) {
      throw new RangeError('Range start must not be after end');
    }

    this.start = start;
    this.end = end;
    Object.freeze(this);
  }

  static from(value) {
    if (value instanceof Range) return value;
    if (!value || value.start == null || value.end == null) {
      throw new TypeError('Range requires start and end positions');
    }
    return new Range(value.start, value.end);
  }

  get isEmpty() {
    return this.start.equals(this.end);
  }

  contains(position) {
    position = Position.from(position);
    return this.start.compareTo(position) <= 0 &&
      position.compareTo(this.end) < 0;
  }

  containsRange(other) {
    other = Range.from(other);
    return this.start.compareTo(other.start) <= 0 &&
      this.end.compareTo(other.end) >= 0;
  }

  intersects(other) {
    other = Range.from(other);
    return this.start.compareTo(other.end) < 0 &&
      other.start.compareTo(this.end) < 0;
  }

  toJSON() {
    return { start: this.start.toJSON(), end: this.end.toJSON() };
  }
}

export default Range;
