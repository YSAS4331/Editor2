import { Decoration } from './decoration.js';

/**
 * Immutable collection of decorations.
 * Ranges use UTF-16 offsets and remain independent from rendering technology.
 */
export class DecorationSet {
  #decorations;

  constructor(decorations = []) {
    if (!Array.isArray(decorations)) {
      throw new TypeError('decorations must be an array');
    }

    this.#decorations = Object.freeze(
      decorations.map(Decoration.from).sort((a, b) =>
        a.from - b.from || a.to - b.to
      )
    );
    Object.freeze(this);
  }

  static empty() {
    return new DecorationSet();
  }

  static from(value) {
    if (value instanceof DecorationSet) return value;
    return new DecorationSet(value);
  }

  get length() {
    return this.#decorations.length;
  }

  get size() {
    return this.#decorations.length;
  }

  get isEmpty() {
    return this.#decorations.length === 0;
  }

  get decorations() {
    return [...this.#decorations];
  }

  at(index) {
    return this.#decorations.at(index);
  }

  [Symbol.iterator]() {
    return this.#decorations[Symbol.iterator]();
  }

  add(decoration) {
    return new DecorationSet([...this.#decorations, Decoration.from(decoration)]);
  }

  addMany(decorations) {
    if (!Array.isArray(decorations)) {
      throw new TypeError('decorations must be an array');
    }
    return new DecorationSet([...this.#decorations, ...decorations]);
  }

  remove(target) {
    const next = this.#decorations.filter((decoration, index) => {
      if (typeof target === 'number') return index !== target;
      if (typeof target === 'string') return decoration.key !== target;
      return decoration !== target;
    });
    return next.length === this.length
      ? this
      : new DecorationSet(next);
  }

  clear() {
    return this.isEmpty ? this : DecorationSet.empty();
  }

  find(from, to = from, { kind } = {}) {
    if (!Number.isInteger(from) || !Number.isInteger(to) ||
        from < 0 || to < from) {
      throw new RangeError('Invalid search range');
    }

    return this.#decorations.filter(decoration => {
      if (kind != null && decoration.kind !== kind) return false;
      if (from === to) {
        return decoration.from <= from && decoration.to >= from;
      }
      return decoration.from < to && decoration.to > from;
    });
  }

  filter(callback) {
    if (typeof callback !== 'function') {
      throw new TypeError('callback must be a function');
    }
    return new DecorationSet(
      this.#decorations.filter((decoration, index) =>
        callback(decoration, index)
      )
    );
  }

  map(positionMap, { removeOnDelete = false } = {}) {
    if (!positionMap || typeof positionMap.mapRange !== 'function') {
      throw new TypeError('map requires a PositionMap-like object');
    }

    const mapped = [];
    for (const decoration of this.#decorations) {
      // A collapsed range must stay collapsed on later edits. Mapping its
      // start and end with opposite associations would absorb text inserted
      // at that position and unexpectedly grow it into a non-empty range.
      const association = decoration.isEmpty ? 1 : null;
      const range = positionMap.mapRange(
        [decoration.from, decoration.to],
        association == null
          ? { start: -1, end: 1 }
          : { start: association, end: association }
      );

      if (removeOnDelete && decoration.length > 0 &&
          range[0] === range[1]) continue;

      mapped.push(decoration.withRange(range[0], range[1]));
    }
    return new DecorationSet(mapped);
  }

  toJSON() {
    return this.#decorations.map(decoration => decoration.toJSON());
  }
}

export default DecorationSet;
