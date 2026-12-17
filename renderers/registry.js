import { Renderer } from './renderer.js';

export class RendererRegistry {
  #renderers = new Map();

  register(RendererClass) {
    if (typeof RendererClass !== 'function' ||
        !(RendererClass.prototype instanceof Renderer) &&
        RendererClass !== Renderer) {
      throw new TypeError('Renderer must extend Renderer');
    }

    const id = String(RendererClass.id || '').trim().toLowerCase();
    if (!id) throw new TypeError('Renderer.id must be a non-empty string');

    const current = this.#renderers.get(id);
    if (current && current !== RendererClass) {
      throw new Error(`Renderer "${id}" is already registered`);
    }

    this.#renderers.set(id, RendererClass);
    return RendererClass;
  }

  get(id) {
    return this.#renderers.get(String(id || '').trim().toLowerCase()) ?? null;
  }

  has(id) {
    return this.#renderers.has(String(id || '').trim().toLowerCase());
  }

  unregister(id) {
    return this.#renderers.delete(String(id || '').trim().toLowerCase());
  }

  list() {
    return [...this.#renderers.keys()];
  }

  clear() {
    this.#renderers.clear();
  }
}

export const rendererRegistry = new RendererRegistry();
export default rendererRegistry;
