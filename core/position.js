/**
 * Immutable text position.
 * Both line and character are zero-based; character uses UTF-16 code units.
 */
export class Position {
  constructor(line = 0, character = 0) {
    if (typeof line === 'object' && line !== null) {
      ({ line = 0, character = 0 } = line);
    }

    if (!Number.isInteger(line) || line < 0) {
      throw new RangeError('line must be a non-negative integer');
    }
    if (!Number.isInteger(character) || character < 0) {
      throw new RangeError('character must be a non-negative integer');
    }

    this.line = line;
    this.character = character;
    Object.freeze(this);
  }

  static from(value) {
    return value instanceof Position
      ? value
      : new Position(value?.line, value?.character);
  }

  equals(other) {
    return other != null &&
      this.line === other.line &&
      this.character === other.character;
  }

  compareTo(other) {
    other = Position.from(other);
    return this.line === other.line
      ? Math.sign(this.character - other.character)
      : Math.sign(this.line - other.line);
  }

  toJSON() {
    return { line: this.line, character: this.character };
  }
}

export default Position;
