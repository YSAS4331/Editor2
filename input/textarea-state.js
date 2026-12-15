/**
 * TextAreaState — snapshot of the browser input surface.
 *
 * Keeps the last observed text and selection so input changes can be
 * translated into document edits without making the textarea the document.
 */
export class TextAreaState {
  #value = '';
  #selectionStart = 0;
  #selectionEnd = 0;
  #selectionDirection = 'none';

  constructor(element) {
    this.capture(element);
  }

  capture(element) {
    this.#value = String(element?.value ?? '');
    this.#selectionStart = Number(element?.selectionStart) || 0;
    this.#selectionEnd = Number(element?.selectionEnd) || 0;
    this.#selectionDirection = element?.selectionDirection || 'none';
    return this;
  }

  get value() { return this.#value; }
  get selectionStart() { return this.#selectionStart; }
  get selectionEnd() { return this.#selectionEnd; }
  get selectionDirection() { return this.#selectionDirection; }

  snapshot() {
    return Object.freeze({
      value: this.#value,
      selectionStart: this.#selectionStart,
      selectionEnd: this.#selectionEnd,
      selectionDirection: this.#selectionDirection
    });
  }

  static diff(previous, next) {
    const before = String(previous ?? '');
    const after = String(next ?? '');
    if (before === after) return null;

    let start = 0;
    const limit = Math.min(before.length, after.length);
    while (start < limit && before.charCodeAt(start) === after.charCodeAt(start)) {
      start++;
    }

    let previousEnd = before.length;
    let nextEnd = after.length;
    while (previousEnd > start && nextEnd > start &&
      before.charCodeAt(previousEnd - 1) === after.charCodeAt(nextEnd - 1)) {
      previousEnd--;
      nextEnd--;
    }

    return Object.freeze({
      start,
      end: previousEnd,
      text: after.slice(start, nextEnd)
    });
  }
}

export default TextAreaState;
