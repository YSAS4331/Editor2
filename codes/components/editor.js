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
 * Language aliases, token styles, and parsers are registered independently.
 * The editor resolves language services without embedding language grammar.
 */

import { EditorCore } from '../core/index.js';
import { EditorView } from './editor-view.js';
import { lexerRegistry } from '../lexers/registry.js';
import { parserRegistry } from '../parsers/registry.js';
import { ScopeAnalyzer } from '../analyzers/index.js';
import { debug } from '../debug.js';

class Editor extends HTMLElement {
  static lexers = lexerRegistry.languages;
  static lexerModule = '../lexers/index.js';
  static lexerLoadPromise = null;
  static parsers = parserRegistry.languages;
  static parserModule = '../parsers/index.js';
  static parserLoadPromise = null;

  static registerLexer(Lexer) {
    debug.log('LexerRegistry', 'register', { name: Lexer?.name, langMap: Lexer?.langMap });
    return lexerRegistry.register(Lexer);
  }

  static registerParser(Parser) {
    debug.log('ParserRegistry', 'register', { name: Parser?.name, langMap: Parser?.langMap });
    return parserRegistry.register(Parser);
  }

  static async loadParsers() {
    if (!Editor.parserLoadPromise) {
      Editor.parserLoadPromise = import(Editor.parserModule).then(module => {
        const exported = module.default ?? Object.values(module);
        const parsers = Array.isArray(exported) ? exported : [exported];
        for (const Parser of parsers) {
          if (typeof Parser === 'function' &&
              ((Array.isArray(Parser.langMap) && Parser.langMap.length) || Array.isArray(Parser.langs))) {
            Editor.registerParser(Parser);
          }
        }
        return Editor.parsers;
      }).catch(error => {
        Editor.parserLoadPromise = null;
        throw error;
      });
    }
    return Editor.parserLoadPromise;
  }

