/**
 * Cancellation token for asynchronous Core and extension operations.
 * Cancellation is one-way and listeners are notified at most once.
 */
export class CancellationToken {
  #cancelled = false;
  #reason;
  #listeners = new Set();

  get isCancellationRequested() {
    return this.#cancelled;
  }

  get reason() {
    return this.#reason;
  }

  throwIfCancellationRequested() {
    if (this.#cancelled) {
      throw this.#reason instanceof Error
        ? this.#reason
        : new Error('Operation cancelled');
    }
  }

  onCancellationRequested(listener) {
    if (typeof listener !== 'function') {
      throw new TypeError('listener must be a function');
    }
    if (this.#cancelled) {
      listener(this.#reason);
      return () => {};
    }
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  _cancel(reason = new Error('Operation cancelled')) {
    if (this.#cancelled) return false;
    this.#cancelled = true;
    this.#reason = reason;
    const listeners = [...this.#listeners];
    this.#listeners.clear();
    for (const listener of listeners) listener(reason);
    return true;
  }

  static get none() {
    return NONE;
  }
}

const NONE = Object.freeze({
  isCancellationRequested: false,
  reason: undefined,
  throwIfCancellationRequested() {},
  onCancellationRequested() {
    return () => {};
  }
});

export class CancellationTokenSource {
  #token = new CancellationToken();

  get token() {
    return this.#token;
  }

  get isCancellationRequested() {
    return this.#token.isCancellationRequested;
  }

  cancel(reason) {
    return this.#token._cancel(reason);
  }

  dispose() {
    this.cancel();
  }
}

export default CancellationToken;
