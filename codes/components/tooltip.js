/**
 * Tooltip — shared, language-independent tooltip surface for Editor2.
 *
 * Coordinates are viewport client coordinates. Content strings are rendered
 * as text; DOM nodes may be supplied for trusted rich content.
 */
export class Tooltip {
  #surface;
  #element;
  #visible = false;

  constructor(surface) {
    if (!surface?.ownerDocument) {
      throw new TypeError('Tooltip requires an editor surface element');
    }
    this.#surface = surface;
    this.#element = surface.ownerDocument.createElement('div');
    this.#element.className = 'editor-tooltip';
    this.#element.setAttribute('role', 'tooltip');
    this.#element.setAttribute('aria-hidden', 'true');
    this.#element.hidden = true;
    this.#element.style.cssText = [
      'position:absolute',
      'z-index:40',
      'display:block',
      'max-width:min(360px,calc(100% - 16px))',
      'max-height:min(240px,calc(100% - 16px))',
      'overflow:auto',
      'padding:7px 10px',
      'border:1px solid var(--one-panel-border,var(--one-border,#c0c7d1))',
      'border-radius:7px',
      'background:var(--one-panel,var(--one-bg,#fafafa))',
      'color:var(--one-fg,#383a42)',
      'box-shadow:0 5px 18px rgba(0,0,0,.18)',
      'font:12px/1.5 system-ui,sans-serif',
      'white-space:normal',
      'overflow-wrap:anywhere',
      'pointer-events:none',
      'user-select:text'
    ].join(';');
    surface.append(this.#element);
  }

  get visible() { return this.#visible; }
  get element() { return this.#element; }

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

    if (Number.isFinite(maxWidth)) {
      this.#element.style.maxWidth = `min(${Math.max(80, maxWidth)}px,calc(100% - 16px))`;
    } else {
      this.#element.style.maxWidth = 'min(360px,calc(100% - 16px))';
    }

    this.#element.hidden = false;
    this.#element.setAttribute('aria-hidden', 'false');
    this.#visible = true;

    const bounds = this.#surface.getBoundingClientRect();
    const width = this.#element.offsetWidth;
    const height = this.#element.offsetHeight;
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
    this.#element.style.left = `${left}px`;
    this.#element.style.top = `${top}px`;
    return true;
  }

  hide() {
    if (!this.#visible) return false;
    this.#visible = false;
    this.#element.hidden = true;
    this.#element.setAttribute('aria-hidden', 'true');
    this.#element.replaceChildren();
    return true;
  }

  dispose() {
    this.hide();
    this.#element.remove();
  }
}

export default Tooltip;
