/**
 * Editor2 — Core code editor component
 * Custom element: <com-editor>
 *
 * Public API:
 *   editor.value / editor.lang / editor.placeholder / editor.tab
 *   editor.focus(), editor.select(), editor.refresh()
 *   editor.insertText(text), editor.setSelectionRange(start, end)
 *   editor.textarea
 *
 * Language aliases and token styles are declared by Lexer modules.
 * The editor resolves a language and renders the returned tokens.
 */

import { EditorCore, Selection } from '../core/index.js';

class Editor extends HTMLElement {
  static lexers = new Map();
  static lexerModule = '../lexers/index.js';
  static lexerLoadPromise = null;

  static registerLexer(Lexer) {
    if (typeof Lexer !== 'function' || !Array.isArray(Lexer.langs)) {
      throw new TypeError('A Lexer must declare static langs');
    }
    for (const lang of Lexer.langs) {
      const name = String(lang).trim().toLowerCase();
      if (name) Editor.lexers.set(name, Lexer);
    }
    return Lexer;
  }

  static async loadLexers() {
    if (!Editor.lexerLoadPromise) {
      Editor.lexerLoadPromise = import(Editor.lexerModule).then(module => {
        const exported = module.default ?? Object.values(module);
        const lexers = Array.isArray(exported) ? exported : [exported];
        for (const Lexer of lexers) {
          if (typeof Lexer === 'function' && Array.isArray(Lexer.langs)) Editor.registerLexer(Lexer);
        }
        return Editor.lexers;
      }).catch(error => {
        Editor.lexerLoadPromise = null;
        throw error;
      });
    }
    return Editor.lexerLoadPromise;
  }

  static get observedAttributes() {
    return ['lang', 'value', 'placeholder', 'tab', 'readonly', 'disabled'];
  }

