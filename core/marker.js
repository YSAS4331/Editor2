/**
 * Immutable point marker anchored to a UTF-16 document offset.
 *
 * association controls which side of inserted text the marker follows:
 * -1 stays before insertion, +1 moves after insertion.
 */
export class Marker {
  constructor(offset, association = 1, metadata = {}) {
    if (!Number.isInteger(offset) || offset < 0) {
      throw new RangeError('offset must be a non-negative integer');
    }
    if (association !== -1 && association !== 1) {
      throw new RangeError('association must be -1 or 1');
    }
    if (metadata == null || typeof metadata !== 'object' || Array.isArray(metadata)) {
      throw new TypeError('metadata must be an object');
    }

    this.offset = offset;
    this.association = association;
    this.metadata = Object.freeze({ ...metadata });
    Object.freeze(this);
  }

  static from(value) {
    if (value instanceof Marker) return value;
    if (!value || typeof value !== 'object') {
      throw new TypeError('Expected a Marker or marker object');
    }
    return new Marker(value.offset, value.association ?? 1, value.metadata ?? {});
  }

  map(positionMap) {
    if (!positionMap || typeof positionMap.mapOffset !== 'function') {
      throw new TypeError('map requires a PositionMap-like object');
    }
    return new Marker(
      positionMap.mapOffset(this.offset, this.association),
      this.association,
      this.metadata
    );
  }

  withOffset(offset) {
    return new Marker(offset, this.association, this.metadata);
  }

  withMetadata(metadata) {
    return new Marker(this.offset, this.association, {
      ...this.metadata,
      ...metadata
    });
  }

  equals(other) {
    return other instanceof Marker &&
      other.offset === this.offset &&
      other.association === this.association;
  }

  toJSON() {
    return {
      offset: this.offset,
      association: this.association,
      metadata: { ...this.metadata }
    };
  }
}

export default Marker;
