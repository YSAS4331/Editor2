/**
 * EditorView — DOM presentation and Core adapter for Editor2.
 *
 * Owns the editor surface, visual rendering, and synchronization between
 * the DOM input control and the language-independent EditorCore.
 */
import { Selection } from '../core/selection.js';
import { debug } from '../debug.js';
import { rendererRegistry } from '../renderers/index.js';

const STYLE = `
    :host {
      --one-bg: #fafafa;
      --one-fg: #383a42;
      --one-comment: #a0a1a7;
      --one-keyword: #a626a4;
      --one-ident: #4078f2;
      --one-function: #4078f2;
      --one-property: #986801;
      --one-class: #c18401;
      --one-constant: #986801;
      --one-string: #50a14f;
      --one-number: #986801;
      --one-punc: #383a42;
      --one-template: #50a14f;
      --one-template-expr: #986801;
      --one-regex: #c18401;
      --one-error-fg: #e45649;
      --one-error-bg: rgba(228,86,73,.08);
      display: block;
      width: 100%;
      height: 100%;
      min-height: 180px;
      color: var(--one-fg);
      background: var(--one-bg);
      border: 1px solid #c0c7d1;
      border-radius: 10px;
      overflow: hidden;
      contain: content;
    }
    *, *::before, *::after { box-sizing: border-box; }
    .editor {
      display: flex;
      flex-direction: column;
      width: 100%;
      height: 100%;
      min-height: inherit;
      font: 14px/1.55 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    }
    .toolbar {
      display: flex;
      align-items: center;
      gap: 8px;
      min-height: 34px;
      padding: 4px 9px;
      color: var(--one-fg);
      background: #f3f4f6;
      border-bottom: 1px solid #d7dbe1;
      user-select: none;
    }
    .language {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font: inherit;
      font-size: 12px;
      opacity: .75;
    }
    .actions { display: flex; gap: 4px; margin-left: auto; }
    button {
      display: grid;
      place-items: center;
      width: 27px;
      height: 25px;
      padding: 0;
      color: inherit;
      background: transparent;
      border: 0;
      border-radius: 5px;
      cursor: pointer;
      font: inherit;
      opacity: .7;
    }
    button:hover { background: rgba(127,127,127,.13); opacity: 1; }
    button:focus-visible { outline: 2px solid var(--one-ident); outline-offset: 1px; }
    .workspace {
      display: flex;
      flex: 1;
      min-height: 0;
      overflow: hidden;
      background: var(--one-bg);
    }
    .gutter {
      flex: 0 0 auto;
      min-width: 42px;
      padding: 9px 9px 9px 5px;
      overflow: hidden;
      color: #a0a1a7;
      background: rgba(127,127,127,.035);
      border-right: 1px solid #e2e5e9;
      text-align: right;
      user-select: none;
      white-space: pre;
    }
    .gutter-line.active { color: var(--one-fg); }
    .surface {
      position: relative;
      flex: 1;
      min-width: 0;
      min-height: 0;
      overflow: hidden;
    }
    .surface > textarea, .surface > pre {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      margin: 0;
      padding: 9px 12px;
      border: 0;
      outline: 0;
      font: inherit;
      line-height: inherit;
      letter-spacing: inherit;
      tab-size: 2;
      white-space: pre;
      overflow: auto;
      scrollbar-width: thin;
      overscroll-behavior: contain;
    }
    .highlight {
      z-index: 0;
      color: var(--one-fg);
      pointer-events: none;
      background: transparent;
    }
    .surface.plain .highlight { display: none; }
    .surface.composing .highlight { visibility: hidden; }
    .surface.composing textarea {
      color: var(--one-fg);
      -webkit-text-fill-color: var(--one-fg);
    }
    .surface.composing textarea::selection {
      color: var(--one-fg);
      -webkit-text-fill-color: var(--one-fg);
      background: rgba(75,145,220,.28);
    }
    .surface.plain textarea {
      color: var(--one-fg);
      -webkit-text-fill-color: var(--one-fg);
    }
    .surface.plain textarea::selection {
      color: var(--one-fg);
      -webkit-text-fill-color: var(--one-fg);
    }
    textarea {
      z-index: 1;
      resize: none;
      color: transparent;
      -webkit-text-fill-color: transparent;
      caret-color: var(--one-fg);
      background: transparent;
      appearance: none;
    }
    textarea::selection {
      color: transparent;
      -webkit-text-fill-color: transparent;
      background: rgba(75,145,220,.28);
    }
    textarea::placeholder {
      color: #999da5;
      -webkit-text-fill-color: #999da5;
      opacity: 1;
    }
    .status {
      min-height: 20px;
      padding: 2px 9px;
      color: #858991;
      background: #f3f4f6;
      border-top: 1px solid #e2e5e9;
      font: 11px/1.4 system-ui, sans-serif;
      text-align: right;
    }
    :host([disabled]) { opacity: .65; }
    :host([disabled]) textarea { cursor: not-allowed; }
  `;
