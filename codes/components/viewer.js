/**
 * Viewer — read-only source viewer.
 * Custom element: <com-viewer>
 *
 * Shares EditorCore and EditorView with Editor, but exposes no editing API.
 * The underlying Document can still be shared with other Core consumers.
 */
import { EditorCore } from '../core/index.js';
import { EditorView } from './editor-view.js';
import Editor from './editor.js';

class Viewer extends HTMLElement {
  static get observedAttributes() {
    return ['lang', 'value', 'placeholder', 'tab'];
  }

  #root;
  #core;
  #view;
  #lang = 'plain';
  #lexer = null;
  #loadId = 0;
  #connected = false;
  #maxHighlightLength = 20000;

  constructor() {
    super();
    this.#root = this.attachShadow({ mode: 'open' });
    this.#core = new EditorCore();
    this.#view = new EditorView({
      root: this.#root,
      core: this.#core,
      onRender: () => this.#render()
    });

    this.#view.setReadOnly(true, false);
    this.#view.textarea.setAttribute('aria-readonly', 'true');
    this.#view.actions.querySelector('[data-action="clear"]')?.remove();
    this.#view.actions.addEventListener('click', event => this.#handleAction(event));
  }

  connectedCallback() {
    this.#connected = true;
    this.#view.connect();
    this.#lang = this.#normalizeLang(this.getAttribute('lang') || 'plain');
    this.#view.setLanguage(this.#lang);
    this.#view.setPlaceholder(this.getAttribute('placeholder') || '');
    this.#setTab(this.getAttribute('tab') || '2');

    if (this.hasAttribute('value') && !this.value) {
      this.value = this.getAttribute('value') || '';
    }
    this.#loadLexer();
    this.#render();
  }

  disconnectedCallback() {
    this.#connected = false;
    this.#view.dispose();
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
      this.#view.setPlaceholder(newValue || '');
    } else if (name === 'tab') {
      this.#setTab(newValue);
    }
  }

  get value() {
    return this.#core.document.getText();
  }

  set value(value) {
    const next = String(value ?? '');
    const document = this.#core.document;
    if (document.getText() !== next) {
      document.replace([0, document.length], next);
    }
    this.#render();
  }

  get lang() { return this.#lang; }
  set lang(value) {
    const next = this.#normalizeLang(value);
    this.setAttribute('lang', next);
    if (next === this.#lang) this.#loadLexer();
  }

  get core() { return this.#core; }
  get document() { return this.#core.document; }
  get textarea() { return this.#view.textarea; }

  refresh() {
    this.#render();
    return this;
  }

  #normalizeLang(value) {
    return String(value || 'plain').trim().toLowerCase() || 'plain';
  }

  #setTab(value) {
    const size = Math.max(1, Math.min(8, Number.parseInt(value, 10) || 2));
    this.#view.setTabSize(size);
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
      try {
        await Editor.loadLexers();
      } catch {
        // A host may register Lexers directly without providing a loader module.
      }
      const Lexer = Editor.lexers.get(lang);
      if (!Lexer) throw new Error(`No Lexer registered for "${lang}"`);
      if (typeof Lexer.tokenize !== 'function') {
        throw new TypeError(`Lexer "${lang}" must implement static tokenize()`);
      }
      if (requestId !== this.#loadId || !this.#connected) return;
      this.#lexer = Lexer;
      this.#view.setStatusText('');
    } catch (error) {
      if (requestId !== this.#loadId || !this.#connected) return;
      console.warn(`[Editor2] Viewer Lexer "${lang}" could not be loaded; using plain text.`, error);
      this.#view.setStatusText(`Lexer unavailable: ${lang}`);
    }
    this.#render();
  }

  #getTokens(source) {
    if (!this.#lexer || source.length > this.#maxHighlightLength) return null;
    try {
      const tokens = this.#lexer.tokenize(source, {
        tokenizeStyle: Editor.lexers.get('css')?.tokenize,
        tokenizeScript: Editor.lexers.get('js')?.tokenize,
        tokenizeMarkup: Editor.lexers.get('html')?.tokenize
      });
      if (typeof this.#lexer.validateTokens === 'function') this.#lexer.validateTokens(source, tokens);
      else if (!Array.isArray(tokens)) throw new TypeError('Lexer returned a non-array result');
      return tokens;
    } catch (error) {
      console.error('[Editor2] Viewer highlighting failed:', error);
      return null;
    }
  }

  #render() {
    const source = this.#core.document.getText();
    this.#view.render({
      source,
      language: this.#lang,
      tokens: this.#getTokens(source),
      styles: this.#lexer?.styles ?? {}
    });
  }

  async #handleAction(event) {
    const button = event.target.closest('button[data-action]');
    if (!button || button.dataset.action !== 'copy') return;

    try {
      await navigator.clipboard.writeText(this.value);
      this.#view.setStatusText('Copied to clipboard');
    } catch {
      this.#view.textarea.select();
      this.#view.setStatusText('Select the text and copy it');
    }
  }
}

if (!customElements.get('com-viewer')) {
  customElements.define('com-viewer', Viewer);
}

export { Viewer };
export default Viewer;
