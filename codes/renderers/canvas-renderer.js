import { Renderer } from './renderer.js';

/**
 * CanvasRenderer — draws tokenized source to a canvas overlay.
 * A separate input adapter owns browser text input and IME state.
 */
export class CanvasRenderer extends Renderer {
  static id = 'canvas';

  #element = null;
  #cursorElement = null;
  #model = { source: '', tokens: null, styles: {}, diagnostics: [], plain: false };
  #scrollTop = 0;
  #scrollLeft = 0;
  #selection = { start: 0, end: 0, cursor: 0, focused: false };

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
    if (!this.#cursorElement) {
      this.#cursorElement = this.host.ownerDocument.createElement('div');
      this.#cursorElement.className = 'highlight-cursor';
      this.#cursorElement.setAttribute('aria-hidden', 'true');
      this.host.append(this.#cursorElement);
    }
    this.resize();
    return this;
  }

  render(model = {}) {
    this.mount();
    const previousSource = this.#model.source;
    const previousCursor = this.#selection.cursor;
    this.#model = {
      source: String(model.source ?? ''),
      tokens: Array.isArray(model.tokens) ? model.tokens : null,
      styles: model.styles ?? {},
      diagnostics: Array.isArray(model.diagnostics) ? model.diagnostics : [],
      plain: Boolean(model.plain),
      selection: model.selection ?? this.#selection
    };
    this.#selection = this.#model.selection;
    this.host.classList.toggle('plain', this.#model.plain);
    this.#draw();
    this.#drawCursor();
    if (previousSource !== this.#model.source ||
        previousCursor !== this.#selection.cursor) {
      this.#resetCursorBlink();
    }
    return this;
  }