const MARKUP = `
      <section class="editor">
        <header class="toolbar">
          <span class="language" part="language"></span>
          <div class="actions">
            <button type="button" data-action="clear" title="Clear" aria-label="Clear">⌫</button>
            <button type="button" data-action="copy" title="Copy" aria-label="Copy">⧉</button>
          </div>
        </header>
        <div class="workspace">
          <div class="gutter" aria-hidden="true"></div>
          <div class="surface">
            <pre class="highlight highlight-dom" aria-hidden="true"></pre>
            <textarea spellcheck="false" autocapitalize="off" autocomplete="off"
              autocorrect="off" wrap="off" part="input"></textarea>
          </div>
        </div>
        <footer class="status" aria-live="polite"></footer>
      </section>
    `;

export class EditorView {
  #root;
  #core;
  #textarea;
  #surface;
  #renderer;
  #rendererId = null;
  #renderModel = null;
  #resizeObserver = null;
  #gutter;
  #status;
  #language;
  #actions;
  #unsubscribe = null;
  #syncing = false;
  #lineCount = 0;
  #activeLine = 0;
  #onRender;

  constructor({ root, core, renderer = 'dom', onRender = () => {} } = {}) {
    if (!root || !core?.document || !core?.selections) {
      throw new TypeError('EditorView requires a ShadowRoot and an EditorCore');
    }
    if (typeof onRender !== 'function') {
      throw new TypeError('onRender must be a function');
    }

    this.#root = root;
    this.#core = core;
    this.#onRender = onRender;
    root.innerHTML = `<style>${STYLE}</style>${MARKUP}`;

    this.#textarea = root.querySelector('textarea');
    this.#surface = root.querySelector('.surface');
    this.#gutter = root.querySelector('.gutter');
    this.#status = root.querySelector('.status');
    this.#language = root.querySelector('.language');
    this.#actions = root.querySelector('.actions');
    this.setRenderer(renderer);
    if (typeof ResizeObserver === 'function') {
      this.#resizeObserver = new ResizeObserver(() => this.#renderer?.resize());
      this.#resizeObserver.observe(root.querySelector('.surface'));
    }
    this.#textarea.addEventListener('scroll', () => this.syncScroll());

    this.connect();
  }

