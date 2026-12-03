/**
 * Maps UTF-16 offsets through a batch of document changes.
 *
 * Change ranges refer to the document state before the batch. Changes must
 * not overlap. The mapping is immutable and independent from the UI.
 */
export class PositionMap {
  #changes;

  constructor(changes = []) {
    if (!Array.isArray(changes)) {
      throw new TypeError('changes must be an array');
    }

    const normalized = changes.map(change => {
      const start = change.start;
      const end = change.end;
      const deletedText = String(change.deletedText ?? '');
      const insertedText = String(change.insertedText ?? '');

      if (!Number.isInteger(start) || !Number.isInteger(end) ||
          start < 0 || end < start) {
        throw new RangeError('Invalid change range');
      }
      if (deletedText.length !== end - start) {
        throw new RangeError('deletedText length must match the changed range');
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
    Object.freeze(this);
  }

  static fromEvent(event) {
    return new PositionMap(event?.changes ?? []);
  }

  get changes() {
    return this.#changes.map(change => ({ ...change }));
  }

  get isEmpty() {
    return this.#changes.length === 0;
  }

  mapOffset(offset, association = 1) {
    if (!Number.isInteger(offset) || offset < 0) {
      throw new RangeError('offset must be a non-negative integer');
    }
    if (association !== -1 && association !== 1) {
      throw new RangeError('association must be -1 or 1');
    }

    let delta = 0;

    for (const change of this.#changes) {
      const { start, end, insertedText } = change;
      const mappedStart = start + delta;

      if (offset < start) break;

      if (offset === start) {
        return mappedStart + (association > 0 ? insertedText.length : 0);
      }

      if (offset < end) {
        return mappedStart + (association > 0 ? insertedText.length : 0);
      }

      delta += insertedText.length - (end - start);
    }

    return offset + delta;
  }

  mapRange(range, { start = -1, end = 1 } = {}) {
    if (!Array.isArray(range) || range.length !== 2 ||
        !Number.isInteger(range[0]) || !Number.isInteger(range[1]) ||
        range[0] < 0 || range[1] < range[0]) {
      throw new TypeError('range must be [startOffset, endOffset]');
    }

    const mappedStart = this.mapOffset(range[0], start);
    const mappedEnd = this.mapOffset(range[1], end);
    return Object.freeze([mappedStart, Math.max(mappedStart, mappedEnd)]);
  }

  invert() {
    let delta = 0;
    const inverse = this.#changes.map(change => {
      const start = change.start + delta;
      const end = start + change.insertedText.length;
      delta += change.insertedText.length - (change.end - change.start);

      return {
        start,
        end,
        deletedText: change.insertedText,
        insertedText: change.deletedText
      };
    });

    return new PositionMap(inverse);
  }
}

export default PositionMap;
