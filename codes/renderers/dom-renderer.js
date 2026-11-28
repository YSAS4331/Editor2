import { Renderer } from './renderer.js';

/**
 * DOMRenderer — renders tokenized source into a <pre> overlay.
 * Input, selection, document state, and scrolling remain owned by EditorView.
 */
export class DOMRenderer extends Renderer {
  static id = 'dom';

  #element = null;

  get element() { return this.#element; }

  mount() {
    super.mount();
    if (!this.#element) {
      this.#element = this.host.querySelector('.highlight-dom');
      if (!this.#element) {
        this.#element = this.host.ownerDocument.createElement('pre');
        this.#element.className = 'highlight highlight-dom';
        this.#element.setAttribute('aria-hidden', 'true');
        this.host.prepend(this.#element);
      }
    }
    this.#element.classList.add('highlight-dom');
    return this;
  }

  render({ source = '', tokens = null, styles = {}, plain = false } = {}) {
    this.mount();
    this.host.classList.toggle('plain', Boolean(plain || !Array.isArray(tokens)));

    if (!Array.isArray(tokens)) {
      this.#element.replaceChildren();
      return this;
    }

    const document = this.host.ownerDocument;
    const fragment = document.createDocumentFragment();

    for (const token of tokens) {
      const span = document.createElement('span');
      const type = String(token.type || 'plain').replace(/[^a-zA-Z0-9_-]/g, '');
      const styleValue = styles[type];
      span.className = `token-${type}`;
      span.textContent = String(token.value ?? '');

      if (typeof styleValue === 'string' && styleValue.trim()) {
        const value = styleValue.trim();
        span.style.color = value.startsWith('--') ? `var(${value})` : value;
      }

      fragment.append(span);
    }

    this.#element.replaceChildren(fragment);
    if (source.endsWith('\n')) this.#element.append(' ');
    return this;
  }

  setViewport({ scrollTop = 0, scrollLeft = 0 } = {}) {
    if (this.#element) {
      this.#element.scrollTop = scrollTop;
      this.#element.scrollLeft = scrollLeft;
    }
    return this;
  }

  clear() {
    if (this.#element) this.#element.replaceChildren();
    return this;
  }

  dispose() {
    if (this.disposed) return;
    this.clear();
    this.#element = null;
    super.dispose();
  }
}

export default DOMRenderer;
