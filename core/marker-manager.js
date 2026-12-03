import { Events } from './events.js';
import { MarkerSet } from './marker-set.js';

/** Mutable coordinator for immutable document markers. */
export class MarkerManager {
  #value = MarkerSet.empty();
  #events = new Events();

  constructor(value = MarkerSet.empty()) { this.#value = MarkerSet.from(value); }
  get value() { return this.#value; }
  get size() { return this.#value.size; }
  on(type, listener) { return this.#events.on(type, listener); }

  set(value, reason = 'set') {
    const next = MarkerSet.from(value);
    if (next === this.#value) return false;
    const previous = this.#value;
    this.#value = next;
    this.#events.emit('change', { value: next, previous, reason });
    return true;
  }

  add(marker) { return this.set(this.#value.add(marker), 'add'); }
  remove(target) { return this.set(this.#value.remove(target), 'remove'); }
  clear() { return this.set(this.#value.clear(), 'clear'); }
  find(offset) { return this.#value.find(offset); }
  map(positionMap) { return this.set(this.#value.map(positionMap), 'map'); }
  dispose() { this.#events.dispose(); }
}

export default MarkerManager;
