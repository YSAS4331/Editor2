import { Position } from './position.js';
import { Range } from './range.js';
import { Rope } from './rope.js';
import { Events } from './events.js';

/**
 * Language- and UI-independent text document.
 * Position.character and numeric offsets use UTF-16 code units.
 */
export class Document {
  #rope;
  #listeners = new Set();
  #events = new Events();
  #version = 0;

  constructor(value = '') {
    this.#rope = new Rope(String(value ?? ''));
  }

  get version() {
    return this.#version;
  }

  get length() {
    return this.#rope.length;
  }

  get lineCount() {
    return this.#rope.lineCount;
  }

  getText(range = undefined) {
    if (range === undefined) return this.#rope.getText();

    if (range instanceof Range || (range && range.start && range.end)) {
      const normalized = Range.from(range);
      return this.#rope.getText(
        this.getOffsetAt(normalized.start),
        this.getOffsetAt(normalized.end)
      );
    }

    if (Array.isArray(range) && range.length === 2) {
      return this.#rope.getText(range[0], range[1]);
    }

    throw new TypeError('getText expects a Range or [startOffset, endOffset]');
  }

  getLine(line) {
    const start = this.#rope.getLineStart(line);
    const end = line + 1 < this.lineCount
      ? this.#rope.getLineStart(line + 1) - 1
      : this.length;
    let value = this.#rope.getText(start, end);
    if (value.endsWith('\r')) value = value.slice(0, -1);
    return value;
  }

  getPositionAt(offset) {
    if (!Number.isInteger(offset) || offset < 0 || offset > this.length) {
      throw new RangeError('Offset is out of range');
    }

    const line = this.#rope.getLineNumberAt(offset);
    const lineStart = this.#rope.getLineStart(line);
    const lineEnd = line + 1 < this.lineCount
      ? this.#rope.getLineStart(line + 1) - 1
      : this.length;
    const hasCarriageReturn = lineEnd > lineStart &&
      lineEnd < this.length &&
      this.#rope.getText(lineEnd - 1, lineEnd) === '\r';
    const lineLength = lineEnd - lineStart - (hasCarriageReturn ? 1 : 0);
    return new Position(line, Math.min(offset - lineStart, lineLength));
  }

  getOffsetAt(position) {
    position = Position.from(position);
    if (position.line >= this.lineCount) {
      throw new RangeError('Line index is out of range');
    }

    const lineStart = this.#rope.getLineStart(position.line);
    const lineEnd = position.line + 1 < this.lineCount
      ? this.#rope.getLineStart(position.line + 1) - 1
      : this.length;
    const hasCarriageReturn = lineEnd > lineStart &&
      lineEnd < this.length &&
      this.#rope.getText(lineEnd - 1, lineEnd) === '\r';
    const lineLength = lineEnd - lineStart - (hasCarriageReturn ? 1 : 0);

    if (position.character > lineLength) {
      throw new RangeError('Character index is out of range');
    }
    return lineStart + position.character;
  }

  insert(position, value) {
    const offset = this.#toOffset(position);
    return this.#apply(offset, offset, String(value ?? ''));
  }

  delete(range) {
    const [start, end] = this.#toOffsets(range);
    return this.#apply(start, end, '');
  }

  replace(range, value) {
    const [start, end] = this.#toOffsets(range);
    return this.#apply(start, end, String(value ?? ''));
  }

  applyEdits(edits) {
    if (!Array.isArray(edits)) throw new TypeError('edits must be an array');
    if (edits.length === 0) return this;

    const normalized = edits.map(edit => {
      const [start, end] = this.#toOffsets(edit.range ?? edit);
      return { start, end, text: String(edit.text ?? '') };
    }).sort((a, b) => b.start - a.start || b.end - a.end);

    for (let i = 1; i < normalized.length; i++) {
      if (normalized[i - 1].start < normalized[i].end ||
          normalized[i - 1].start === normalized[i].start) {
        throw new RangeError('Edits must not overlap');
      }
    }

    const beforeVersion = this.#version;
    const changes = [];
    let next = this.#rope;

    for (const edit of normalized) {
      const deletedText = next.getText(edit.start, edit.end);
      next = next.replace(edit.start, edit.end, edit.text);
      changes.push({
        start: edit.start,
        end: edit.end,
        deletedText,
        insertedText: edit.text
      });
    }

    this.#rope = next;
    this.#version++;
    this.#emitChange({
      version: this.#version,
      previousVersion: beforeVersion,
      changes: changes.reverse()
    });
    return this;
  }

  on(type, listener) {
    if (type !== 'change') throw new TypeError('Document only emits the change event');
    return this.#events.on(type, listener);
  }

  once(type, listener) {
    if (type !== 'change') throw new TypeError('Document only emits the change event');
    return this.#events.once(type, listener);
  }

  off(type, listener) {
    return this.#events.off(type, listener);
  }

  onDidChange(listener) {
    if (typeof listener !== 'function') {
      throw new TypeError('listener must be a function');
    }
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #apply(start, end, text) {
    return this.applyEdits([{ range: [start, end], text }]);
  }

  #toOffset(value) {
    return value instanceof Position || (
      value && typeof value === 'object' && 'line' in value
    ) ? this.getOffsetAt(value) : value;
  }

  #toOffsets(value) {
    if (value instanceof Range || (value && value.start && value.end)) {
      const range = Range.from(value);
      return [this.getOffsetAt(range.start), this.getOffsetAt(range.end)];
    }
    if (Array.isArray(value) && value.length === 2) {
      const [start, end] = value;
      if (!Number.isInteger(start) || !Number.isInteger(end) ||
          start < 0 || end < start || end > this.length) {
        throw new RangeError('Invalid edit range');
      }
      return [start, end];
    }
    throw new TypeError('Expected a Range or [startOffset, endOffset]');
  }

  #emitChange(event) {
    for (const listener of [...this.#listeners]) {
      listener(event, this);
    }
    this.#events.emit('change', event);
  }
}

export default Document;