  #root;
  #core;
  #coreUnsubscribe = null;
  #syncingCore = false;
  #textarea;
  #highlight;
  #gutter;
  #status;
  #lang = 'plain';
  #placeholder = '';
  #tab = '  ';
  #lexer = null;
  #timer = 0;
  #loadId = 0;
  #connected = false;
  #composing = false;
  #lineCount = 0;
  #activeLine = 0;
  #maxHighlightLength = 20000;
  #style = `
    :host {
      --one-bg: #fafafa;
      --one-fg: #383a42;
      --one-comment: #a0a1a7;
      --one-keyword: #a626a4;
      --one-ident: #4078f2;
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

  constructor() {
    super();
    this.#root = this.attachShadow({ mode: 'open' });
    this.#root.innerHTML = `
      <style>${this.#style}</style>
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
            <pre class="highlight" aria-hidden="true"></pre>
            <textarea spellcheck="false" autocapitalize="off" autocomplete="off"
              autocorrect="off" wrap="off" part="input"></textarea>
          </div>
        </div>
        <footer class="status" aria-live="polite"></footer>
      </section>
    `;

    this.#textarea = this.#root.querySelector('textarea');
    this.#highlight = this.#root.querySelector('.highlight');
    this.#gutter = this.#root.querySelector('.gutter');
    this.#status = this.#root.querySelector('.status');

    this.#core = new EditorCore();
    this.#core.commands.register('history.undo', () => this.#core.history.undo());
    this.#core.commands.register('history.redo', () => this.#core.history.redo());
    this.#core.keybindings.register('ctrl+z', 'history.undo', { source: 'core' });
    this.#core.keybindings.register('ctrl+y', 'history.redo', { source: 'core' });
    this.#core.keybindings.register('ctrl+shift+z', 'history.redo', { source: 'core' });
    this.#core.keybindings.register('meta+z', 'history.undo', { source: 'core' });
    this.#core.keybindings.register('meta+shift+z', 'history.redo', { source: 'core' });
    this.#coreUnsubscribe = this.#core.on('change', () => this.#syncFromCore());
    this.#bindEvents();
  }

  connectedCallback() {
    this.#connected = true;
    this.#syncAttributes();
    this.#loadLexer();
    this.#syncCoreFromTextarea();
    this.#core.history.clear();
    this.#render();
  }

  disconnectedCallback() {
    this.#connected = false;
    clearTimeout(this.#timer);
    this.#loadId++;
  }

  attributeChangedCallback(name, oldValue, newValue) {
    if (oldValue === newValue || !this.#connected) return;

    if (name === 'lang') {
      this.#lang = this.#normalizeLang(newValue || 'plain');
      this.#loadLexer();
    } else if (name === 'value' && newValue !== this.value) {
      this.value = newValue || '';
    } else if (name === 'placeholder') {
      this.#placeholder = newValue || '';
      this.#textarea.placeholder = this.#placeholder;
    } else if (name === 'tab') {
      this.#setTab(newValue);
    } else if (name === 'readonly' || name === 'disabled') {
      this.#syncReadOnly();
    }
  }

  get value() { return this.#core.document.getText(); }
  set value(value) {
    const next = String(value ?? '');
    if (this.#core.document.getText() !== next) {
      this.#core.document.replace([0, this.#core.document.length], next);
    }
    this.#textarea.value = next;
    this.#render();
  }

  get core() { return this.#core; }

  get lang() { return this.#lang; }
  set lang(value) {
    const lang = this.#normalizeLang(value || 'plain');
    this.setAttribute('lang', lang);
    if (lang === this.#lang) this.#loadLexer();
  }

  get placeholder() { return this.#placeholder; }
  set placeholder(value) {
    this.setAttribute('placeholder', String(value ?? ''));
  }

  get tab() { return this.#tab; }
  set tab(value) { this.#setTab(value); }

  get textarea() { return this.#textarea; }

  get selectionStart() { return this.#textarea.selectionStart; }
  get selectionEnd() { return this.#textarea.selectionEnd; }

  focus(options) { this.#textarea.focus(options); }
  select() {
    this.#textarea.select();
    this.#syncSelectionToCore();
  }

  setSelectionRange(start, end, direction) {
    this.#textarea.setSelectionRange(start, end, direction);
    this.#syncSelectionToCore();
  }

  insertText(text) {
    const input = String(text ?? '');
    const start = this.#textarea.selectionStart;
    const end = this.#textarea.selectionEnd;
    this.#textarea.setRangeText(input, start, end, 'end');
    this.#syncCoreFromTextarea();
    this.#render();
    this.#emitInput('insertText');
  }

  refresh() {
    this.#render();
    return this;
  }

  #syncAttributes() {
    this.#lang = this.#normalizeLang(this.getAttribute('lang') || 'plain');
    this.#placeholder = this.getAttribute('placeholder') || '';
    this.#setTab(this.getAttribute('tab') || '2');
    if (this.hasAttribute('value') && !this.#textarea.value) {
      this.#textarea.value = this.getAttribute('value') || '';
    }
    this.#textarea.placeholder = this.#placeholder;
    this.#syncReadOnly();
    this.#root.querySelector('.language').textContent = this.#lang;
  }

  #syncReadOnly() {
    this.#textarea.readOnly = this.hasAttribute('readonly');
    this.#textarea.disabled = this.hasAttribute('disabled');
  }

  #normalizeLang(value) {
    return String(value || 'plain').trim().toLowerCase() || 'plain';
  }

  #setTab(value) {
    const size = Math.max(1, Math.min(8, Number.parseInt(value, 10) || 2));
    this.#tab = ' '.repeat(size);
    this.#textarea?.style.setProperty('tab-size', String(size));
  }

  async #loadLexer() {
    const lang = this.#lang;
    const requestId = ++this.#loadId;
    this.#lexer = null;

    if (lang === 'plain') {
      this.#render();
      return;
    }

    try {
      await Editor.loadLexers();
      const Lexer = Editor.lexers.get(lang);
      if (!Lexer) throw new Error(`No Lexer registered for "${lang}"`);
      if (typeof Lexer.tokenize !== 'function') {
        throw new TypeError(`Lexer "${lang}" must implement static tokenize()`);
      }
      if (requestId !== this.#loadId || !this.#connected) return;
      this.#lexer = Lexer;
      this.#status.textContent = '';
    } catch (error) {
      if (requestId !== this.#loadId || !this.#connected) return;
      console.warn(`[Editor2] Lexer "${lang}" could not be loaded; using plain text.`, error);
      this.#status.textContent = `Lexer unavailable: ${lang}`;
    }
    this.#render();
  }

  #escapeHTML(value) {
    return String(value).replace(/[&<>"]/g, char => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'
    })[char]);
  }

  #renderHighlight() {
    const source = this.#textarea.value;
    const Lexer = this.#lexer;
    const surface = this.#root.querySelector('.surface');

    // Full-document tokenization and DOM generation become expensive on large files.
    // Keep editing responsive by falling back to native textarea rendering.
    if (!Lexer || source.length > this.#maxHighlightLength) {
      surface.classList.add('plain');
      return;
    }

    surface.classList.remove('plain');

    let tokens;
    try {
      tokens = Lexer.tokenize(source, {
        tokenizeStyle: Editor.lexers.get('css')?.tokenize,
        tokenizeScript: Editor.lexers.get('js')?.tokenize,
        tokenizeMarkup: Editor.lexers.get('html')?.tokenize
      });
      if (!Array.isArray(tokens)) throw new TypeError('Lexer returned a non-array result');
    } catch (error) {
      console.error('[Editor2] Highlighting failed:', error);
      surface.classList.add('plain');
      return;
    }

    const styles = Lexer.styles ?? {};
    const fragment = document.createDocumentFragment();

    for (const token of tokens) {
      const span = document.createElement('span');
      const type = String(token.type || 'plain').replace(/[^a-zA-Z0-9_-]/g, '');
      const styleValue = styles[type];
      span.className = `token-${type}`;
      span.textContent = String(token.value ?? '');

      if (typeof styleValue === 'string' && styleValue.trim()) {
        const value = styleValue.trim();
        span.style.color = value.startsWith('--') ? `var(${value})` : value;
      }
      fragment.append(span);
    }

    this.#highlight.replaceChildren(fragment);
    if (source.endsWith('\n')) this.#highlight.append(' ');
    this.#syncHighlightScroll();
  }

  #syncHighlightScroll() {
    this.#highlight.scrollTop = this.#textarea.scrollTop;
    this.#highlight.scrollLeft = this.#textarea.scrollLeft;
  }

  #renderGutter() {
    const value = this.#textarea.value;
    const selectionStart = this.#textarea.selectionStart;
    let lineCount = 1;
    let activeLine = 1;

    for (let i = 0; i < value.length; i++) {
      if (value.charCodeAt(i) === 10) {
        lineCount++;
        if (i < selectionStart) activeLine++;
      }
    }

    if (lineCount > this.#lineCount) {
      const fragment = document.createDocumentFragment();
      for (let line = this.#lineCount + 1; line <= lineCount; line++) {
        const element = document.createElement('div');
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
  }

  #renderStatus() {
    this.#status.textContent = `${this.#textarea.value.length} characters · ${this.#lineCount} lines`;
  }

  #render() {
    this.#renderHighlight();
    this.#renderGutter();
    this.#root.querySelector('.language').textContent = this.#lang;
    this.#renderStatus();
  }

  #scheduleHighlight() {
    clearTimeout(this.#timer);
    if (this.#composing) return;
    if (!this.#lexer || this.#textarea.value.length > this.#maxHighlightLength) {
      this.#renderHighlight();
      this.#renderStatus();
      return;
    }
    this.#timer = setTimeout(() => {
      this.#renderHighlight();
      this.#renderStatus();
    }, 200);
  }

  #emitInput(inputType) {
    this.dispatchEvent(new InputEvent('input', {
      bubbles: true,
      composed: true,
      inputType,
      data: null
    }));
    this.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
  }

