import { Position } from './position.js';
import { Range } from './range.js';

/**
 * Immutable editor selection.
 *
 * anchor is the fixed endpoint; active is the moving endpoint.
 * The normalized Range is exposed separately so consumers do not need to
 * account for selection direction themselves.
 */
export class Selection {
  constructor(anchor = new Position(), active = anchor) {
    this.anchor = Position.from(anchor);
    this.active = Position.from(active);
    Object.freeze(this);
  }

  static cursor(position = new Position()) {
    return new Selection(position, position);
  }

  static from(value) {
    if (value instanceof Selection) return value;
    if (!value || value.anchor == null || value.active == null) {
      throw new TypeError('Selection requires anchor and active positions');
    }
    return new Selection(value.anchor, value.active);
  }

  get start() {
    return this.anchor.compareTo(this.active) <= 0
      ? this.anchor
      : this.active;
  }

  get end() {
    return this.anchor.compareTo(this.active) <= 0
      ? this.active
      : this.anchor;
  }

  get range() {
    return new Range(this.start, this.end);
  }

  get isEmpty() {
    return this.anchor.equals(this.active);
  }

  get isReversed() {
    return this.anchor.compareTo(this.active) > 0;
  }

  get direction() {
    return this.isEmpty ? 'none' : this.isReversed ? 'backward' : 'forward';
  }

  get activePosition() {
    return this.active;
  }

  get anchorPosition() {
    return this.anchor;
  }

  collapseToStart() {
    return Selection.cursor(this.start);
  }

  collapseToEnd() {
    return Selection.cursor(this.end);
  }

  withAnchor(anchor) {
    return new Selection(anchor, this.active);
  }

  withActive(active) {
    return new Selection(this.anchor, active);
  }

  equals(other) {
    return other != null &&
      this.anchor.equals(other.anchor) &&
      this.active.equals(other.active);
  }

  toJSON() {
    return {
      anchor: this.anchor.toJSON(),
      active: this.active.toJSON()
    };
  }
}

export default Selection;