  setSelection(selection = {}) {
    const previous = this.#selection;
    this.#selection = { ...previous, ...selection };
    this.#model.selection = this.#selection;
    // The selection highlight is painted on the canvas, so it must be
    // redrawn whenever the native textarea selection changes.
    this.#draw();
    this.#drawCursor();
    if (previous.cursor !== this.#selection.cursor ||
        previous.focused !== this.#selection.focused ||
        (previous.start !== this.#selection.start && this.#selection.start === this.#selection.end)) {
      this.#resetCursorBlink();
    }
    return this;
  }

  #resetCursorBlink() {
    const element = this.#cursorElement;
    if (!element || !this.#selection.focused ||
        this.#selection.start !== this.#selection.end) return;
    for (const animation of element.getAnimations()) {
      animation.currentTime = 0;
      animation.play();
    }
  }

  setViewport({ scrollTop = this.#scrollTop, scrollLeft = this.#scrollLeft } = {}) {
    this.#scrollTop = Number(scrollTop) || 0;
    this.#scrollLeft = Number(scrollLeft) || 0;
    this.#draw();
    this.#drawCursor();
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
    this.#drawCursor();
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
    this.#cursorElement?.remove();
    this.#element = null;
    this.#cursorElement = null;
    super.dispose();
  }

  #draw() {
    if (!this.#element) return;
    const canvas = this.#element;
    const context = canvas.getContext('2d');
    if (!context) return;

    const hostStyle = getComputedStyle(this.host);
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
    context.font = hostStyle.font || '14px ui-monospace, monospace';
    context.textBaseline = 'alphabetic';
    const lineHeight = Number.parseFloat(hostStyle.lineHeight) || 21.7;
    const paddingTop = Number.parseFloat(hostStyle.getPropertyValue('--editor-padding-top')) || 9;
    const paddingLeft = Number.parseFloat(hostStyle.getPropertyValue('--editor-padding-left')) || 12;
    const tabSize = Math.max(1, Number.parseInt(hostStyle.getPropertyValue('--editor-tab-size'), 10) || 2);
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
    const source = this.#model.source;
    const selection = this.#model.selection ?? this.#selection;
    const lineStarts = [0];
    for (let index = 0; index < source.length; index++) {
      if (source.charCodeAt(index) === 10) lineStarts.push(index + 1);
    }
    const measureX = (line, offset) => {
      const text = line.slice(0, Math.max(0, offset));
      let position = paddingLeft - this.#scrollLeft;
      let segmentStart = 0;
      for (let index = 0; index < text.length; index++) {
        if (text[index] !== '\t') continue;
        if (index > segmentStart) position += context.measureText(text.slice(segmentStart, index)).width;
        const relative = position - paddingLeft + this.#scrollLeft;
        position = paddingLeft - this.#scrollLeft +
          (Math.floor(relative / tabWidth) + 1) * tabWidth;
        segmentStart = index + 1;
      }
      if (segmentStart < text.length) position += context.measureText(text.slice(segmentStart)).width;
      return position;
    };

    if (selection.start !== selection.end) {
      context.fillStyle = 'rgba(75,145,220,.28)';
      for (let lineIndex = 0; lineIndex < lineStarts.length; lineIndex++) {
        const lineStart = lineStarts[lineIndex];
        const nextStart = lineStarts[lineIndex + 1] ?? source.length;
        const lineEnd = nextStart > lineStart && source.charCodeAt(nextStart - 1) === 10
          ? nextStart - 1 : nextStart;
        const from = Math.max(selection.start, lineStart);
        const to = Math.min(selection.end, lineEnd);
        if (to <= from) continue;
        const line = source.slice(lineStart, lineEnd);
        const x1 = measureX(line, from - lineStart);
        const x2 = measureX(line, to - lineStart);
        const y = paddingTop + lineIndex * lineHeight - this.#scrollTop;
        context.fillRect(x1, y, Math.max(1, x2 - x1), lineHeight);
      }
    }

    const drawText = (text, color) => {
      if (!text) return;
      context.fillStyle = color;
      let start = 0;
      for (let index = 0; index < text.length; index++) {
        if (text[index] !== '\t') continue;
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

    // Diagnostics use source offsets, so every language can share the same
    // underline renderer without exposing language-specific AST node shapes.
    for (const diagnostic of this.#model.diagnostics) {
      const start = Number(diagnostic?.start);
      const end = Number(diagnostic?.end);
      if (!Number.isFinite(start) || !Number.isFinite(end) ||
          start < 0 || end < start || start > source.length) continue;

      const rangeEnd = Math.min(source.length, end);
      for (let lineIndex = 0; lineIndex < lineStarts.length; lineIndex++) {
        const lineStart = lineStarts[lineIndex];
        const nextStart = lineStarts[lineIndex + 1] ?? source.length;
        const lineEnd = nextStart > lineStart && source.charCodeAt(nextStart - 1) === 10
          ? nextStart - 1 : nextStart;
        const from = Math.max(start, lineStart);
        const to = Math.min(rangeEnd, lineEnd);
        const isZeroWidth = start === end && start >= lineStart && start <= lineEnd;
        if (to <= from && !isZeroWidth) continue;

        const line = source.slice(lineStart, lineEnd);
        const x1 = measureX(line, from - lineStart);
        let x2 = measureX(line, to - lineStart);
        if (isZeroWidth || x2 - x1 < 2) x2 = x1 + Math.max(7, context.measureText(' ').width * 1.5);

        const underlineY = paddingTop + lineIndex * lineHeight +
          Math.min(lineHeight - 2, baselineOffset + 3) - this.#scrollTop;
        if (underlineY < -lineHeight || underlineY > height + lineHeight) continue;

        const severity = String(diagnostic.severity ?? 'error').toLowerCase();
        context.strokeStyle = severity === 'warning' ? '#d19a24'
          : severity === 'info' || severity === 'hint' ? '#3987c9' : '#e45649';
        context.lineWidth = 1.35;
        context.lineCap = 'round';
        context.beginPath();
        const wave = 3.5;
        context.moveTo(x1, underlineY);
        let px = x1;
        let up = true;
        while (px < x2) {
          const nextX = Math.min(x2, px + wave / 2);
          context.lineTo(nextX, underlineY + (up ? -1.5 : 1.5));
          px = nextX;
          up = !up;
        }
        context.stroke();
      }
    }
  }

  #drawCursor() {
    const element = this.#cursorElement;
    if (!element) return;

    const selection = this.#selection;
    if (!selection.focused || selection.start !== selection.end) {
      element.style.display = 'none';
      return;
    }

    const style = getComputedStyle(this.host);
    const context = this.#element?.getContext('2d');
    if (!context) {
      element.style.display = 'none';
      return;
    }
    context.font = style.font || '14px ui-monospace, monospace';

    const lineHeight = Number.parseFloat(style.lineHeight) || 21.7;
    const paddingTop = Number.parseFloat(style.getPropertyValue('--editor-padding-top')) || 9;
    const paddingLeft = Number.parseFloat(style.getPropertyValue('--editor-padding-left')) || 12;
    const tabSize = Math.max(1, Number.parseInt(style.getPropertyValue('--editor-tab-size'), 10) || 2);
    const tabWidth = context.measureText(' '.repeat(tabSize)).width;
    const source = this.#model.source;
    const lineStarts = [0];
    for (let index = 0; index < source.length; index++) {
      if (source.charCodeAt(index) === 10) lineStarts.push(index + 1);
    }

    const cursor = Math.max(0, Math.min(source.length, selection.cursor));
    let lineIndex = 0;
    for (let index = 1; index < lineStarts.length; index++) {
      if (lineStarts[index] > cursor) break;
      lineIndex = index;
    }
    const lineStart = lineStarts[lineIndex] ?? 0;
    const lineEnd = lineStarts[lineIndex + 1] ?? source.length;
    const line = source.slice(lineStart, lineEnd).replace(/\n$/, '');
    const text = line.slice(0, Math.max(0, Math.min(line.length, cursor - lineStart)));

    let x = paddingLeft - this.#scrollLeft;
    let segmentStart = 0;
    for (let index = 0; index < text.length; index++) {
      if (text[index] !== '\t') continue;
      if (index > segmentStart) {
        x += context.measureText(text.slice(segmentStart, index)).width;
      }
      const relative = x - paddingLeft + this.#scrollLeft;
      x = paddingLeft - this.#scrollLeft +
        (Math.floor(relative / tabWidth) + 1) * tabWidth;
      segmentStart = index + 1;
    }
    if (segmentStart < text.length) {
      x += context.measureText(text.slice(segmentStart)).width;
    }

    const y = paddingTop + lineIndex * lineHeight - this.#scrollTop;
    element.style.display = 'block';
    element.style.height = `${lineHeight}px`;
    element.style.backgroundColor = style.color || '#383a42';
    element.style.transform = `translate3d(${Math.round(x) + 0.5}px, ${y}px, 0)`;
  }
}

export default CanvasRenderer;
