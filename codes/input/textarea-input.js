/**
 * TextAreaInput — browser/IME input adapter.
 *
 * The textarea is an input bridge only. The EditorCore Document remains the
 * source of truth; this adapter translates browser input state to/from Core.
 */
import { Selection } from '../core/selection.js';
import { TextAreaState } from './textarea-state.js';
import { debug } from '../debug.js';

export class TextAreaInput {
  #element;
  #core;
  #state;
  #syncing = false;

  constructor({ element, core } = {}) {
    if (!element || !core?.document || !core?.selections) {
      throw new TypeError('TextAreaInput requires an input element and EditorCore');
    }
    this.#element = element;
    this.#core = core;
    this.#state = new TextAreaState(element);
  }

  get element() { return this.#element; }
  get state() { return this.#state.snapshot(); }
  get syncing() { return this.#syncing; }

  syncFromInput() {
    if (this.#syncing) return false;
    const value = this.#element.value;
    const document = this.#core.document;
    const previous = document.getText();
    const edit = TextAreaState.diff(previous, value);

    debug.log('TextAreaInput', 'input:sync-from', {
      length: value.length,
      changed: Boolean(edit),
      selectionStart: this.#element.selectionStart,
      selectionEnd: this.#element.selectionEnd
    });

    if (edit) {
      this.#syncing = true;
      try {
        document.replace([edit.start, edit.end], edit.text);
      } finally {
        this.#syncing = false;
      }
    }

    this.#state.capture(this.#element);
    this.syncSelectionFromInput();
    return true;
  }

  syncSelectionFromInput() {
    const document = this.#core.document;
    const start = Math.min(this.#element.selectionStart, document.length);
    const end = Math.min(this.#element.selectionEnd, document.length);
    const backward = this.#element.selectionDirection === 'backward';
    const anchor = document.getPositionAt(backward ? end : start);
    const active = document.getPositionAt(backward ? start : end);

    this.#syncing = true;
    try {
      this.#core.selections.setPrimary(new Selection(anchor, active), 'view');
    } finally {
      this.#syncing = false;
    }
    this.#state.capture(this.#element);
    return this;
  }

  syncToInput() {
    const value = this.#core.document.getText();
    const selection = this.#core.selections.primary;
    const start = this.#core.document.getOffsetAt(selection.anchor);
    const end = this.#core.document.getOffsetAt(selection.active);

    debug.log('TextAreaInput', 'input:sync-to', {
      valueChanged: this.#element.value !== value,
      selectionStart: start,
      selectionEnd: end
    });

    this.#syncing = true;
    try {
      if (this.#element.value !== value) this.#element.value = value;
      this.#element.setSelectionRange(
        start, end, selection.isReversed ? 'backward' : 'forward'
      );
      this.#state.capture(this.#element);
    } finally {
      this.#syncing = false;
    }
    return this;
  }

  setValue(value, { syncDocument = false } = {}) {
    const next = String(value ?? '');
    this.#element.value = next;
    if (syncDocument && this.#core.document.getText() !== next) {
      this.#core.document.replace([0, this.#core.document.length], next);
    }
    this.#state.capture(this.#element);
    return this;
  }

  setSelectionRange(start, end, direction) {
    this.#element.setSelectionRange(start, end, direction);
    this.#state.capture(this.#element);
    return this;
  }
}

export default TextAreaInput;
