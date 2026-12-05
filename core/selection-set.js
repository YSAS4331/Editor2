import { Selection } from './selection.js';

/**
 * Immutable collection of editor selections.
 *
 * The primary selection identifies the active caret. Secondary selections
 * retain their order and direction; overlap/merge policy is left to the editor
 * interaction layer because different editing commands need different rules.
 */
export class SelectionSet {
  #selections;
  #primaryIndex;

  constructor(selections = [Selection.cursor()], primaryIndex = 0) {
    if (!Array.isArray(selections) || selections.length === 0) {
      throw new TypeError('SelectionSet requires at least one selection');
    }
    if (!Number.isInteger(primaryIndex) ||
        primaryIndex < 0 || primaryIndex >= selections.length) {
      throw new RangeError('primaryIndex is out of range');
    }

    this.#selections = Object.freeze(selections.map(Selection.from));
    this.#primaryIndex = primaryIndex;
    Object.freeze(this);
  }

  static cursor(position) {
    return new SelectionSet([Selection.cursor(position)]);
  }

  static from(value) {
    if (value instanceof SelectionSet) return value;
    if (Array.isArray(value)) return new SelectionSet(value);
    if (value && Array.isArray(value.selections)) {
      return new SelectionSet(value.selections, value.primaryIndex ?? 0);
    }
    throw new TypeError('Expected a SelectionSet or selection array');
  }

  get length() {
    return this.#selections.length;
  }

  get size() {
    return this.#selections.length;
  }

  get primaryIndex() {
    return this.#primaryIndex;
  }

  get primary() {
    return this.#selections[this.#primaryIndex];
  }

  get selections() {
    return [...this.#selections];
  }

  get isSingle() {
    return this.#selections.length === 1;
  }

  get hasMultiple() {
    return this.#selections.length > 1;
  }

  at(index) {
    return this.#selections.at(index);
  }

  [Symbol.iterator]() {
    return this.#selections[Symbol.iterator]();
  }

  withPrimary(index) {
    return new SelectionSet(this.#selections, index);
  }

  with(index, selection) {
    if (!Number.isInteger(index) || index < 0 || index >= this.length) {
      throw new RangeError('Selection index is out of range');
    }
    const next = [...this.#selections];
    next[index] = Selection.from(selection);
    return new SelectionSet(next, this.#primaryIndex);
  }

  add(selection, { primary = false } = {}) {
    const next = [...this.#selections, Selection.from(selection)];
    return new SelectionSet(next, primary ? next.length - 1 : this.#primaryIndex);
  }

  remove(index) {
    if (!Number.isInteger(index) || index < 0 || index >= this.length) {
      throw new RangeError('Selection index is out of range');
    }
    if (this.length === 1) {
      return SelectionSet.cursor(this.primary.active);
    }

    const next = this.#selections.filter((_, current) => current !== index);
    let primaryIndex = this.#primaryIndex;
    if (index < primaryIndex) primaryIndex--;
    else if (index === primaryIndex) primaryIndex = Math.min(index, next.length - 1);

    return new SelectionSet(next, primaryIndex);
  }

  map(callback) {
    if (typeof callback !== 'function') {
      throw new TypeError('callback must be a function');
    }
    return new SelectionSet(
      this.#selections.map((selection, index) =>
        Selection.from(callback(selection, index))),
      this.#primaryIndex
    );
  }

  collapseToCursors(edge = 'active') {
    if (!['active', 'start', 'end'].includes(edge)) {
      throw new TypeError('edge must be active, start, or end');
    }
    return this.map(selection => {
      if (edge === 'start') return selection.collapseToStart();
      if (edge === 'end') return selection.collapseToEnd();
      return Selection.cursor(selection.active);
    });
  }

  equals(other) {
    if (!(other instanceof SelectionSet) ||
        other.primaryIndex !== this.#primaryIndex ||
        other.length !== this.length) return false;

    return this.#selections.every((selection, index) =>
      selection.equals(other.at(index)));
  }

  toJSON() {
    return {
      selections: this.#selections.map(selection => selection.toJSON()),
      primaryIndex: this.#primaryIndex
    };
  }
}

export default SelectionSet;
