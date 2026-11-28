import { Renderer } from './renderer.js';

/**
 * CanvasRenderer — draws tokenized source to a canvas overlay.
 * The textarea remains the input and selection surface.
 */
export class CanvasRenderer extends Renderer {
  static id = 'canvas';

  #element = null;
  #model = { source: '', tokens: null, styles: {}, plain: false };
  #scrollTop = 0;
  #scrollLeft = 0;

  get element() { return this.#element; }

  mount() {
    super.mount();
    if (!this.#element) {
      this.#element = this.host.ownerDocument.createElement('canvas');
      this.#element.className = 'highlight highlight-canvas';
      this.#element.setAttribute('aria-hidden', 'true');
      Object.assign(this.#element.style, {
        position: 'absolute',
        inset: '0',
        width: '100%',
        height: '100%',
        pointerEvents: 'none'
      });
      this.host.querySelector('.highlight')?.remove();
      this.host.prepend(this.#element);
    }
    this.resize();
    return this;
  }

  render(model = {}) {
    this.mount();
    this.#model = {
      source: String(model.source ?? ''),
      tokens: Array.isArray(model.tokens) ? model.tokens : null,
      styles: model.styles ?? {},
      plain: Boolean(model.plain)
    };
    this.host.classList.toggle('plain', this.#model.plain);
    this.#draw();
    return this;
  }

  setViewport({ scrollTop = this.#scrollTop, scrollLeft = this.#scrollLeft } = {}) {
    this.#scrollTop = Number(scrollTop) || 0;
    this.#scrollLeft = Number(scrollLeft) || 0;
    this.#draw();
    return this;
  }

  resize() {
    if (!this.#element) return this;
    const width = Math.max(1, this.host.clientWidth);
    const height = Math.max(1, this.host.clientHeight);
    const ratio = globalThis.devicePixelRatio || 1;
    const pixelWidth = Math.round(width * ratio);
    const pixelHeight = Math.round(height * ratio);
    if (this.#element.width !== pixelWidth || this.#element.height !== pixelHeight) {
      this.#element.width = pixelWidth;
      this.#element.height = pixelHeight;
    }
    this.#draw();
    return this;
  }

  clear() {
    if (this.#element) {
      const context = this.#element.getContext('2d');
      context?.clearRect(0, 0, this.#element.width, this.#element.height);
    }
    return this;
  }

  dispose() {
    if (this.disposed) return;
    this.#element?.remove();
    this.#element = null;
    super.dispose();
  }

  #draw() {
    if (!this.#element) return;
    const canvas = this.#element;
    const context = canvas.getContext('2d');
    if (!context) return;

    const hostStyle = getComputedStyle(this.host);
    const textarea = this.host.querySelector('textarea');
    const textStyle = textarea ? getComputedStyle(textarea) : hostStyle;
    const ratio = globalThis.devicePixelRatio || 1;
    const width = Math.max(1, this.host.clientWidth);
    const height = Math.max(1, this.host.clientHeight);
    if (canvas.width !== Math.round(width * ratio) ||
        canvas.height !== Math.round(height * ratio)) {
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
    }

    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    if (this.#model.plain) return;

    context.font = textStyle.font || hostStyle.font;
    context.textBaseline = 'alphabetic';
    const lineHeight = Number.parseFloat(textStyle.lineHeight) || 21.7;
    const paddingTop = Number.parseFloat(textStyle.paddingTop) || 9;
    const paddingLeft = Number.parseFloat(textStyle.paddingLeft) || 12;
    const tabSize = Math.max(1, Number.parseInt(textStyle.tabSize, 10) || 2);
    const defaultColor = hostStyle.color || '#383a42';
    const metrics = context.measureText('Mg');
    const glyphHeight = (metrics.actualBoundingBoxAscent || 10) +
      (metrics.actualBoundingBoxDescent || 3);
    const baselineOffset = (lineHeight - glyphHeight) / 2 +
      (metrics.actualBoundingBoxAscent || 10);
    const tabWidth = context.measureText(' '.repeat(tabSize)).width;

    const resolveColor = type => {
      let color = this.#model.styles[type] || defaultColor;
      const variable = String(color).match(/^var\((--[^,)]+)\)$/);
      if (variable) color = hostStyle.getPropertyValue(variable[1]).trim() || defaultColor;
      return color;
    };

    let x = paddingLeft - this.#scrollLeft;
    let y = paddingTop + baselineOffset - this.#scrollTop;
    const drawText = (text, color) => {
      if (!text) return;
      context.fillStyle = color;
      let start = 0;
      for (let index = 0; index < text.length; index++) {
        if (text[index] !== '\\t') continue;
        const segment = text.slice(start, index);
        if (segment) {
          context.fillText(segment, x, y);
          x += context.measureText(segment).width;
        }
        const nextStop = (Math.floor((x - paddingLeft + this.#scrollLeft) / tabWidth) + 1) * tabWidth;
        x = paddingLeft - this.#scrollLeft + nextStop;
        start = index + 1;
      }
      const tail = text.slice(start);
      if (tail) {
        context.fillText(tail, x, y);
        x += context.measureText(tail).width;
      }
    };

    const tokens = this.#model.tokens || [{ type: 'plain', value: this.#model.source }];
    for (const token of tokens) {
      const color = resolveColor(token.type || 'plain');
      const parts = String(token.value ?? '').split('\n');
      for (let index = 0; index < parts.length; index++) {
        drawText(parts[index], color);
        if (index < parts.length - 1) {
          x = paddingLeft - this.#scrollLeft;
          y += lineHeight;
        }
      }
    }
  }
}

export default CanvasRenderer;
