/**
 * Tooltip — language-independent tooltip model rendered on the shared CanvasOverlay.
 * Markdown and extension-provided content are converted into styled Canvas text runs.
 */
import { CanvasOverlay } from './canvas-overlay.js';

const COLORS = Object.freeze({
  red: '#d85b5b',
  green: '#32966b',
  blue: '#4388c7',
  yellow: '#b58a24',
  muted: 'var(--one-muted)',
  default: 'var(--one-fg)'
});
const MONO = '12px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
const SANS = '12px system-ui, sans-serif';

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

  #resolveColor(value) {
    if (typeof value !== 'string' || !value) return undefined;
    const computed = this.#surface.ownerDocument.defaultView.getComputedStyle(this.#surface);
    const variable = value.match(/^var\((--[\w-]+)/);
    const key = variable?.[1] ?? (value.startsWith('--') ? value : null);
    return key ? (computed.getPropertyValue(key).trim() || undefined) : value;
  }

  #flatten(node) {
    const rows = [{ runs: [] }];
    const current = () => rows[rows.length - 1];
    const append = (text, style = {}) => {
      if (text == null || text === '') return;
      const parts = String(text).split('\n');
      parts.forEach((part, index) => {
        if (part) current().runs.push({ text: part, ...style });
        if (index < parts.length - 1) newline();
      });
    };
    const newline = () => {
      if (current().runs.length || current().separator) rows.push({ runs: [] });
    };
    const visit = (value, inherited = {}) => {
      if (value == null) return;
      if (typeof value === 'string' || typeof value === 'number') {
        append(value, inherited);
        return;
      }
      if (value.nodeType) {
        const text = value.textContent ?? '';
        const parts = text.split('\n');
        parts.forEach((part, index) => {
          append(part, inherited);
          if (index < parts.length - 1) newline();
        });
        return;
      }
      if (Array.isArray(value)) {
        value.forEach(child => visit(child, inherited));
        return;
      }

      const type = value.type;
      if (type === 'Document') {
        for (const child of value.children ?? []) visit(child, inherited);
        return;
      }
      if (type === 'Paragraph') {
        for (const child of value.children ?? []) visit(child, inherited);
        newline();
        return;
      }
      if (type === 'Heading') {
        const depth = Math.max(1, Math.min(6, Number(value.depth) || 2));
        const size = depth <= 2 ? 14 : 13;
        const style = { ...inherited, font: `bold ${size}px system-ui, sans-serif` };
        for (const child of value.children ?? []) visit(child, style);
        newline();
        return;
      }
      if (type === 'CodeBlock') {
        append(value.value ?? '', {
          ...inherited, font: MONO, background: 'rgba(127, 127, 127, .12)'
        });
        newline();
        return;
      }
      if (type === 'CodeSpan') {
        append(value.value ?? '', {
          ...inherited, font: MONO, background: 'rgba(127, 127, 127, .14)'
        });
        return;
      }
      if (type === 'Strong' || type === 'Emphasis') {
        const style = type === 'Strong'
          ? { ...inherited, font: 'bold 12px system-ui, sans-serif' }
          : { ...inherited, font: 'italic 12px system-ui, sans-serif' };
        for (const child of value.children ?? []) visit(child, style);
        return;
      }
      if (type === 'Link' || type === 'Autolink') {
        const style = { ...inherited, color: '#4388c7', underline: true };
        if (value.children?.length) for (const child of value.children) visit(child, style);
        else append(value.label ?? value.destination ?? '', style);
        return;
      }
      if (type === 'Image') {
        append(value.label ? `[Image: ${value.label}]` : '[Image]', { ...inherited, color: '#4388c7' });
        return;
      }
      if (type === 'InlineElement') {
        const renderer = Tooltip.#renderers.get(String(value.name ?? '').toLowerCase());
        if (renderer) {
          try {
            const rendered = renderer(value, { surface: this.#surface });
            if (typeof rendered === 'string' || typeof rendered === 'number' || rendered?.nodeType) {
              visit(rendered, inherited);
              return;
            }
            if (rendered && typeof rendered === 'object' && ('text' in rendered || 'runs' in rendered)) {
              if (Array.isArray(rendered.runs)) rendered.runs.forEach(run => append(run.text, { ...inherited, ...run }));
              else append(rendered.text, { ...inherited, ...rendered });
              return;
            }
          } catch (error) {
            console.warn('[Editor2] Tooltip renderer failed:', error);
          }
        }
        const name = String(value.name ?? '').toLowerCase();
        const option = String(value.value ?? '').toLowerCase();
        let style = { ...inherited };
        if (name === 'color') style.color = COLORS[option] ?? inherited.color;
        else if (name === 'weight') {
          style.font = option === 'bold' || option === 'semibold'
            ? 'bold 12px system-ui, sans-serif' : '12px system-ui, sans-serif';
        } else if (name === 'size') {
          const size = ({ small: 10, normal: 12, large: 15 })[option] ?? 12;
          style.font = `${size}px system-ui, sans-serif`;
        } else if (name === 'badge') {
          style.background = ({ error: 'rgba(210,70,70,.18)', warning: 'rgba(190,145,35,.2)', success: 'rgba(45,155,105,.18)', info: 'rgba(65,135,200,.18)', neutral: 'rgba(127,127,127,.16)' })[option];
        }
        for (const child of value.children ?? []) visit(child, style);
        return;
      }
      if (type === 'List') {
        let index = Number(value.startNumber) || 1;
        for (const child of value.children ?? []) {
          append(value.ordered ? `${index++}. ` : '• ', { ...inherited, color: 'var(--one-muted)' });
          visit(child, inherited);
        }
        newline();
        return;
      }
      if (type === 'ListItem') {
        for (const child of value.children ?? []) visit(child, inherited);
        newline();
        return;
      }
      if (type === 'Blockquote') {
        append('│ ', { ...inherited, color: 'var(--one-muted)' });
        for (const child of value.children ?? []) visit(child, inherited);
        newline();
        return;
      }
      if (type === 'ThematicBreak') {
        newline();
        current().separator = true;
        newline();
        return;
      }
      if (value.value != null) append(value.value, inherited);
      for (const child of value.children ?? []) visit(child, inherited);
    };

    visit(node);
    while (rows.length && !rows[rows.length - 1].runs.length && !rows[rows.length - 1].separator) rows.pop();
    return rows.map(row => ({
      ...row,
      runs: row.runs.map(run => ({ ...run, color: this.#resolveColor(run.color) }))
    }));
  }

  #signatureRuns(code, language) {
    const highlighted = this.#tokenize?.(code, language);
    if (!highlighted?.tokens?.length) return [{ text: code, font: MONO }];
    const styles = highlighted.styles ?? {};
    return highlighted.tokens.map(token => {
      const tokenStyle = styles[token.type];
      const color = typeof tokenStyle === 'string'
        ? tokenStyle
        : tokenStyle?.color;
      const fontWeight = tokenStyle && typeof tokenStyle === 'object' ? tokenStyle.fontWeight : null;
      return {
        text: String(token.value ?? ''),
        font: fontWeight ? `${fontWeight} 12px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace` : MONO,
        color: this.#resolveColor(color)
      };
    });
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

    const rows = content == null ? [] : this.#flatten(content);
    if (signature && typeof signature.code === 'string') {
      const signatureRow = {
        runs: this.#signatureRuns(signature.code, String(signature.language ?? '')),
        font: MONO,
        wrap: signature.wrap === true
      };
      if (signaturePlacement === 'bottom') rows.push({ separator: true }, signatureRow);
      else rows.unshift(signatureRow, { separator: true });
    }
    if (!rows.length) rows.push({ runs: [{ text: '' }] });

    this.#visible = true;
    this.#overlay.show(rows, {
      x: pointX - bounds.left,
      y: pointY - bounds.top,
      placement,
      maxWidth: maxWidth || 420,
      maxHeight: 240,
      lineHeight: 21,
      padding: 10,
      font: SANS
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
