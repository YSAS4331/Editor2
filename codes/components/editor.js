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
 * Lexer modules currently reuse the mature tokenizer collection from Editor.
 * They can be moved into this repository without changing the component API.
 */

const EDITOR_LEXER_BASE =
  'https://ysas4331.github.io/Editor/lexers/';

class Editor extends HTMLElement {
  static tokenizers = new Map();
  static lexerBase = EDITOR_LEXER_BASE;

  static langMap = new Map([
    ['javascript', 'js'], ['js', 'js'], ['node', 'js'], ['nodejs', 'js'],
    ['jsx', 'js'], ['tsx', 'js'],
    ['json', 'json'], ['jsonc', 'json'],
    ['html', 'html'], ['htm', 'html'], ['xml', 'html'],
    ['css', 'css'], ['scss', 'css'], ['less', 'css'],
    ['markdown', 'markdown'], ['md', 'markdown'],
    ['python', 'python'], ['py', 'python'],
    ['lua', 'lua'], ['luau', 'lua'],
    ['mc', 'mccommand'], ['minecraft', 'mccommand'],
    ['minecraftcommand', 'mccommand'], ['minecraftcommands', 'mccommand'],
    ['mccommand', 'mccommand'],
    ['text', 'plain'], ['plaintext', 'plain'], ['plain', 'plain']
  ]);

  static get observedAttributes() {
    return ['lang', 'value', 'placeholder', 'tab', 'readonly', 'disabled'];
  }

