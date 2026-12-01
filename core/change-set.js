import { PositionMap } from './position-map.js';

/**
 * Immutable, normalized batch of text changes.
 * Every range refers to the document before the batch was applied.
 */
export class ChangeSet {
  #changes;
  #map;

  constructor(changes = []) {
    if (!Array.isArray(changes)) throw new TypeError('changes must be an array');

    const normalized = changes.map(change => {
      const start = change.start;
      const end = change.end;
      const deletedText = String(change.deletedText ?? '');
      const insertedText = String(change.insertedText ?? '');
      if (!Number.isInteger(start) || !Number.isInteger(end) ||
          start < 0 || end < start || deletedText.length !== end - start) {
        throw new RangeError('Invalid change');
      }
      return Object.freeze({ start, end, deletedText, insertedText });
    }).sort((a, b) => a.start - b.start || a.end - b.end);

    for (let i = 1; i < normalized.length; i++) {
      if (normalized[i - 1].end > normalized[i].start ||
          normalized[i - 1].start === normalized[i].start) {
        throw new RangeError('Changes must not overlap');
      }
    }

    this.#changes = Object.freeze(normalized);
    this.#map = new PositionMap(normalized);
    Object.freeze(this);
  }

  static empty() { return new ChangeSet(); }
  static fromEvent(event) { return new ChangeSet(event?.changes ?? []); }
  static from(value) {
    if (value instanceof ChangeSet) return value;
    if (Array.isArray(value)) return new ChangeSet(value);
    if (value && Array.isArray(value.changes)) return new ChangeSet(value.changes);
    throw new TypeError('Expected a ChangeSet, change array, or change event');
  }

  get changes() { return this.#changes.map(change => ({ ...change })); }
  get length() { return this.#changes.length; }
  get size() { return this.#changes.length; }
  get isEmpty() { return this.#changes.length === 0; }
  get positionMap() { return this.#map; }

  mapOffset(offset, association) {
    return association === undefined
      ? this.#map.mapOffset(offset)
      : this.#map.mapOffset(offset, association);
  }

  mapRange(range, options) { return this.#map.mapRange(range, options); }
  invert() { return new ChangeSet(this.#map.invert().changes); }

  toEdits() {
    return this.#changes.map(change => ({
      range: [change.start, change.end],
      text: change.insertedText
    }));
  }

  apply(document) {
    if (!document || typeof document.applyEdits !== 'function' ||
        typeof document.getText !== 'function') {
      throw new TypeError('apply requires a compatible Document');
    }
    for (const change of this.#changes) {
      if (document.getText([change.start, change.end]) !== change.deletedText) {
        throw new Error('Document does not match the ChangeSet base content');
      }
    }
    document.applyEdits(this.toEdits());
    return document;
  }

  toJSON() { return this.changes; }
}

export default ChangeSet;