  static async loadLexers() {
    if (!Editor.lexerLoadPromise) {
      Editor.lexerLoadPromise = import(Editor.lexerModule).then(module => {
        const exported = module.default ?? Object.values(module);
        const lexers = Array.isArray(exported) ? exported : [exported];
        for (const Lexer of lexers) {
          if (typeof Lexer === 'function' && ((Array.isArray(Lexer.langMap) && Lexer.langMap.length) || Array.isArray(Lexer.langs))) Editor.registerLexer(Lexer);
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
    return ['lang', 'value', 'placeholder', 'tab', 'readonly', 'disabled', 'renderer'];
  }

  #root;
  #core;
  #view;
  #textarea;
  #lang = 'plain';
  #placeholder = '';
  #tab = '  ';
  #lexer = null;
  #parser = null;
  #timer = 0;
  #loadId = 0;
  #connected = false;
  #composing = false;
  #maxHighlightLength = 100000;
  constructor() {
    super();
    this.#root = this.attachShadow({ mode: 'open' });

    this.#core = new EditorCore();
    this.#core.commands.register('history.undo', () => this.#core.history.undo());
    this.#core.commands.register('history.redo', () => this.#core.history.redo());
    this.#core.keybindings.register('ctrl+z', 'history.undo', { source: 'core' });
    this.#core.keybindings.register('ctrl+y', 'history.redo', { source: 'core' });
    this.#core.keybindings.register('ctrl+shift+z', 'history.redo', { source: 'core' });
    this.#core.keybindings.register('meta+z', 'history.undo', { source: 'core' });
    this.#core.keybindings.register('meta+shift+z', 'history.redo', { source: 'core' });

    this.#view = new EditorView({
      root: this.#root,
      core: this.#core,
      onRender: () => this.#render()
    });
    this.#textarea = this.#view.textarea;
    this.#bindEvents();
  }

  connectedCallback() {
    debug.log('Editor', 'connected', { lang: this.#lang });
    this.#connected = true;
    this.#view.connect();
    this.#syncAttributes();
    this.#loadLexer();
    this.#view.syncFromTextarea();
    this.#core.history.clear();
    this.#render();
  }

  disconnectedCallback() {
    debug.log('Editor', 'disconnected');
    this.#connected = false;
    this.#view.dispose();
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
    } else if (name === 'renderer') {
      this.#view.setRenderer(newValue || 'dom');
      this.#render();
    } else if (name === 'placeholder') {
      this.#placeholder = newValue || '';
      this.#view.setPlaceholder(this.#placeholder);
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
  get renderer() { return this.#view.rendererId; }
  set renderer(value) { this.setAttribute('renderer', String(value || 'dom')); }
  get parser() { return this.#parser; }

  async parse() {
    debug.log('Editor', 'parse:start', { language: this.#lang, length: this.value.length });
    await Editor.loadParsers();
    const Parser = Editor.parsers.get(this.#lang);
    if (!Parser) return null;
    const source = this.value;
    const tokens = this.#lexer ? this.#lexer.tokenize(source) : [];
    if (this.#lexer?.validateTokens) this.#lexer.validateTokens(source, tokens);
    const result = Parser.parse(tokens, source, { language: this.#lang, editor: this });
    debug.log('Editor', 'parse:complete', { language: this.#lang, diagnostics: result?.diagnostics?.length ?? 0, ast: result?.ast?.type });
    return result;
  }

  async analyze() {
    const parsed = await this.parse();
    if (!parsed?.ast) return null;
    const analysis = ScopeAnalyzer.analyze(parsed.ast, this.value);
    return Object.freeze({
      ...parsed,
      symbols: analysis.symbols,
      scopes: analysis.scopes,
      diagnostics: Object.freeze([...(parsed.diagnostics ?? []), ...analysis.diagnostics]),
      analysis
    });
  }

  async getSymbols() {
    const result = await this.analyze();
    return result?.symbols ?? [];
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
  select() {
    this.#textarea.select();
    this.#view.syncSelectionFromTextarea();
  }

  setSelectionRange(start, end, direction) {
    this.#textarea.setSelectionRange(start, end, direction);
    this.#view.syncSelectionFromTextarea();
  }

  insertText(text) {
    const input = String(text ?? '');
    const start = this.#textarea.selectionStart;
    const end = this.#textarea.selectionEnd;
    this.#textarea.setRangeText(input, start, end, 'end');
    this.#view.syncFromTextarea();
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
    this.#view.setPlaceholder(this.#placeholder);
    this.#view.setRenderer(this.getAttribute('renderer') || 'dom');
    this.#syncReadOnly();
    this.#view.setLanguage(this.#lang);
  }

  #syncReadOnly() {
    this.#view.setReadOnly(this.hasAttribute('readonly'), this.hasAttribute('disabled'));
  }

  #normalizeLang(value) {
    return String(value || 'plain').trim().toLowerCase() || 'plain';
  }

  #setTab(value) {
    const size = Math.max(1, Math.min(8, Number.parseInt(value, 10) || 2));
    this.#tab = ' '.repeat(size);
    this.#view?.setTabSize(size);
  }

  async #loadLexer() {
    const lang = this.#lang;
    const requestId = ++this.#loadId;
    this.#lexer = null;
    this.#parser = null;

    try {
      await Promise.all([Editor.loadLexers(), Editor.loadParsers()]);
      const Lexer = Editor.lexers.get(lang);
      const Parser = Editor.parsers.get(lang);
      if (lang !== 'plain' && !Lexer) {
        throw new Error(`No Lexer registered for "${lang}"`);
      }
      if (Lexer && typeof Lexer.tokenize !== 'function') {
        throw new TypeError(`Lexer "${lang}" must implement static tokenize()`);
      }
      if (requestId !== this.#loadId || !this.#connected) return;
      this.#lexer = Lexer;
      this.#parser = Parser;
      debug.log('Editor', 'language:loaded', { language: lang, lexer: Lexer?.name ?? null, parser: Parser?.name ?? null });
      this.#view.setStatusText('');
    } catch (error) {
      if (requestId !== this.#loadId || !this.#connected) return;
      debug.error('Editor', 'language:load-failed (' + lang + ')', error);
      this.#view.setStatusText(`Language support unavailable: ${lang}`);
    }
    this.#render();
  }

  #getTokens(source) {
    const Lexer = this.#lexer;
    if (!Lexer || source.length > this.#maxHighlightLength) return null;

    try {
      const tokens = Lexer.tokenize(source, {
        tokenizeStyle: Editor.lexers.get('css')?.tokenize,
        tokenizeScript: Editor.lexers.get('js')?.tokenize,
        tokenizeMarkup: Editor.lexers.get('html')?.tokenize
      });
      if (typeof Lexer.validateTokens === 'function') Lexer.validateTokens(source, tokens);
      else if (!Array.isArray(tokens)) throw new TypeError('Lexer returned a non-array result');
      return tokens;
    } catch (error) {
      debug.error('Editor', 'highlighting:failed', error);
      return null;
    }
  }

  #renderHighlight() {
    const source = this.#textarea.value;
    this.#view.renderHighlight(source, this.#getTokens(source), this.#lexer?.styles ?? {});
  }

  #renderGutter() {
    this.#view.renderGutter(this.#textarea.value);
  }

  #renderStatus() {
    this.#view.renderStatus(this.#textarea.value);
  }

  #render() {
    const source = this.#core.document.getText();
    debug.log('Editor', 'render', { length: source.length, language: this.#lang });
    this.#view.render({
      source,
      language: this.#lang,
      tokens: this.#getTokens(source),
      styles: this.#lexer?.styles ?? {}
    });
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
    }, 60);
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
    this.#textarea.addEventListener('input', event => {
      debug.log('Editor', 'input', { inputType: event.inputType, length: this.#textarea.value.length });
      this.#view.syncFromTextarea();
      this.#renderGutter();
      this.#scheduleHighlight();
    });

    this.#textarea.addEventListener('change', () => this.#render());
    this.#textarea.addEventListener('click', () => {
      this.#view.syncSelectionFromTextarea();
      this.#renderGutter();
    });
    this.#textarea.addEventListener('keyup', () => {
      this.#view.syncSelectionFromTextarea();
      this.#renderGutter();
    });
    this.#textarea.addEventListener('select', () => {
      this.#view.syncSelectionFromTextarea();
      this.#renderGutter();
    });

    this.#textarea.addEventListener('compositionstart', () => {
      this.#composing = true;
      this.#view.setComposing(true);
      debug.log('Editor', 'composition:start');
    });
    this.#textarea.addEventListener('compositionend', () => {
      this.#composing = false;
      this.#view.syncFromTextarea();
      this.#view.setComposing(false);
      debug.log('Editor', 'composition:end', { length: this.#textarea.value.length });
      this.#scheduleHighlight();
    });

    this.#textarea.addEventListener('keydown', event => {
      debug.log('Editor', 'keydown', { key: event.key, ctrlKey: event.ctrlKey, metaKey: event.metaKey, shiftKey: event.shiftKey });
      this.#handleKeydown(event);
    });

    this.#view.actions.addEventListener('click', async event => {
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
          this.#view.setStatusText('Copied to clipboard');
        } catch {
          this.#textarea.select();
          this.#view.setStatusText('Select the text and copy it');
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
      this.#view.syncFromTextarea();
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
    this.#view.syncFromTextarea();
    this.#render();
    this.#emitInput('insertLineBreak');
  }
}

if (!customElements.get('com-editor')) {
  customElements.define('com-editor', Editor);
}

export { Editor };
export default Editor;
