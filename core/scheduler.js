/**
 * Small cancellable scheduler for deferred Core work.
 * It does not assume a browser rendering environment.
 */
export class Scheduler {
  #tasks = new Map();
  #nextId = 0;
  #disposed = false;

  get size() { return this.#tasks.size; }
  get disposed() { return this.#disposed; }

  schedule(callback, { priority = 'microtask' } = {}) {
    this.#assertActive();
    if (typeof callback !== 'function') throw new TypeError('callback must be a function');

    const id = ++this.#nextId;
    const task = { callback, priority, handle: null, active: true };
    this.#tasks.set(id, task);

    const run = () => {
      if (!task.active || this.#disposed) return;
      task.active = false;
      this.#tasks.delete(id);
      callback();
    };

    if (priority === 'frame' && typeof requestAnimationFrame === 'function') {
      task.handle = requestAnimationFrame(run);
    } else if (priority === 'idle' && typeof requestIdleCallback === 'function') {
      task.handle = requestIdleCallback(run);
    } else {
      queueMicrotask(run);
    }

    return () => this.cancel(id);
  }

  cancel(id) {
    const task = this.#tasks.get(id);
    if (!task) return false;
    task.active = false;
    this.#tasks.delete(id);
    if (task.priority === 'frame' && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(task.handle);
    } else if (task.priority === 'idle' && typeof cancelIdleCallback === 'function') {
      cancelIdleCallback(task.handle);
    }
    return true;
  }

  clear() {
    for (const id of [...this.#tasks.keys()]) this.cancel(id);
  }

  dispose() {
    if (this.#disposed) return;
    this.clear();
    this.#disposed = true;
  }

  #assertActive() {
    if (this.#disposed) throw new Error('Scheduler has been disposed');
  }
}

export default Scheduler;
