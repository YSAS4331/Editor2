/**
 * Editor2 — Core code editor component
 * Custom element: <com-editor>
 *
 * Public API:
 *   editor.value / editor.lang / editor.sourceType / editor.placeholder / editor.tab
 *   editor.focus(), editor.select(), editor.refresh()
 *   editor.insertText(text), editor.setSelectionRange(start, end)
 *   editor.textarea
 *
 * Language aliases, token styles, and parsers are registered independently.
 * The editor resolves language services without embedding language grammar.
 */

import { EditorCore, FoldingModel } from '../core/index.js';
import { EditorView } from './editor-view.js';
import { Tooltip } from './tooltip.js';
import { CanvasOverlay } from './canvas-overlay.js';
import { TooltipLexer } from '../lexers/tooltip.js';
import { TooltipParser } from '../parsers/tooltip.js';
import { languageRegistry } from '../languages/registry.js';
import { hasLanguageLoader, loadLanguage } from '../languages/index.js';
import { lexerRegistry } from '../lexers/registry.js';
import { parserRegistry } from '../parsers/registry.js';
import { ScopeAnalyzer } from '../analyzers/index.js';
import { CompletionProvider } from '../completion/completion-provider.js';
import { CompletionContextRegistry } from '../completion/context-registry.js';
import { debug } from '../debug.js';
import { applyAstHighlights } from '../highlighting/ast-highlighter.js';
import { DiagnosticManager } from '../diagnostics/diagnostic-manager.js';
import { Extensions } from '../extensions/index.js';

const parseTooltipContent = source => {
  const text = String(source ?? '');
  const tokens = TooltipLexer.tokenize(text, {});
  return TooltipParser.parse(tokens, text, {}).ast;
};

class Editor extends HTMLElement {
  static formAssociated = true;
  static languages = languageRegistry.languages;
  static lexers = lexerRegistry.languages;
  static parsers = parserRegistry.languages;
  static lexerLoadPromise = null;
  static parserLoadPromise = null;

  static registerLanguage(definition) { return languageRegistry.register(definition); }

  static loadLanguage(language) {
    return loadLanguage(language);
  }

  // Compatibility helpers now load only the requested language.
  static loadLexers(language) {
    return language ? loadLanguage(language).then(() => Editor.lexers) : Editor.lexers;
  }

  static loadParsers(language) {
    return language ? loadLanguage(language).then(() => Editor.parsers) : Editor.parsers;
  }

  static get observedAttributes() {
    return ['lang', 'type', 'value', 'placeholder', 'tab', 'readonly', 'disabled', 'renderer', 'aria-label', 'aria-labelledby'];
  }