  #syncCoreFromTextarea() {
    if (this.#syncingCore) return;
    const value = this.#textarea.value;
    const document = this.#core.document;
    const previous = document.getText();
    if (previous !== value) {
      let start = 0;
      const limit = Math.min(previous.length, value.length);
      while (start < limit && previous.charCodeAt(start) === value.charCodeAt(start)) start++;

      let previousEnd = previous.length;
      let nextEnd = value.length;
      while (previousEnd > start && nextEnd > start &&
          previous.charCodeAt(previousEnd - 1) === value.charCodeAt(nextEnd - 1)) {
        previousEnd--;
        nextEnd--;
      }

      this.#syncingCore = true;
      try {
        document.replace([start, previousEnd], value.slice(start, nextEnd));
      } finally {
        this.#syncingCore = false;
      }
    }
    this.#syncSelectionToCore();
  }

  #syncSelectionToCore() {
    const document = this.#core.document;
    const anchor = document.getPositionAt(this.#textarea.selectionStart);
    const active = document.getPositionAt(this.#textarea.selectionEnd);
    this.#core.selections.setPrimary(new Selection(anchor, active), 'view');
  }

  #syncFromCore() {
    const value = this.#core.document.getText();
    if (this.#textarea.value !== value) {
      const selection = this.#core.selections.primary;
      this.#textarea.value = value;
      const start = this.#core.document.getOffsetAt(selection.anchor);
      const end = this.#core.document.getOffsetAt(selection.active);
      this.#textarea.setSelectionRange(start, end, selection.isReversed ? 'backward' : 'forward');
    }
    this.#render();
  }

