/**
 * Renderer — shared rendering contract for Editor2.
 *
 * A Renderer receives a host element and renders a language-independent
 * view model. It must not own the Document, Selection, or input lifecycle.
 */
export class Renderer {
  static id = 'renderer';

  #host;
  #disposed = false;

  constructor({ host } = {}) {
    if (!host || typeof host.append !== 'function') {
      throw new TypeError('Renderer requires a host element');
    }
    this.#host = host;
  }

  get host() { return this.#host; }
  get disposed() { return this.#disposed; }

  mount() {
    this.#assertActive();
    return this;
  }

  render(_model) {
    this.#assertActive();
    throw new Error(`${this.constructor.name}.render() must be implemented`);
  }

  resize(_width, _height) {
    this.#assertActive();
    return this;
  }

  setViewport(_viewport = {}) {
    this.#assertActive();
    return this;
  }

  setSelection(_selection = {}) {
    this.#assertActive();
    return this;
  }

  clear() {
    // Renderers may only clear nodes they own. The host also contains the
    // input bridge and editor overlays, so replacing all children is unsafe.
    this.#assertActive();
    return this;
  }

  dispose() {
    if (this.#disposed) return;
    this.clear();
    this.#disposed = true;
  }

  #assertActive() {
    if (this.#disposed) {
      throw new Error(`${this.constructor.name} has been disposed`);
    }
  }
}

export default Renderer;
