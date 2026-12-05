/**
 * Tooltip — shared, language-independent tooltip surface for Editor2.
 *
 * Content may be plain text, a DOM Node, or a safe Markdown/Tooltip DSL AST.
 * AST rendering uses an explicit node allowlist and never interprets HTML.
 */
export class Tooltip {
  static #renderers = new Map();

  /**
   * Register a renderer for an extension-defined Tooltip DSL element.
   * The renderer receives { document, value, renderChildren } and must return
   * a DOM Node. HTML strings are never accepted.
   */
  static registerRenderer(name, renderer) {
    const key = String(name ?? '').trim().toLowerCase();
    if (!/^[a-z][a-z0-9-]*$/.test(key) || typeof renderer !== 'function') {
      throw new TypeError('A renderer requires a valid element name and function');
    }
    if (this.#renderers.has(key)) throw new Error(`Tooltip renderer "${key}" is already registered`);
    this.#renderers.set(key, renderer);
    return () => this.unregisterRenderer(key);
  }

  static unregisterRenderer(name) {
    return this.#renderers.delete(String(name ?? '').trim().toLowerCase());
  }

  #surface;
  #host;
  #root;
  #element;
  #visible = false;
  #tokenize = null;

  constructor(surface, { tokenize = null } = {}) {
    if (!surface?.ownerDocument) {
      throw new TypeError('Tooltip requires an editor surface element');
    }

    this.#surface = surface;
    this.#tokenize = typeof tokenize === 'function' ? tokenize : null;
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
        width: max-content;
        min-width: 160px;
        max-width: min(420px, calc(100% - 16px));
        max-height: min(240px, calc(100% - 16px));
        overflow: auto;
        padding: 9px 12px;
        border: 1px solid var(--one-panel-border, var(--one-border, #c0c7d1));
        border-radius: 7px;
        background: var(--one-panel, var(--one-bg, #fafafa));
        color: var(--one-fg, #383a42);
        box-shadow: 0 5px 18px rgba(0,0,0,.18);
        font: 13px/1.55 system-ui, sans-serif;
        white-space: pre-wrap;
        overflow-wrap: break-word;
        word-break: normal;
        hyphens: none;
        pointer-events: none;
        user-select: text;
      }
      .tooltip[hidden] { display: none; }
      .tooltip .signature {
        margin: -9px -12px 8px;
        padding: 9px 12px;
        overflow-x: auto;
        border-bottom: 1px solid var(--one-panel-border, var(--one-border, #c0c7d1));
        background: var(--one-panel, #f3f4f6);
        color: var(--one-fg, #383a42);
        font: 12px/1.55 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        white-space: pre;
      }
      .tooltip .signature code { padding: 0; background: none; font: inherit; }
      .tooltip .signature.bottom {
        margin: 8px -12px -9px;
        border-top: 1px solid var(--one-panel-border, var(--one-border, #c0c7d1));
        border-bottom: 0;
      }
      .tooltip .signature .token-keyword,
      .tooltip .signature .token-contextualKeyword,
      .tooltip .signature .token-boolean,
      .tooltip .signature .token-null { color: var(--one-keyword, #a626a4); }
      .tooltip .signature .token-function { color: var(--one-function, #4078f2); }
      .tooltip .signature .token-className { color: var(--one-class, #c18401); }
      .tooltip .signature .token-property { color: var(--one-property, #986801); }
      .tooltip .signature .token-constant { color: var(--one-constant, #986801); }
      .tooltip .signature .token-number { color: var(--one-number, #986801); }
      .tooltip .signature .token-string,
      .tooltip .signature .token-template,
      .tooltip .signature .token-regex { color: var(--one-string, #50a14f); }
      .tooltip .signature .token-comment { color: var(--one-comment, #a0a1a7); }
      .tooltip .signature .token-punctuation,
      .tooltip .signature .token-operator { color: var(--one-punc, #383a42); }
      .tooltip .signature .token-invalid { color: var(--one-error-fg, #e45649); }
      .tooltip p { margin: 0 0 6px; }
      .tooltip p:last-child { margin-bottom: 0; }
      .tooltip h1, .tooltip h2, .tooltip h3,
      .tooltip h4, .tooltip h5, .tooltip h6 { margin: 0 0 6px; line-height: 1.3; }
      .tooltip h1 { font-size: 1.35em; }
      .tooltip h2 { font-size: 1.2em; }
      .tooltip h3 { font-size: 1.1em; }
      .tooltip ul, .tooltip ol { margin: 4px 0; padding-left: 20px; }
      .tooltip blockquote { margin: 5px 0; padding-left: 9px; border-left: 2px solid var(--one-border, #aaa); }
      .tooltip pre { margin: 5px 0; padding: 6px 8px; overflow: auto; border-radius: 5px; background: var(--one-muted, rgba(127,127,127,.12)); }
      .tooltip code { padding: 1px 3px; border-radius: 3px; background: var(--one-muted, rgba(127,127,127,.12)); font: 11px/1.4 ui-monospace, monospace; }
      .tooltip pre code { padding: 0; background: none; }
      .tooltip hr { border: 0; border-top: 1px solid var(--one-border, #aaa); margin: 6px 0; }
      .tooltip a { color: var(--one-link, #2674c7); text-decoration: underline; }
      .dsl-color-red { color: #d04444; }
      .dsl-color-green { color: #25834a; }
      .dsl-color-blue { color: #3478c8; }
      .dsl-color-yellow { color: #a87912; }
      .dsl-color-muted { color: var(--one-muted-fg, #858b96); }
      .dsl-color-default { color: inherit; }
      .dsl-weight-normal { font-weight: 400; }
      .dsl-weight-medium { font-weight: 500; }
      .dsl-weight-semibold { font-weight: 600; }
      .dsl-weight-bold { font-weight: 700; }
      .dsl-size-small { font-size: .85em; }
      .dsl-size-normal { font-size: 1em; }
      .dsl-size-large { font-size: 1.2em; }
      .dsl-badge { display: inline-block; padding: 1px 6px; border-radius: 999px; font-size: .85em; font-weight: 600; line-height: 1.5; vertical-align: .08em; }
      .dsl-badge-error { color: #a52e2e; background: rgba(220,65,65,.13); }
      .dsl-badge-warning { color: #94640c; background: rgba(220,165,45,.17); }
      .dsl-badge-success { color: #237a43; background: rgba(45,160,85,.14); }
      .dsl-badge-info { color: #2867a8; background: rgba(55,125,205,.14); }
      .dsl-badge-neutral { color: var(--one-fg, #555); background: var(--one-muted, rgba(127,127,127,.14)); }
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

  #renderAstNode(node, document) {
    if (!node || typeof node !== 'object') return document.createTextNode('');

    const fragment = document.createDocumentFragment();
    const appendChildren = parent => {
      for (const child of node.children ?? []) {
        parent.append(this.#renderAstNode(child, document));
      }
    };
    const element = (tag, className = '') => {
      const result = document.createElement(tag);
      if (className) result.className = className;
      appendChildren(result);
      return result;
    };

    switch (node.type) {
      case 'Document':
        appendChildren(fragment);
        return fragment;
      case 'Text':
      case 'Escape':
        return document.createTextNode(String(node.value ?? ''));
      case 'InlineElement': {
        const name = String(node.name ?? '');
        const value = String(node.value ?? '');
        if (!['color', 'weight', 'size', 'badge'].includes(name)) {
          const renderer = Tooltip.#renderers.get(name);
          if (!renderer) {
            appendChildren(fragment);
            return fragment;
          }
          const rendered = renderer({
            document,
            value,
            renderChildren: () => {
              const children = document.createDocumentFragment();
              appendChildren(children);
              return children;
            }
          });
          if (!rendered?.nodeType) {
            throw new TypeError(`Tooltip renderer "${name}" must return a DOM Node`);
          }
          return rendered;
        }
        const className = name === 'badge'
          ? `dsl-badge dsl-badge-${value}`
          : `dsl-${name}-${value}`;
        return element('span', className);
      }
      case 'Paragraph': return element('p');
      case 'Heading': return element(`h${Math.min(6, Math.max(1, Number(node.depth) || 1))}`);
      case 'Strong': return element('strong');
      case 'Emphasis': return element('em');
      case 'CodeSpan': {
        const code = document.createElement('code');
        code.textContent = String(node.value ?? '');
        return code;
      }
      case 'CodeBlock': {
        const pre = document.createElement('pre');
        const code = document.createElement('code');
        code.textContent = String(node.value ?? '');
        pre.append(code);
        return pre;
      }
      case 'Blockquote': return element('blockquote');
      case 'List': return element(node.ordered ? 'ol' : 'ul');
      case 'ListItem': return element('li');
      case 'ThematicBreak': return document.createElement('hr');
      case 'Link':
      case 'Autolink': {
        const destination = String(node.destination ?? '');
        if (!/^(https?:|mailto:)/i.test(destination)) {
          appendChildren(fragment);
          return fragment;
        }
        const link = document.createElement('a');
        link.href = destination;
        link.rel = 'noopener noreferrer';
        if (node.type === 'Autolink') link.textContent = String(node.label ?? destination);
        else appendChildren(link);
        return link;
      }
      case 'Image':
        return document.createTextNode(String(node.label ?? ''));
      default:
        appendChildren(fragment);
        return fragment;
    }
  }

  show({ content, signature = null, signaturePlacement = 'top', x, y, anchor, placement = 'top', offset = 10, maxWidth } = {}) {
    if (content == null && signature == null) throw new TypeError('Tooltip content or signature is required');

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

    const document = this.#surface.ownerDocument;
    const children = [];
    let signatureNode = null;
    if (signature && typeof signature.code === 'string') {
      const pre = document.createElement('pre');
      pre.className = signaturePlacement === 'bottom' ? 'signature bottom' : 'signature';
      const code = document.createElement('code');
      const language = String(signature.language ?? '');
      const highlighted = this.#tokenize?.(signature.code, language);
      if (highlighted?.tokens?.length) {
        for (const token of highlighted.tokens) {
          const span = document.createElement('span');
          span.className = `token-${String(token.type || 'plain')}`;
          span.textContent = String(token.value ?? '');
          const tokenStyle = highlighted.styles?.[token.type];
          if (typeof tokenStyle === 'string' && tokenStyle) span.style.color = tokenStyle;
          code.append(span);
        }
      } else {
        code.textContent = signature.code;
      }
      pre.append(code);
      signatureNode = pre;
    }
    if (content != null) {
      if (typeof content === 'string' || typeof content === 'number') {
        const text = document.createElement('div');
        text.textContent = String(content);
        children.push(text);
      } else if (content?.nodeType) {
        children.push(content);
      } else if (content?.type === 'Document' && Array.isArray(content.children)) {
        children.push(this.#renderAstNode(content, document));
      } else {
        throw new TypeError('Tooltip content must be text, a DOM Node, or a parsed Tooltip AST');
      }
    }
    if (signatureNode) {
      if (signaturePlacement === 'bottom') children.push(signatureNode);
      else children.unshift(signatureNode);
    }
    this.#element.replaceChildren(...children);

    this.#element.style.maxWidth = Number.isFinite(maxWidth)
      ? `min(${Math.max(80, maxWidth)}px,calc(100% - 16px))`
      : 'min(420px,calc(100% - 16px))';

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

    if (placement === 'cursor') {
      left = pointX - bounds.left + 14;
      top = pointY - bounds.top + 18;
    } else if (placement === 'bottom') top = pointY - bounds.top + gap;
    else if (placement === 'left') {
      left = pointX - bounds.left - width - gap;
      top = pointY - bounds.top - height / 2;
    } else if (placement === 'right') {
      left = pointX - bounds.left + gap;
      top = pointY - bounds.top - height / 2;
    }

    const inset = 8;
    if (placement === 'cursor') {
      if (left + width > bounds.width - inset) {
        left = pointX - bounds.left - width - 14;
      }
      if (top + height > bounds.height - inset) {
        top = pointY - bounds.top - height - 14;
      }
    }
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
