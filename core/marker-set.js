import { Marker } from './marker.js';

/**
 * Immutable collection of document markers.
 * Markers are sorted by offset while preserving stable order at equal offsets.
 */
export class MarkerSet {
  #markers;

  constructor(markers = []) {
    if (!Array.isArray(markers)) {
      throw new TypeError('markers must be an array');
    }
    this.#markers = Object.freeze(
      markers.map(Marker.from).map((marker, index) => ({ marker, index }))
        .sort((a, b) => a.marker.offset - b.marker.offset || a.index - b.index)
        .map(item => item.marker)
    );
    Object.freeze(this);
  }

  static empty() {
    return new MarkerSet();
  }

  static from(value) {
    return value instanceof MarkerSet ? value : new MarkerSet(value);
  }

  get length() {
    return this.#markers.length;
  }

  get size() {
    return this.#markers.length;
  }

  get isEmpty() {
    return this.#markers.length === 0;
  }

  get markers() {
    return [...this.#markers];
  }

  at(index) {
    return this.#markers.at(index);
  }

  [Symbol.iterator]() {
    return this.#markers[Symbol.iterator]();
  }

  add(marker) {
    return new MarkerSet([...this.#markers, Marker.from(marker)]);
  }

  addMany(markers) {
    if (!Array.isArray(markers)) {
      throw new TypeError('markers must be an array');
    }
    return new MarkerSet([...this.#markers, ...markers]);
  }

  remove(target) {
    const next = this.#markers.filter((marker, index) => {
      if (typeof target === 'number') return index !== target;
      return marker !== target;
    });
    return next.length === this.length ? this : new MarkerSet(next);
  }

  find(offset) {
    if (!Number.isInteger(offset) || offset < 0) {
      throw new RangeError('offset must be a non-negative integer');
    }
    return this.#markers.filter(marker => marker.offset === offset);
  }

  map(positionMap) {
    return new MarkerSet(
      this.#markers.map(marker => marker.map(positionMap))
    );
  }

  filter(callback) {
    if (typeof callback !== 'function') {
      throw new TypeError('callback must be a function');
    }
    return new MarkerSet(
      this.#markers.filter((marker, index) => callback(marker, index))
    );
  }

  clear() {
    return this.isEmpty ? this : MarkerSet.empty();
  }

  toJSON() {
    return this.#markers.map(marker => marker.toJSON());
  }
}

export default MarkerSet;
