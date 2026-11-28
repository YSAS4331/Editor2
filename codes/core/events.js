import { debug } from '../debug.js';

/**
 * Lightweight, UI-independent event emitter for Core and extension modules.
 *
 * Event names may be strings or symbols. Listeners are called with the
 * emitted payload, followed by the event name and emitter instance.
 */
export class Events {
  #listeners = new Map();
  #anyListeners = new Set();
  #disposed = false;

  get disposed() {
    return this.#disposed;
  }

  on(type, listener) {
    this.#assertActive();
    this.#assertListener(listener);

    let listeners = this.#listeners.get(type);
    if (!listeners) {
      listeners = new Set();
      this.#listeners.set(type, listeners);
    }

    listeners.add(listener);
    debug.log('Events', 'subscribe', { type: String(type), listeners: listeners.size });
    return () => this.off(type, listener);
  }

  once(type, listener) {
    this.#assertActive();
    this.#assertListener(listener);

    let unsubscribe;
    const wrapped = (...args) => {
      unsubscribe();
      return listener(...args);
    };

    unsubscribe = this.on(type, wrapped);
    return unsubscribe;
  }

  onAny(listener) {
    this.#assertActive();
    this.#assertListener(listener);
    this.#anyListeners.add(listener);
    return () => this.#anyListeners.delete(listener);
  }

  off(type, listener) {
    const listeners = this.#listeners.get(type);
    if (!listeners) return false;

    const removed = listeners.delete(listener);
    if (listeners.size === 0) this.#listeners.delete(type);
    return removed;
  }

  emit(type, payload) {
    this.#assertActive();
    debug.log('Events', 'emit', { type: String(type), payload });

    const listeners = this.#listeners.get(type);
    let count = 0;

    if (listeners) {
      for (const listener of [...listeners]) {
        if (!listeners.has(listener)) continue;
        listener(payload, type, this);
        count++;
      }
    }

    for (const listener of [...this.#anyListeners]) {
      if (!this.#anyListeners.has(listener)) continue;
      listener(payload, type, this);
      count++;
    }

    return count;
  }

  listenerCount(type) {
    return this.#listeners.get(type)?.size ?? 0;
  }

  removeAllListeners(type = undefined) {
    if (type === undefined) {
      this.#listeners.clear();
      this.#anyListeners.clear();
      return;
    }
    this.#listeners.delete(type);
  }

  clear() {
    this.removeAllListeners();
  }

  dispose() {
    if (this.#disposed) return;
    debug.log('Events', 'dispose');
    this.clear();
    this.#disposed = true;
  }

  #assertListener(listener) {
    if (typeof listener !== 'function') {
      throw new TypeError('listener must be a function');
    }
  }

  #assertActive() {
    if (this.#disposed) {
      throw new Error('Events has been disposed');
    }
  }
}

export default Events;
