/**
 * TextAreaInput — browser/IME input adapter.
 *
 * The textarea is an input bridge only. The EditorCore Document remains the
 * source of truth; this adapter translates browser input state to/from Core.
 */
import { Selection } from '../core/selection.js';
import { SelectionSet } from '../core/selection-set.js';
import { TextAreaState } from './textarea-state.js';
import { debug } from '../debug.js';

export class TextAreaInput {
  #element;
  #core;
  #state;
  #syncing = false;
  #isComposing = false;
  #imeNavigationKey = false;
  #preserveMultiSelection = false;
  #compositionSnapshot = null;

  constructor({ element, core } = {}) {
    if (!element || !core?.document || !core?.selections) {
      throw new TypeError('TextAreaInput requires an input element and EditorCore');
    }
    this.#element = element;
    this.#core = core;
    this.#state = new TextAreaState(element);
    element.addEventListener('compositionstart', () => {
      this.#isComposing = true;
      this.#preserveMultiSelection = this.#core.selections.size > 1;
      this.#compositionSnapshot = {
        value: this.#core.document.getText(),
        selections: this.#core.selections.value
      };
    });
    element.addEventListener('compositionend', () => { this.#isComposing = false; });
    element.addEventListener('keydown', event => {
      if (this.#isComposing || event.isComposing || event.key === 'Process' || event.keyCode === 229) {
        this.#imeNavigationKey = true;
      }
    });
  }

  get element() { return this.#element; }
  get value() { return this.#element.value; }
  set value(value) { this.#element.value = String(value ?? ''); this.#state.capture(this.#element); }
  get selectionStart() { return this.#element.selectionStart; }
  set selectionStart(value) { this.#element.selectionStart = value; this.#state.capture(this.#element); }
  get selectionEnd() { return this.#element.selectionEnd; }
  set selectionEnd(value) { this.#element.selectionEnd = value; this.#state.capture(this.#element); }
  get selectionDirection() { return this.#element.selectionDirection; }
  get readOnly() { return this.#element.readOnly; }
  set readOnly(value) { this.#element.readOnly = Boolean(value); }
  get disabled() { return this.#element.disabled; }
  set disabled(value) { this.#element.disabled = Boolean(value); }
  get placeholder() { return this.#element.placeholder; }
  set placeholder(value) { this.#element.placeholder = String(value ?? ''); }
  get scrollTop() { return this.#element.scrollTop; }
  set scrollTop(value) { this.#element.scrollTop = value; }
  get scrollLeft() { return this.#element.scrollLeft; }
  set scrollLeft(value) { this.#element.scrollLeft = value; }
  addEventListener(...args) { return this.#element.addEventListener(...args); }
  focus(options) { return this.#element.focus(options); }
  select() { return this.#element.select(); }
  setRangeText(...args) {
    const result = this.#element.setRangeText(...args);
    this.#state.capture(this.#element);
    return result;
  }
  setSelectionRange(...args) {
    const result = this.#element.setSelectionRange(...args);
    this.#state.capture(this.#element);
    return result;
  }
  get style() { return this.#element.style; }
  get state() { return this.#state.snapshot(); }
  get syncing() { return this.#syncing; }
  get isComposing() { return this.#isComposing; }
  get imeNavigationKey() { return this.#imeNavigationKey; }
  get hasPendingComposition() { return this.#compositionSnapshot !== null; }

  takeCompositionText() {
    const snapshot = this.#compositionSnapshot;
    this.#compositionSnapshot = null;
    if (!snapshot) return null;
    const edit = TextAreaState.diff(snapshot.value, this.#element.value);
    this.#state.capture(this.#element);
    return edit ? edit.text : null;
  }
  consumeImeNavigationKey() {
    const value = this.#imeNavigationKey;
    this.#imeNavigationKey = false;
    return value;
  }

  syncFromInput({ preserveSelections = false } = {}) {
    if (this.#syncing) return false;
    const keepMultiSelection = preserveSelections || this.#isComposing || this.#preserveMultiSelection;
    const value = this.#element.value;
    const document = this.#core.document;
    const previous = document.getText();
    const edit = TextAreaState.diff(previous, value);
    const previousSelections = keepMultiSelection
      ? this.#core.selections.value
      : null;
    const offsets = previousSelections?.selections.map(selection => ({
      anchor: document.getOffsetAt(selection.anchor),
      active: document.getOffsetAt(selection.active)
    }));

    debug.log('TextAreaInput', 'input:sync-from', {
      length: value.length,
      changed: Boolean(edit),
      selectionStart: this.#element.selectionStart,
      selectionEnd: this.#element.selectionEnd,
      preserveSelections: keepMultiSelection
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
    if (previousSelections?.size > 1) {
      const delta = edit ? edit.text.length - (edit.end - edit.start) : 0;
      const transform = offset => {
        if (!edit || offset <= edit.start) return offset;
        if (offset >= edit.end) return offset + delta;
        return edit.start + edit.text.length;
      };
      const selections = previousSelections.selections.map((selection, index) => {
        if (index === previousSelections.primaryIndex) return this.#getInputSelection();
        const saved = offsets[index];
        return new Selection(
          document.getPositionAt(transform(saved.anchor)),
          document.getPositionAt(transform(saved.active))
        );
      });
      this.#syncing = true;
      try {
        this.#core.selections.set(
          new SelectionSet(selections, previousSelections.primaryIndex),
          'ime-preserve-multi-selection'
        );
      } finally {
        this.#syncing = false;
      }
    } else {
      this.syncSelectionFromInput();
    }
    if (this.#preserveMultiSelection && !this.#isComposing && !preserveSelections) {
      this.#preserveMultiSelection = false;
    }
    return true;
  }

  #getInputSelection() {
    const document = this.#core.document;
    const start = Math.min(this.#element.selectionStart, document.length);
    const end = Math.min(this.#element.selectionEnd, document.length);
    const backward = this.#element.selectionDirection === 'backward';
    const anchor = document.getPositionAt(backward ? end : start);
    const active = document.getPositionAt(backward ? start : end);
    return new Selection(anchor, active);
  }

  syncSelectionFromInput({ preserveSelections = false } = {}) {
    const document = this.#core.document;
    const selection = this.#getInputSelection();
    this.#syncing = true;
    try {
      if (preserveSelections && this.#core.selections.size > 1) {
        const current = this.#core.selections.value;
        this.#core.selections.set(
          current.with(current.primaryIndex, selection),
          'view-preserve-multi-selection'
        );
      } else {
        this.#core.selections.setPrimary(selection, 'view');
      }
    } finally {
      this.#syncing = false;
    }
    this.#state.capture(this.#element);
    return this;
  }

  syncToInput() {
    const value = this.#core.document.getText();
    const selection = this.#core.selections.primary;
    const anchor = this.#core.document.getOffsetAt(selection.anchor);
    const active = this.#core.document.getOffsetAt(selection.active);
    const start = Math.min(anchor, active);
    const end = Math.max(anchor, active);
    const direction = selection.isEmpty
      ? 'none'
      : selection.isReversed ? 'backward' : 'forward';

    debug.log('TextAreaInput', 'input:sync-to', {
      valueChanged: this.#element.value !== value,
      selectionStart: start,
      selectionEnd: end,
      selectionDirection: direction
    });

    this.#syncing = true;
    try {
      if (this.#element.value !== value) this.#element.value = value;
      this.#element.setSelectionRange(
        start, end, direction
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
