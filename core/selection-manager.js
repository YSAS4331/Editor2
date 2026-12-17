import { Events } from './events.js';
import { PositionMap } from './position-map.js';
import { Selection } from './selection.js';
import { SelectionSet } from './selection-set.js';

/**
 * Mutable coordinator for the editor's immutable SelectionSet.
 */
export class SelectionManager {
  #value;
  #document;
  #offsets = [];
  #events = new Events();

  constructor(value = SelectionSet.cursor(), { document = null } = {}) {
    this.#value = SelectionSet.from(value);
    this.#document = document;
    this.#syncOffsets();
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
    this.#syncOffsets();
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

  /**
   * Maps cached UTF-16 selection offsets after the bound Document changes.
   * This avoids needing a full pre-edit document snapshot.
   */
  mapOffsets(positionMap, reason = 'map') {
    if (!this.#document) {
      throw new Error('mapOffsets requires a SelectionManager bound to a Document');
    }
    if (typeof positionMap?.mapOffset !== 'function') {
      throw new TypeError('mapOffsets requires a PositionMap-like object');
    }

    const next = this.#offsets.map((offsets, index) => {
      const selection = this.#value.at(index);
      const anchorAssociation = selection.isEmpty ? 1 : (selection.isReversed ? 1 : -1);
      const activeAssociation = selection.isEmpty ? 1 : (selection.isReversed ? -1 : 1);
      const anchor = positionMap.mapOffset(offsets.anchor, anchorAssociation);
      const active = positionMap.mapOffset(offsets.active, activeAssociation);
      return new Selection(
        this.#document.getPositionAt(Math.min(anchor, this.#document.length)),
        this.#document.getPositionAt(Math.min(active, this.#document.length))
      );
    });

    return this.set(new SelectionSet(next, this.#value.primaryIndex), reason);
  }

  #syncOffsets() {
    if (!this.#document) {
      this.#offsets = [];
      return;
    }
    this.#offsets = this.#value.selections.map(selection => ({
      anchor: this.#document.getOffsetAt(selection.anchor),
      active: this.#document.getOffsetAt(selection.active)
    }));
  }

  dispose() { this.#events.dispose(); }
}

export default SelectionManager;
