import { Renderer } from './renderer.js';

/**
 * CanvasRenderer — draws tokenized source to a canvas overlay.
 * A separate input adapter owns browser text input and IME state.
 */
export class CanvasRenderer extends Renderer {
  static id = 'canvas';

  #element = null;
  #diagnosticElement = null;
  #cursorElement = null;
  #model = { source: '', tokens: null, styles: {}, diagnostics: [], decorations: [], plain: false };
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
    if (!this.#diagnosticElement) {
      this.#diagnosticElement = this.host.ownerDocument.createElement('canvas');
      this.#diagnosticElement.className = 'highlight-diagnostics';
      this.#diagnosticElement.setAttribute('aria-hidden', 'true');
      Object.assign(this.#diagnosticElement.style, {
        position: 'absolute',
        inset: '0',
        width: '100%',
        height: '100%',
        pointerEvents: 'none',
        zIndex: '0'
      });
      this.#element.after(this.#diagnosticElement);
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
    const previousDiagnostics = this.#model.diagnostics;
    const previousCursor = this.#selection.cursor;
    this.#model = {
      source: String(model.source ?? ''),
      tokens: Array.isArray(model.tokens) ? model.tokens : null,
      styles: model.styles ?? {},
      diagnostics: Array.isArray(model.diagnostics) ? model.diagnostics : [],
      decorations: Array.isArray(model.decorations) ? model.decorations : [],
      diagnosticDiff: model.diagnosticDiff ?? null,
      plain: Boolean(model.plain),
      selection: model.selection ?? this.#selection
    };
    this.#selection = this.#model.selection;
    this.host.classList.toggle('plain', this.#model.plain);
    this.#draw();
    if (previousSource !== this.#model.source) {
      this.#updateDiagnostics(this.#model.diagnosticDiff, previousSource);
    } else if (previousDiagnostics !== this.#model.diagnostics) {
      this.#updateDiagnostics(this.#model.diagnosticDiff);
    }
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
    this.#drawDiagnostics();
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
    this.#drawDiagnostics();
    this.#drawCursor();
    return this;
  }

  clear() {
    for (const element of [this.#element, this.#diagnosticElement]) {
      const context = element?.getContext('2d');
      context?.clearRect(0, 0, element.width, element.height);
    }
    return this;
  }

  dispose() {
    if (this.disposed) return;
    this.#element?.remove();
    this.#diagnosticElement?.remove();
    this.#cursorElement?.remove();
    this.#element = null;
    this.#diagnosticElement = null;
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

    // Paint extension-owned decorations using UTF-16 source offsets.
    for (const decoration of this.#model.decorations) {
      const from = Math.max(0, Math.min(source.length, Number(decoration.from) || 0));
      const to = Math.max(from, Math.min(source.length, Number(decoration.to) || from));
      const options = decoration.options ?? {};
      for (let lineIndex = 0; lineIndex < lineStarts.length; lineIndex++) {
        const lineStart = lineStarts[lineIndex];
        const nextStart = lineStarts[lineIndex + 1] ?? source.length;
        const lineEnd = nextStart > lineStart && source.charCodeAt(nextStart - 1) === 10 ? nextStart - 1 : nextStart;
        const start = Math.max(from, lineStart), end = Math.min(to, lineEnd);
        if (end <= start && !(from === to && from >= lineStart && from <= lineEnd)) continue;
        const line = source.slice(lineStart, lineEnd);
        const x1 = measureX(line, start - lineStart);
        const x2 = measureX(line, Math.max(start, end) - lineStart);
        const top = paddingTop + lineIndex * lineHeight - this.#scrollTop;
        const rectWidth = Math.max(2, x2 - x1);
        if (options.background) { context.fillStyle = options.background; context.fillRect(x1, top, rectWidth, lineHeight); }
        if (options.borderColor) { context.strokeStyle = options.borderColor; context.strokeRect(x1, top + 1, rectWidth, Math.max(1, lineHeight - 2)); }
        if (options.underlineColor) {
          context.strokeStyle = options.underlineColor; context.lineWidth = Number(options.underlineWidth) || 1;
          context.beginPath(); context.moveTo(x1, top + lineHeight - 1);
          context.lineTo(x1 + rectWidth, top + lineHeight - 1); context.stroke();
        }
      }
    }

    if (selection.start !== selection.end) {
      context.fillStyle = hostStyle.getPropertyValue('--one-selection').trim() || 'rgba(75,145,220,.28)';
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

    // Foreground decorations override token colors only within their ranges.
    // Offsets are UTF-16 indices, matching Decoration and the document model.
    const drawStyledText = (text, baseColor, sourceOffset) => {
      if (!text) return;
      const endOffset = sourceOffset + text.length;
      const ranges = this.#model.decorations
        .map(decoration => ({
          from: Math.max(sourceOffset, Number(decoration.from) || 0),
          to: Math.min(endOffset, Number(decoration.to) || 0),
          color: decoration.options?.color ?? decoration.options?.textColor
        }))
        .filter(range => range.color && range.to > range.from);
      const boundaries = [...new Set([
        sourceOffset, endOffset,
        ...ranges.flatMap(range => [range.from, range.to])
      ])].sort((a, b) => a - b);

      for (let index = 0; index < boundaries.length - 1; index++) {
        const from = boundaries[index], to = boundaries[index + 1];
        if (to <= from) continue;
        const decoration = ranges.find(range => range.from <= from && range.to >= to);
        const color = decoration?.color ?? baseColor;
        const parts = text.slice(from - sourceOffset, to - sourceOffset).split('\n');
        for (let part = 0; part < parts.length; part++) {
          drawText(parts[part], color);
          if (part < parts.length - 1) {
            x = paddingLeft - this.#scrollLeft;
            y += lineHeight;
          }
        }
      }
    };

    const tokens = this.#model.tokens || [{ type: 'plain', value: this.#model.source }];
    let sourceOffset = 0;
    for (const token of tokens) {
      const value = String(token.value ?? '');
      drawStyledText(value, resolveColor(token.type || 'plain'), sourceOffset);
      sourceOffset += value.length;
    }

  }

  #diagnosticLines(diagnostic, source, lineStarts) {
    const start = Number(diagnostic?.start), end = Number(diagnostic?.end);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end < start || start > source.length) return [];
    const last = Math.min(source.length, end);
    const lines = [];
    for (let i = 0; i < lineStarts.length; i++) {
      const lineStart = lineStarts[i];
      const nextStart = lineStarts[i + 1] ?? source.length;
      const lineEnd = nextStart > lineStart && source.charCodeAt(nextStart - 1) === 10 ? nextStart - 1 : nextStart;
      if ((Math.min(last, lineEnd) > Math.max(start, lineStart)) ||
          (start === end && start >= lineStart && start <= lineEnd)) lines.push(i);
    }
    return lines;
  }

  #updateDiagnostics(diff, previousSource = this.#model.source) {
    const source = this.#model.source;
    const previousLines = String(previousSource).split('\n');
    const currentLines = source.split('\n');
    if (previousLines.length !== currentLines.length) {
      this.#drawDiagnostics();
      return;
    }

    const changed = new Set();
    for (let index = 0; index < currentLines.length; index++) {
      if (previousLines[index] !== currentLines[index]) changed.add(index);
    }
    const currentStarts = this.#getLineStarts(source);
    const previousStarts = this.#getLineStarts(String(previousSource));
    for (const item of diff?.added ?? []) {
      for (const line of this.#diagnosticLines(item, source, currentStarts)) changed.add(line);
    }
    for (const item of diff?.removed ?? []) {
      for (const line of this.#diagnosticLines(item, String(previousSource), previousStarts)) changed.add(line);
    }
    for (const item of diff?.updated ?? []) {
      for (const line of this.#diagnosticLines(item.before, String(previousSource), previousStarts)) changed.add(line);
      for (const line of this.#diagnosticLines(item.after, source, currentStarts)) changed.add(line);
    }

    if (!changed.size) {
      if (!diff) this.#drawDiagnostics();
      return;
    }
    this.#drawDiagnostics(changed);
  }

  #getLineStarts(source) {
    const starts = [0];
    for (let i = 0; i < source.length; i++) if (source.charCodeAt(i) === 10) starts.push(i + 1);
    return starts;
  }

  #drawDiagnostics(onlyLines = null) {
    const canvas = this.#diagnosticElement;
    if (!canvas) return;
    const context = canvas.getContext('2d');
    if (!context) return;
    const ratio = globalThis.devicePixelRatio || 1;
    const width = Math.max(1, this.host.clientWidth);
    const height = Math.max(1, this.host.clientHeight);
    if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
    }
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    const hostStyle = getComputedStyle(this.host);
    const lineHeight = Number.parseFloat(hostStyle.lineHeight) || 21.7;
    const paddingTop = Number.parseFloat(hostStyle.getPropertyValue('--editor-padding-top')) || 9;
    const paddingLeft = Number.parseFloat(hostStyle.getPropertyValue('--editor-padding-left')) || 12;
    const tabSize = Math.max(1, Number.parseInt(hostStyle.getPropertyValue('--editor-tab-size'), 10) || 2);
    context.font = hostStyle.font || '14px ui-monospace, monospace';
    context.textBaseline = 'alphabetic';
    const tabWidth = context.measureText(' '.repeat(tabSize)).width;
    const source = this.#model.source;
    const lineStarts = this.#getLineStarts(source);
    const lines = onlyLines ?? new Set(lineStarts.map((_, index) => index));
    if (onlyLines) {
      // Incremental redraw: clear only the affected visible line bands.
      for (const lineIndex of lines) {
        const top = paddingTop + lineIndex * lineHeight - this.#scrollTop;
        context.clearRect(0, top, width, lineHeight + 1);
      }
    } else {
      // Full redraw: also remove stale underlines from lines that no longer exist.
      context.clearRect(0, 0, width, height);
    }
    const measureX = (line, offset) => {
      const text = line.slice(0, Math.max(0, offset));
      let position = paddingLeft - this.#scrollLeft;
      let segmentStart = 0;
      for (let index = 0; index < text.length; index++) {
        if (text[index] !== '\t') continue;
        if (index > segmentStart) position += context.measureText(text.slice(segmentStart, index)).width;
        const relative = position - paddingLeft + this.#scrollLeft;
        position = paddingLeft - this.#scrollLeft + (Math.floor(relative / tabWidth) + 1) * tabWidth;
        segmentStart = index + 1;
      }
      if (segmentStart < text.length) position += context.measureText(text.slice(segmentStart)).width;
      return position;
    };
    for (const diagnostic of this.#model.diagnostics) {
      const start = Number(diagnostic?.start), end = Number(diagnostic?.end);
      if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end < start || start > source.length) continue;
      const rangeEnd = Math.min(source.length, end);
      for (let lineIndex = 0; lineIndex < lineStarts.length; lineIndex++) {
        if (!lines.has(lineIndex)) continue;
        const lineStart = lineStarts[lineIndex];
        const nextStart = lineStarts[lineIndex + 1] ?? source.length;
        const lineEnd = nextStart > lineStart && source.charCodeAt(nextStart - 1) === 10 ? nextStart - 1 : nextStart;
        const from = Math.max(start, lineStart), to = Math.min(rangeEnd, lineEnd);
        const zeroWidth = start === end && start >= lineStart && start <= lineEnd;
        if (to <= from && !zeroWidth) continue;
        const line = source.slice(lineStart, lineEnd);
        const x1 = measureX(line, from - lineStart);
        let x2 = measureX(line, to - lineStart);
        if (zeroWidth || x2 - x1 < 2) x2 = x1 + Math.max(7, context.measureText(' ').width * 1.5);
        const underlineY = paddingTop + lineIndex * lineHeight + Math.min(lineHeight - 2, 15) - this.#scrollTop;
        if (underlineY < -lineHeight || underlineY > height + lineHeight) continue;
        const severity = String(diagnostic.severity ?? 'error').toLowerCase();
        context.strokeStyle = severity === 'warning' ? '#d19a24' : severity === 'info' || severity === 'hint' ? '#3987c9' : (hostStyle.getPropertyValue('--one-error-fg').trim() || '#e45649');
        context.lineWidth = 1.35;
        context.lineCap = 'round';
        context.beginPath();
        context.moveTo(x1, underlineY);
        let px = x1, up = true;
        while (px < x2) {
          const nextX = Math.min(x2, px + 1.75);
          context.lineTo(nextX, underlineY + (up ? -1.5 : 1.5));
          px = nextX; up = !up;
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
