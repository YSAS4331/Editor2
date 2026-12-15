/**
 * Stages multiple Document edits and applies them as one change event.
 *
 * All ranges are interpreted against the Document state at transaction
 * creation time. Overlap validation and position validation are delegated to
 * Document.applyEdits() at commit time.
 */
export class Transaction {
  #document;
  #edits = [];
  #state = 'open';

  constructor(document) {
    if (!document || typeof document.applyEdits !== 'function') {
      throw new TypeError('Transaction requires a compatible Document');
    }

    this.#document = document;
  }

  get state() {
    return this.#state;
  }

  get isOpen() {
    return this.#state === 'open';
  }

  get size() {
    return this.#edits.length;
  }

  get edits() {
    return this.#edits.map(edit => ({
      range: Array.isArray(edit.range)
        ? [...edit.range]
        : edit.range,
      text: edit.text
    }));
  }

  insert(position, text) {
    this.#assertOpen();
    this.#edits.push({
      range: typeof position === 'number'
        ? [position, position]
        : { start: position, end: position },
      text: String(text ?? '')
    });
    return this;
  }

  delete(range) {
    this.#assertOpen();
    this.#edits.push({ range, text: '' });
    return this;
  }

  replace(range, text) {
    this.#assertOpen();
    this.#edits.push({
      range,
      text: String(text ?? '')
    });
    return this;
  }

  addEdit(edit) {
    this.#assertOpen();
    if (!edit || edit.range == null) {
      throw new TypeError('Edit requires a range');
    }

    this.#edits.push({
      range: edit.range,
      text: String(edit.text ?? '')
    });
    return this;
  }

  commit() {
    this.#assertOpen();

    // Document.applyEdits validates the complete batch before changing text.
    this.#document.applyEdits(this.#edits);
    this.#state = 'committed';
    this.#edits.length = 0;
    return this.#document;
  }

  rollback() {
    this.#assertOpen();
    this.#edits.length = 0;
    this.#state = 'rolledback';
    return this.#document;
  }

  #assertOpen() {
    if (!this.isOpen) {
      throw new Error(`Transaction is already ${this.#state}`);
    }
  }
}

export default Transaction;