  #bindEvents() {
    this.#textarea.addEventListener('input', () => {
      this.#syncCoreFromTextarea();
      this.#renderGutter();
      this.#scheduleHighlight();
    });

    this.#textarea.addEventListener('change', () => this.#render());
    this.#textarea.addEventListener('click', () => {
      this.#syncSelectionToCore();
      this.#renderGutter();
    });
    this.#textarea.addEventListener('keyup', () => {
      this.#syncSelectionToCore();
      this.#renderGutter();
    });
    this.#textarea.addEventListener('select', () => {
      this.#syncSelectionToCore();
      this.#renderGutter();
    });

    this.#textarea.addEventListener('scroll', () => {
      this.#highlight.scrollTop = this.#textarea.scrollTop;
      this.#highlight.scrollLeft = this.#textarea.scrollLeft;
      this.#gutter.scrollTop = this.#textarea.scrollTop;
    });

    this.#textarea.addEventListener('compositionstart', () => {
      this.#composing = true;
    });
    this.#textarea.addEventListener('compositionend', () => {
      this.#composing = false;
      this.#scheduleHighlight();
    });

    this.#textarea.addEventListener('keydown', event => this.#handleKeydown(event));

    this.#root.querySelector('.actions').addEventListener('click', async event => {
      const button = event.target.closest('button[data-action]');
      if (!button) return;

      if (button.dataset.action === 'clear') {
        if (this.#textarea.disabled || this.#textarea.readOnly) return;
        this.value = '';
        this.#textarea.focus();
        this.#emitInput('deleteContent');
      }

      if (button.dataset.action === 'copy') {
        try {
          await navigator.clipboard.writeText(this.value);
          this.#status.textContent = 'Copied to clipboard';
        } catch {
          this.#textarea.select();
          this.#status.textContent = 'Select the text and copy it';
        }
      }
    });
  }

  #handleKeydown(event) {
    if (event.isComposing || this.#composing || event.key === 'Process') return;

    if ((event.ctrlKey || event.metaKey) && !event.altKey &&
        !this.#textarea.readOnly && !this.#textarea.disabled) {
      const modifier = event.metaKey ? 'meta' : 'ctrl';
      const key = [modifier, event.shiftKey ? 'shift' : null, event.key.toLowerCase()]
        .filter(Boolean).join('+');
      const dispatched = this.#core.keybindings.dispatch(key, this.#core.commands, {
        editor: this, core: this.#core, readOnly: this.#textarea.readOnly,
        disabled: this.#textarea.disabled
      });
      if (dispatched.handled) {
        event.preventDefault();
        return;
      }
    }

    if (event.key !== 'Tab' && event.key !== 'Enter') return;
    if (this.#textarea.readOnly || this.#textarea.disabled) return;

    const textarea = this.#textarea;
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const value = textarea.value;

    if (event.key === 'Tab') {
      if (event.ctrlKey || event.altKey || event.metaKey) return;
      event.preventDefault();

      const selected = value.slice(start, end);
      if (!selected.includes('\n')) {
        textarea.setRangeText(this.#tab, start, end, 'end');
      } else {
        const lineStart = value.lastIndexOf('\n', start - 1) + 1;
        const endLineBreak = value.indexOf('\n', end);
        const lineEnd = endLineBreak === -1 ? value.length : endLineBreak;
        const block = value.slice(lineStart, lineEnd);
        const indented = block.split('\n').map(line => this.#tab + line).join('\n');
        textarea.setRangeText(indented, lineStart, lineEnd, 'select');
        textarea.selectionStart = start + this.#tab.length;
        textarea.selectionEnd = end + this.#tab.length * block.split('\n').length;
      }
      this.#syncCoreFromTextarea();
      this.#render();
      this.#emitInput('insertText');
      return;
    }

    event.preventDefault();
    const lineStart = value.lastIndexOf('\n', start - 1) + 1;
    const currentLine = value.slice(lineStart, start);
    const indent = currentLine.match(/^[\t ]*/)?.[0] || '';
    const pair = ({ '{': '}', '[': ']', '(': ')' })[value[start - 1]];
    const insert = '\n' + indent;
    textarea.setRangeText(insert, start, end, 'end');
    if (pair && value[end] === pair) {
      textarea.setSelectionRange(start + insert.length, start + insert.length);
    }
    this.#syncCoreFromTextarea();
    this.#render();
    this.#emitInput('insertLineBreak');
  }
}

if (!customElements.get('com-editor')) {
  customElements.define('com-editor', Editor);
}

export { Editor };
export default Editor;
