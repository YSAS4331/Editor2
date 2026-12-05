/**
 * Owns disposable resources and releases them together.
 * Accepted resources are functions or objects with dispose()/unsubscribe().
 */
export class DisposableStore {
  #items = new Set();
  #disposed = false;

  get disposed() {
    return this.#disposed;
  }

  get size() {
    return this.#items.size;
  }

  add(resource) {
    if (typeof resource !== 'function' &&
        !(resource && (
          typeof resource.dispose === 'function' ||
          typeof resource.unsubscribe === 'function'
        ))) {
      throw new TypeError('Resource must be a function or disposable object');
    }

    if (this.#disposed) {
      this.#disposeOne(resource);
      return resource;
    }

    this.#items.add(resource);
    return resource;
  }

  delete(resource) {
    return this.#items.delete(resource);
  }

  clear() {
    const errors = [];
    for (const resource of [...this.#items]) {
      this.#items.delete(resource);
      try {
        this.#disposeOne(resource);
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length) throw new AggregateError(errors, 'Failed to dispose resources');
  }

  dispose() {
    if (this.#disposed) return;
    this.#disposed = true;
    this.clear();
  }

  #disposeOne(resource) {
    if (typeof resource === 'function') resource();
    else if (typeof resource.dispose === 'function') resource.dispose();
    else resource.unsubscribe();
  }
}

export default DisposableStore;
