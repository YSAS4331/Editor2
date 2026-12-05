/**
 * Tooltip — shared, language-independent tooltip surface for Editor2.
 *
 * The tooltip UI is isolated in its own Shadow DOM. Coordinates are viewport
 * client coordinates. Content strings are rendered as text; DOM nodes may be
 * supplied for trusted rich content.
 */
export class Tooltip {
  #surface;
  #host;
  #root;
  #element;
  #visible = false;

  constructor(surface) {
    if (!surface?.ownerDocument) {
      throw new TypeError('Tooltip requires an editor surface element');
    }

    this.#surface = surface;
    const document = surface.ownerDocument;
    this.#host = document.createElement('div');
    this.#host.className = 'editor-tooltip-host';
    this.#host.hidden = true;
    this.#host.style.cssText = 'position:absolute;z-index:40;pointer-events:none;';

    this.#root = this.#host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = `
      :host { all: initial; }
      .tooltip {
        box-sizing: border-box;
        max-width: min(360px, calc(100% - 16px));
        max-height: min(240px, calc(100% - 16px));
        overflow: auto;
        padding: 7px 10px;
        border: 1px solid var(--one-panel-border, var(--one-border, #c0c7d1));
        border-radius: 7px;
        background: var(--one-panel, var(--one-bg, #fafafa));
        color: var(--one-fg, #383a42);
        box-shadow: 0 5px 18px rgba(0,0,0,.18);
        font: 12px/1.5 system-ui, sans-serif;
        white-space: normal;
        overflow-wrap: anywhere;
        pointer-events: none;
        user-select: text;
      }
      .tooltip[hidden] { display: none; }
    `;

    this.#element = document.createElement('div');
    this.#element.className = 'tooltip';
    this.#element.setAttribute('role', 'tooltip');
    this.#element.setAttribute('aria-hidden', 'true');
    this.#element.hidden = true;
    this.#root.append(style, this.#element);
    surface.append(this.#host);
  }

  get visible() { return this.#visible; }
  get element() { return this.#host; }
  get shadowRoot() { return this.#root; }

  show({ content, x, y, anchor, placement = 'top', offset = 10, maxWidth } = {}) {
    if (content == null) throw new TypeError('Tooltip content is required');

    let pointX = x;
    let pointY = y;
    if (anchor?.getBoundingClientRect) {
      const rect = anchor.getBoundingClientRect();
      pointX = rect.left + rect.width / 2;
      pointY = placement === 'bottom' ? rect.bottom : rect.top;
    }
    if (!Number.isFinite(pointX) || !Number.isFinite(pointY)) {
      throw new TypeError('Tooltip requires viewport coordinates (x, y) or an anchor element');
    }

    if (typeof content === 'string' || typeof content === 'number') {
      this.#element.textContent = String(content);
    } else if (content?.nodeType) {
      this.#element.replaceChildren(content);
    } else {
      throw new TypeError('Tooltip content must be a string, number, or DOM Node');
    }

    this.#element.style.maxWidth = Number.isFinite(maxWidth)
      ? `min(${Math.max(80, maxWidth)}px,calc(100% - 16px))`
      : 'min(360px,calc(100% - 16px))';

    this.#host.hidden = false;
    this.#element.hidden = false;
    this.#element.setAttribute('aria-hidden', 'false');
    this.#visible = true;

    const bounds = this.#surface.getBoundingClientRect();
    const width = this.#host.offsetWidth;
    const height = this.#host.offsetHeight;
    const gap = Math.max(0, Number(offset) || 0);
    let left = pointX - bounds.left - width / 2;
    let top = pointY - bounds.top - height - gap;

    if (placement === 'bottom') top = pointY - bounds.top + gap;
    else if (placement === 'left') {
      left = pointX - bounds.left - width - gap;
      top = pointY - bounds.top - height / 2;
    } else if (placement === 'right') {
      left = pointX - bounds.left + gap;
      top = pointY - bounds.top - height / 2;
    }

    const inset = 8;
    left = Math.max(inset, Math.min(left, bounds.width - width - inset));
    top = Math.max(inset, Math.min(top, bounds.height - height - inset));
    this.#host.style.left = `${left}px`;
    this.#host.style.top = `${top}px`;
    return true;
  }

  hide() {
    if (!this.#visible) return false;
    this.#visible = false;
    this.#host.hidden = true;
    this.#element.hidden = true;
    this.#element.setAttribute('aria-hidden', 'true');
    this.#element.replaceChildren();
    return true;
  }

  dispose() {
    this.hide();
    this.#host.remove();
  }
}

export default Tooltip;
