/**
 * EditorView — DOM adapter for Editor2 Core.
 *
 * Keeps the editable textarea synchronized with the language-independent
 * EditorCore. It does not own document state or rendering policy.
 */
import { Selection } from '../core/selection.js';

export class EditorView {
  #core;
  #textarea;
  #onRender;
  #unsubscribe;
  #syncing = false;

  constructor({ core, textarea, onRender = () => {} } = {}) {
    if (!core?.document || !core?.selections || !textarea) {
      throw new TypeError('EditorView requires an EditorCore and a textarea');
    }
    if (typeof onRender !== 'function') {
      throw new TypeError('onRender must be a function');
    }

    this.#core = core;
    this.#textarea = textarea;
    this.#onRender = onRender;
    this.connect();
  }

  get core() { return this.#core; }
  get textarea() { return this.#textarea; }

  /** Starts listening for Core document changes. Safe to call repeatedly. */
  connect() {
    if (!this.#unsubscribe) {
      this.#unsubscribe = this.#core.on('change', () => this.#handleCoreChange());
    }
    return this;
  }

  /**
   * Imports text and selection from the textarea into Core.
   * A minimal single-range diff avoids replacing the entire document.
   */
  syncFromTextarea() {
    if (this.#syncing) return false;

    const value = this.#textarea.value;
    const document = this.#core.document;
    const previous = document.getText();

    if (previous !== value) {
      let start = 0;
      const limit = Math.min(previous.length, value.length);
      while (start < limit &&
          previous.charCodeAt(start) === value.charCodeAt(start)) start++;

      let previousEnd = previous.length;
      let nextEnd = value.length;
      while (previousEnd > start && nextEnd > start &&
          previous.charCodeAt(previousEnd - 1) === value.charCodeAt(nextEnd - 1)) {
        previousEnd--;
        nextEnd--;
      }

      this.#syncing = true;
      try {
        document.replace([start, previousEnd], value.slice(start, nextEnd));
      } finally {
        this.#syncing = false;
      }
    }

    this.syncSelectionFromTextarea();
    return true;
  }

  /** Imports the textarea's current anchor/active selection into Core. */
  syncSelectionFromTextarea() {
    const document = this.#core.document;
    const start = this.#textarea.selectionStart;
    const end = this.#textarea.selectionEnd;
    const backward = this.#textarea.selectionDirection === 'backward';
    const anchor = document.getPositionAt(backward ? end : start);
    const active = document.getPositionAt(backward ? start : end);
    this.#core.selections.setPrimary(new Selection(anchor, active), 'view');
  }

  /** Replaces textarea content and selection with the current Core state. */
  syncToTextarea() {
    const value = this.#core.document.getText();
    const selection = this.#core.selections.primary;

    if (this.#textarea.value !== value) this.#textarea.value = value;

    const start = this.#core.document.getOffsetAt(selection.anchor);
    const end = this.#core.document.getOffsetAt(selection.active);
    this.#textarea.setSelectionRange(
      start,
      end,
      selection.isReversed ? 'backward' : 'forward'
    );
    return this;
  }

  dispose() {
    this.#unsubscribe?.();
    this.#unsubscribe = null;
  }

  #handleCoreChange() {
    if (this.#syncing) return;
    this.syncToTextarea();
    this.#onRender();
  }
}

export default EditorView;
