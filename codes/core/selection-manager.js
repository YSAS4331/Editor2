import { Events } from './events.js';
import { PositionMap } from './position-map.js';
import { Selection } from './selection.js';
import { SelectionSet } from './selection-set.js';

/**
 * Mutable coordinator for the editor's immutable SelectionSet.
 */
export class SelectionManager {
  #value;
  #events = new Events();

  constructor(value = SelectionSet.cursor()) {
    this.#value = SelectionSet.from(value);
  }

  get value() { return this.#value; }
  get primary() { return this.#value.primary; }
  get selections() { return this.#value.selections; }
  get size() { return this.#value.size; }

  on(type, listener) { return this.#events.on(type, listener); }

  set(value, reason = 'set') {
    const next = SelectionSet.from(value);
    if (next.equals(this.#value)) return false;
    const previous = this.#value;
    this.#value = next;
    this.#events.emit('change', { value: next, previous, reason });
    return true;
  }

  setPrimary(selection, reason = 'set-primary') {
    return this.set(this.#value.with(this.#value.primaryIndex, Selection.from(selection)), reason);
  }

  add(selection, options) {
    return this.set(this.#value.add(selection, options), 'add');
  }

  remove(index) { return this.set(this.#value.remove(index), 'remove'); }
  clearToPrimary() { return this.set(new SelectionSet([this.#value.primary]), 'clear'); }

  map(positionMap, documentBefore, documentAfter, reason = 'map') {
    if (!(positionMap instanceof PositionMap) &&
        typeof positionMap?.mapOffset !== 'function') {
      throw new TypeError('map requires a PositionMap-like object');
    }
    if (!documentBefore || !documentAfter ||
        typeof documentBefore.getOffsetAt !== 'function' ||
        typeof documentAfter.getPositionAt !== 'function') {
      throw new TypeError('map requires before and after Documents');
    }

    const next = this.#value.map(selection => {
      const anchorAssociation = selection.isEmpty ? 1 : (selection.isReversed ? 1 : -1);
      const activeAssociation = selection.isEmpty ? 1 : (selection.isReversed ? -1 : 1);
      const anchor = positionMap.mapOffset(
        documentBefore.getOffsetAt(selection.anchor), anchorAssociation
      );
      const active = positionMap.mapOffset(
        documentBefore.getOffsetAt(selection.active), activeAssociation
      );
      return new Selection(
        documentAfter.getPositionAt(Math.min(anchor, documentAfter.length)),
        documentAfter.getPositionAt(Math.min(active, documentAfter.length))
      );
    });
    return this.set(next, reason);
  }

  dispose() { this.#events.dispose(); }
}

export default SelectionManager;
