/**
 * Tooltip — language-independent tooltip model rendered on the shared CanvasOverlay.
 * The editor keeps input and assistive-technology surfaces in the DOM.
 */
import { CanvasOverlay } from './canvas-overlay.js';

export class Tooltip {
  static #renderers = new Map();
  static registerRenderer(name, renderer) {
    const key = String(name ?? '').trim().toLowerCase();
    if (!/^[a-z][a-z0-9-]*$/.test(key) || typeof renderer !== 'function') throw new TypeError('A renderer requires a valid element name and function');
    if (this.#renderers.has(key)) throw new Error(`Tooltip renderer "${key}" is already registered`);
    this.#renderers.set(key, renderer);
    return () => this.unregisterRenderer(key);
  }
  static unregisterRenderer(name) { return this.#renderers.delete(String(name ?? '').trim().toLowerCase()); }

  #surface;
  #overlay;
  #tokenize;
  #visible = false;

  constructor(surface, { tokenize = null } = {}) {
    if (!surface?.ownerDocument) throw new TypeError('Tooltip requires an editor surface element');
    this.#surface = surface;
    this.#tokenize = typeof tokenize === 'function' ? tokenize : null;
    this.#overlay = new CanvasOverlay(surface, { className: 'editor-tooltip-canvas' });
  }

  #flatten(node, rows = []) {
    if (!node) return rows;
    if (typeof node === 'string' || typeof node === 'number') {
      rows.push({ text: String(node) });
      return rows;
    }
    if (node.nodeType) {
      const text = node.textContent?.trim();
      if (text) rows.push(...text.split('\n').map(line => ({ text: line })));
      return rows;
    }
    if (node.type === 'Document' || Array.isArray(node.children)) {
      for (const child of node.children ?? []) this.#flatten(child, rows);
      return rows;
    }
    if (node.type === 'Paragraph' || node.type === 'Heading' || node.type === 'CodeBlock' || node.type === 'CodeSpan') {
      if (node.value != null) rows.push({ text: String(node.value), font: node.type.startsWith('Code') ? '12px ui-monospace, monospace' : undefined });
      else for (const child of node.children ?? []) this.#flatten(child, rows);
      return rows;
    }
    if (node.value != null && !node.children) rows.push({ text: String(node.value) });
    for (const child of node.children ?? []) this.#flatten(child, rows);
    return rows;
  }

  show({ content, signature = null, signaturePlacement = 'top', x, y, anchor, placement = 'top', offset = 10, maxWidth } = {}) {
    if (content == null && signature == null) throw new TypeError('Tooltip content or signature is required');
    const bounds = this.#surface.getBoundingClientRect();
    let pointX = x;
    let pointY = y;
    if (anchor?.getBoundingClientRect) {
      const rect = anchor.getBoundingClientRect();
      pointX = rect.left + rect.width / 2;
      pointY = placement === 'bottom' ? rect.bottom : rect.top;
    }
    if (!Number.isFinite(pointX) || !Number.isFinite(pointY)) throw new TypeError('Tooltip requires viewport coordinates (x, y) or an anchor element');

    const rows = [];
    if (signature && typeof signature.code === 'string') {
      const language = String(signature.language ?? '');
      const highlighted = this.#tokenize?.(signature.code, language);
      const code = highlighted?.tokens?.map(token => String(token.value ?? '')).join('') ?? signature.code;
      const signatureRow = { text: code, font: '12px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', color: 'var(--one-fg)' };
      if (signaturePlacement === 'bottom') rows.push(...this.#flatten(content), { separator: true }, signatureRow);
      else rows.push(signatureRow, { separator: true }, ...this.#flatten(content));
    } else rows.push(...this.#flatten(content));
    if (!rows.length) rows.push({ text: '' });

    this.#visible = true;
    this.#overlay.show(rows, {
      x: pointX - bounds.left,
      y: pointY - bounds.top,
      placement,
      maxWidth: maxWidth || 420,
      maxHeight: 240,
      lineHeight: 21,
      padding: 10,
      font: '12px system-ui, sans-serif'
    });
    return true;
  }

  hide() {
    if (!this.#visible) return false;
    this.#visible = false;
    return this.#overlay.hide();
  }

  dispose() { this.hide(); this.#overlay.dispose(); }
}
export default Tooltip;
