import { Events } from './events.js';
import { DecorationSet } from './decoration-set.js';

/** Mutable coordinator for immutable visual decorations. */
export class DecorationManager {
  #value = DecorationSet.empty();
  #events = new Events();

  constructor(value = DecorationSet.empty()) { this.#value = DecorationSet.from(value); }
  get value() { return this.#value; }
  get size() { return this.#value.size; }
  on(type, listener) { return this.#events.on(type, listener); }

  set(value, reason = 'set') {
    const next = DecorationSet.from(value);
    if (next === this.#value) return false;
    const previous = this.#value;
    this.#value = next;
    this.#events.emit('change', { value: next, previous, reason });
    return true;
  }

  add(decoration) { return this.set(this.#value.add(decoration), 'add'); }
  addMany(decorations) { return this.set(this.#value.addMany(decorations), 'add-many'); }
  remove(target) { return this.set(this.#value.remove(target), 'remove'); }
  clear() { return this.set(this.#value.clear(), 'clear'); }
  find(from, to, options) { return this.#value.find(from, to, options); }
  map(positionMap, options) {
    return this.set(this.#value.map(positionMap, options), 'map');
  }
  dispose() { this.#events.dispose(); }
}

export default DecorationManager;
