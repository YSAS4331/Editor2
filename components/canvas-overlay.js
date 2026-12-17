/**
 * CanvasOverlay — lightweight canvas surface for editor popups.
 * Input, focus, selection and accessibility remain owned by the editor DOM.
 */
export class CanvasOverlay {
  #surface;
  #canvas;
  #context;
  #visible = false;
  #rows = [];
  #options = {};
  #hitRegions = [];
  #onSelect = null;
  #pointerEvents;
  #resizeObserver = null;
  #window = null;
  #onWindowResize = null;

  constructor(surface, { pointerEvents = false, className = 'editor-canvas-overlay', onSelect = null } = {}) {
    if (!surface?.ownerDocument) throw new TypeError('CanvasOverlay requires a surface');
    this.#surface = surface;
    this.#pointerEvents = pointerEvents;
    this.#onSelect = onSelect;
    this.#canvas = surface.ownerDocument.createElement('canvas');
    this.#canvas.className = className;
    Object.assign(this.#canvas.style, {
      position: 'absolute', inset: '0', zIndex: '40',
      width: '100%', height: '100%',
      pointerEvents: pointerEvents ? 'auto' : 'none',
      display: 'none'
    });
    this.#canvas.setAttribute('aria-hidden', 'true');
    surface.append(this.#canvas);
    this.#context = this.#canvas.getContext('2d');

    // Keep the backing bitmap in sync with its CSS size. Without this, the
    // browser stretches the previous bitmap while the editor is being resized.
    const view = surface.ownerDocument.defaultView;
    const ResizeObserverClass = view?.ResizeObserver;
    if (typeof ResizeObserverClass === 'function') {
      this.#resizeObserver = new ResizeObserverClass(() => {
        if (this.#visible) this.render();
      });
      this.#resizeObserver.observe(surface);
    } else if (view) {
      this.#window = view;
      this.#onWindowResize = () => {
        if (this.#visible) this.render();
      };
      view.addEventListener('resize', this.#onWindowResize);
    }
    if (pointerEvents) {
      this.#canvas.addEventListener('pointerdown', event => {
        if (event.button !== 0) return;
        const rect = this.#canvas.getBoundingClientRect();
        const x = event.clientX - rect.left;
        const y = event.clientY - rect.top;
        const hit = this.#hitRegions.find(region => x >= region.x && x <= region.x + region.width && y >= region.y && y <= region.y + region.height);
        if (hit) { event.preventDefault(); this.#onSelect?.(hit.index); }
      });
    }
  }

  get visible() { return this.#visible; }

  show(rows, options = {}) {
    this.#rows = Array.isArray(rows) ? rows : [];
    this.#options = options;
    this.#visible = true;
    this.#canvas.style.display = 'block';
    this.render();
    return true;
  }

  hide() {
    if (!this.#visible) return false;
    this.#visible = false;
    this.#rows = [];
    this.#hitRegions = [];
    this.#canvas.style.display = 'none';
    return true;
  }

  render() {
    if (!this.#visible || !this.#context) return;
    const surfaceRect = this.#surface.getBoundingClientRect();
    const dpr = Math.max(1, this.#surface.ownerDocument.defaultView?.devicePixelRatio || 1);
    // Supersample the overlay so small tooltip/completion text stays crisp even
    // on displays reporting DPR=1 (or when browser zoom introduces fractional DPR).
    const qualityScale = 2;
    const pixelScale = dpr * qualityScale;
    const width = Math.max(1, surfaceRect.width);
    const height = Math.max(1, surfaceRect.height);
    this.#canvas.width = Math.round(width * pixelScale);
    this.#canvas.height = Math.round(height * pixelScale);
    const ctx = this.#context;
    ctx.setTransform(pixelScale, 0, 0, pixelScale, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const style = this.#surface.ownerDocument.defaultView.getComputedStyle(this.#surface);
    const fg = style.getPropertyValue('--one-fg').trim() || '#383a42';
    const panel = style.getPropertyValue('--one-panel').trim() || '#f3f4f6';
    const border = style.getPropertyValue('--one-panel-border').trim() || '#d7dbe1';
    const muted = style.getPropertyValue('--one-muted').trim() || '#858991';
    const selection = style.getPropertyValue('--one-selection').trim() || 'rgba(75,145,220,.28)';
    const font = this.#options.font || '12px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    const lineHeight = this.#options.lineHeight || 22;
    const padding = this.#options.padding ?? 9;
    const maxWidth = Math.min(this.#options.maxWidth || 360, Math.max(120, width - 16));
    ctx.font = font;

    const measureRuns = row => {
      const runs = Array.isArray(row.runs) && row.runs.length
        ? row.runs : [{ text: String(row.text ?? ''), font: row.font, color: row.color }];
      let total = 0;
      for (const run of runs) {
        ctx.font = run.font || row.font || font;
        total += ctx.measureText(String(run.text ?? '')).width;
      }
      return { ...row, runs, width: Math.min(maxWidth - padding * 2, total) };
    };
    const layoutRows = [];
    for (const row of this.#rows) {
      if (!row.wrap) { layoutRows.push(row); continue; }
      let line = { ...row, runs: [] };
      let lineWidth = 0;
      for (const run of row.runs ?? []) {
        const fontForRun = run.font || row.font || font;
        const parts = String(run.text ?? '').match(/\s+|[^\s]+/g) ?? [];
        for (const part of parts) {
          ctx.font = fontForRun;
          const partWidth = ctx.measureText(part).width;
          if (line.runs.length && lineWidth + partWidth > maxWidth - padding * 2 && !/^\s+$/.test(part)) {
            layoutRows.push(line);
            line = { ...row, runs: [] };
            lineWidth = 0;
          }
          if (!line.runs.length && /^\s+$/.test(part)) continue;
          line.runs.push({ ...run, text: part });
          lineWidth += partWidth;
        }
      }
      if (line.runs.length) layoutRows.push(line);
    }
    const measured = layoutRows.map(measureRuns);
    const boxWidth = Math.min(maxWidth, Math.max(180, ...measured.map(row => row.width + padding * 2)));
    const maxHeight = Math.min(this.#options.maxHeight || 240, height - 16);
    const visibleRows = Math.max(1, Math.floor((maxHeight - padding * 2) / lineHeight));
    const rows = measured.slice(0, visibleRows);
    const boxHeight = Math.min(maxHeight, padding * 2 + rows.length * lineHeight);
    let x = Number(this.#options.x) || 0;
    let y = Number(this.#options.y) || 0;
    if (this.#options.placement === 'cursor') { x += 14; y += 18; }
    else if (this.#options.placement === 'top') y -= boxHeight + 8;
    else if (this.#options.placement === 'bottom') y += 8;
    x = Math.max(8, Math.min(x, width - boxWidth - 8));
    y = Math.max(8, Math.min(y, height - boxHeight - 8));

    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,.18)';
    ctx.shadowBlur = 16;
    ctx.shadowOffsetY = 4;
    ctx.fillStyle = panel;
    ctx.strokeStyle = border;
    ctx.lineWidth = 1;
    this.#roundRect(ctx, x, y, boxWidth, boxHeight, 7);
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.stroke();
    ctx.restore();

    this.#hitRegions = [];
    rows.forEach((row, index) => {
      const top = y + padding + index * lineHeight;
      if (row.background) {
        ctx.fillStyle = row.background === 'selected' ? selection : row.background;
        ctx.fillRect(x + 1, top - 2, boxWidth - 2, lineHeight);
      }
      if (row.separator) {
        ctx.strokeStyle = border;
        ctx.beginPath(); ctx.moveTo(x + padding, top); ctx.lineTo(x + boxWidth - padding, top); ctx.stroke();
      }
      ctx.textBaseline = 'middle';
      const maxTextWidth = boxWidth - padding * 2 - (row.detail ? 66 : 0);
      let runX = x + padding;
      let remainingWidth = maxTextWidth;
      for (const run of row.runs) {
        if (remainingWidth <= 0) break;
        const text = String(run.text ?? '');
        ctx.font = run.font || row.font || font;
        const measuredWidth = ctx.measureText(text).width;
        const drawWidth = Math.min(remainingWidth, measuredWidth);
        if (run.background) {
          ctx.fillStyle = run.background;
          ctx.fillRect(runX - 2, top + 2, Math.min(remainingWidth, measuredWidth) + 4, lineHeight - 4);
        }
        ctx.fillStyle = run.color || row.color || (row.muted ? muted : fg);
        ctx.fillText(text, runX, top + lineHeight / 2, remainingWidth);
        if (run.underline) {
          ctx.strokeStyle = run.color || row.color || fg;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(runX, top + lineHeight - 4);
          ctx.lineTo(runX + drawWidth, top + lineHeight - 4);
          ctx.stroke();
        }
        runX += drawWidth;
        remainingWidth -= drawWidth;
      }
      if (row.detail) {
        ctx.font = '10px ui-monospace, monospace';
        ctx.fillStyle = muted;
        ctx.textAlign = 'right';
        ctx.fillText(String(row.detail), x + boxWidth - padding, top + lineHeight / 2, 62);
        ctx.textAlign = 'left';
      }
      if (Number.isInteger(row.index)) this.#hitRegions.push({ index: row.index, x, y: top - 2, width: boxWidth, height: lineHeight });
    });
    this.#options = { ...this.#options, renderedBounds: { x, y, width: boxWidth, height: boxHeight } };
  }

  #roundRect(ctx, x, y, width, height, radius) {
    ctx.beginPath();
    ctx.roundRect(x, y, width, height, radius);
  }

  dispose() {
    this.hide();
    this.#resizeObserver?.disconnect();
    this.#resizeObserver = null;
    if (this.#window && this.#onWindowResize) {
      this.#window.removeEventListener('resize', this.#onWindowResize);
    }
    this.#window = null;
    this.#onWindowResize = null;
    this.#canvas.remove();
  }
}
