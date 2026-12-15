import { Renderer } from './renderer.js';

/**
 * CanvasRenderer — renders only the viewport plus a small vertical overscan.
 * The textarea/input adapter remains responsible for text input and IME.
 */
export class CanvasRenderer extends Renderer {
  static id = 'canvas';

  #element = null;
  #diagnosticElement = null;
  #cursorCanvas = null;
  #cursorFrame = 0;
  #cursorLastBlink = 0;
  #cursorVisible = true;
  #foldControls = new Map();
  #foldingSignature = '';
  #model = {
    source: '',
    tokens: null,
    styles: {},
    diagnostics: [],
    decorations: [],
    plain: false,
    folding: null
  };
  #scrollTop = 0;
  #scrollLeft = 0;
  #selection = { start: 0, end: 0, cursor: 0, focused: false };

  #lineStarts = [0];
  #lineEnds = [0];
  #lineSegments = [[]];
  #indexedSource = null;
  #indexedTokens = null;
  #measureCache = new Map();
  #measureCacheLimit = 2048;
  #fontMetricsCache = new Map();
  #diagnosticsRenderState = null;
  #themeSignature = null;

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
    if (!this.#cursorCanvas) {
      this.#cursorCanvas = this.host.ownerDocument.createElement('canvas');
      this.#cursorCanvas.className = 'highlight-cursor-canvas';
      this.#cursorCanvas.setAttribute('aria-hidden', 'true');
      Object.assign(this.#cursorCanvas.style, {
        position: 'absolute', inset: '0', width: '100%', height: '100%',
        pointerEvents: 'none', zIndex: '2'
      });
      this.#diagnosticElement.after(this.#cursorCanvas);
    }
    this.resize();
    return this;
  }

  render(model = {}) {
    this.mount();
    const previousModel = this.#model;
    const previousSelection = this.#selection;
    const previousSource = previousModel.source;
    const previousCursor = previousSelection.cursor;
    const previousLineStarts = this.#lineStarts;
    const previousLineSignatures = this.#getLineSignatures(
      previousSource, this.#lineStarts, this.#lineEnds, this.#lineSegments
    );
    const previousLineCount = this.#lineStarts.length;

    this.#model = {
      source: String(model.source ?? ''),
      tokens: Array.isArray(model.tokens) ? model.tokens : null,
      styles: model.styles ?? {},
      diagnostics: Array.isArray(model.diagnostics) ? model.diagnostics : [],
      decorations: Array.isArray(model.decorations) ? model.decorations : [],
      plain: Boolean(model.plain),
      viewModel: model.viewModel ?? null,
      selection: model.selection ?? this.#selection
    };
    this.#selection = this.#model.selection;
    this.host.classList.toggle('plain', this.#model.plain);

    const foldingSignature = (this.#model.viewModel?.viewLines ?? [])
      .flatMap(line => line.elements
        .filter(element => element.type === 'fold-placeholder')
        .map(element => element.rangeId)).join('|');
    const foldingChanged = foldingSignature !== this.#foldingSignature;
    this.#foldingSignature = foldingSignature;

    const indexChanged = previousSource !== this.#model.source ||
      previousModel.tokens !== this.#model.tokens ||
      this.#indexedSource !== this.#model.source;
    if (indexChanged) this.#rebuildLineIndex();

    const layout = this.#createLayout();
    // Canvas pixels do not inherit CSS custom-property changes automatically.
    // Include resolved theme variables in the visual diff so a render-only
    // refresh repaints visible rows even when source and token styles are unchanged.
    const themeSignature = [
      '--one-bg', '--one-fg', '--one-comment', '--one-keyword', '--one-ident',
      '--one-function', '--one-property', '--one-class', '--one-constant',
      '--one-string', '--one-number', '--one-punc', '--one-template',
      '--one-template-expr', '--one-regex', '--one-error-fg', '--one-error-bg',
      '--one-border', '--one-panel', '--one-panel-border', '--one-gutter',
      '--one-gutter-bg', '--one-selection', '--one-muted', '--one-placeholder',
      '--one-fold-placeholder-bg'
    ].map(property => layout.style.getPropertyValue(property).trim()).join('\\u0000');
    const themeChanged = themeSignature !== this.#themeSignature;
    this.#themeSignature = themeSignature;
    let dirtyLines = null;
    const canRedrawRows = !foldingChanged &&
      this.#indexedSource === this.#model.source &&
      previousLineCount === this.#lineStarts.length;

    if (canRedrawRows && !this.#model.viewModel?.collapsedCount) {
      dirtyLines = new Set();
      const nextSignatures = this.#getLineSignatures(
        this.#model.source, this.#lineStarts, this.#lineEnds, this.#lineSegments
      );
      for (let lineIndex = 0; lineIndex < nextSignatures.length; lineIndex++) {
        if (previousLineSignatures[lineIndex] !== nextSignatures[lineIndex]) {
          dirtyLines.add(lineIndex);
        }
      }

      const visualStateChanged =
        themeChanged ||
        previousModel.plain !== this.#model.plain ||
        JSON.stringify(previousModel.styles) !== JSON.stringify(this.#model.styles) ||
        JSON.stringify(previousModel.decorations) !== JSON.stringify(this.#model.decorations);

      if (visualStateChanged) {
        for (let lineIndex = layout.firstVisible; lineIndex <= layout.lastVisible; lineIndex++) {
          dirtyLines.add(lineIndex);
        }
      }

      this.#addSelectionLines(
        dirtyLines, previousSelection, previousLineStarts, previousSource.length
      );
      this.#addSelectionLines(dirtyLines, this.#selection);
    }

    this.#draw(layout, dirtyLines);
    this.#drawDiagnostics(layout);
    this.#drawCursor(layout);
    this.#syncFoldControls(layout);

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
    const layout = this.#createLayout();
    // Secondary selections can span lines independently of the primary
    // selection. Redraw the full text layer when the selection set changes.
    this.#draw(layout);
    this.#drawCursor(layout);
    this.#syncFoldControls(layout);
    if (previous.cursor !== this.#selection.cursor ||
        previous.focused !== this.#selection.focused ||
        previous.start !== this.#selection.start ||
        previous.end !== this.#selection.end) {
      this.#resetCursorBlink();
    }
    return this;
  }

  #resetCursorBlink() {
    if (this.#cursorFrame) cancelAnimationFrame(this.#cursorFrame);
    this.#cursorFrame = 0;
    this.#cursorVisible = true;
    this.#cursorLastBlink = 0;
    // A previous blink may have hidden the caret. Redraw immediately after
    // restoring visibility instead of waiting for the next 600ms blink tick.
    this.#drawCursor(this.#createLayout());
    if (!this.#selection.focused) return;

    const tick = timestamp => {
      if (!this.#selection.focused) {
        this.#cursorFrame = 0;
        this.#drawCursor(this.#createLayout());
        return;
      }
      if (!this.#cursorLastBlink) this.#cursorLastBlink = timestamp;
      if (timestamp - this.#cursorLastBlink >= 600) {
        this.#cursorVisible = !this.#cursorVisible;
        this.#cursorLastBlink = timestamp;
        this.#drawCursor(this.#createLayout());
      }
      this.#cursorFrame = requestAnimationFrame(tick);
    };
    this.#cursorFrame = requestAnimationFrame(tick);
  }

  getCursorCoordinates(offset = this.#selection.cursor) {
    const viewModel = this.#model.viewModel;
    const position = viewModel?.modelToView?.(offset) ??
      viewModel?.convertModelOffsetToViewPosition?.(offset);
    if (!position) return null;

    const layout = this.#createLayout();
    const x = this.#xAtViewPosition(position, layout);
    if (x === null) return null;
    const y = this.#lineTop(position.line, layout);
    return {
      left: x,
      top: y,
      height: layout.lineHeight,
      line: position.line,
      column: position.column
    };
  }

  getScrollMetrics() {
    const style = getComputedStyle(this.host);
    const lineHeight = Number.parseFloat(style.lineHeight) || 21.7;
    const paddingTop = Number.parseFloat(style.getPropertyValue('--editor-padding-top')) || 9;
    const visibleCount = this.#model.viewModel?.viewLines?.length ??
      this.#lineStarts.length;
    const totalHeight = paddingTop * 2 + visibleCount * lineHeight;
    const viewportHeight = Math.max(1, this.host.clientHeight);
    return {
      lineHeight, paddingTop, visibleCount, totalHeight, viewportHeight,
      maxScrollTop: Math.max(0, totalHeight - viewportHeight)
    };
  }

  setViewport({ scrollTop = this.#scrollTop, scrollLeft = this.#scrollLeft } = {}) {
    const metrics = this.getScrollMetrics();
    const nextScrollTop = Math.max(0, Math.min(metrics.maxScrollTop, Number(scrollTop) || 0));
    const nextScrollLeft = Math.max(0, Number(scrollLeft) || 0);
    if (nextScrollTop === this.#scrollTop && nextScrollLeft === this.#scrollLeft) {
      return this;
    }
    this.#scrollTop = nextScrollTop;
    this.#scrollLeft = nextScrollLeft;
    const layout = this.#createLayout();
    this.#draw(layout);
    this.#drawDiagnostics(layout);
    this.#drawCursor(layout);
    this.#syncFoldControls(layout);
    return this;
  }

  resize() {
    if (!this.#element) return this;
    const ratio = globalThis.devicePixelRatio || 1;
    const width = Math.max(1, this.host.clientWidth);
    const height = Math.max(1, this.host.clientHeight);
    const pixelWidth = Math.round(width * ratio);
    const pixelHeight = Math.round(height * ratio);
    const changed = this.#element.width !== pixelWidth ||
      this.#element.height !== pixelHeight ||
      this.#diagnosticElement?.width !== pixelWidth ||
      this.#diagnosticElement?.height !== pixelHeight;
    if (!changed) return this;
    this.#resizeCanvas(this.#element);
    this.#resizeCanvas(this.#diagnosticElement);
    this.#resizeCanvas(this.#cursorCanvas);
    const layout = this.#createLayout();
    this.#draw(layout);
    this.#drawDiagnostics(layout);
    this.#drawCursor(layout);
    this.#syncFoldControls(layout);
    return this;
  }

  #resizeCanvas(canvas) {
    if (!canvas) return;
    const ratio = globalThis.devicePixelRatio || 1;
    const width = Math.max(1, this.host.clientWidth);
    const height = Math.max(1, this.host.clientHeight);
    const pixelWidth = Math.round(width * ratio);
    const pixelHeight = Math.round(height * ratio);
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
    }
  }

  clear() {
    this.#diagnosticsRenderState = null;
    for (const element of [this.#element, this.#diagnosticElement]) {
      const context = element?.getContext('2d');
      context?.clearRect(0, 0, element.width, element.height);
    }
    const cursorContext = this.#cursorCanvas?.getContext('2d');
    if (cursorContext && this.#cursorCanvas) {
      cursorContext.clearRect(0, 0, this.#cursorCanvas.width, this.#cursorCanvas.height);
    }
    return this;
  }

  dispose() {
    if (this.disposed) return;
    this.#element?.remove();
    this.#diagnosticElement?.remove();
    if (this.#cursorFrame) cancelAnimationFrame(this.#cursorFrame);
    this.#cursorFrame = 0;
    this.#cursorCanvas?.remove();
    for (const button of this.#foldControls.values()) button.remove();
    this.#foldControls.clear();
    this.#element = null;
    this.#diagnosticElement = null;
    this.#cursorCanvas = null;
    this.#measureCache.clear();
    this.#diagnosticsRenderState = null;
    super.dispose();
  }

  #rebuildLineIndex() {
    const source = this.#model.source;
    const starts = [0];
    for (let index = 0; index < source.length; index++) {
      if (source.charCodeAt(index) === 10) starts.push(index + 1);
    }
    const ends = new Array(starts.length);
    for (let index = 0; index < starts.length; index++) {
      const next = starts[index + 1] ?? source.length;
      ends[index] = next > starts[index] && source.charCodeAt(next - 1) === 10
        ? next - 1
        : next;
    }

    const segments = Array.from({ length: starts.length }, () => []);
    const tokens = this.#model.tokens ?? [{ type: 'plain', value: source }];
    let offset = 0;
    for (const token of tokens) {
      const value = String(token?.value ?? '');
      const tokenStart = offset;
      const tokenEnd = tokenStart + value.length;
      offset = tokenEnd;
      if (tokenEnd <= tokenStart) continue;

      let lineIndex = this.#findLineIndex(tokenStart, starts);
      while (lineIndex < starts.length && starts[lineIndex] < tokenEnd) {
        const from = Math.max(tokenStart, starts[lineIndex]);
        const to = Math.min(tokenEnd, ends[lineIndex]);
        if (to > from) {
          segments[lineIndex].push({
            from,
            to,
            type: token.type || 'plain'
          });
        }
        lineIndex++;
      }
    }

    this.#lineStarts = starts;
    this.#lineEnds = ends;
    this.#lineSegments = segments;
    this.#indexedSource = source;
    this.#indexedTokens = this.#model.tokens;
    this.#measureCache.clear();
  }

  #getLineSignatures(source, starts, ends, segments) {
    return starts.map((start, lineIndex) => {
      const lineEnd = ends[lineIndex] ?? start;
      const segmentSignature = (segments[lineIndex] ?? []).map(segment => [
        segment.from - start,
        segment.to - start,
        segment.type
      ]);
      return JSON.stringify([
        source.slice(start, lineEnd),
        segmentSignature
      ]);
    });
  }

  #addSelectionLines(target, selection, starts = this.#lineStarts, sourceLength = this.#model.source.length) {
    if (!selection || selection.start === selection.end) return;
    const start = Math.max(0, Math.min(sourceLength, Math.min(selection.start, selection.end)));
    const end = Math.max(start, Math.min(sourceLength, Math.max(selection.start, selection.end)));
    const firstLine = this.#findLineIndex(start, starts);
    const lastLine = this.#findLineIndex(Math.max(start, end - 1), starts);
    for (let lineIndex = firstLine; lineIndex <= lastLine; lineIndex++) {
      target.add(lineIndex);
    }
  }

  #findLineIndex(offset, starts = this.#lineStarts) {
    let low = 0;
    let high = starts.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (starts[middle] <= offset) low = middle + 1;
      else high = middle;
    }
    return Math.max(0, low - 1);
  }

  #createLayout() {
    const style = getComputedStyle(this.host);
    const ratio = globalThis.devicePixelRatio || 1;
    const width = Math.max(1, this.host.clientWidth);
    const height = Math.max(1, this.host.clientHeight);
    const context = this.#element?.getContext('2d');
    const font = style.font || '14px ui-monospace, monospace';
    if (context) context.font = font;

    const lineHeight = Number.parseFloat(style.lineHeight) || 21.7;
    const paddingTop = Number.parseFloat(style.getPropertyValue('--editor-padding-top')) || 9;
    const paddingLeft = Number.parseFloat(style.getPropertyValue('--editor-padding-left')) || 12;
    const tabSize = Math.max(1, Number.parseInt(style.getPropertyValue('--editor-tab-size'), 10) || 2);
    const metricsKey = `${font}\u0000${tabSize}`;
    let fontMetrics = this.#fontMetricsCache.get(metricsKey);
    if (!fontMetrics) {
      const metrics = context?.measureText('Mg');
      const ascent = metrics?.actualBoundingBoxAscent || 10;
      const descent = metrics?.actualBoundingBoxDescent || 3;
      fontMetrics = {
        ascent,
        descent,
        tabWidth: Math.max(1, context?.measureText(' '.repeat(tabSize)).width || 8)
      };
      this.#fontMetricsCache.set(metricsKey, fontMetrics);
      if (this.#fontMetricsCache.size > 32) {
        this.#fontMetricsCache.delete(this.#fontMetricsCache.keys().next().value);
      }
    }
    const glyphHeight = fontMetrics.ascent + fontMetrics.descent;
    const baselineOffset = (lineHeight - glyphHeight) / 2 + fontMetrics.ascent;
    const tabWidth = fontMetrics.tabWidth;
    const viewLines = this.#model.viewModel?.viewLines ?? null;
    const visibleLines = viewLines?.map(line => line.documentLine) ?? null;
    const visibleCount = viewLines?.length ?? this.#lineStarts.length;
    const firstVisible = Math.max(0,
      Math.floor((this.#scrollTop - paddingTop) / lineHeight) - 2);
    const lastVisible = Math.min(visibleCount - 1,
      Math.ceil((this.#scrollTop + height - paddingTop) / lineHeight) + 2);

    return {
      context, style, ratio, width, height, font, lineHeight,
      paddingTop, paddingLeft, tabSize, tabWidth, baselineOffset,
      defaultColor: style.color || '#383a42',
      colorCache: new Map(),
      firstVisible,
      lastVisible,
      visibleLines,
      viewLines,
      selection: this.#model.selection ?? this.#selection,
      selections: this.#model.selection?.selections ?? this.#model.selections ?? [this.#model.selection ?? this.#selection]
    };
  }

  #measure(context, text, font) {
    if (!text) return 0;
    const key = font + '\u0000' + text;
    const cached = this.#measureCache.get(key);
    if (cached !== undefined) return cached;
    const width = context.measureText(text).width;
    this.#measureCache.set(key, width);
    if (this.#measureCache.size > this.#measureCacheLimit) {
      const oldest = this.#measureCache.keys().next().value;
      this.#measureCache.delete(oldest);
    }
    return width;
  }

  #xAt(context, lineIndex, offset, layout) {
    const start = this.#lineStarts[lineIndex] ?? 0;
    const end = this.#lineEnds[lineIndex] ?? start;
    const target = Math.max(start, Math.min(end, offset));
    const text = this.#model.source.slice(start, target);
    let x = layout.paddingLeft - this.#scrollLeft;
    let segmentStart = 0;

    for (let index = 0; index < text.length; index++) {
      if (text.charCodeAt(index) !== 9) continue;
      if (index > segmentStart) {
        x += this.#measure(context, text.slice(segmentStart, index), layout.font);
      }
      const relative = x - layout.paddingLeft + this.#scrollLeft;
      x = layout.paddingLeft - this.#scrollLeft +
        (Math.floor(relative / layout.tabWidth) + 1) * layout.tabWidth;
      segmentStart = index + 1;
    }
    if (segmentStart < text.length) {
      x += this.#measure(context, text.slice(segmentStart), layout.font);
    }
    return x;
  }

  #lineTop(lineIndex, layout) {
    return layout.paddingTop + lineIndex * layout.lineHeight - this.#scrollTop;
  }

  #resolveColor(type, layout) {
    if (layout.colorCache.has(type)) return layout.colorCache.get(type);
    let color = this.#model.styles[type] || layout.defaultColor;
    const variable = String(color).match(/^var\((--[^,)]+)\)$/);
    if (variable) {
      color = layout.style.getPropertyValue(variable[1]).trim() || layout.defaultColor;
    }
    layout.colorCache.set(type, color);
    return color;
  }

  #draw(layout, dirtyLines = null) {
    const { context, ratio, width, height } = layout;
    if (!context || !this.#element || (dirtyLines && dirtyLines.size === 0)) return;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    if (dirtyLines) {
      for (const lineIndex of dirtyLines) {
        if (lineIndex < layout.firstVisible || lineIndex > layout.lastVisible) continue;
        const top = this.#lineTop(lineIndex, layout);
        context.clearRect(0, top - 1, width, layout.lineHeight + 2);
      }
    } else {
      context.clearRect(0, 0, width, height);
    }
    context.font = layout.font;
    context.textBaseline = 'alphabetic';

    const source = this.#model.source;
    const selections = layout.selections ?? [layout.selection];
    const selectionRanges = selections.map(selection => ({
      start: Math.min(selection.start, selection.end),
      end: Math.max(selection.start, selection.end)
    })).filter(selection => selection.end > selection.start);
    const selectionColor = layout.style.getPropertyValue('--one-selection').trim() ||
      'rgba(75,145,220,.28)';
    const viewLines = this.#model.viewModel?.viewLines ?? null;

    for (let visualLine = layout.firstVisible; visualLine <= layout.lastVisible; visualLine++) {
      const viewLine = viewLines?.[visualLine] ?? null;
      const lineIndex = viewLine?.documentLine ?? layout.visibleLines?.[visualLine] ?? visualLine;
      if (dirtyLines && !dirtyLines.has(lineIndex)) continue;
      const lineStart = this.#lineStarts[lineIndex] ?? 0;
      const lineEnd = this.#lineEnds[lineIndex] ?? lineStart;
      const top = this.#lineTop(visualLine, layout);
      const baseline = top + layout.baselineOffset;

      this.#drawLineDecorations(context, lineIndex, lineStart, lineEnd, top, layout);

      const elements = viewLine?.elements ?? [{
        type: 'text', modelStart: lineStart, modelEnd: lineEnd,
        sourceLine: lineIndex
      }];
      let textX = layout.paddingLeft - this.#scrollLeft;

      for (const element of elements) {
        if (element.type === 'fold-placeholder') {
          textX += this.#measure(context, ' ', layout.font);
          const label = element.label ?? '[…]';
          const placeholderWidth = this.#measure(context, label, layout.font);
          const placeholderBackground = layout.style
            .getPropertyValue('--one-fold-placeholder-bg').trim();
          if (placeholderBackground) {
            context.fillStyle = placeholderBackground;
            context.fillRect(textX - 3, top + 2,
              Math.max(1, placeholderWidth + 6), Math.max(1, layout.lineHeight - 4));
          }
          // The placeholder represents the entire hidden model interval. A
          // selection crossing any part of that interval highlights it as one
          // atomic view element.
          if (selectionRanges.some(selection =>
            selection.start < element.modelEnd && selection.end > element.modelStart
          )) {
            context.fillStyle = selectionColor;
            context.fillRect(textX, top, Math.max(1, placeholderWidth), layout.lineHeight);
          }
          context.fillStyle = layout.style.getPropertyValue('--one-muted').trim() ||
            layout.defaultColor;
          context.fillText(label, textX, baseline);
          textX += placeholderWidth;
          continue;
        }

        if (element.type !== 'text') continue;
        const sourceLine = element.sourceLine ?? viewLine?.documentLine ?? lineIndex;
        const elementStart = Math.max(0, element.modelStart);
        const elementEnd = Math.min(source.length, element.modelEnd);
        if (elementEnd <= elementStart) continue;

        // Text elements can come from a different document line (the visible
        // closing suffix after a fold). Project their selection using the
        // element's current visual x, not the original document line's x.
        for (const selection of selectionRanges) {
          const selectedFrom = Math.max(selection.start, elementStart);
          const selectedTo = Math.min(selection.end, elementEnd);
          if (selectedTo <= selectedFrom) continue;
          const selectedX = this.#advanceTextX(
            context, source.slice(elementStart, selectedFrom), textX, layout
          );
          const selectedEndX = this.#advanceTextX(
            context, source.slice(elementStart, selectedTo), textX, layout
          );
          context.fillStyle = selectionColor;
          context.fillRect(selectedX, top, Math.max(1, selectedEndX - selectedX), layout.lineHeight);
        }

        const segments = this.#lineSegments[sourceLine] ?? [];
        let offset = elementStart;

        for (const segment of segments) {
          const from = Math.max(elementStart, segment.from);
          const to = Math.min(elementEnd, segment.to);
          if (to <= from) continue;
          if (from > offset) {
            textX = this.#advanceTextX(
              context, source.slice(offset, from), textX, layout
            );
          }
          textX = this.#drawStyledSegment(
            context, source.slice(from, to), this.#resolveColor(segment.type, layout),
            textX, from, baseline, layout
          );
          offset = to;
        }
        if (offset < elementEnd) {
          textX = this.#advanceTextX(
            context, source.slice(offset, elementEnd), textX, layout
          );
        }
      }
    }
  }

  #positionFoldControl(range, x, top, layout, width) {
    let button = this.#foldControls.get(range.id);
    if (!button) {
      button = this.host.ownerDocument.createElement('button');
      button.type = 'button';
      button.className = 'editor-fold-placeholder';
      button.textContent = '[…]';
      button.setAttribute('aria-label', 'Expand folded code');
      button.title = 'Expand';
      Object.assign(button.style, {
        position: 'absolute', display: 'inline-flex', alignItems: 'center',
        justifyContent: 'center', boxSizing: 'border-box', zIndex: '3',
        margin: '0', padding: '0', border: '0', borderRadius: '3px',
        background: 'transparent', color: 'transparent', textShadow: 'none',
        cursor: 'pointer', pointerEvents: 'auto', whiteSpace: 'pre'
      });
      // Keep the editor textarea focused when expanding with the mouse.
      // Otherwise blur synchronization can expand this range before click.
      button.addEventListener('pointerdown', event => {
        if (event.button === 0 && event.isPrimary !== false) event.preventDefault();
      });
      button.addEventListener('click', () => {
        this.host.dispatchEvent(new CustomEvent('fold-toggle', {
          bubbles: true, composed: true, detail: { id: range.id }
        }));
      });
      this.#foldControls.set(range.id, button);
      this.host.append(button);
    }
    // Canvas is absolutely inset at (0, 0) in the same positioned host.
    // Keep overlay controls in the renderer's CSS-pixel coordinate space;
    // adding bounding-rect offsets shifts them down/right.
    button.style.left = `${Math.round(x * 100) / 100}px`;
    button.style.top = `${Math.round(top * 100) / 100}px`;
    button.style.height = `${layout.lineHeight}px`;
    button.style.width = `${width}px`;
    button.style.font = layout.font;
    button.style.lineHeight = `${layout.lineHeight}px`;
  }

  #syncFoldControls(layout) {
    const viewLines = this.#model.viewModel?.viewLines ?? [];
    const visible = new Set();
    const context = this.#element?.getContext('2d');
    if (!context) return;
    context.font = layout.font;

    for (let visualLine = layout.firstVisible; visualLine <= layout.lastVisible; visualLine++) {
      const viewLine = viewLines[visualLine];
      if (!viewLine) continue;
      let x = layout.paddingLeft - this.#scrollLeft;

      for (const element of viewLine.elements) {
        if (element.type === 'fold-placeholder') {
          const rangeId = element.rangeId;
          if (!rangeId) continue;
          const left = x + this.#measure(context, ' ', layout.font);
          const top = this.#lineTop(visualLine, layout);
          const width = this.#measure(context, element.label ?? '[…]', layout.font);
          this.#positionFoldControl({ id: rangeId }, left, top, layout, width);
          visible.add(rangeId);
          x = left + width;
          continue;
        }

        if (element.type === 'text') {
          const text = this.#model.source.slice(element.modelStart, element.modelEnd);
          x = this.#advanceTextX(context, text, x, layout);
        }
      }
    }

    for (const [id, button] of this.#foldControls) {
      if (!visible.has(id)) {
        button.remove();
        this.#foldControls.delete(id);
      }
    }
  }

  #drawLineDecorations(context, lineIndex, lineStart, lineEnd, top, layout) {
    const source = this.#model.source;
    for (const decoration of this.#model.decorations) {
      const from = Math.max(lineStart, Math.max(0, Number(decoration.from) || 0));
      const to = Math.min(lineEnd, Math.max(from, Number(decoration.to) || from));
      const options = decoration.options ?? {};
      const zeroWidth = Number(decoration.from) === Number(decoration.to) &&
        from >= lineStart && from <= lineEnd;
      if (to <= from && !zeroWidth) continue;

      const x1 = this.#xAt(context, lineIndex, from, layout);
      const x2 = this.#xAt(context, lineIndex, to, layout);
      const rectWidth = Math.max(2, x2 - x1);
      if (options.background) {
        context.fillStyle = options.background;
        context.fillRect(x1, top, rectWidth, layout.lineHeight);
      }
      if (options.borderColor) {
        context.strokeStyle = options.borderColor;
        context.strokeRect(x1, top + 1, rectWidth, Math.max(1, layout.lineHeight - 2));
      }
      if (options.underlineColor) {
        context.strokeStyle = options.underlineColor;
        context.lineWidth = Number(options.underlineWidth) || 1;
        context.beginPath();
        context.moveTo(x1, top + layout.lineHeight - 1);
        context.lineTo(x1 + rectWidth, top + layout.lineHeight - 1);
        context.stroke();
      }
    }
  }

  #advanceTextX(context, text, x, layout) {
    let start = 0;
    for (let index = 0; index < text.length; index++) {
      if (text.charCodeAt(index) !== 9) continue;
      if (index > start) {
        x += this.#measure(context, text.slice(start, index), layout.font);
      }
      const relative = x - layout.paddingLeft + this.#scrollLeft;
      x = layout.paddingLeft - this.#scrollLeft +
        (Math.floor(relative / layout.tabWidth) + 1) * layout.tabWidth;
      start = index + 1;
    }
    if (start < text.length) {
      x += this.#measure(context, text.slice(start), layout.font);
    }
    return x;
  }

  #drawStyledSegment(context, text, baseColor, initialX, sourceOffset, baseline, layout) {
    if (!text) return initialX;
    const endOffset = sourceOffset + text.length;
    const ranges = [];

    for (const decoration of this.#model.decorations) {
      const options = decoration.options ?? {};
      const color = options.color ?? options.textColor;
      const from = Math.max(sourceOffset, Number(decoration.from) || 0);
      const to = Math.min(endOffset, Number(decoration.to) || 0);
      if (color && to > from) ranges.push({ from, to, color });
    }

    if (!ranges.length) {
      return this.#drawText(context, text, baseColor, initialX, baseline, layout);
    }

    const boundaries = [...new Set([
      sourceOffset, endOffset,
      ...ranges.flatMap(range => [range.from, range.to])
    ])].sort((a, b) => a - b);

    let x = initialX;
    for (let index = 0; index < boundaries.length - 1; index++) {
      const from = boundaries[index];
      const to = boundaries[index + 1];
      if (to <= from) continue;
      let color = baseColor;
      for (let rangeIndex = 0; rangeIndex < ranges.length; rangeIndex++) {
        const range = ranges[rangeIndex];
        if (range.from <= from && range.to >= to) {
          color = range.color;
          break;
        }
      }
      x = this.#drawText(
        context, text.slice(from - sourceOffset, to - sourceOffset),
        color, x, baseline, layout
      );
    }
    return x;
  }

  #drawText(context, text, color, initialX, baseline, layout) {
    if (!text) return initialX;
    context.fillStyle = color;
    let x = initialX;
    let start = 0;

    for (let index = 0; index < text.length; index++) {
      if (text.charCodeAt(index) !== 9) continue;
      const part = text.slice(start, index);
      if (part) {
        context.fillText(part, x, baseline);
        x += this.#measure(context, part, layout.font);
      }
      const relative = x - layout.paddingLeft + this.#scrollLeft;
      x = layout.paddingLeft - this.#scrollLeft +
        (Math.floor(relative / layout.tabWidth) + 1) * layout.tabWidth;
      start = index + 1;
    }

    const tail = text.slice(start);
    if (tail) {
      context.fillText(tail, x, baseline);
      x += this.#measure(context, tail, layout.font);
    }
    return x;
  }

  #drawDiagnostics(layout) {
    const canvas = this.#diagnosticElement;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return;

    this.#resizeCanvas(canvas);
    const errorColor = layout.style.getPropertyValue('--one-error-fg').trim() || '#e45649';
    const diagnosticsSignature = JSON.stringify(this.#model.diagnostics.map(diagnostic => [
      diagnostic?.start, diagnostic?.end, diagnostic?.severity
    ]));
    const renderState = {
      source: this.#model.source,
      diagnostics: diagnosticsSignature,
      width: canvas.width,
      height: canvas.height,
      ratio: layout.ratio,
      font: layout.font,
      lineHeight: layout.lineHeight,
      paddingTop: layout.paddingTop,
      paddingLeft: layout.paddingLeft,
      tabSize: layout.tabSize,
      tabWidth: layout.tabWidth,
      scrollTop: this.#scrollTop,
      scrollLeft: this.#scrollLeft,
      firstVisible: layout.firstVisible,
      lastVisible: layout.lastVisible,
      visibleLines: layout.visibleLines?.join(',') ?? '',
      errorColor
    };
    const previousState = this.#diagnosticsRenderState;
    if (previousState &&
        Object.keys(renderState).every(key => renderState[key] === previousState[key])) {
      return;
    }

    context.setTransform(layout.ratio, 0, 0, layout.ratio, 0, 0);
    context.clearRect(0, 0, layout.width, layout.height);
    context.font = layout.font;
    context.textBaseline = 'alphabetic';

    const source = this.#model.source;

    for (const diagnostic of this.#model.diagnostics) {
      const start = Number(diagnostic?.start);
      const end = Number(diagnostic?.end);
      if (!Number.isFinite(start) || !Number.isFinite(end) ||
          start < 0 || end < start || start > source.length) continue;

      const rangeEnd = Math.min(source.length, end);
      const firstDocumentLine = this.#findLineIndex(start);
      const lastDocumentLine = this.#findLineIndex(rangeEnd);

      for (let visualLine = layout.firstVisible; visualLine <= layout.lastVisible; visualLine++) {
        const lineIndex = layout.visibleLines?.[visualLine] ?? visualLine;
        if (lineIndex < firstDocumentLine || lineIndex > lastDocumentLine) continue;
        const lineStart = this.#lineStarts[lineIndex];
        const lineEnd = this.#lineEnds[lineIndex];
        const from = Math.max(start, lineStart);
        const to = Math.min(rangeEnd, lineEnd);
        const zeroWidth = start === end && start >= lineStart && start <= lineEnd;
        if (to <= from && !zeroWidth) continue;

        const x1 = this.#xAt(context, lineIndex, from, layout);
        let x2 = this.#xAt(context, lineIndex, to, layout);
        if (zeroWidth || x2 - x1 < 2) {
          x2 = x1 + Math.max(7, this.#measure(context, ' ', layout.font) * 1.5);
        }

        const underlineY = this.#lineTop(visualLine, layout) +
          Math.min(layout.lineHeight - 2, 15);
        if (underlineY < -layout.lineHeight || underlineY > layout.height + layout.lineHeight) continue;

        const severity = String(diagnostic.severity ?? 'error').toLowerCase();
        context.strokeStyle = severity === 'warning'
          ? '#d19a24'
          : severity === 'info' || severity === 'hint'
            ? '#3987c9'
            : errorColor;
        context.lineWidth = 1.35;
        context.lineCap = 'round';
        context.beginPath();
        context.moveTo(x1, underlineY);
        let px = x1;
        let up = true;
        while (px < x2) {
          const nextX = Math.min(x2, px + 1.75);
          context.lineTo(nextX, underlineY + (up ? -1.5 : 1.5));
          px = nextX;
          up = !up;
        }
        context.stroke();
      }
    }
    this.#diagnosticsRenderState = renderState;
  }

  #xAtViewPosition(position, layout) {
    const context = this.#element?.getContext('2d');
    if (!context) return null;
    context.font = layout.font;
    const viewLine = this.#model.viewModel?.getViewLine?.(position.line);
    if (!viewLine) return null;

    const targetColumn = Math.max(0, Number(position.column) || 0);
    let x = layout.paddingLeft - this.#scrollLeft;

    for (const element of viewLine.elements) {
      if (element.type === 'fold-placeholder') {
        const start = element.viewStartColumn;
        const end = element.viewEndColumn;
        const spaceWidth = this.#measure(context, ' ', layout.font);
        const label = element.label ?? '[…]';
        const labelWidth = this.#measure(context, label, layout.font);
        if (targetColumn <= start) return x + spaceWidth;
        x += spaceWidth + labelWidth;
        if (targetColumn < end) {
          return position.affinity === 'before' ? x - labelWidth : x;
        }
        continue;
      }

      if (element.type !== 'text') continue;
      const start = element.viewStartColumn ?? 0;
      const end = element.viewEndColumn ?? start;
      const text = this.#model.source.slice(element.modelStart, element.modelEnd);
      if (targetColumn <= end) {
        const length = Math.max(0, Math.min(text.length, targetColumn - start));
        return this.#advanceTextX(context, text.slice(0, length), x, layout);
      }
      x = this.#advanceTextX(context, text, x, layout);
    }

    return x;
  }

  /**
   * Resolve a pointer location in Canvas CSS pixels to a source offset.
   * Fold placeholders are treated as one virtual cell and snap to either edge.
   */
  getPositionAtCoordinates(clientX, clientY) {
    const canvas = this.#element;
    const viewModel = this.#model.viewModel;
    const viewLines = viewModel?.viewLines;
    if (!canvas || !viewLines?.length) return null;

    const bounds = this.host.getBoundingClientRect();
    const layout = this.#createLayout();
    const x = Number(clientX) - bounds.left;
    const y = Number(clientY) - bounds.top;
    const visualLine = Math.max(0, Math.min(viewLines.length - 1,
      Math.floor((y + this.#scrollTop - layout.paddingTop) / layout.lineHeight)));
    const viewLine = viewLines[visualLine];
    const context = canvas.getContext('2d');
    if (!context || !viewLine) return null;
    context.font = layout.font;

    let currentX = layout.paddingLeft - this.#scrollLeft;
    let column = 0;
    for (const element of viewLine.elements) {
      if (element.type === 'fold-placeholder') {
        const gap = this.#measure(context, ' ', layout.font);
        const labelWidth = this.#measure(context, element.label ?? '[…]', layout.font);
        const left = currentX + gap;
        const right = left + labelWidth;
        if (x <= right) {
          column = x < (left + right) / 2
            ? element.viewStartColumn
            : element.viewEndColumn;
          const affinity = column === element.viewStartColumn ? 'before' : 'after';
          return {
            offset: viewModel.viewToModel({ line: visualLine, column }, affinity),
            line: visualLine, column, affinity, hidden: true
          };
        }
        currentX = right;
        column = element.viewEndColumn;
        continue;
      }

      if (element.type !== 'text') continue;
      const text = this.#model.source.slice(element.modelStart, element.modelEnd);
      const startColumn = element.viewStartColumn ?? column;
      let beforeX = currentX;
      for (let index = 0; index < text.length; index++) {
        const afterX = this.#advanceTextX(
          context, text[index], beforeX, layout
        );
        if (x <= (beforeX + afterX) / 2) {
          column = startColumn + index;
          return {
            offset: viewModel.viewToModel({ line: visualLine, column }, 'before'),
            line: visualLine, column, affinity: 'before', hidden: false
          };
        }
        if (x <= afterX) {
          column = startColumn + index + 1;
          return {
            offset: viewModel.viewToModel({ line: visualLine, column }, 'after'),
            line: visualLine, column, affinity: 'after', hidden: false
          };
        }
        beforeX = afterX;
      }
      currentX = beforeX;
      column = element.viewEndColumn ?? (startColumn + text.length);
    }

    return {
      offset: viewModel.viewToModel({ line: visualLine, column }, 'after'),
      line: visualLine, column, affinity: 'after', hidden: false
    };
  }

  #drawCursor(layout) {
    const canvas = this.#cursorCanvas;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return;

    const { ratio, width, height, lineHeight } = layout;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);

    const selections = layout.selections ?? [this.#selection];
    if (!this.#cursorVisible || !this.#selection.focused) return;

    selections.forEach((selection, index) => {
      const cursor = Math.max(0, Math.min(this.#model.source.length, selection.cursor));
      const position = this.#model.viewModel?.modelToView?.(cursor) ??
        this.#model.viewModel?.convertModelOffsetToViewPosition?.(cursor);
      if (!position) return;
      const visualLine = position.line;
      if (visualLine < layout.firstVisible || visualLine > layout.lastVisible) return;
      const x = this.#xAtViewPosition(position, layout);
      if (x === null) return;
      const y = this.#lineTop(visualLine, layout);
      if (x < -2 || x > width + 2 || y + lineHeight < 0 || y > height) return;
      const isPrimary = index === (layout.selection?.primaryIndex ?? 0);
      context.globalAlpha = isPrimary ? 1 : 0.72;
      context.fillStyle = isPrimary
        ? (layout.style.color || '#383a42')
        : (layout.style.getPropertyValue('--one-muted').trim() || '#858b96');
      context.fillRect(Math.round(x * ratio) / ratio + 0.5, y, isPrimary ? 1.5 : 1.25, lineHeight);
      context.globalAlpha = 1;
    });
  }
}

export default CanvasRenderer;