  #root;
  #textarea;
  #highlight;
  #gutter;
  #status;
  #lang = 'plain';
  #placeholder = '';
  #tab = '  ';
  #tokenize = value => [{ type: 'plain', value }];
  #timer = 0;
  #loadId = 0;
  #connected = false;
  #composing = false;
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
    .html-doctype, .html-comment, .css-comment, .js-comment,
    .json-comment, .python-comment, .lua-comment, .lua-comment-long,
    .mccommand-comment { color: var(--one-comment); font-style: italic; }
    .html-tagopen, .html-tagclose, .html-selfclose { color: var(--one-error-fg); }
    .html-tagname { color: var(--one-number); }
    .html-attrname, .css-identifier, .css-class, .css-hash,
    .css-property, .js-identifier, .json-identifier,
    .python-identifier, .lua-identifier, .lua-function,
    .mccommand-selector, .mccommand-selector-value,
    .mccommand-selector-identifier, .mccommand-argument,
    .mccommand-identifier, .mccommand-nbt { color: var(--one-ident); }
    .html-equals, .css-punctuator, .css-combinator, .js-punctuator,
    .json-punctuator, .python-punctuator, .lua-punctuator,
    .lua-operator, .mccommand-operator, .mccommand-punctuator,
    .mccommand-selector-operator { color: var(--one-punc); }
    .html-attrvalue, .html-scriptcontent, .html-stylecontent,
    .css-string, .css-value, .js-string, .json-string,
    .python-string, .lua-string, .lua-longstring,
    .mccommand-string, .mccommand-selector-string { color: var(--one-string); }
    .css-atrule, .css-keyword, .css-pseudo, .css-nesting,
    .js-keyword, .json-keyword, .python-keyword,
    .lua-keyword, .lua-boolean, .lua-nil,
    .mccommand-command, .mccommand-subcommand, .mccommand-keyword,
    .mccommand-selector-key { color: var(--one-keyword); }
    .css-number, .js-number, .json-number, .python-number,
    .lua-number, .lua-hex, .mccommand-coordinate,
    .mccommand-number, .mccommand-selector-number { color: var(--one-number); }
    .js-regex, .json-regex, .python-regex { color: var(--one-regex); }
    .js-templatestart, .js-templateend, .js-templatechunk,
    .python-fstring_prefix, .python-fstring_start, .python-fstring_end,
    .python-fstring_chunk, .python-template_chunk,
    .lua-templatestart, .lua-templateend, .lua-templatechunk { color: var(--one-template); }
    .js-templateexprstart, .js-templateexprend,
    .python-fstring_expr_start, .python-fstring_expr_end,
    .lua-templateexprstart, .lua-templateexprend { color: var(--one-template-expr); }
    .markdown-text, .markdown-punct, .markdown-whitespace,
    .markdown-newline, .plain-plain, .plain-text { color: var(--one-fg); }
    .markdown-heading, .markdown-link_label { color: var(--one-ident); }
    .markdown-emphasis, .markdown-strong { color: var(--one-number); }
    .markdown-link_url, .markdown-image_url { color: #0184bc; }
    .markdown-image_label { color: var(--one-string); }
    .js-error, .json-error, .python-error, .lua-error, .mccommand-error {
      color: var(--one-error-fg);
      background: var(--one-error-bg);
      border-bottom: 1px dashed var(--one-error-fg);
    }
    .python-indent, .python-dedent { color: #6c6f72; font-style: italic; }
    .python-eof { display: none; }
    .mccommand-whitespace, .mccommand-newline { color: var(--one-fg); }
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

    this.#bindEvents();
  }

  connectedCallback() {
    this.#connected = true;
    this.#syncAttributes();
    this.#loadLexer();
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

  get value() { return this.#textarea.value; }
  set value(value) {
    this.#textarea.value = String(value ?? '');
    this.#render();
  }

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
  select() { this.#textarea.select(); }

  setSelectionRange(start, end, direction) {
    this.#textarea.setSelectionRange(start, end, direction);
  }

  insertText(text) {
    const input = String(text ?? '');
    const start = this.#textarea.selectionStart;
    const end = this.#textarea.selectionEnd;
    this.#textarea.setRangeText(input, start, end, 'end');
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
    const name = String(value || 'plain').trim().toLowerCase();
    return Editor.langMap.get(name) || name || 'plain';
  }

  #setTab(value) {
    const size = Math.max(1, Math.min(8, Number.parseInt(value, 10) || 2));
    this.#tab = ' '.repeat(size);
    this.#textarea?.style.setProperty('tab-size', String(size));
  }

  async #loadLexer() {
    const lang = this.#lang;
    const requestId = ++this.#loadId;

    if (lang === 'plain') {
      this.#tokenize = value => [{ type: 'plain', value }];
      this.#render();
      return;
    }

    if (Editor.tokenizers.has(lang)) {
      this.#tokenize = Editor.tokenizers.get(lang);
      this.#render();
      return;
    }

    try {
      const module = await import(`${Editor.lexerBase}${encodeURIComponent(lang)}.min.js`);
      const tokenize = module.tokenize;
      if (typeof tokenize !== 'function') throw new TypeError('Lexer must export tokenize()');

      Editor.tokenizers.set(lang, tokenize);
      if (requestId !== this.#loadId || !this.#connected) return;
      this.#tokenize = tokenize;
    } catch (error) {
      if (requestId !== this.#loadId || !this.#connected) return;
      console.warn(`[Editor2] Lexer "${lang}" could not be loaded; using plain text.`, error);
      this.#tokenize = value => [{ type: 'plain', value }];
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
    let tokens;

    try {
      tokens = this.#tokenize(source, {
        tokenizeStyle: Editor.tokenizers.get('css'),
        tokenizeScript: Editor.tokenizers.get('js'),
        tokenizeMarkup: Editor.tokenizers.get('html')
      });
      if (!Array.isArray(tokens)) throw new TypeError('Lexer returned a non-array result');
    } catch (error) {
      console.error('[Editor2] Highlighting failed:', error);
      tokens = [{ type: 'plain', value: source }];
    }

    this.#highlight.innerHTML = tokens.map(token => {
      const value = this.#escapeHTML(token.value ?? '');
      const type = String(token.type || 'plain').replace(/[^a-zA-Z0-9_-]/g, '');
      const lang = String(token.lang || this.#lang).replace(/[^a-zA-Z0-9_-]/g, '');
      return `<span class="${lang}-${type}">${value}</span>`;
    }).join('') + (source.endsWith('\n') ? ' ' : '');

    this.#highlight.scrollTop = this.#textarea.scrollTop;
    this.#highlight.scrollLeft = this.#textarea.scrollLeft;
  }

  #renderGutter() {
    const lineCount = this.#textarea.value.split('\n').length;
    const activeLine = this.#textarea.value.slice(0, this.#textarea.selectionStart)
      .split('\n').length;

    this.#gutter.innerHTML = Array.from({ length: lineCount }, (_, index) =>
      `<div class="gutter-line${index + 1 === activeLine ? ' active' : ''}">${index + 1}</div>`
    ).join('');
  }

  #render() {
    this.#renderHighlight();
    this.#renderGutter();
    this.#root.querySelector('.language').textContent = this.#lang;
    this.#status.textContent = `${this.#textarea.value.length} characters · ${this.#textarea.value.split('\n').length} lines`;
  }

  #scheduleHighlight() {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.#render(), 80);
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

  #bindEvents() {
    this.#textarea.addEventListener('input', () => {
      this.#renderGutter();
      this.#scheduleHighlight();
    });

    this.#textarea.addEventListener('change', () => this.#render());
    this.#textarea.addEventListener('click', () => this.#renderGutter());
    this.#textarea.addEventListener('keyup', () => this.#renderGutter());
    this.#textarea.addEventListener('select', () => this.#renderGutter());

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
    this.#render();
    this.#emitInput('insertLineBreak');
  }
}

if (!customElements.get('com-editor')) {
  customElements.define('com-editor', Editor);
}

export { Editor };
export default Editor;
