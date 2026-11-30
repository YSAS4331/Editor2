import { Renderer } from './renderer.js';

/**
 * DOMRenderer — renders tokenized source into a <pre> overlay.
 * Input, selection, document state, and scrolling remain owned by EditorView.
 */
export class DOMRenderer extends Renderer {
  static id = 'dom';

  #element = null;
  #spans = [];
  #tokens = [];
  #trailing = null;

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
    const isPlain = Boolean(plain || !Array.isArray(tokens));
    this.host.classList.toggle('plain', isPlain);

    if (isPlain) {
      this.#element.replaceChildren();
      this.#spans = [];
      this.#tokens = [];
      this.#trailing = null;
      return this;
    }

    const nextTokens = tokens;
    const keyOf = token => {
      const type = String(token.type || 'plain').replace(/[^a-zA-Z0-9_-]/g, '');
      const style = styles[type];
      return [type, String(token.value ?? ''), typeof style === 'string' ? style.trim() : ''];
    };
    const sameToken = (a, b) => {
      if (!a || !b) return false;
      const x = keyOf(a);
      const y = keyOf(b);
      return x[0] === y[0] && x[1] === y[1] && x[2] === y[2];
    };

    let prefix = 0;
    const prefixLimit = Math.min(this.#tokens.length, nextTokens.length);
    while (prefix < prefixLimit && sameToken(this.#tokens[prefix], nextTokens[prefix])) prefix++;

    let oldEnd = this.#tokens.length;
    let newEnd = nextTokens.length;
    while (oldEnd > prefix && newEnd > prefix &&
      sameToken(this.#tokens[oldEnd - 1], nextTokens[newEnd - 1])) {
      oldEnd--;
      newEnd--;
    }

    const fragment = this.host.ownerDocument.createDocumentFragment();
    const newSpans = [];
    for (let i = prefix; i < newEnd; i++) {
      const token = nextTokens[i];
      const [type, value, styleValue] = keyOf(token);
      const span = this.host.ownerDocument.createElement('span');
      span.className = `token-${type}`;
      span.textContent = value;
      if (styleValue) {
        span.style.color = styleValue.startsWith('--') ? `var(${styleValue})` : styleValue;
      }
      fragment.append(span);
      newSpans.push(span);
    }

    const anchor = this.#spans[oldEnd] ?? this.#trailing;
    for (let i = prefix; i < oldEnd; i++) this.#spans[i]?.remove();
    this.#element.insertBefore(fragment, anchor);
    this.#spans = [
      ...this.#spans.slice(0, prefix),
      ...newSpans,
      ...this.#spans.slice(oldEnd)
    ];
    this.#tokens = nextTokens;

    const needsTrailing = source.endsWith('\n');
    if (needsTrailing && !this.#trailing) {
      this.#trailing = this.host.ownerDocument.createTextNode(' ');
      this.#element.append(this.#trailing);
    } else if (!needsTrailing && this.#trailing) {
      this.#trailing.remove();
      this.#trailing = null;
    }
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
    this.#spans = [];
    this.#tokens = [];
    this.#trailing = null;
    return this;
  }

  dispose() {
    if (this.disposed) return;
    this.clear();
    this.#element?.remove();
    this.#spans = [];
    this.#tokens = [];
    this.#trailing = null;
    this.#element = null;
    super.dispose();
  }
}

export default DOMRenderer;