  #root;
  #internals;
  #core;
  #view;
  #tooltip;
  #folding = new FoldingModel();
  #input;
  #completionPopup;
  #completionAccessibility;
  #completionItems = [];
  #completionIndex = 0;
  #completionFrom = 0;
  #completionTo = 0;
  #completionRequestId = 0;
  #lang = 'plain';
  #type = '';
  #placeholder = '';
  #tab = '  ';
  #language = null;
  #preparedLanguages = new Map();
  #extensions;
  #completionContexts;
  #lexer = null;
  #parser = null;
  #tokenCache = null;
  #tokenSource = null;
  #tokenLanguage = null;
  #parseCache = null;
  #parseSourceText = null;
  #parseTokens = null;
  #analysisCache = null;
  #analysisParsed = null;
  #analysisSourceText = null;
  #diagnosticManager = new DiagnosticManager();
  #diagnosticSource = null;
  #extensionDiagnostics = new Map();
  #loadId = 0;
  #connected = false;
  #maxHighlightLength = 100000;
  #editorSettings = Object.freeze({});
  #performanceStats = Object.freeze({});
  #renderedHighlight = null;
  #hoverTooltipKey = null;
  #hoverTooltipText = '';
  #hoverTooltipRequest = 0;
  #hoverTooltipTimer = null;
  #callTooltipTimer = null;
  constructor() {
    super();
    this.#root = this.attachShadow({ mode: 'open', delegatesFocus: true });
    this.#internals = this.attachInternals();

    this.#core = new EditorCore();
    this.#extensions = new Extensions(this);
    this.#completionContexts = new CompletionContextRegistry(() => this.#scheduleCompletions());
    this.#core.commands.register('history.undo', () => this.#core.history.undo());
    this.#core.commands.register('history.redo', () => this.#core.history.redo());
    this.#core.commands.register('editor.toggleComment', () => this.#toggleComment());
    this.#core.keybindings.register('ctrl+z', 'history.undo', { source: 'core' });
    this.#core.keybindings.register('ctrl+y', 'history.redo', { source: 'core' });
    this.#core.keybindings.register('ctrl+shift+z', 'history.redo', { source: 'core' });
    this.#core.keybindings.register('ctrl+/', 'editor.toggleComment', { source: 'core' });
    this.#core.keybindings.register('meta+z', 'history.undo', { source: 'core' });
    this.#core.keybindings.register('meta+shift+z', 'history.redo', { source: 'core' });

    this.#view = new EditorView({
      root: this.#root,
      core: this.#core,
      onRender: () => this.#render(),
      getWordRange: offset => this.#getDoubleClickRange(offset),
      getLineRange: offset => this.#getTripleClickRange(offset),
      onFoldToggle: id => this.toggleFold(id, { preserveCursor: true }),
      onHover: (offset, event) => this.#handleHover(offset, event),
      onHoverEnd: () => this.#hideHoverTooltip()
    });
    this.#input = this.#view.input;
    this.#tooltip = new Tooltip(this.#root.querySelector('.surface'), {
      tokenize: (code, language) => {
        const Lexer = lexerRegistry.get(language) ??
          (language === this.#lang ? this.#lexer : null);
        if (!Lexer) return null;
        const definition = languageRegistry.get(language) ?? this.#language;
        try {
          return {
            tokens: Lexer.tokenize(code, {
              type: this.#type,
              ...((definition?.id ?? language) === 'javascript'
                ? { sourceType: this.#type || 'script' } : {}),
              getLanguageServices: id => ({
                lexer: lexerRegistry.get(id),
                parser: parserRegistry.get(id)
              })
            }),
            styles: definition?.styles ?? {}
          };
        } catch (error) {
          debug.warn('Tooltip', 'signature:tokenize:failed', { language, error });
          return null;
        }
      }
    });
    this.#completionPopup = new CanvasOverlay(this.#root.querySelector('.surface'), {
      pointerEvents: true,
      className: 'editor-completion-canvas',
      onSelect: index => this.#selectCompletion(index)
    });
    this.#completionAccessibility = document.createElement('div');
    this.#completionAccessibility.setAttribute('role', 'listbox');
    this.#completionAccessibility.setAttribute('aria-label', 'Code completions');
    this.#completionAccessibility.hidden = true;
    this.#completionAccessibility.style.cssText = 'position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap;border:0;';
    this.#root.querySelector('.surface').append(this.#completionAccessibility);
    this.#bindEvents();
  }

  connectedCallback() {
    debug.log('Editor', 'connected', { lang: this.#lang });
    this.#connected = true;
    this.#view.connect();
    this.#syncAttributes();
    this.#syncAccessibleName();
    this.#syncFormValue();
    this.#loadLexer();
    this.#view.syncFromTextarea();
    this.#core.history.clear();
    this.#render();
  }

  disconnectedCallback() {
    debug.log('Editor', 'disconnected');
    this.#connected = false;
    this.#view.dispose();
    this.#hideHoverTooltip();
    this.#loadId++;
  }

  attributeChangedCallback(name, oldValue, newValue) {
    if (oldValue === newValue || !this.#connected) return;

    if (name === 'lang') {
      this.#lang = this.#normalizeLang(newValue || 'plain');
      this.#loadLexer();
    } else if (name === 'type') {
      this.type = newValue ?? '';
    } else if (name === 'value' && newValue !== this.value) {
      this.value = newValue || '';
    } else if (name === 'renderer') {
      this.#view.setRenderer(newValue || 'canvas');
      this.#render();
    } else if (name === 'placeholder') {
      this.#placeholder = newValue || '';
      this.#view.setPlaceholder(this.#placeholder);
    } else if (name === 'tab') {
      this.#setTab(newValue);
    } else if (name === 'readonly' || name === 'disabled') {
      this.#syncReadOnly();
    } else if (name === 'aria-label' || name === 'aria-labelledby') {
      this.#syncAccessibleName();
    }
  }

  get value() { return this.#core.document.getText(); }
  get type() { return this.#type; }
  set type(value) {
    const next = String(value ?? '').trim().toLowerCase();
    if (next === this.#type) return;
    this.#type = next;
    this.#invalidateLanguageCaches();
  }

  // Backward-compatible JavaScript-specific alias.
  get sourceType() { return this.#type || 'script'; }
  set sourceType(value) {
    const next = String(value ?? 'script').toLowerCase();
    if (!['script', 'module'].includes(next)) {
      throw new TypeError('sourceType must be "script" or "module"');
    }
    this.type = next;
  }

  #invalidateLanguageCaches() {
    this.#tokenCache = null;
    this.#tokenSource = null;
    this.#tokenLanguage = null;
    this.#parseCache = null;
    this.#parseSourceText = null;
    this.#parseTokens = null;
    this.#analysisCache = null;
    this.#analysisParsed = null;
    this.#analysisSourceText = null;
    this.#render();
  }
  set value(value) {
    const next = String(value ?? '');
    if (this.#core.document.getText() !== next) {
      this.#core.document.replace([0, this.#core.document.length], next);
    }
    this.#view.input.setValue(next);
    this.#syncFormValue();
    this.#render();
  }

  formResetCallback() {
    this.value = this.getAttribute('value') ?? '';
  }

  formDisabledCallback(disabled) {
    this.#view?.setReadOnly(this.hasAttribute('readonly'), Boolean(disabled) || this.hasAttribute('disabled'));
  }

  formStateRestoreCallback(state) {
    if (typeof state === 'string') this.value = state;
  }

  #syncFormValue() {
    const value = this.value;
    this.#internals?.setFormValue(value, value);
  }

  #syncAccessibleName() {
    const labelledBy = this.getAttribute('aria-labelledby');
    const explicitLabel = this.getAttribute('aria-label');
    const associatedLabels = [...(this.#internals?.labels ?? [])]
      .map(label => label.textContent?.trim())
      .filter(Boolean)
      .join(' ');
    const referencedLabel = (labelledBy || '')
      .split(/\s+/)
      .map(id => document.getElementById(id)?.textContent?.trim())
      .filter(Boolean)
      .join(' ');
    const label = referencedLabel || explicitLabel || associatedLabels;
    const input = this.#view?.textarea;
    if (label) {
      input?.setAttribute('aria-label', label);
    } else {
      input?.removeAttribute('aria-label');
    }
  }

  get core() { return this.#core; }
  /** Shared tooltip UI. Extensions and built-in editor features use the same instance. */
  get tooltip() { return this.#tooltip; }
  get foldingRanges() { return this.#folding.ranges; }
  get collapsedFoldingRanges() { return this.#folding.collapsedRanges; }

  #moveCursorToFoldClosing(range, previousOffset) {
    if (!range || previousOffset <= range.start || previousOffset >= range.end) return false;
    const source = this.#input.value;
    const lineStart = this.#core.document.getOffsetAt({ line: range.endLine, column: 0 });
    const nextBreak = source.indexOf('\n', lineStart);
    const lineEnd = nextBreak < 0 ? source.length : nextBreak;
    const closingLine = source.slice(lineStart, lineEnd);
    const indent = closingLine.length - closingLine.trimStart().length;
    const offset = lineStart + indent;
    this.setSelectionRange(offset, offset);
    return true;
  }

  fold(rangeOrId) {
    const range = typeof rangeOrId === 'string'
      ? this.#folding.ranges.find(item => item.id === rangeOrId)
      : rangeOrId;
    const previousOffset = this.#input.selectionEnd;
    const changed = this.#folding.collapse(rangeOrId);
    if (changed) {
      this.#moveCursorToFoldClosing(range, previousOffset);
      this.#render();
    }
    return changed;
  }

  unfold(rangeOrId) {
    const changed = this.#folding.expand(rangeOrId);
    if (changed) this.#render();
    return changed;
  }

  toggleFold(rangeOrId, { preserveCursor = false } = {}) {
    const range = typeof rangeOrId === 'string'
      ? this.#folding.ranges.find(item => item.id === rangeOrId)
      : rangeOrId;
    if (!range) return false;
    const previousOffset = this.#input.selectionEnd;
    const collapsing = !this.#folding.isCollapsed(range);
    const changed = this.#folding.toggle(range.id);
    if (changed) {
      if (collapsing && !preserveCursor) this.#moveCursorToFoldClosing(range, previousOffset);
      this.#render();
    }
    return changed;
  }

  toggleFoldAt(line) {
    const range = this.#folding.getRangeAtLine(line);
    return range ? this.toggleFold(range.id) : false;
  }

  foldAll() {
    const previousOffset = this.#input.selectionEnd;
    const changed = this.#folding.collapseAll();
    if (changed) {
      const containing = this.#folding.collapsedRanges
        .filter(range => previousOffset > range.start && previousOffset < range.end)
        .sort((a, b) => (a.end - a.start) - (b.end - b.start))[0];
      if (containing) this.#moveCursorToFoldClosing(containing, previousOffset);
      this.#render();
    }
    return changed;
  }

  unfoldAll() {
    const changed = this.#folding.expandAll();
    if (changed) this.#render();
    return changed;
  }
  get completion() { return this.#completionContexts; }
  get Extensions() { return this.#extensions; }
  get EnabledExtensions() { return this.#extensions.EnabledExtensions; }
  /**
   * Runtime overrides for language-provided editor settings.
   * Assign a partial object, e.g. editor.editorSettings = { indent: { tabSize: 4 } }.
   */
  get editorSettings() { return this.#editorSettings; }
  set editorSettings(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new TypeError('editorSettings must be an object');
    }
    const indent = value.indent;
    if (indent !== undefined && (!indent || typeof indent !== 'object' || Array.isArray(indent))) {
      throw new TypeError('editorSettings.indent must be an object');
    }

    this.#editorSettings = Object.freeze({
      ...value,
      ...(indent ? { indent: Object.freeze({ ...indent }) } : {})
    });
    this.#render();
  }

  get renderer() { return this.#view.rendererId; }
  set renderer(value) { this.setAttribute('renderer', String(value || 'canvas')); }
  get parser() { return this.#parser; }
  get completions() { return this.#extensions.completions; }
  get performanceStats() { return this.#performanceStats; }
  // Exact source/token result most recently handed to EditorView for highlighting.
  get renderedHighlight() { return this.#renderedHighlight; }
  get renderedTokens() { return this.#renderedHighlight?.tokens ?? null; }
  get renderedSource() { return this.#renderedHighlight?.source ?? null; }
  get diagnostics() { return this.#getVisibleDiagnostics(this.value); }
  get diagnosticChanges() { return this.#diagnosticManager.getDiff(); }

  setExtensionDiagnostics(extension, diagnostics = []) {
    const name = String(extension ?? '').trim();
    if (!name) throw new TypeError('extension name is required');
    if (!Array.isArray(diagnostics)) throw new TypeError('diagnostics must be an array');
    const source = this.value;
    if (diagnostics.length) {
      this.#extensionDiagnostics.set(name, Object.freeze({ source, items: Object.freeze(diagnostics.map(item => Object.freeze({
        ...item,
        message: String(item.message ?? ''),
        start: Number.isFinite(item.start) ? item.start : 0,
        end: Number.isFinite(item.end) ? item.end : (Number.isFinite(item.start) ? item.start : 0),
        severity: item.severity ?? 'error',
        code: item.code ?? 'extension-diagnostic',
        source: item.source ?? name
      }))) }));
    } else {
      this.#extensionDiagnostics.delete(name);
    }
    this.#render();
    return true;
  }

  #recordPerformance(stage, durationMs, details = {}) {
    this.#performanceStats = Object.freeze({
      ...this.#performanceStats,
      [stage]: Object.freeze({ durationMs: Number(durationMs.toFixed(3)), ...details })
    });
  }

  async parse() {
    const parseStartedAt = performance.now();
    debug.log('Editor', 'parse:start', { language: this.#lang, length: this.value.length });
    const lang = this.#lang;
    const languageStartedAt = performance.now();
    const languageCacheHit = this.#preparedLanguages.has(this.#normalizeLang(lang));
    // The active language is already fully prepared after #loadLexer.
    // Avoid yielding through an already-resolved preparation promise on every
    // completion request; this keeps the hot path synchronous.
    const language = this.#language && this.#lexer && this.#parser
      ? this.#language
      : await this.#prepareLanguage(lang);
    this.#recordPerformance('languagePreparation', performance.now() - languageStartedAt, {
      language: lang,
      cacheHit: languageCacheHit,
      reusedActiveLanguage: language === this.#language
    });
    if (lang !== this.#lang) return null;
    this.#language = language;
    this.#lexer = language?.lexer ?? null;
    this.#parser = language?.parser ?? null;
    const Parser = this.#parser;
    if (!Parser) return null;
    const source = this.value;
    const tokenizeStartedAt = performance.now();
    const tokens = this.#tokenizeSource(source);
    this.#recordPerformance('tokenizeSource', performance.now() - tokenizeStartedAt, {
      sourceLength: source.length, tokenCount: tokens.length
    });
    const parserStartedAt = performance.now();
    const result = this.#getParsedSource(tokens, source);
    this.#recordPerformance('parseExecution', performance.now() - parserStartedAt, {
      cacheHit: this.#parseSourceText === source && this.#parseCache === result,
      diagnosticCount: result?.diagnostics?.length ?? 0
    });
    this.#recordPerformance('parsePipeline', performance.now() - parseStartedAt, {
      sourceLength: source.length, tokenCount: tokens.length,
      diagnosticCount: result?.diagnostics?.length ?? 0
    });
    debug.log('Editor', 'parse:complete', { language: this.#lang, diagnostics: result?.diagnostics?.length ?? 0, ast: result?.ast?.type });
    return result;
  }

  // Return the current source's lexer tokens without requiring a Parser.
  async getTokens() {
    const lang = this.#lang;
    const language = await this.#prepareLanguage(lang);
    if (lang !== this.#lang) return null;
    this.#language = language;
    this.#lexer = language?.lexer ?? null;
    this.#parser = language?.parser ?? null;
    return Object.freeze([...this.#tokenizeSource(this.value)]);
  }

  #getAnalysis(parsed, source) {
    if (!parsed?.ast) return null;
    if (this.#analysisParsed === parsed && this.#analysisSourceText === source &&
        this.#analysisCache) {
      this.#recordPerformance('scopeAnalyzer', 0, { cacheHit: true });
      return this.#analysisCache;
    }

    const analysisStartedAt = performance.now();
    const analysis = ScopeAnalyzer.analyze(parsed.ast, source);
    this.#recordPerformance('scopeAnalyzer', performance.now() - analysisStartedAt, {
      ...analysis.incremental,
      cacheHit: false
    });
    const result = Object.freeze({
      ...parsed,
      symbols: analysis.symbols,
      scopes: analysis.scopes,
      diagnostics: Object.freeze([...(parsed.diagnostics ?? []), ...analysis.diagnostics]),
      analysis
    });
    this.#analysisParsed = parsed;
    this.#analysisSourceText = source;
    this.#analysisCache = result;
    return result;
  }

  async analyze() {
    const parsed = await this.parse();
    if (!parsed?.ast) return null;
    return this.#getAnalysis(parsed, this.value);
  }

  async getSymbols() {
    const result = await this.analyze();
    return result?.symbols ?? [];
  }

  async getCompletions({ position = this.selectionStart, limit = 30, force = false } = {}) {
    let source = this.value;
    let analysis = null;
    try {
      analysis = await this.analyze();
    } catch (error) {
      debug.warn('Completion', 'analysis:failed', error);
    }
    // ScopeEngine is the canonical scope store. Do not read the removed
    // SymbolTable projection here: its scope objects no longer exist.
    const scopeEngine = analysis?.analysis?.scopeEngine;
    const scopes = scopeEngine?.scopes ?? [];
    const activeScope = scopeEngine?.getScopeAt(position, { includeEnd: false }) ??
      scopeEngine?.roots.find(scope => scope.type === 'global') ??
      scopes.find(scope => scope.type === 'global');
    const visibleScopeIds = new Set();
    for (let scope = activeScope; scope; scope = scope.parent) {
      visibleScopeIds.add(scope.id);
    };
    // Resolve shadowing before passing symbols to CompletionProvider.
    // A name declared in the innermost visible scope must win over an outer
    // declaration with the same name (e.g. a local string shadowing a global
    // function). Preserve declaration order for duplicate names in one scope.
    const scopeDistance = new Map();
    let distance = 0;
    for (let scope = activeScope; scope; scope = scope.parent) {
      scopeDistance.set(scope.id, distance++);
    }
    // Lexical bindings shadow outer names throughout their scope, including
    // their temporal dead zone (TDZ). Completion follows JavaScript name
    // resolution rather than exposing an outer binding before initialization.
    const visibleSymbols = (analysis?.symbols ?? []).filter(symbol => {
      if (!visibleScopeIds.has(symbol.scopeId)) return false;
      const initializer = symbol.initializer;
      // Do not suggest a binding while editing its own initializer. This keeps
      // declarations such as `const hello = () => ...` out of their own body.
      return !(Number.isSafeInteger(initializer?.start) &&
        Number.isSafeInteger(initializer?.end) &&
        position >= initializer.start && position <= initializer.end);
    }).sort((a, b) =>
      (scopeDistance.get(a.scopeId) ?? Infinity) -
      (scopeDistance.get(b.scopeId) ?? Infinity)
    );
    const seenNames = new Set();
    const symbols = visibleSymbols.filter(symbol => {
      if (seenNames.has(symbol.name)) return false;
      seenNames.add(symbol.name);
      return true;
    });
    // analyze() may have waited for an initial language load. Read the
    // matching source and reuse the editor's token cache after that await.
    source = this.value;
    const tokens = this.#tokenizeSource(source);
    const context = {
      editor: this, lexer: this.#lexer, language: this.#language, extensions: this.#extensions,
      tokens, symbols, scopes, scopeDistance, memberIndex: analysis?.analysis?.memberIndex ?? null,
      externalContexts: this.#completionContexts.getContexts(),
      analysis: analysis?.analysis ?? null, ast: analysis?.ast ?? null,
      source, position, limit, force
    };
    const result = CompletionProvider.complete(context);
    return this.#extensions.provideCompletions(context, result);
  }

  #scheduleCompletions(force = false) {
    this.#hideCompletions();
    if (this.#input.isComposing || this.#input.readOnly || this.#input.disabled) return;
    this.#updateCompletions(force);
  }

  async #updateCompletions(force = false) {
    if (this.#input.isComposing || this.#input.readOnly || this.#input.disabled) return;
    const requestId = ++this.#completionRequestId;
    const position = this.#input.selectionStart;
    const result = await this.getCompletions({ position, force });
    if (requestId !== this.#completionRequestId || this.#input.isComposing) return;
    if (!result.shouldShow) {
      this.#hideCompletions();
      return;
    }
    if (!result.items.length) {
      this.#hideCompletions();
      return;
    }
    this.#completionItems = result.items;
    this.#completionIndex = 0;
    this.#completionAccessibility.replaceChildren(...result.items.map((item, index) => {
      const option = document.createElement('div');
      option.setAttribute('role', 'option');
      option.setAttribute('aria-selected', String(index === 0));
      option.textContent = `${item.label} ${item.kind || ''} ${item.detail || ''}`.trim();
      return option;
    }));
    this.#completionAccessibility.hidden = false;
    this.#completionFrom = result.from;
    this.#completionTo = result.to;
    const rows = result.items.map((item, index) => ({
      text: item.label,
      detail: item.kind,
      index,
      background: index === 0 ? 'selected' : null
    }));
    const caret = this.#view.getCursorCoordinates(position);
    let x;
    let y;
    if (caret) {
      x = Math.max(0, caret.left);
      y = caret.top + caret.height;
    } else {
      const text = this.#input.value.slice(0, position);
      const lines = text.split('\n');
      const lineHeight = Number.parseFloat(getComputedStyle(this.#input.element).lineHeight) || 22;
      const fontSize = Number.parseFloat(getComputedStyle(this.#input.element).fontSize) || 14;
      const charWidth = fontSize * 0.602;
      y = 9 + (lines.length - 1) * lineHeight - this.#input.scrollTop + lineHeight;
      x = 12 + lines[lines.length - 1].length * charWidth - this.#input.scrollLeft;
    }
    this.#completionPopup.show(rows, {
      x, y, maxWidth: 320, maxHeight: 220, lineHeight: 25, padding: 7,
      font: '12px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
    });
  }

  #hideCompletions() {
    this.#completionRequestId++;
    this.#completionPopup.hide();
    this.#completionAccessibility.hidden = true;
    this.#completionAccessibility.replaceChildren();
    this.#completionItems = [];
  }

  async #selectCompletion(index = this.#completionIndex) {
    const item = this.#completionItems[index];
    if (!item) return false;

    const source = this.#input.value;
    const from = Number.isInteger(item.replaceFrom) ? item.replaceFrom : this.#completionFrom;
    const to = Number.isInteger(item.replaceTo) ? item.replaceTo : this.#completionTo;
    const context = { item, source, from, to, language: this.#language, indent: this.#tab };
    let insertion = await this.#extensions.resolveCompletion(item, context);
    if (!insertion && item.extension) return false;
    if (!insertion) insertion = {
      text: item.kind === 'function' && !item.insertText.includes('(') ? item.insertText + '()' : item.insertText,
      cursorOffset: item.cursorOffset
    };
    if (!insertion || typeof insertion.text !== 'string') return false;
    insertion = await this.#extensions.processInsertion(insertion, context);
    const insertText = insertion.text;
    this.#input.setRangeText(insertText, from, to, 'end');
    const selection = this.#extensions.beginInsertion({
      item, result: insertion, offset: from, value: this.#input.value, input: this.#input
    });
    if (selection) this.#input.setSelectionRange(selection.start, selection.end);
    else if (Number.isInteger(insertion.cursorOffset)) {
      const cursor = from + Math.max(0, Math.min(insertText.length, insertion.cursorOffset));
      this.#input.setSelectionRange(cursor, cursor);
    }
    this.#view.syncFromTextarea();
    this.#view.syncSelectionFromTextarea();
    this.#render();
    this.#emitInput('insertText');
    this.#hideCompletions();
    this.#input.focus();
    return true;
  }

  #moveCompletionSelection(delta) {
    if (!this.#completionItems.length) return;
    this.#completionIndex = (this.#completionIndex + delta + this.#completionItems.length) % this.#completionItems.length;
    [...this.#completionAccessibility.children].forEach((option, index) =>
      option.setAttribute('aria-selected', String(index === this.#completionIndex))
    );
    const caret = this.#view.getCursorCoordinates(this.#input.selectionStart);
    const rows = this.#completionItems.map((item, index) => ({
      text: item.label, detail: item.kind, index,
      background: index === this.#completionIndex ? 'selected' : null
    }));
    const bounds = this.#completionPopup.visible ? null : null;
    const source = this.#input.value.slice(0, this.#input.selectionStart);
    const lines = source.split('\n');
    const lineHeight = Number.parseFloat(getComputedStyle(this.#input.element).lineHeight) || 22;
    const fontSize = Number.parseFloat(getComputedStyle(this.#input.element).fontSize) || 14;
    this.#completionPopup.show(rows, {
      x: caret?.left ?? (12 + lines.at(-1).length * fontSize * .602 - this.#input.scrollLeft),
      y: caret ? caret.top + caret.height : (9 + (lines.length - 1) * lineHeight - this.#input.scrollTop + lineHeight),
      maxWidth: 320, maxHeight: 220, lineHeight: 25, padding: 7,
      font: '12px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
    });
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

  get textarea() { return this.#input.element; }
  get input() { return this.#input; }

  get selectionStart() { return this.#input.selectionStart; }
  get selectionEnd() { return this.#input.selectionEnd; }

  focus(options) { this.#input.focus(options); }
  select() {
    this.#input.select();
    this.#view.syncSelectionFromTextarea();
  }

  setSelectionRange(start, end, direction) {
    this.#input.setSelectionRange(start, end, direction);
    this.#view.syncSelectionFromTextarea();
  }

  insertText(text) {
    const input = String(text ?? '');
    const start = this.#input.selectionStart;
    const end = this.#input.selectionEnd;
    this.#input.setRangeText(input, start, end, 'end');
    this.#view.syncFromTextarea();
    this.#render();
    this.#emitInput('insertText');
  }

  refresh({ mode = 'render' } = {}) {
    const modes = new Set(['render', 'layout', 'analysis', 'all']);
    if (!modes.has(mode)) {
      throw new TypeError(`Unknown refresh mode: ${mode}`);
    }

    const errors = [];
    try {
      if (mode === 'analysis' || mode === 'all') {
        // Explicit analysis refreshes invalidate every dependent language cache.
        this.#tokenCache = null;
        this.#tokenSource = null;
        this.#tokenLanguage = null;
        this.#parseCache = null;
        this.#parseSourceText = null;
        this.#parseTokens = null;
        this.#analysisCache = null;
        this.#analysisParsed = null;
        this.#analysisSourceText = null;
        this.#diagnosticManager.reset();
        this.#diagnosticSource = null;
        this.#renderedHighlight = null;
      }

      const source = this.#core.document.getText();
      if (mode === 'render' && this.#renderedHighlight?.source === source) {
        // Reuse the latest token/AST result for visual-only changes such as themes.
        this.#view.render({
          source,
          language: this.#lang,
          tokens: this.#renderedHighlight.tokens,
          styles: this.#language?.styles ?? {},
          diagnostics: this.#getVisibleDiagnostics(source),
          diagnosticDiff: this.#diagnosticManager.getDiff(),
          folding: this.#folding
        });
      } else {
        // Rebuild the view model. Analysis caches are reused unless explicitly invalidated.
        this.#render({ throwOnError: true });
      }

      if (mode === 'layout' || mode === 'all') {
        this.#view.refreshLayout();
      }
    } catch (error) {
      errors.push(error);
      debug.error('Editor', 'refresh:failed', { mode, error });
    }

    return Object.freeze({
      success: errors.length === 0,
      mode,
      errors: Object.freeze(errors)
    });
  }
  #syncAttributes() {
    this.#lang = this.#normalizeLang(this.getAttribute('lang') || 'plain');
    this.#type = String(this.getAttribute('type') ?? '').trim().toLowerCase();
    this.#placeholder = this.getAttribute('placeholder') || '';
    this.#setTab(this.getAttribute('tab') || '2');
    if (this.hasAttribute('value') && !this.#input.value) {
      this.#view.input.setValue(this.getAttribute('value') || '');
    }
    this.#view.setPlaceholder(this.#placeholder);
    this.#syncFormValue();
    this.#view.setRenderer(this.getAttribute('renderer') || 'canvas');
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

  async #prepareLanguage(languageId) {
    const key = this.#normalizeLang(languageId);
    const cached = this.#preparedLanguages.get(key);
    if (cached) return cached;

    const preparation = (async () => {
      const language = await Editor.loadLanguage(key);
      const embeddedIds = new Set();
      const collect = value => {
        if (typeof value === 'string') {
          embeddedIds.add(value);
        } else if (value && typeof value === 'object') {
          for (const nested of Object.values(value)) collect(nested);
        }
      };
      collect(language.embeddedLanguages);

      const embedded = await Promise.all([...embeddedIds]
        .filter(id => this.#normalizeLang(id) !== key && hasLanguageLoader(id))
        .map(async id => {
          try { return await Editor.loadLanguage(id); }
          catch (error) {
            debug.warn('Editor', 'embedded-language:load-failed (' + id + ')', error);
            return null;
          }
        }));
      const embeddedStyles = Object.assign({}, ...embedded
        .filter(Boolean)
        .map(item => Object.fromEntries(Object.entries(item.styles ?? {})
          .map(([type, style]) => [`${item.id}-${type}`, style]))));
      return Object.freeze({
        ...language,
        styles: Object.freeze({ ...embeddedStyles, ...(language.styles ?? {}) })
      });
    })();

    this.#preparedLanguages.set(key, preparation);
    try {
      return await preparation;
    } catch (error) {
      if (this.#preparedLanguages.get(key) === preparation) {
        this.#preparedLanguages.delete(key);
      }
      throw error;
    }
  }

  async #loadLexer() {
    const lang = this.#lang;
    const requestId = ++this.#loadId;
    this.#language = null;
    this.#lexer = null;
    this.#parser = null;
    this.#tokenCache = null;
    this.#tokenSource = null;
    this.#tokenLanguage = null;
    this.#parseCache = null;
    this.#parseSourceText = null;
    this.#parseTokens = null;
    this.#analysisCache = null;
    this.#analysisParsed = null;
    this.#analysisSourceText = null;
    this.#diagnosticManager.reset();
    this.#diagnosticSource = null;

    try {
      const language = await this.#prepareLanguage(lang);
      if (!language) throw new Error(`No language registered for "${lang}"`);
      const Lexer = language.lexer;
      const Parser = language.parser;
      if (lang !== 'plain' && (!Lexer || typeof Lexer.tokenize !== 'function')) {
        throw new TypeError(`Language "${lang}" must provide a Lexer with static tokenize()`);
      }
      if (requestId !== this.#loadId || !this.#connected) return;
      this.#language = language;
      const extensionConfig = {
        TabStops: { enabled: true },
        UserSnippets: { enabled: true },
        ...(language.extensions ?? {}),
        ...(this.#editorSettings.extensions ?? {})
      };
      await this.#extensions.configure(extensionConfig);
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

  #tokenizeSource(source) {
    const Lexer = this.#lexer;
    if (!Lexer) return [];

    if (this.#tokenSource === source && this.#tokenLanguage === this.#lang &&
        Array.isArray(this.#tokenCache)) {
      // Keep the last real lexer execution visible. A later cache read must
      // not overwrite the incremental/full execution stats used for debugging.
      this.#recordPerformance('lexer', 0, {
        cacheHit: true, mode: 'cached', sourceLength: source.length,
        tokenCount: this.#tokenCache.length
      });
      return this.#tokenCache;
    }

    const context = {
      type: this.#type,
      ...((this.#language?.id ?? this.#lang) === 'javascript' ? { sourceType: this.#type || 'script' } : {}),
      getLanguageServices: language => ({
        lexer: lexerRegistry.get(language),
        parser: parserRegistry.get(language)
      })
    };

    try {
      const incremental = !!(this.#tokenCache && this.#tokenLanguage === this.#lang &&
        typeof Lexer.tokenizeIncremental === 'function');
      const lexerStartedAt = performance.now();
      const tokens = incremental
        ? Lexer.tokenizeIncremental(source, this.#tokenSource, this.#tokenCache, context)
        : Lexer.tokenize(source, context);
      const lexerDuration = performance.now() - lexerStartedAt;

      if (!Array.isArray(tokens)) throw new TypeError('Lexer returned a non-array result');
      // Incremental lexers validate the changed suffix and reuse previously
      // validated immutable prefix tokens. Full lexing keeps the full check.
      if (!(this.#tokenCache && this.#tokenLanguage === this.#lang &&
            typeof Lexer.tokenizeIncremental === 'function') &&
          typeof Lexer.validateTokens === 'function') {
        Lexer.validateTokens(source, tokens);
      }

      const lineStats = incremental ? Lexer._lastLineTokenStats : null;
      const lexerExecutionStats = Object.freeze({
        durationMs: Number(lexerDuration.toFixed(3)),
        cacheHit: false,
        mode: lineStats?.mode ?? (incremental ? 'incremental-api' : 'full'),
        sourceLength: source.length,
        tokenCount: tokens.length,
        ...(incremental && Lexer._lastIncrementalStats
          ? { incrementalDetails: Lexer._lastIncrementalStats } : {}),
        ...(lineStats ? {
          lineCount: lineStats.lineCount,
          relexedLineCount: lineStats.relexedLineCount,
          reusedLineCount: lineStats.reusedLineCount
        } : {})
      });
      this.#recordPerformance('lexer', lexerDuration, {
        cacheHit: false,
        mode: lexerExecutionStats.mode,
        sourceLength: source.length,
        tokenCount: tokens.length,
        ...(lineStats ? {
          lineCount: lineStats.lineCount,
          relexedLineCount: lineStats.relexedLineCount,
          reusedLineCount: lineStats.reusedLineCount
        } : {})
      });
      this.#performanceStats = Object.freeze({
        ...this.#performanceStats,
        lexerLastExecution: lexerExecutionStats
      });
      this.#tokenCache = tokens;
      this.#tokenSource = source;
      this.#tokenLanguage = this.#lang;
      return tokens;
    } catch (error) {
      debug.error('Editor', 'tokenization:failed', error);
      this.#tokenCache = null;
      this.#tokenSource = null;
      this.#tokenLanguage = null;
      throw error;
    }
  }

  #getParsedSource(tokens, source) {
    if (this.#parseSourceText === source && this.#parseCache) {
      // A cache read is not a parser execution. Keep "parser" as the most
      // recent real execution so incremental/full parse diagnostics remain
      // inspectable after render, analysis, and completion cache hits.
      this.#performanceStats = Object.freeze({
        ...this.#performanceStats,
        parserCache: Object.freeze({
          cacheHit: true,
          sourceLength: source.length
        })
      });
      return this.#parseCache;
    }
    const Parser = this.#parser;
    if (!Parser?.parse) return null;
    const context = {
      language: this.#lang,
      type: this.#type,
      ...(this.#lang === 'javascript' ? { sourceType: this.#type || 'script' } : {}),
      editor: this,
      getLanguageServices: language => ({
        lexer: lexerRegistry.get(language),
        parser: parserRegistry.get(language)
      }),
      getEmbeddedLanguageAt: (text, position) =>
        typeof this.#lexer?.getEmbeddedLanguageAt === 'function'
          ? this.#lexer.getEmbeddedLanguageAt(text, position)
          : null,
      onEmbeddedError: (language, error) =>
        debug.warn('Parser', 'embedded-parse:failed (' + language + ')', error)
    };
    const previousSource = this.#parseSourceText;
    const previousTokens = this.#parseTokens;
    const previousResult = this.#parseCache;
    const incremental = !!(previousResult && typeof Parser.parseIncremental === 'function');
    const parserStartedAt = performance.now();
    const parsedResult = incremental
      ? Parser.parseIncremental(tokens, source, previousSource, previousTokens, previousResult, context)
      : Parser.parse(tokens, source, context);
    const result = typeof Parser.parseEmbedded === 'function'
      ? Parser.parseEmbedded(parsedResult, source, context)
      : parsedResult;
    this.#recordPerformance('parser', performance.now() - parserStartedAt, {
      cacheHit: false, mode: result?.incremental?.mode ?? (incremental ? 'incremental' : 'full'),
      ...(result?.incremental ?? {}),
      sourceLength: source.length, tokenCount: tokens.length,
      diagnosticCount: result?.diagnostics?.length ?? 0
    });
    this.#performanceStats = Object.freeze({
      ...this.#performanceStats,
      parserCache: Object.freeze({ cacheHit: false, sourceLength: source.length })
    });
    this.#parseSourceText = source;
    this.#parseTokens = tokens;
    this.#parseCache = result;
    return result;
  }


  #scheduleSemanticAnalysis(source, parsed, tokens, { throwOnError = false } = {}) {
    if (!parsed?.ast || !this.#connected || this.value !== source) return;

    // Run semantic analysis immediately; Canvas rendering is already coalesced.
    try {
      const analysis = this.#getAnalysis(parsed, source);
      if (this.value !== source) return;

      this.#diagnosticManager.update(source, analysis?.diagnostics ?? parsed.diagnostics ?? []);
      this.#diagnosticSource = source;
      const highlighted = applyAstHighlights(tokens, parsed.ast, analysis?.analysis?.memberIndex);
      this.#renderedHighlight = Object.freeze({ source, tokens: highlighted });
      this.#view.renderHighlight(source, highlighted, this.#language?.styles ?? {},
        this.#getVisibleDiagnostics(source), this.#diagnosticManager.getDiff(), this.#folding);
    } catch (error) {
      debug.error('Editor', 'semantic-analysis:failed', error);
      if (throwOnError) throw error;
    }
  }

  #getDoubleClickRange(offset) {
    const source = this.#core.document.getText();
    if (!source.length) return null;
    const index = Math.max(0, Math.min(source.length - 1,
      offset === source.length ? offset - 1 : offset));
    const tokens = this.#tokenizeSource(source);
    const token = tokens.find(item => item.start <= index && index < item.end);
    if (!token) return null;

    // Plain-text, string, template, and comment tokens are subdivided into
    // word-like spans; code identifiers and literals use their lexer token.
    if (['plain', 'string', 'template', 'comment'].includes(token.type)) {
      const local = index - token.start;
      const text = token.value;
      const isWord = character => !!character &&
        /[\p{L}\p{N}\p{M}_$]/u.test(character);
      let start = local;
      let end = local;
      while (start > 0) {
        const point = [...text.slice(0, start)].at(-1);
        if (!isWord(point)) break;
        start -= point.length;
      }
      while (end < text.length) {
        const point = String.fromCodePoint(text.codePointAt(end));
        if (!isWord(point)) break;
        end += point.length;
      }
      if (end > start) return { start: token.start + start, end: token.start + end };
      return null;
    }

    return { start: token.start, end: token.end };
  }

  #getTripleClickRange(offset) {
    const source = this.#core.document.getText();
    const position = Math.max(0, Math.min(source.length, offset));
    const start = source.lastIndexOf('\n', position - 1) + 1;
    const lineBreak = source.indexOf('\n', position);
    return { start, end: lineBreak === -1 ? source.length : lineBreak + 1 };
  }

  #getTokens(source, { throwOnError = false } = {}) {
    const Lexer = this.#lexer;
    if (!Lexer || source.length > this.#maxHighlightLength) {
      this.#diagnosticManager.update(source, []);
      this.#diagnosticSource = source;
      return null;
    }

    try {
      const tokens = this.#tokenizeSource(source);
      if (this.#parser?.parse) {
        const parsed = this.#getParsedSource(tokens, source);
        // Parser and scope/member analysis are available in the same render pass.
        this.#diagnosticManager.update(source, parsed?.diagnostics ?? []);
        this.#diagnosticSource = source;
        this.#scheduleSemanticAnalysis(source, parsed, tokens, { throwOnError });
        return applyAstHighlights(tokens, parsed?.ast, null);
      }
      this.#diagnosticManager.update(source, []);
      this.#diagnosticSource = source;
      return tokens;
    } catch (error) {
      this.#diagnosticManager.update(source, []);
      this.#diagnosticSource = source;
      debug.error('Editor', 'highlighting:failed', error);
      if (throwOnError) throw error;
      return null;
    }
  }

  #renderHighlight() {
    const source = this.#input.value;
    const tokens = this.#getTokens(source);
    this.#updateFolding(source);
    this.#renderedHighlight = Object.freeze({ source, tokens });
    const renderStartedAt = performance.now();
    this.#view.renderHighlight(source, tokens, this.#language?.styles ?? {},
      this.#getVisibleDiagnostics(source),
      this.#diagnosticManager.getDiff(), this.#folding);
    this.#recordPerformance('canvasRenderer', performance.now() - renderStartedAt, {
      sourceLength: source.length,
      tokenCount: tokens?.length ?? 0
    });
  }

  #renderGutter() {
    this.#view.renderGutter(this.#input.value);
  }

  #renderStatus() {
    this.#view.renderStatus(this.#input.value);
  }

  #render({ throwOnError = false } = {}) {
    const source = this.#core.document.getText();
    debug.log('Editor', 'render', { length: source.length, language: this.#lang });
    const tokens = this.#getTokens(source, { throwOnError });
    this.#updateFolding(source, { throwOnError });
    this.#renderedHighlight = Object.freeze({ source, tokens });
    this.#view.render({
      source,
      language: this.#lang,
      tokens,
      styles: this.#language?.styles ?? {},
      diagnostics: this.#getVisibleDiagnostics(source),
      diagnosticDiff: this.#diagnosticManager.getDiff(),
      folding: this.#folding
    });
  }

  #updateFolding(source, { throwOnError = false } = {}) {
    const configuration = this.#language?.editor?.folding;
    if (configuration?.enabled === false ||
        typeof configuration?.getRanges !== 'function' ||
        source.length > this.#maxHighlightLength) {
      this.#folding.setRanges([], source);
      return;
    }

    try {
      const tokens = this.#tokenizeSource(source);
      const parsed = this.#getParsedSource(tokens, source);
      const ranges = configuration.getRanges({
        ast: parsed?.ast ?? null,
        source,
        tokens,
        language: this.#language,
        editor: this
      });
      this.#folding.setRanges(Array.isArray(ranges) ? ranges : [], source);
    } catch (error) {
      this.#folding.setRanges([], source);
      debug.error('Editor', 'folding:ranges-failed', error);
      if (throwOnError) throw error;
    }
  }

  #getVisibleDiagnostics(source) {
    const diagnostics = [
      ...(this.#diagnosticSource === source ? this.#diagnosticManager.getDiagnostics() : []),
      ...[...this.#extensionDiagnostics.values()]
        .filter(entry => entry.source === source)
        .flatMap(entry => entry.items)
    ];
    if (this.#editorSettings.showSyntaxError !== false) return diagnostics;
    return diagnostics.filter(item => {
      const origin = String(item.source ?? '').toLowerCase();
      return origin.includes('semantic') || origin.includes('analy') || origin.includes('jsdoc');
    });
  }

  #scheduleHighlight() {
    if (!this.#lexer || this.#input.value.length > this.#maxHighlightLength) {
      this.#renderHighlight();
      this.#renderStatus();
      return;
    }

    // Coalesce input events within a frame, rather than debouncing by time.
    // A trailing debounce can starve rendering while a key is held down,
    // because every repeated input resets the timer. RAF keeps the editor
    // visually in sync during continuous typing without rendering more than
    // once per display frame.
    if (this.#input.isComposing) {
      this.#renderHighlight();
      this.#renderGutter();
      this.#renderStatus();
      return;
    }
    this.#view.scheduleRender(() => {
      if (!this.#connected) return;
      this.#renderHighlight();
      this.#renderGutter();
      this.#renderStatus();
    });
  }

  #emitInput(inputType) {
    this.#syncFormValue();
    this.dispatchEvent(new InputEvent('input', {
      bubbles: true,
      composed: true,
      inputType,
      data: null
    }));
    this.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
  }

  #hideHoverTooltip() {
    if (this.#callTooltipTimer !== null) {
      clearTimeout(this.#callTooltipTimer);
      this.#callTooltipTimer = null;
    }
    if (this.#hoverTooltipTimer !== null) {
      clearTimeout(this.#hoverTooltipTimer);
      this.#hoverTooltipTimer = null;
    }
    this.#hoverTooltipRequest++;
    this.#hoverTooltipKey = null;
    this.#hoverTooltipText = '';
    this.#tooltip.hide();
  }

  #scheduleCallSignatureTooltip() {
    if (!this.#connected || this.#lang !== 'js' && this.#lang !== 'javascript') return;
    if (this.#input.selectionStart !== this.#input.selectionEnd || this.#input.isComposing) {
      this.#hideHoverTooltip();
      return;
    }
    if (this.#callTooltipTimer !== null) clearTimeout(this.#callTooltipTimer);
    this.#callTooltipTimer = setTimeout(() => {
      this.#callTooltipTimer = null;
      const offset = this.#input.selectionEnd;
      const cursor = this.#view.getCursorCoordinates(offset);
      if (!cursor) return;
      const surface = this.#root.querySelector('.surface');
      const bounds = surface.getBoundingClientRect();
      this.#showHoverProviderTooltip(offset, {
        clientX: bounds.left + cursor.left,
        clientY: bounds.top + cursor.top + cursor.height
      }, { isCallSignature: true });
    }, 180);
  }

  #handleHover(offset, event) {
    if (!event || event.pointerType !== 'mouse' || !this.#connected) return;
    const source = this.value;
    if (!Number.isInteger(offset) || offset < 0 || offset >= source.length) {
      this.#hideHoverTooltip();
      return;
    }

    if (this.#hoverTooltipTimer !== null) {
      clearTimeout(this.#hoverTooltipTimer);
      this.#hoverTooltipTimer = null;
    }
    // Invalidate any asynchronous hover request as soon as the pointer moves.
    this.#hoverTooltipRequest++;

    const diagnostic = this.#getVisibleDiagnostics(source).find(item =>
          ['error', 'warning'].includes(String(item.severity).toLowerCase()) &&
          (item.start === item.end
            ? offset === item.start
            : item.start <= offset && offset < item.end)
        );
    if (diagnostic) {
      const key = [diagnostic.source, diagnostic.code, diagnostic.severity,
        diagnostic.start, diagnostic.end, diagnostic.message].join(':');
      const severity = String(diagnostic.severity).toLowerCase();
      const content = `{badge:${severity === 'error' ? 'error' : 'warning'}}${severity.toUpperCase()}{/}` +
        (diagnostic.code ? ` **· ${diagnostic.code}**` : '') +
        `\n\n${diagnostic.message}`;
      if (key !== this.#hoverTooltipKey || content !== this.#hoverTooltipText) {
        this.#hoverTooltipKey = key;
        this.#hoverTooltipText = content;
      }
      this.#tooltip.show({
        content: parseTooltipContent(this.#hoverTooltipText),
        x: event.clientX,
        y: event.clientY,
        placement: 'cursor',
        offset: 0
      });
      return;
    }

    // Identifier and extension hover tooltips appear only after the pointer
    // has settled, avoiding flicker while selecting or moving across code.
    this.#hoverTooltipTimer = setTimeout(() => {
      this.#hoverTooltipTimer = null;
      this.#showHoverProviderTooltip(offset, event, { isCallSignature: true });
    }, 400);
  }

  #getIdentifierAtOffset(offset, source = this.value) {
    if (!Number.isInteger(offset) || offset < 0 || offset > source.length) return null;
    const isIdentifierPart = char => /[\p{L}\p{N}_$]/u.test(char);
    // Mouse hit-testing returns a character offset, while a keyboard caret
    // commonly rests immediately after the identifier. Resolve both to the
    // same token, preferring the character at the offset when it is valid.
    let tokenOffset = offset;
    if (!isIdentifierPart(source[tokenOffset]) ||
        /\p{N}/u.test(source[tokenOffset] ?? '')) {
      tokenOffset = offset - 1;
    }
    if (tokenOffset < 0 || !isIdentifierPart(source[tokenOffset]) ||
        /\p{N}/u.test(source[tokenOffset])) return null;
    let start = tokenOffset;
    let end = tokenOffset;
    while (start > 0 && isIdentifierPart(source[start - 1])) start--;
    while (end < source.length && isIdentifierPart(source[end])) end++;
    const text = source.slice(start, end);
    if (!/^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(text)) return null;
    return Object.freeze({ start, end, text });
  }

  async #showHoverProviderTooltip(offset, event, { isCallSignature = false } = {}) {
    const source = this.value;
    if (!event || !Number.isInteger(offset) || offset < 0 || offset > source.length) {
      this.#hideHoverTooltip();
      return;
    }

    const start = this.#input.selectionStart;
    const end = this.#input.selectionEnd;
    const selectedRange = !this.#input.isComposing && start !== end
      ? { start: Math.min(start, end), end: Math.max(start, end) }
      : null;
    const selected = selectedRange ? source.slice(selectedRange.start, selectedRange.end) : '';
    const isIdentifier = value => /^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(value);
    const selection = selected && isIdentifier(selected)
      ? Object.freeze({ start: selectedRange.start, end: selectedRange.end, text: selected })
      : null;
    // Resolve the target centrally; language providers only interpret it.
    // Identifier tooltips take precedence over call-signature help so mouse
    // hover and caret navigation show the same documentation for a symbol.
    const identifier = this.#getIdentifierAtOffset(offset, source);
    const showCallSignature = isCallSignature && !identifier;

    const request = ++this.#hoverTooltipRequest;
    let analysis = null;
    try {
      if (this.#language?.hover?.provide || this.#extensions.provideHover) {
        analysis = await this.analyze();
      }
    } catch (error) {
      debug.warn('Tooltip', 'analysis:failed', error);
    }
    if (request !== this.#hoverTooltipRequest ||
        this.value !== source ||
        this.#input.selectionStart !== start ||
        this.#input.selectionEnd !== end) return;

    const context = Object.freeze({
      editor: this,
      language: this.#language,
      source,
      offset,
      selection,
      identifier,
      isCallSignature: showCallSignature,
      analysis,
      ast: analysis?.ast ?? null,
      symbols: analysis?.symbols ?? [],
      scopes: analysis?.scopes ?? [],
      event
    });

    let result = null;
    try {
      result = await this.#extensions.provideHover(context);
      if (result == null) result = await this.#language?.hover?.provide?.(context) ?? null;
    } catch (error) {
      debug.warn('Tooltip', 'hover-provider:failed', error);
      this.dispatchEvent(new CustomEvent('hoverprovidererror', {
        bubbles: true, composed: true, detail: { language: this.#lang, error }
      }));
    }

    if (request !== this.#hoverTooltipRequest ||
        this.value !== source ||
        this.#input.selectionStart !== start ||
        this.#input.selectionEnd !== end) return;
    if (result == null || (result.content == null && result.signature == null)) {
      this.#tooltip.hide();
      return;
    }

    const content = typeof result.content === 'string'
      ? parseTooltipContent(result.content)
      : result.content;
    this.#hoverTooltipKey = result.key ?? `hover:${offset}`;
    this.#hoverTooltipText = typeof result.content === 'string' ? result.content : '';
    this.#tooltip.show({
      content,
      signature: result.signature ?? null,
      x: event.clientX,
      y: event.clientY,
      placement: 'cursor',
      offset: 0
    });
  }

  #bindEvents() {
    this.#input.addEventListener('beforeinput', event => {
      if (this.#core.selections.size < 2 || this.#input.isComposing ||
          event.isComposing || this.#input.readOnly || this.#input.disabled) return;
      const supported = new Set([
        'insertText', 'insertLineBreak', 'insertParagraph',
        'deleteContentBackward', 'deleteContentForward',
        'deleteWordBackward', 'deleteWordForward', 'insertFromPaste'
      ]);
      if (!supported.has(event.inputType)) return;
      const data = event.inputType === 'insertLineBreak' ||
        event.inputType === 'insertParagraph' ? '\\n' :
        event.inputType === 'insertFromPaste'
          ? event.dataTransfer?.getData('text/plain') ?? event.data ?? ''
          : event.data ?? '';
      event.preventDefault();
      this.#view.applyMultiCursorInput(event.inputType, data);
      this.#extensions.handleInput({ value: this.#input.value, event });
      this.#syncFormValue();
      this.#renderGutter();
      this.#scheduleHighlight();
      this.#scheduleCompletions();
      this.#scheduleCallSignatureTooltip();
      this.#emitInput(event.inputType);
      this.#render();
    });
    this.#input.addEventListener('input', event => {
      debug.log('IME Trace', 'input', { inputType: event.inputType, isComposing: event.isComposing, composing: this.#input.isComposing, imeNavigationKey: this.#input.imeNavigationKey, start: this.#input.selectionStart, end: this.#input.selectionEnd, length: this.#input.value.length });
      // Keep provisional IME text in the native textarea. The Core document
      // is updated once, at compositionend, across every active selection.
      if (this.#input.hasPendingComposition) return;
      this.#extensions.handleInput({ value: this.#input.value, event });
      this.#view.syncFromTextarea({ deferRender: true });
      this.#syncFormValue();
      this.#renderGutter();
      this.#scheduleHighlight();
      this.#scheduleCompletions();
      this.#scheduleCallSignatureTooltip();
    });

    this.#input.addEventListener('change', () => this.#render());
    this.#input.addEventListener('click', () => {
      this.#view.syncSelectionFromTextarea();
      this.#renderGutter();
      this.#hideCompletions();
      this.#scheduleCallSignatureTooltip();
    });
    this.#input.addEventListener('keyup', event => {
      debug.log('IME Trace', 'keyup', { key: event.key, code: event.code, keyCode: event.keyCode, isComposing: event.isComposing, composing: this.#input.isComposing, imeNavigationKey: this.#input.imeNavigationKey, start: this.#input.selectionStart, end: this.#input.selectionEnd });
      // IME may end its composition event before the navigation key is released.
      // Consume that matching keyup before touching editor selection or completions.
      if (this.#input.consumeImeNavigationKey()) return;
      if (event.isComposing || this.#input.isComposing || event.key === 'Process' || event.keyCode === 229) return;
      this.#view.syncSelectionFromTextarea();
      this.#renderGutter();
      this.#scheduleCallSignatureTooltip();
      // ArrowUp/Down navigate the visible completion list. Refreshing it on
      // keyup rebuilds the popup and resets the active item to the first entry.
      // When the popup is hidden, those keys move the textarea caret normally.
      if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
        this.#hideCompletions();
      }
    });
    this.#input.addEventListener('select', () => {
      debug.log('IME Trace', 'select', { composing: this.#input.isComposing, imeNavigationKey: this.#input.imeNavigationKey, start: this.#input.selectionStart, end: this.#input.selectionEnd });
      // Selection changes can be emitted by the IME while moving conversion candidates.
      // Do not let them refresh completions during or immediately after IME navigation.
      if (this.#input.isComposing || this.#input.imeNavigationKey) return;
      this.#view.syncSelectionFromTextarea();
      this.#renderGutter();
      this.#hideCompletions();
    });

    this.#input.addEventListener('compositionstart', () => {
      // Invalidate pending async completion requests and hide the popup:
      // IME owns navigation keys until composition has fully ended.
      this.#completionRequestId++;
      this.#hideCompletions();
      this.#view.setComposing(true);
      debug.log('IME Trace', 'compositionstart', { start: this.#input.selectionStart, end: this.#input.selectionEnd, length: this.#input.value.length });
    });
    this.#input.addEventListener('compositionend', () => {
      const committedText = this.#input.takeCompositionText();
      if (committedText === null) {
        this.#view.syncToTextarea();
      } else {
        this.#view.applyMultiCursorInput('insertText', committedText);
      }
      this.#view.setComposing(false);
      this.#syncFormValue();
      this.#renderGutter();
      this.#render();
      debug.log('IME Trace', 'compositionend', { start: this.#input.selectionStart, end: this.#input.selectionEnd, length: this.#input.value.length, imeNavigationKey: this.#input.imeNavigationKey, committed: committedText !== null, selections: this.#core.selections.size });
      this.#scheduleHighlight();
      if (!this.#input.imeNavigationKey) this.#scheduleCompletions();
    });

    this.#input.addEventListener('keydown', event => {
      debug.log('IME Trace', 'keydown', { key: event.key, code: event.code, keyCode: event.keyCode, isComposing: event.isComposing, composing: this.#input.isComposing, imeNavigationKey: this.#input.imeNavigationKey, start: this.#input.selectionStart, end: this.#input.selectionEnd });
      this.#handleKeydown(event);
    });


    this.#view.actions.addEventListener('click', async event => {
      const button = event.target.closest('button[data-action]');
      if (!button) return;

      if (button.dataset.action === 'clear') {
        if (this.#input.disabled || this.#input.readOnly) return;
        this.value = '';
        this.#input.focus();
        this.#emitInput('deleteContent');
      }

      if (button.dataset.action === 'copy') {
        try {
          await navigator.clipboard.writeText(this.value);
          this.#view.setStatusText('Copied to clipboard');
        } catch {
          this.#input.select();
          this.#view.setStatusText('Select the text and copy it');
        }
      }
    });
  }


  #getEditingLanguage(source = this.#input.value, position = this.#input.selectionStart) {
    const base = this.#language;
    if (!base) return null;

    const embeddedId = base.lexer?.getEmbeddedLanguageAt?.(source, position);
    const embedded = embeddedId ? languageRegistry.get(embeddedId) : null;

    const mergeRules = (parent, child) => {
      if (!parent && !child) return undefined;
      return {
        ...parent,
        ...child,
        rules: [...(parent?.rules ?? []), ...(child?.rules ?? [])]
      };
    };

    const editor = {
      ...base.editor,
      ...embedded?.editor,
      indent: mergeRules(base.editor?.indent, embedded?.editor?.indent),
      pairs: mergeRules(base.editor?.pairs, embedded?.editor?.pairs),
      comments: mergeRules(base.editor?.comments, embedded?.editor?.comments),
      completion: { ...base.editor?.completion, ...embedded?.editor?.completion },
      formatting: { ...base.editor?.formatting, ...embedded?.editor?.formatting }
    };
    const overrides = this.#editorSettings;
    if (overrides.indent) {
      editor.indent = {
        ...editor.indent,
        ...overrides.indent,
        rules: overrides.indent.rules ?? editor.indent?.rules
      };
    }
    for (const [key, value] of Object.entries(overrides)) {
      if (key === 'indent') continue;
      const current = editor[key];
      editor[key] = current && value && typeof current === 'object' && typeof value === 'object'
        ? { ...current, ...value }
        : value;
    }
    return {
      ...base,
      editor,
      completion: embedded?.completion ?? base.completion,
      lexer: embedded?.lexer ?? base.lexer
    };
  }

  #applyMultiCursorAutoClosing(event) {
    const source = this.#input.value;
    const set = this.#core.selections.value;
    const language = this.#getEditingLanguage(source, this.#input.selectionStart);
    const rules = language?.editor?.pairs?.rules ?? [];
    if (language?.editor?.pairs?.enabled === false || !rules.length) return false;

    const literalRules = rules.filter(rule =>
      rule?.type === 'string' &&
      typeof rule.open === 'string' &&
      typeof rule.close === 'string'
    );
    if (!literalRules.length) return false;

    const offsets = set.selections.map(selection => ({
      start: this.#core.document.getOffsetAt(selection.start),
      end: this.#core.document.getOffsetAt(selection.end)
    }));

    if (event.key === 'Backspace' && offsets.every(({ start, end }) => start === end)) {
      const paired = offsets.map(({ start }) => literalRules.find(rule =>
        source.slice(start - rule.open.length, start) === rule.open &&
        source.slice(start, start + rule.close.length) === rule.close
      ));
      if (paired.every(Boolean) && paired.every(rule =>
        rule.open === paired[0].open && rule.close === paired[0].close
      )) {
        event.preventDefault();
        this.#view.applyMultiCursorInput(
          'deletePairedBackward', JSON.stringify([paired[0].open, paired[0].close])
        );
        this.#emitInput('deleteContentBackward');
        this.#render();
        this.#scheduleHighlight();
        this.#scheduleCompletions();
        return true;
      }
      return false;
    }

    if (event.key.length !== 1 || event.ctrlKey || event.metaKey || event.altKey) return false;

    const skip = literalRules.find(rule => rule.close === event.key);
    if (skip && offsets.every(({ start, end }) =>
      start === end && source.startsWith(skip.close, start)
    )) {
      event.preventDefault();
      this.#view.moveSelectionsByKey('ArrowRight');
      return true;
    }

    const pair = literalRules.find(rule => rule.open === event.key);
    if (!pair || !offsets.every(({ start, end }) => start === end)) return false;
    event.preventDefault();
    this.#view.applyMultiCursorInput('insertText', pair.open + pair.close);
    this.#view.moveSelectionsByKey('ArrowLeft');
    this.#emitInput('insertText');
    this.#render();
    this.#scheduleHighlight();
    this.#scheduleCompletions();
    return true;
  }

  #applyAutoClosing(event) {
    const textarea = this.#input;
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const source = textarea.value;
    const activeLanguage = this.#getEditingLanguage(source, start);
    const pairs = activeLanguage?.editor?.pairs;
    const rules = pairs?.rules;
    if (pairs?.enabled === false || !Array.isArray(rules) || !rules.length) return false;

    const isBackspace = event.key === 'Backspace';
    if (!isBackspace && (event.key.length !== 1 || event.ctrlKey || event.metaKey || event.altKey)) {
      return false;
    }
    // Most keydowns cannot trigger a pair rule. Avoid tokenization and parsing
    // entirely unless the key can open, close, or skip one of the configured pairs.
    if (!isBackspace && !rules.some(rule =>
      rule.type === 'string'
        ? rule.open === event.key || rule.close === event.key
        : rule.type === 'function' &&
          (rule.keys == null || rule.keys.includes(event.key) || rule.close === event.key)
    )) return false;

    const tokens = this.#getTokens(source) ?? [];
    const token = tokens.find(item => item.start < start && start < item.end) ?? null;
    const contextToken = token?.language
      ? { ...token, type: token.type.replace(new RegExp('^' + token.language + '-'), '') }
      : token;
    const context = {
      before: source.slice(0, start),
      after: source.slice(end),
      cursor: start,
      start,
      end,
      selection: source.slice(start, end),
      source,
      event,
      tokens,
      token: contextToken,
      lexer: activeLanguage?.lexer ?? this.#lexer,
      extensions: this.#extensions
    };
    // Some language rules (notably HTML attribute pairing) need the AST,
    // but ordinary JavaScript/markup pair checks do not. Resolve it on demand.
    let astResolved = false;
    let ast = null;
    Object.defineProperty(context, 'ast', {
      enumerable: true,
      get: () => {
        if (!astResolved) {
          astResolved = true;
          ast = this.#parser?.parse ? this.#getParsedSource(tokens, source)?.ast ?? null : null;
        }
        return ast;
      }
    });

    if (event.key === 'Backspace' && start === end && start > 0) {
      const rule = rules.find(item => {
        let result = null;
        if (item.type === 'string') {
          result = { open: item.open, close: item.close };
        } else if (item.type === 'function' && typeof item.match === 'function') {
          result = item.match(context);
        }
        return typeof result?.open === 'string' &&
          typeof result?.close === 'string' &&
          result.open.length > 0 && result.close.length > 0 &&
          source.slice(start - result.open.length, start) === result.open &&
          source.slice(start, start + result.close.length) === result.close;
      });
      if (rule) {
        const result = rule.type === 'string'
          ? { open: rule.open, close: rule.close }
          : rule.match(context);
        event.preventDefault();
        textarea.setRangeText('', start - result.open.length, start + result.close.length, 'end');
        this.#view.syncFromTextarea();
        this.#render();
        this.#emitInput('deleteContentBackward');
        return true;
      }
      return false;
    }

    if (event.key.length !== 1 || event.ctrlKey || event.metaKey || event.altKey) return false;

    // Typing an existing closing character skips over it for every paired rule.
    if (start === end) {
      const skipRule = rules.find(rule => {
        if (typeof rule.close !== 'string' || rule.close !== event.key) return false;
        return (rule.skipIfNext ?? true) && source.startsWith(rule.close, start);
      });
      if (skipRule) {
        event.preventDefault();
        textarea.setSelectionRange(start + skipRule.close.length, start + skipRule.close.length);
        this.#view.syncSelectionFromTextarea();
        return true;
      }
    }

    for (const rule of rules) {
      let result = null;
      if (rule.type === 'string') {
        if (rule.open !== event.key) continue;
        result = { open: rule.open, close: rule.close };
      } else if (rule.type === 'function' && typeof rule.match === 'function') {
        result = rule.match(context);
        if (!result) continue;
      } else {
        continue;
      }

      const open = typeof result.open === 'string' ? result.open : '';
      const close = typeof result.close === 'string' ? result.close : '';
      const insert = typeof result.insert === 'string'
        ? result.insert
        : open + context.selection + close;
      if (!insert) continue;

      // Skipping an existing closer must work even when the caret is inside
      // a string token (notIn applies to creating a new pair, not skipping one).
      if (start === end && (result.skipIfNext ?? rule.skipIfNext) &&
          close && source.startsWith(close, start)) {
        event.preventDefault();
        textarea.setSelectionRange(start + close.length, start + close.length);
        this.#view.syncSelectionFromTextarea();
        return true;
      }

      if (typeof rule.when === 'function' && !rule.when(context)) continue;
      if (rule.notIn?.includes(token?.type)) continue;

      event.preventDefault();
      textarea.setRangeText(insert, start, end, 'end');
      const cursorOffset = Number.isInteger(result.cursorOffset)
        ? Math.max(0, Math.min(insert.length, result.cursorOffset))
        : (open ? open.length : insert.length);
      const cursor = start + cursorOffset;
      if (open && close && context.selection && result.wrapSelection !== false) {
        textarea.setSelectionRange(cursor, cursor + context.selection.length);
      } else {
        textarea.setSelectionRange(cursor, cursor);
      }
      this.#view.syncFromTextarea();
      this.#render();
      this.#emitInput('insertText');
      return true;
    }
    return false;
  }

  #applyMultiCursorIndentation(event) {
    if (event.key !== 'Enter' || this.#core.selections.size < 2 ||
        event.ctrlKey || event.altKey || event.metaKey) return false;

    const source = this.#input.value;
    const language = this.#getEditingLanguage(source, this.#input.selectionStart);
    const config = language?.editor?.indent;
    const unit = config?.insertSpaces === false
      ? '\t'
      : ' '.repeat(Math.max(1, Math.min(8, Number(config?.tabSize) || this.#tab.length || 2)));
    const rules = Array.isArray(config?.rules) ? config.rules : [];
    const increasePattern = config?.increase;
    const decreasePattern = config?.decrease;

    const getAdjustment = (side, text, context) => {
      if (!config || config.enabled === false) return 0;
      let amount = 0;
      const pattern = side === 'increase' ? increasePattern : decreasePattern;
      if (pattern instanceof RegExp && pattern.test(text)) amount++;
      for (const rule of rules) {
        let result = null;
        if (rule.type === 'string') {
          const marker = side === 'increase' ? rule.open : rule.close;
          const matches = typeof marker === 'string' && (side === 'increase'
            ? text.trimEnd().endsWith(marker)
            : text.trimStart().startsWith(marker));
          if (matches) result = { amount: rule.indent ?? 1 };
        } else if (rule.type === 'function' && typeof rule.match === 'function') {
          result = rule.match({ ...context, side });
        }
        if (!result) continue;
        if (typeof result === 'number') amount += result;
        else if (typeof result.amount === 'number') amount += result.amount;
        else if (typeof result[side] === 'number') amount += result[side];
      }
      return Math.max(0, amount);
    };

    event.preventDefault();
    this.#view.applyMultiCursorInput('insertText', ({ start, end }) => {
      const lineStart = source.lastIndexOf('\n', start - 1) + 1;
      const nextBreak = source.indexOf('\n', end);
      const lineEnd = nextBreak < 0 ? source.length : nextBreak;
      const line = source.slice(lineStart, lineEnd);
      const leading = line.match(/^[\t ]*/)?.[0] ?? '';
      const beforeLine = source.slice(lineStart, start);
      const afterLine = source.slice(end, lineEnd);
      const baseLevel = unit.length
        ? Math.max(0, Math.floor(leading.length / unit.length))
        : 0;
      const context = {
        action: 'enter', source, line, lineStart, lineEnd,
        start, end, cursor: start, selection: source.slice(start, end),
        before: source.slice(0, start), after: source.slice(end),
        indent: leading, event, tokens: this.#getTokens(source) ?? [],
        lexer: language?.lexer ?? this.#lexer
      };
      const increase = getAdjustment('increase', beforeLine, context);
      const decrease = getAdjustment('decrease', afterLine, context);
      const betweenPair = increase > 0 && decrease > 0;
      const outerLevel = betweenPair ? baseLevel : Math.max(0, baseLevel - decrease);
      const innerLevel = Math.max(0, outerLevel + increase);
      const outerIndent = unit.repeat(outerLevel);
      const innerIndent = unit.repeat(innerLevel);
      if (betweenPair) {
        const text = '\n' + innerIndent + '\n' + outerIndent;
        return { text, cursorOffset: 1 + innerIndent.length };
      }
      const text = '\n' + unit.repeat(Math.max(0, baseLevel + increase - decrease));
      return { text, cursorOffset: text.length };
    });

    this.#extensions.handleInput({ value: this.#input.value, event });
    this.#syncFormValue();
    this.#renderGutter();
    this.#scheduleHighlight();
    this.#scheduleCompletions();
    this.#scheduleCallSignatureTooltip();
    this.#emitInput('insertLineBreak');
    this.#render();
    return true;
  }

  #applyIndentation(event) {
    const textarea = this.#input;
    const source = textarea.value;
    const start = textarea.selectionStart;
    const activeLanguage = this.#getEditingLanguage(source, start);
    const config = activeLanguage?.editor?.indent;
    if (!config || config.enabled === false) return false;
    const end = textarea.selectionEnd;
    const unit = config.insertSpaces === false
      ? '\t'
      : ' '.repeat(Math.max(1, Math.min(8, Number(config.tabSize) || this.#tab.length || 2)));
    const rules = Array.isArray(config.rules) ? config.rules : [];
    const lineStart = source.lastIndexOf('\n', start - 1) + 1;
    const endLineBreak = source.indexOf('\n', end);
    const lineEnd = endLineBreak === -1 ? source.length : endLineBreak;
    const line = source.slice(lineStart, lineEnd);
    const leading = line.match(/^[\t ]*/)?.[0] ?? '';
    const context = {
      action: event.key === 'Enter' ? 'enter' : 'tab',
      before: source.slice(0, start),
      after: source.slice(end),
      cursor: start,
      start,
      end,
      selection: source.slice(start, end),
      source,
      line,
      lineStart,
      lineEnd,
      indent: leading,
      event,
      tokens: this.#getTokens(source) ?? [],
      lexer: activeLanguage?.lexer ?? this.#lexer
    };

    const getAdjustment = (side, text) => {
      let amount = 0;
      const pattern = config[side];
      if (pattern instanceof RegExp && pattern.test(text)) amount++;
      for (const rule of rules) {
        let result = null;
        if (rule.type === 'string') {
          const marker = side === 'increase' ? rule.open : rule.close;
          const matches = typeof marker === 'string' && (side === 'increase'
            ? text.trimEnd().endsWith(marker)
            : text.trimStart().startsWith(marker));
          if (matches) result = { amount: rule.indent ?? 1 };
        } else if (rule.type === 'function' && typeof rule.match === 'function') {
          result = rule.match({ ...context, side });
        }
        if (!result) continue;
        if (typeof result === 'number') amount += result;
        else if (typeof result.amount === 'number') amount += result.amount;
        else if (typeof result[side] === 'number') amount += result[side];
      }
      return Math.max(0, amount);
    };

    if (event.key === 'Enter') {
      if (event.ctrlKey || event.altKey || event.metaKey) return false;
      const beforeLine = source.slice(lineStart, start);
      const afterLine = source.slice(end, lineEnd);
      const increase = getAdjustment('increase', beforeLine);
      const decrease = getAdjustment('decrease', afterLine);
      const baseLevel = Math.max(0, Math.floor(leading.length / unit.length));
      const betweenPair = increase > 0 && decrease > 0;
      const outerLevel = betweenPair ? baseLevel : Math.max(0, baseLevel - decrease);
      const innerLevel = Math.max(0, outerLevel + increase);
      const outerIndent = unit.repeat(outerLevel);
      const innerIndent = unit.repeat(innerLevel);
      const insert = betweenPair
        ? '\n' + innerIndent + '\n' + outerIndent
        : '\n' + unit.repeat(Math.max(0, baseLevel + increase - decrease));
      event.preventDefault();
      textarea.setRangeText(insert, start, end, 'end');
      const cursor = start + (betweenPair ? 1 + innerIndent.length : insert.length);
      textarea.setSelectionRange(cursor, cursor);
      this.#view.syncFromTextarea();
      this.#render();
      this.#emitInput('insertLineBreak');
      return true;
    }

    if (event.key === 'Backspace' && start === end && start === lineStart + leading.length &&
        leading.length > 0 && !event.ctrlKey && !event.altKey && !event.metaKey) {
      const remove = leading.endsWith('\t') ? 1 : Math.min(unit.length, leading.length % unit.length || unit.length);
      event.preventDefault();
      textarea.setRangeText('', start - remove, start, 'end');
      this.#view.syncFromTextarea();
      this.#render();
      this.#emitInput('deleteContentBackward');
      return true;
    }

    if (event.key !== 'Tab' || event.ctrlKey || event.altKey || event.metaKey) return false;
    event.preventDefault();

    const firstLineStart = source.lastIndexOf('\n', start - 1) + 1;
    const lastLineBreak = source.indexOf('\n', end);
    const lastLineEnd = lastLineBreak === -1 ? source.length : lastLineBreak;
    const selected = source.slice(start, end);
    const multiLine = selected.includes('\n') || source.slice(firstLineStart, start).trim() === '' && end > start && source.slice(start, lastLineEnd).includes('\n');

    if (!event.shiftKey && !multiLine) {
      textarea.setRangeText(unit, start, end, 'end');
      this.#view.syncFromTextarea();
      this.#render();
      this.#emitInput('insertText');
      return true;
    }

    const blockStart = firstLineStart;
    const block = source.slice(blockStart, lastLineEnd);
    const lines = block.split('\n');
    const changed = lines.map(value => {
      if (event.shiftKey) {
        if (value.startsWith('\t')) return value.slice(1);
        const count = value.match(/^ */)?.[0].length ?? 0;
        return value.slice(Math.min(count, unit.length));
      }
      return unit + value;
    }).join('\n');
    textarea.setRangeText(changed, blockStart, lastLineEnd, 'end');
    const delta = changed.length - block.length;
    textarea.setSelectionRange(
      Math.max(blockStart, start + (event.shiftKey ? Math.min(0, delta) : unit.length)),
      Math.max(blockStart, end + delta)
    );
    this.#view.syncFromTextarea();
    this.#render();
    this.#emitInput('insertText');
    return true;
  }

  #toggleComment() {
    const textarea = this.#input;
    const source = textarea.value;
    const selectionStart = textarea.selectionStart;
    const selectionEnd = textarea.selectionEnd;
    const direction = textarea.selectionDirection;
    const activeLanguage = this.#getEditingLanguage(source, selectionStart);
    const comments = activeLanguage?.editor?.comments;
    const rules = comments?.rules;
    if (comments?.enabled === false || !Array.isArray(rules) || !rules.length) return false;

    // Comment syntax is supplied by language rules, just like auto-closing pairs.
    // The editor only interprets the generic result contract.
    const tokens = this.#getTokens(source) ?? [];
    const token = tokens.find(item => item.start < selectionStart && selectionStart < item.end) ?? null;
    const contextToken = token?.language
      ? { ...token, type: token.type.replace(new RegExp('^' + token.language + '-'), '') }
      : token;
    const context = {
      before: source.slice(0, selectionStart),
      after: source.slice(selectionEnd),
      cursor: selectionStart,
      start: selectionStart,
      end: selectionEnd,
      selection: source.slice(selectionStart, selectionEnd),
      source,
      tokens,
      token: contextToken,
      lexer: activeLanguage?.lexer ?? this.#lexer,
      language: activeLanguage,
      extensions: this.#extensions
    };

    const provided = rules
      .filter(rule => rule?.type === 'function' && typeof rule.match === 'function')
      .map(rule => rule.match(context))
      .filter(result => result && typeof result === 'object');
    if (!provided.length) return false;

    const config = Object.assign({}, ...provided);
    const lineComment = typeof config.line === 'string' && config.line.length
      ? config.line : null;
    const block = Array.isArray(config.block) && config.block.length === 2 &&
      config.block.every(part => typeof part === 'string' && part.length)
        ? config.block : null;
    if (!lineComment && !block) return false;

    const hasCommentToken = (start, end, marker) => tokens.some(item =>
      item.type === 'comment' && item.start === start &&
      (end == null || item.end === end) && item.value.startsWith(marker)
    );

    if (lineComment) {
      const lineStart = source.lastIndexOf('\n', selectionStart - 1) + 1;
      const selectionEndsAtLineStart = selectionEnd > selectionStart &&
        source[selectionEnd - 1] === '\n';
      const lastPosition = selectionEndsAtLineStart ? selectionEnd - 1 : selectionEnd;
      const nextBreak = source.indexOf('\n', lastPosition);
      const lineEnd = nextBreak < 0 ? source.length : nextBreak;
      const lines = source.slice(lineStart, lineEnd).split('\n');
      const targets = [];
      let offset = lineStart;

      for (const line of lines) {
        const indent = line.match(/^[\t ]*/)?.[0] ?? '';
        if (line.slice(indent.length).trim()) {
          const markerOffset = offset + indent.length;
          const commented = hasCommentToken(markerOffset, null, lineComment) ||
            (!tokens.length && line.startsWith(lineComment, indent.length));
          targets.push({ offset: markerOffset, line, indentLength: indent.length, commented });
        }
        offset += line.length + 1;
      }
      if (!targets.length) return false;

      const remove = targets.every(target => target.commented);
      const padding = typeof config.linePadding === 'string' ? config.linePadding : ' ';
      const edits = targets
        .filter(target => remove ? target.commented : !target.commented)
        .map(({ offset, line, indentLength }) => {
          if (!remove) return { offset, removeLength: 0, insert: lineComment + padding };
          const existingPadding = line.startsWith(lineComment + padding, indentLength);
          return {
            offset,
            removeLength: lineComment.length + (existingPadding ? padding.length : 0),
            insert: ''
          };
        });

      const mapOffset = (position, includeAt) => {
        let delta = 0;
        for (const edit of edits) {
          if (edit.offset < position || (includeAt && edit.offset === position)) {
            if (position < edit.offset + edit.removeLength) return edit.offset + delta;
            delta += edit.insert.length - edit.removeLength;
          }
        }
        return position + delta;
      };

      let updated = source;
      for (const edit of [...edits].reverse()) {
        updated = updated.slice(0, edit.offset) + edit.insert +
          updated.slice(edit.offset + edit.removeLength);
      }
      textarea.value = updated;
      const collapsed = selectionStart === selectionEnd;
      const nextStart = mapOffset(selectionStart, collapsed);
      const nextEnd = mapOffset(selectionEnd, true);
      textarea.setSelectionRange(nextStart, nextEnd, collapsed ? 'none' : direction);
    } else if (block) {
      const [open, close] = block;
      const hasSelection = selectionStart !== selectionEnd;
      const lineStart = source.lastIndexOf('\n', selectionStart - 1) + 1;
      const lineEndIndex = source.indexOf('\n', selectionStart);
      const lineEnd = lineEndIndex < 0 ? source.length : lineEndIndex;
      const from = hasSelection ? selectionStart :
        lineStart + (source.slice(lineStart, lineEnd).match(/^[\t ]*/)?.[0].length ?? 0);
      const to = hasSelection ? selectionEnd : lineEnd;
      const selected = source.slice(from, to);

      const blockPadding = typeof config.blockPadding === 'string'
        ? config.blockPadding : '';
      // A block comment may contain text that the lexer treats as the end of
      // the comment (Markup comments cannot nest). When the user's selection
      // explicitly includes both delimiters, unwrap that outer pair instead
      // of requiring the comment token to end at the selection boundary.
      const startsWithCommentToken = tokens.some(item =>
        item.type === 'comment' && item.start === from && item.value.startsWith(open)
      );
      const alreadyWrapped = selected.startsWith(open) && selected.endsWith(close) &&
        (startsWithCommentToken || !tokens.length);
      const body = alreadyWrapped
        ? selected.slice(open.length, selected.length - close.length)
        : selected;
      const hasPadding = blockPadding && body.startsWith(blockPadding) &&
        body.endsWith(blockPadding);
      const emptyContent = typeof config.emptyBlockContent === 'string'
        ? config.emptyBlockContent : ' ';
      const replacement = alreadyWrapped
        ? hasPadding
          ? body.slice(blockPadding.length, -blockPadding.length)
          : body
        : selected.length
          ? open + blockPadding + selected + blockPadding + close
          : open + emptyContent + close;

      textarea.setRangeText(replacement, from, to, 'select');
      if (!hasSelection) {
        const cursor = from + replacement.length;
        textarea.setSelectionRange(cursor, cursor);
      }
    } else {
      return false;
    }

    this.#view.syncFromTextarea();
    this.#render();
    this.#emitInput('insertText');
    return true;
  }

  #handleKeydown(event) {
    if (event.isComposing || this.#input.isComposing || event.key === 'Process') return;

    // Handle word deletion explicitly: browsers differ in whether Ctrl/Meta+Backspace
    // emits deleteWordBackward or deleteContentBackward in beforeinput.
    if (!this.#input.readOnly && !this.#input.disabled &&
        this.#core.selections.size > 1 &&
        (event.ctrlKey || event.metaKey) && !event.altKey &&
        (event.key === 'Backspace' || event.key === 'Delete')) {
      event.preventDefault();
      this.#view.applyMultiCursorInput(
        event.key === 'Backspace' ? 'deleteWordBackward' : 'deleteWordForward'
      );
      this.#syncFormValue();
      this.#renderGutter();
      this.#scheduleHighlight();
      this.#emitInput(event.key === 'Backspace' ? 'deleteContentBackward' : 'deleteContentForward');
      this.#render();
      return;
    }

    if (!this.#input.readOnly && !this.#input.disabled &&
        (event.ctrlKey || event.metaKey) && !event.altKey &&
        event.key.toLowerCase() === 'd') {
      event.preventDefault();
      this.#view.addNextOccurrence();
      return;
    }
    if (!this.#input.readOnly && !this.#input.disabled &&
        (event.ctrlKey || event.metaKey) && event.altKey &&
        (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      event.preventDefault();
      this.#view.addCursorOnAdjacentLine(event.key === 'ArrowUp' ? -1 : 1);
      return;
    }
    if (event.key === 'Escape' && this.#core.selections.size > 1) {
      event.preventDefault();
      this.#core.selections.clearToPrimary();
      this.#view.syncToTextarea();
      return;
    }

    const isCommentShortcutKey = event.code === 'Slash' ||
      event.code === 'NumpadDivide' || event.key === '/' ||
      event.key === '?' || event.keyCode === 191;

    if ((event.ctrlKey || event.metaKey) && !event.altKey &&
        isCommentShortcutKey &&
        !this.#input.readOnly && !this.#input.disabled) {
      // Claim the shortcut even when the active language has no comment syntax,
      // so the browser does not consume it as a global shortcut.
      event.preventDefault();
      this.#core.keybindings.dispatch('ctrl+/', this.#core.commands, {
        editor: this, core: this.#core, readOnly: this.#input.readOnly,
        disabled: this.#input.disabled
      });
      return;
    }

    if (!this.#input.readOnly && !this.#input.disabled &&
        this.#core.selections.size > 1 && this.#applyMultiCursorAutoClosing(event)) return;
    if (!this.#input.readOnly && !this.#input.disabled && this.#applyAutoClosing(event)) return;

    // A visible completion list owns Tab before extensions such as TabStops.
    // When no list is open, extensions keep their normal chance to handle Tab.
    if (!event.ctrlKey && !event.metaKey &&
        this.#completionPopup.visible && event.key === 'Tab') {
      event.preventDefault();
      this.#selectCompletion();
      return;
    }

    if (!this.#input.readOnly && !this.#input.disabled && this.#extensions.handleKeydown({
      event, editor: this,
      syncSelection: () => this.#view.syncSelectionFromTextarea()
    })) return;

    if (!event.ctrlKey && !event.metaKey && this.#completionPopup.visible) {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        this.#moveCompletionSelection(1);
        return;
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        this.#moveCompletionSelection(-1);
        return;
      }
      // Enter always keeps its normal editor behavior (newline).
      if (event.key === 'Escape') {
        event.preventDefault();
        this.#hideCompletions();
        return;
      }
    }

    if (this.#core.selections.size > 1 &&
        ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key) &&
        !event.isComposing && !this.#input.isComposing) {
      event.preventDefault();
      this.#view.moveSelectionsByKey(event.key, {
        shift: event.shiftKey, ctrl: event.ctrlKey,
        meta: event.metaKey, alt: event.altKey
      });
      return;
    }

    if ((event.ctrlKey || event.metaKey) && event.code === 'Space') {
      event.preventDefault();
      this.#updateCompletions(true);
      return;
    }

    if ((event.ctrlKey || event.metaKey) && !event.altKey &&
        !this.#input.readOnly && !this.#input.disabled) {
      const modifier = event.metaKey ? 'meta' : 'ctrl';
      const key = [modifier, event.shiftKey ? 'shift' : null, event.key.toLowerCase()]
        .filter(Boolean).join('+');
      const dispatched = this.#core.keybindings.dispatch(key, this.#core.commands, {
        editor: this, core: this.#core, readOnly: this.#input.readOnly,
        disabled: this.#input.disabled
      });
      if (dispatched.handled) {
        event.preventDefault();
        return;
      }
    }

    if (!this.#input.readOnly && !this.#input.disabled &&
        this.#applyMultiCursorIndentation(event)) return;
    if (!this.#input.readOnly && !this.#input.disabled && this.#applyIndentation(event)) return;

    if (event.key !== 'Tab' && event.key !== 'Enter') return;
    if (this.#input.readOnly || this.#input.disabled) return;

    const textarea = this.#input;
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
