/**
 * EditorView — DOM presentation and Core adapter for Editor2.
 *
 * Owns the editor surface, visual rendering, and synchronization between
 * the DOM input control and the language-independent EditorCore.
 */
import { TextAreaInput } from '../input/textarea-input.js';
import { debug } from '../debug.js';
import { rendererRegistry } from '../renderers/index.js';

let nextEditorInputId = 0;

const THEMES = Object.freeze({
  "light": {
    "--one-bg": "#fafafa",
    "--one-fg": "#383a42",
    "--one-comment": "#a0a1a7",
    "--one-keyword": "#a626a4",
    "--one-ident": "#4078f2",
    "--one-function": "#4078f2",
    "--one-property": "#986801",
    "--one-class": "#c18401",
    "--one-constant": "#986801",
    "--one-string": "#50a14f",
    "--one-number": "#986801",
    "--one-punc": "#383a42",
    "--one-template": "#50a14f",
    "--one-template-expr": "#986801",
    "--one-regex": "#c18401",
    "--one-error-fg": "#e45649",
    "--one-error-bg": "rgba(228,86,73,.08)",
    "--one-border": "#c0c7d1",
    "--one-panel": "#f3f4f6",
    "--one-panel-border": "#d7dbe1",
    "--one-gutter": "#a0a1a7",
    "--one-gutter-bg": "rgba(127,127,127,.035)",
    "--one-selection": "rgba(75,145,220,.28)",
    "--one-muted": "#858991",
    "--one-placeholder": "#999da5"
  },
  "dark": {
    "--one-bg": "#1e1e1e",
    "--one-fg": "#d4d4d4",
    "--one-comment": "#6a9955",
    "--one-keyword": "#c586c0",
    "--one-ident": "#9cdcfe",
    "--one-function": "#dcdcaa",
    "--one-property": "#9cdcfe",
    "--one-class": "#4ec9b0",
    "--one-constant": "#4fc1ff",
    "--one-string": "#ce9178",
    "--one-number": "#b5cea8",
    "--one-punc": "#d4d4d4",
    "--one-template": "#ce9178",
    "--one-template-expr": "#dcdcaa",
    "--one-regex": "#d16969",
    "--one-error-fg": "#f48771",
    "--one-error-bg": "rgba(244,135,113,.14)",
    "--one-border": "#3c3c3c",
    "--one-panel": "#252526",
    "--one-panel-border": "#3c3c3c",
    "--one-gutter": "#858585",
    "--one-gutter-bg": "rgba(255,255,255,.035)",
    "--one-selection": "rgba(38,79,120,.65)",
    "--one-muted": "#858585",
    "--one-placeholder": "#777777"
  },
  "dracula": {
    "--one-bg": "#282a36",
    "--one-fg": "#f8f8f2",
    "--one-comment": "#6272a4",
    "--one-keyword": "#ff79c6",
    "--one-ident": "#8be9fd",
    "--one-function": "#50fa7b",
    "--one-property": "#8be9fd",
    "--one-class": "#8be9fd",
    "--one-constant": "#bd93f9",
    "--one-string": "#f1fa8c",
    "--one-number": "#bd93f9",
    "--one-punc": "#f8f8f2",
    "--one-template": "#f1fa8c",
    "--one-template-expr": "#50fa7b",
    "--one-regex": "#ffb86c",
    "--one-error-fg": "#ff5555",
    "--one-error-bg": "rgba(255,85,85,.14)",
    "--one-border": "#44475a",
    "--one-panel": "#21222c",
    "--one-panel-border": "#44475a",
    "--one-gutter": "#6272a4",
    "--one-gutter-bg": "rgba(255,255,255,.035)",
    "--one-selection": "rgba(68,71,90,.8)",
    "--one-muted": "#a0a0ad",
    "--one-placeholder": "#858595"
  },
  "nord": {
    "--one-bg": "#2e3440",
    "--one-fg": "#d8dee9",
    "--one-comment": "#616e88",
    "--one-keyword": "#81a1c1",
    "--one-ident": "#88c0d0",
    "--one-function": "#88c0d0",
    "--one-property": "#8fbcbb",
    "--one-class": "#8fbcbb",
    "--one-constant": "#b48ead",
    "--one-string": "#a3be8c",
    "--one-number": "#b48ead",
    "--one-punc": "#d8dee9",
    "--one-template": "#a3be8c",
    "--one-template-expr": "#88c0d0",
    "--one-regex": "#ebcb8b",
    "--one-error-fg": "#bf616a",
    "--one-error-bg": "rgba(191,97,106,.16)",
    "--one-border": "#434c5e",
    "--one-panel": "#3b4252",
    "--one-panel-border": "#434c5e",
    "--one-gutter": "#616e88",
    "--one-gutter-bg": "rgba(255,255,255,.035)",
    "--one-selection": "rgba(76,86,106,.8)",
    "--one-muted": "#7b88a1",
    "--one-placeholder": "#7b88a1"
  }
});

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
      --one-border: #c0c7d1;
      --one-panel: #f3f4f6;
      --one-panel-border: #d7dbe1;
      --one-gutter: #a0a1a7;
      --one-gutter-bg: rgba(127,127,127,.035);
      --one-selection: rgba(75,145,220,.28);
      --one-muted: #858991;
      --one-placeholder: #999da5;
      display: block;
      width: 100%;
      height: 100%;
      min-height: 180px;
      color: var(--one-fg);
      background: var(--one-bg);
      border: 1px solid var(--one-border);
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
      background: var(--one-panel);
      border-bottom: 1px solid var(--one-panel-border);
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
      color: var(--one-gutter);
      background: var(--one-gutter-bg);
      border-right: 1px solid var(--one-panel-border);
      text-align: right;
      user-select: none;
      white-space: pre;
    }
    .gutter-line.active { color: var(--one-fg); }
    .surface {
      --editor-padding-top: 9px;
      --editor-padding-left: 12px;
      --editor-tab-size: 2;
      font: inherit;
      line-height: inherit;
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
    .surface.composing .highlight { visibility: visible; }
    .surface.composing .highlight-cursor { visibility: hidden; }
    .highlight-cursor {
      position: absolute;
      top: 0;
      left: 0;
      width: 1.25px;
      background: var(--one-fg);
      pointer-events: none;
      z-index: 2;
      animation: editor-cursor-blink 1s steps(1, end) infinite;
      will-change: opacity, transform;
    }
    @keyframes editor-cursor-blink {
      0%, 49.9% { opacity: 1; }
      50%, 100% { opacity: 0; }
    }
    @media (prefers-reduced-motion: reduce) {
      .highlight-cursor { animation: none; }
    }
    .surface.composing textarea {
      color: transparent;
      -webkit-text-fill-color: transparent;
      caret-color: transparent;
    }
    .surface.composing textarea::selection {
      color: transparent;
      -webkit-text-fill-color: transparent;
      background: transparent;
    }
    .surface.plain textarea {
      color: var(--one-fg);
      -webkit-text-fill-color: var(--one-fg);
    }
    .surface.plain textarea::selection {
      color: var(--one-fg);
      -webkit-text-fill-color: var(--one-fg);
    }
    .surface.canvas-renderer.plain .highlight-canvas { display: block; }
    .surface.canvas-renderer textarea {
      color: transparent;
      -webkit-text-fill-color: transparent;
      caret-color: transparent;
    }
    .surface.canvas-renderer textarea::selection {
      color: transparent;
      -webkit-text-fill-color: transparent;
      background: transparent;
    }
    .surface.canvas-renderer.composing textarea {
      color: transparent;
      -webkit-text-fill-color: transparent;
      caret-color: transparent;
    }
    .surface.canvas-renderer.composing textarea::selection {
      color: transparent;
      -webkit-text-fill-color: transparent;
      background: transparent;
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
      background: var(--one-selection);
    }
    textarea::placeholder {
      color: var(--one-placeholder);
      -webkit-text-fill-color: var(--one-placeholder);
      opacity: 1;
    }
    .status {
      min-height: 20px;
      padding: 2px 9px;
      color: var(--one-muted);
      background: var(--one-panel);
      border-top: 1px solid var(--one-panel-border);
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
  #input;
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
  #unsubscribeSelection = null;
  #unsubscribeDecorations = null;
  #selectionListenerAttached = false;
  #selectionFrame = 0;
  #handleInputSelectionChange = () => {
    // Listen to the textarea's own selectionchange event. The document-level
    // event describes document selection and can be unrelated to the native
    // text-control caret.
    if (this.#selectionFrame) cancelAnimationFrame(this.#selectionFrame);
    this.#selectionFrame = requestAnimationFrame(() => {
      this.#selectionFrame = 0;
      if (this.#root.activeElement !== this.#textarea || this.#input.isComposing) return;
      this.syncSelectionFromTextarea();
      this.renderGutter();
    });
  };
  #lineCount = 0;
  #activeLine = 0;
  #onRender;

  constructor({ root, core, renderer = 'canvas', onRender = () => {} } = {}) {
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

    this.setTheme('light');
    this.#textarea = root.querySelector('textarea');
    if (!this.#textarea.id) this.#textarea.id = `com-editor-input-${++nextEditorInputId}`;
    if (!this.#textarea.name) this.#textarea.name = this.#textarea.id;
    this.#input = new TextAreaInput({ element: this.#textarea, core: this.#core });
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
    this.#textarea.addEventListener('focus', () => this.#syncRenderSelection());
    this.#textarea.addEventListener('blur', () => this.#syncRenderSelection());

    this.connect();
  }

  get core() { return this.#core; }
  get textarea() { return this.#textarea; }
  get input() { return this.#input; }
  get actions() { return this.#actions; }
  get rendererId() { return this.#rendererId; }

  setTheme(theme = 'light') {
    const name = String(theme || 'light').trim().toLowerCase();
    const palette = THEMES[name];
    if (!palette) throw new Error(`Unknown editor theme: ${name}`);
    const host = this.#root.host;
    for (const [property, value] of Object.entries(palette)) {
      host.style.setProperty(property, value);
    }
    host.dataset.theme = name;
    return this;
  }

  setRenderer(id = 'canvas') {
    const key = String(id || 'canvas').trim().toLowerCase();
    const RendererClass = rendererRegistry.get(key);
    if (!RendererClass) throw new Error(`Unknown renderer: ${key}`);
    if (this.#rendererId === key && this.#renderer) return this;
    this.#renderer?.dispose();
    this.#renderer = new RendererClass({ host: this.#root.querySelector('.surface') }).mount();
    this.#rendererId = key;
    this.#surface.classList.toggle('canvas-renderer', key === 'canvas');
    if (this.#renderModel) this.#renderer.render(this.#renderModel);
    this.syncScroll();
    debug.log('EditorView', 'renderer:changed', { renderer: key });
    return this;
  }

  connect() {
    debug.log('EditorView', 'connect');
    if (!this.#selectionListenerAttached) {
      this.#textarea.addEventListener('selectionchange', this.#handleInputSelectionChange);
      this.#selectionListenerAttached = true;
    }
    if (!this.#unsubscribe) {
      this.#unsubscribe = this.#core.on('change', () => this.#handleCoreChange());
    }
    if (!this.#unsubscribeDecorations) {
      this.#unsubscribeDecorations = this.#core.on('decoration-change', () => {
        if (!this.#renderModel) return;
        this.#renderModel = { ...this.#renderModel, decorations: this.#core.decorations.value.decorations };
        this.#renderer?.render(this.#renderModel);
      });
    }
    if (!this.#unsubscribeSelection) {
      this.#unsubscribeSelection = this.#core.on('selection-change', () => {
        // Document edits map the old selection before the input adapter has
        // applied the browser's post-edit selection. Wait for its final sync.
        if (!this.#input.syncing) {
          this.#syncRenderSelection();
          this.renderGutter();
        }
      });
    }
    return this;
  }

  syncFromTextarea() {
    this.#input.syncFromInput();
    this.#syncRenderSelection();
    return this;
  }

  syncSelectionFromTextarea() {
    this.#input.syncSelectionFromInput();
    this.#syncRenderSelection();
    return this;
  }

  syncToTextarea() {
    this.#input.syncToInput();
    this.#syncRenderSelection();
    return this;
  }

  #syncRenderSelection() {
    if (!this.#renderer || !this.#core?.document) return;
    const selection = this.#core.selections.primary;
    const anchor = this.#core.document.getOffsetAt(selection.anchor);
    const active = this.#core.document.getOffsetAt(selection.active);
    const next = {
      start: Math.min(anchor, active),
      end: Math.max(anchor, active),
      cursor: active,
      focused: this.#root.activeElement === this.#textarea
    };
    this.#renderModel = { ...(this.#renderModel ?? {}), selection: next };
    this.#renderer.setSelection?.(next);
  }

  setLanguage(value) { this.#language.textContent = String(value ?? ''); }
  setPlaceholder(value) { this.#textarea.placeholder = String(value ?? ''); }
  setComposing(value) {
    this.#surface.classList.toggle('composing', Boolean(value));
    return this;
  }
  setTabSize(value) {
    this.#textarea.style.setProperty('tab-size', String(value));
    this.#surface.style.setProperty('--editor-tab-size', String(value));
  }

  setReadOnly(readOnly, disabled) {
    this.#textarea.readOnly = Boolean(readOnly);
    this.#textarea.disabled = Boolean(disabled);
  }

  setStatusText(value) { this.#status.textContent = String(value ?? ''); }

  render({ source = this.#textarea.value, language = '', tokens = null, styles = {}, diagnostics = [], diagnosticDiff = null } = {}) {
    debug.log('EditorView', 'render', { length: source.length, language, tokenCount: tokens?.length ?? null });
    this.setLanguage(language);
    this.renderHighlight(source, tokens, styles, diagnostics, diagnosticDiff);
    this.renderGutter(source);
    this.renderStatus(source);
    return this;
  }

  renderHighlight(source, tokens, styles = {}, diagnostics = [], diagnosticDiff = null) {
    this.#renderModel = {
      source,
      tokens,
      styles,
      diagnostics: Array.isArray(diagnostics) ? diagnostics : [],
      diagnosticDiff,
      decorations: this.#core.decorations.value.decorations,
      plain: !Array.isArray(tokens),
      selection: this.#getRenderSelection()
    };
    this.#renderer.render(this.#renderModel);
    this.syncScroll();
    return this;
  }

  #getRenderSelection() {
    const selection = this.#core.selections.primary;
    const anchor = this.#core.document.getOffsetAt(selection.anchor);
    const active = this.#core.document.getOffsetAt(selection.active);
    return {
      start: Math.min(anchor, active),
      end: Math.max(anchor, active),
      cursor: active,
      focused: this.#root.activeElement === this.#textarea
    };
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
    this.#unsubscribeSelection?.();
    this.#unsubscribeSelection = null;
    this.#unsubscribeDecorations?.();
    this.#unsubscribeDecorations = null;
    if (this.#selectionListenerAttached) {
      this.#textarea.removeEventListener('selectionchange', this.#handleInputSelectionChange);
      this.#selectionListenerAttached = false;
    }
    if (this.#selectionFrame) {
      cancelAnimationFrame(this.#selectionFrame);
      this.#selectionFrame = 0;
    }
    this.#resizeObserver?.disconnect();
    this.#resizeObserver = null;
  }

  #handleCoreChange() {
    if (this.#input.syncing || this.#input.isComposing) return;
    debug.log('EditorView', 'core-change');
    this.syncToTextarea();
    this.#onRender();
  }
}

export default EditorView;
