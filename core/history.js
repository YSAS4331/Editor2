/**
 * Undo/redo history for a Document.
 *
 * History records Document change events and replays inverse/forward edits.
 * Offsets use UTF-16 code units, matching Document.
 */
export class History {
  #document;
  #undoStack = [];
  #redoStack = [];
  #unsubscribe;
  #replaying = false;
  #limit;

  constructor(document, { limit = 100 } = {}) {
    if (!document || typeof document.onDidChange !== 'function' ||
        typeof document.applyEdits !== 'function') {
      throw new TypeError('History requires a compatible Document');
    }
    if (!Number.isInteger(limit) || limit < 1) {
      throw new RangeError('limit must be a positive integer');
    }

    this.#document = document;
    this.#limit = limit;
    this.#unsubscribe = document.onDidChange(event => {
      if (this.#replaying || !event?.changes?.length) return;

      this.#undoStack.push(event.changes.map(change => ({ ...change })));
      if (this.#undoStack.length > this.#limit) this.#undoStack.shift();
      this.#redoStack.length = 0;
    });
  }

  get canUndo() {
    return this.#undoStack.length > 0;
  }

  get canRedo() {
    return this.#redoStack.length > 0;
  }

  get undoCount() {
    return this.#undoStack.length;
  }

  get redoCount() {
    return this.#redoStack.length;
  }

  undo() {
    if (!this.canUndo) return false;

    const changes = this.#undoStack.pop();
    const inverse = this.#createInverseEdits(changes);
    this.#replay(inverse);
    this.#redoStack.push(changes);
    return true;
  }

  redo() {
    if (!this.canRedo) return false;

    const changes = this.#redoStack.pop();
    const forward = changes.map(change => ({
      range: [change.start, change.end],
      text: change.insertedText
    }));
    this.#replay(forward);
    this.#undoStack.push(changes);
    if (this.#undoStack.length > this.#limit) this.#undoStack.shift();
    return true;
  }

  clear() {
    this.#undoStack.length = 0;
    this.#redoStack.length = 0;
  }

  dispose() {
    this.#unsubscribe?.();
    this.#unsubscribe = undefined;
    this.clear();
  }

  #createInverseEdits(changes) {
    let shift = 0;
    const edits = changes.map(change => {
      const start = change.start + shift;
      const end = start + change.insertedText.length;
      shift += change.insertedText.length - (change.end - change.start);
      return { range: [start, end], text: change.deletedText };
    });

    return edits.reverse();
  }

  #replay(edits) {
    this.#replaying = true;
    try {
      this.#document.applyEdits(edits);
    } finally {
      this.#replaying = false;
    }
  }
}

export default History;