  get core() { return this.#core; }
  get textarea() { return this.#textarea; }
  get actions() { return this.#actions; }
  get rendererId() { return this.#rendererId; }

  setRenderer(id = 'dom') {
    const key = String(id || 'dom').trim().toLowerCase();
    const RendererClass = rendererRegistry.get(key);
    if (!RendererClass) throw new Error(`Unknown renderer: ${key}`);
    if (this.#rendererId === key && this.#renderer) return this;
    this.#renderer?.dispose();
    this.#renderer = new RendererClass({ host: this.#root.querySelector('.surface') }).mount();
    this.#rendererId = key;
    if (this.#renderModel) this.#renderer.render(this.#renderModel);
    this.syncScroll();
    debug.log('EditorView', 'renderer:changed', { renderer: key });
    return this;
  }

  connect() {
    debug.log('EditorView', 'connect');
    if (!this.#unsubscribe) {
      this.#unsubscribe = this.#core.on('change', () => this.#handleCoreChange());
    }
    return this;
  }

  syncFromTextarea() {
    if (this.#syncing) return false;
    debug.log('EditorView', 'sync-from-textarea', { length: this.#textarea.value.length });
    const value = this.#textarea.value;
    const document = this.#core.document;
    const previous = document.getText();

    if (previous !== value) {
      let start = 0;
      const limit = Math.min(previous.length, value.length);
      while (start < limit &&
          previous.charCodeAt(start) === value.charCodeAt(start)) start++;

      let previousEnd = previous.length;
      let nextEnd = value.length;
      while (previousEnd > start && nextEnd > start &&
          previous.charCodeAt(previousEnd - 1) === value.charCodeAt(nextEnd - 1)) {
        previousEnd--;
        nextEnd--;
      }

      this.#syncing = true;
      try {
        document.replace([start, previousEnd], value.slice(start, nextEnd));
      } finally {
        this.#syncing = false;
      }
    }
    this.syncSelectionFromTextarea();
    return true;
  }

  syncSelectionFromTextarea() {
    const document = this.#core.document;
    debug.log('IME Trace', 'core:syncSelectionFromTextarea', { start: this.#textarea.selectionStart, end: this.#textarea.selectionEnd, valueLength: this.#textarea.value.length });
    const start = this.#textarea.selectionStart;
    const end = this.#textarea.selectionEnd;
    const backward = this.#textarea.selectionDirection === 'backward';
    const anchor = document.getPositionAt(backward ? end : start);
    const active = document.getPositionAt(backward ? start : end);

    // This selection already came from the textarea. Prevent the Core change
    // event from echoing it back through setSelectionRange(), which interrupts IME.
    this.#syncing = true;
    try {
      this.#core.selections.setPrimary(new Selection(anchor, active), 'view');
    } finally {
      this.#syncing = false;
    }
  }

  syncToTextarea() {
    const value = this.#core.document.getText();
    const selection = this.#core.selections.primary;
    debug.log('IME Trace', 'core:syncToTextarea', { beforeStart: this.#textarea.selectionStart, beforeEnd: this.#textarea.selectionEnd, coreAnchor: selection.anchor, coreActive: selection.active, valueChanged: this.#textarea.value !== value });
    if (this.#textarea.value !== value) this.#textarea.value = value;
    const start = this.#core.document.getOffsetAt(selection.anchor);
    const end = this.#core.document.getOffsetAt(selection.active);
    this.#textarea.setSelectionRange(
      start, end, selection.isReversed ? 'backward' : 'forward'
    );
    return this;
  }

  setLanguage(value) { this.#language.textContent = String(value ?? ''); }
  setPlaceholder(value) { this.#textarea.placeholder = String(value ?? ''); }
  setComposing(value) {
    this.#surface.classList.toggle('composing', Boolean(value));
    return this;
  }
  setTabSize(value) { this.#textarea.style.setProperty('tab-size', String(value)); }

  setReadOnly(readOnly, disabled) {
    this.#textarea.readOnly = Boolean(readOnly);
    this.#textarea.disabled = Boolean(disabled);
  }

  setStatusText(value) { this.#status.textContent = String(value ?? ''); }

  render({ source = this.#textarea.value, language = '', tokens = null, styles = {} } = {}) {
    debug.log('EditorView', 'render', { length: source.length, language, tokenCount: tokens?.length ?? null });
    this.setLanguage(language);
    this.renderHighlight(source, tokens, styles);
    this.renderGutter(source);
    this.renderStatus(source);
    return this;
  }

  renderHighlight(source, tokens, styles = {}) {
    this.#renderModel = {
      source,
      tokens,
      styles,
      plain: !Array.isArray(tokens)
    };
    this.#renderer.render(this.#renderModel);
    this.syncScroll();
    return this;
  }

  renderGutter(source = this.#textarea.value) {
    const document = this.#core.document;
    const lineCount = document.lineCount;
    const selectionStart = Math.min(this.#textarea.selectionStart, document.length);
    const activeLine = document.getPositionAt(selectionStart).line + 1;

    if (lineCount > this.#lineCount) {
      const fragment = this.#gutter.ownerDocument.createDocumentFragment();
      for (let line = this.#lineCount + 1; line <= lineCount; line++) {
        const element = this.#gutter.ownerDocument.createElement('div');
        element.className = 'gutter-line';
        element.textContent = line;
        fragment.append(element);
      }
      this.#gutter.append(fragment);
    } else if (lineCount < this.#lineCount) {
      for (let i = this.#lineCount; i > lineCount; i--) {
        this.#gutter.lastElementChild?.remove();
      }
    }
    this.#lineCount = lineCount;

    if (activeLine !== this.#activeLine) {
      this.#gutter.children[this.#activeLine - 1]?.classList.remove('active');
      this.#gutter.children[activeLine - 1]?.classList.add('active');
      this.#activeLine = activeLine;
    }
    return this;
  }

  renderStatus(source = this.#textarea.value) {
    this.#status.textContent = `${source.length} characters · ${this.#lineCount} lines`;
    return this;
  }

  syncScroll() {
    this.#renderer.setViewport({
      scrollTop: this.#textarea.scrollTop,
      scrollLeft: this.#textarea.scrollLeft
    });
    this.#gutter.scrollTop = this.#textarea.scrollTop;
  }

  dispose() {
    debug.log('EditorView', 'dispose');
    this.#unsubscribe?.();
    this.#unsubscribe = null;
    this.#resizeObserver?.disconnect();
    this.#resizeObserver = null;
  }

  #handleCoreChange() {
    if (this.#syncing) return;
    debug.log('EditorView', 'core-change');
    this.syncToTextarea();
    this.#onRender();
  }
}

export default EditorView;
