/**
 * EditorView — DOM presentation and Core adapter for Editor2.
 *
 * Owns the editor surface, visual rendering, and synchronization between
 * the DOM input control and the language-independent EditorCore.
 */
import { TextAreaInput } from '../input/textarea-input.js';
import { Selection } from '../core/selection.js';
import { SelectionSet } from '../core/selection-set.js';
import { EditorViewModel } from '../core/view-model.js';
import { debug } from '../debug.js';
import { rendererRegistry } from '../renderers/index.js';

let nextEditorInputId = 0;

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
      --one-fold-placeholder-bg: rgba(127,127,127,.12);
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
    .gutter-line {
      display: flex;
      align-items: center;
      justify-content: flex-end;
      gap: 3px;
      min-height: 1.55em;
    }
    .gutter-line.active { color: var(--one-fg); }
    .gutter-fold {
      flex: 0 0 16px;
      width: 16px;
      height: 20px;
      padding: 0;
      color: var(--one-gutter);
      font: 15px/1 ui-monospace, monospace;
      opacity: .8;
    }
    .gutter-fold:hover { color: var(--one-fg); }
    .gutter-fold[hidden] { display: none; }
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
      cursor: default;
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
      cursor: inherit;
      tab-size: 2;
      white-space: pre;
      overflow-x: auto;
      overflow-y: hidden;
      scrollbar-width: none;
      overscroll-behavior: contain;
    }
    .highlight {
      z-index: 0;
      color: var(--one-fg);
      pointer-events: none;
      background: transparent;
    }
    .surface.plain .highlight { display: none; }
    .surface > textarea::-webkit-scrollbar { display: none; }
    .scrollbar {
      position: absolute; z-index: 4; top: 0; right: 1px; bottom: 0;
      width: 10px; pointer-events: auto; touch-action: none; opacity: .55;
    }
    .scrollbar:hover, .scrollbar.dragging { opacity: 1; }
    .scrollbar-thumb {
      position: absolute; top: 0; right: 1px; width: 7px; min-height: 24px;
      border-radius: 8px; background: var(--one-muted); opacity: .65; cursor: grab;
    }
    .scrollbar.dragging .scrollbar-thumb { cursor: grabbing; opacity: .9; }
    .surface.composing .highlight { visibility: visible; }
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
    .surface.canvas-renderer.composing .highlight { visibility: hidden; }
    .surface.canvas-renderer.composing textarea {
      color: var(--one-fg);
      -webkit-text-fill-color: var(--one-fg);
      caret-color: var(--one-fg);
    }
    .surface.canvas-renderer.composing textarea::selection {
      color: transparent;
      -webkit-text-fill-color: transparent;
      background: transparent;
    }
    textarea {
      z-index: 1;
      cursor: inherit;
      resize: none;
      color: transparent;
      -webkit-text-fill-color: transparent;
      caret-color: var(--one-fg);
      background: transparent;
      appearance: none;
    }
    .surface.text-cursor, .surface.text-cursor textarea { cursor: text; }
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
          <div class="gutter"></div>
          <div class="surface">
            <textarea spellcheck="false" autocapitalize="off" autocomplete="off"
              autocorrect="off" wrap="off" part="input"></textarea>
          <div class="scrollbar" aria-hidden="true"><div class="scrollbar-thumb"></div></div>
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
  #renderFrame = 0;
  #renderPending = false;
  #renderCallback = null;
  #rendering = false;
  #handleInputSelectionChange = () => {
    // The textarea event is already delivered after its caret has moved.
    // Sync immediately: another animation-frame delay makes the Canvas caret
    // visibly trail keyboard navigation by one frame.
    if (this.#root.activeElement !== this.#textarea || this.#input.isComposing) return;
    this.syncSelectionFromTextarea();
    this.renderGutter();
  };
  #lineCount = 0;
  #activeLine = 0;
  #viewModel = new EditorViewModel();
  #gutterLines = [];
  #scrollbar;
  #scrollbarThumb;
  #visualScrollTop = 0;
  #scrollDrag = null;
  #pointerSelection = null;
  #onRender;
  #getWordRange;
  #getLineRange;
  #onFoldToggle;
  #onHover;
  #onHoverEnd;

  constructor({ root, core, renderer = 'canvas', onRender = () => {}, getWordRange = () => null, getLineRange = () => null, onFoldToggle = () => {}, onHover = () => {}, onHoverEnd = () => {} } = {}) {
    if (!root || !core?.document || !core?.selections) {
      throw new TypeError('EditorView requires a ShadowRoot and an EditorCore');
    }
    if (typeof onRender !== 'function' || typeof getWordRange !== 'function' || typeof getLineRange !== 'function' || typeof onFoldToggle !== 'function' || typeof onHover !== 'function' || typeof onHoverEnd !== 'function') {
      throw new TypeError('EditorView callbacks must be functions');
    }

    this.#root = root;
    this.#core = core;
    this.#onRender = onRender;
    this.#getWordRange = getWordRange;
    this.#getLineRange = getLineRange;
    this.#onFoldToggle = onFoldToggle;
    this.#onHover = onHover;
    this.#onHoverEnd = onHoverEnd;
    root.innerHTML = `<style>${STYLE}</style>${MARKUP}`;

    this.#textarea = root.querySelector('textarea');
    if (!this.#textarea.id) this.#textarea.id = `com-editor-input-${++nextEditorInputId}`;
    if (!this.#textarea.name) this.#textarea.name = this.#textarea.id;
    this.#input = new TextAreaInput({ element: this.#textarea, core: this.#core });
    this.#surface = root.querySelector('.surface');
    this.#gutter = root.querySelector('.gutter');
    this.#gutter.addEventListener('pointerdown', event => {
      if (event.target.closest?.('button[data-fold-id]')) event.preventDefault();
    });
    this.#gutter.addEventListener('click', event => {
      const button = event.target.closest?.('button[data-fold-id]');
      if (!button) return;
      event.preventDefault();
      event.stopPropagation();
      this.#onFoldToggle(button.dataset.foldId);
    });
    this.#status = root.querySelector('.status');
    this.#language = root.querySelector('.language');
    this.#actions = root.querySelector('.actions');
    this.setRenderer(renderer);
    if (typeof ResizeObserver === 'function') {
      this.#resizeObserver = new ResizeObserver(() => {
        this.#renderer?.resize();
        this.syncScroll();
      });
      this.#resizeObserver.observe(root.querySelector('.surface'));
    }
    this.#scrollbar = root.querySelector('.scrollbar');
    this.#scrollbarThumb = root.querySelector('.scrollbar-thumb');
    this.#textarea.addEventListener('scroll', () => {
      this.#renderer?.setViewport({ scrollLeft: this.#textarea.scrollLeft });
    });
    this.#surface.addEventListener('pointerdown', event => {
      if (event.button !== 0 || event.isPrimary === false ||
          event.target.closest?.('button, .scrollbar')) return;
      const hit = this.#renderer?.getPositionAtCoordinates?.(
        event.clientX, event.clientY
      );
      if (!hit || !Number.isInteger(hit.offset)) return;

      event.preventDefault();
      this.#textarea.focus({ preventScroll: true });
      if (event.altKey) {
        const position = this.#core.document.getPositionAt(hit.offset);
        this.#core.selections.add(Selection.cursor(position));
        this.#input.syncToInput();
        this.#syncRenderSelection();
        this.renderGutter();
        return;
      }
      this.#core.selections.clearToPrimary();
      this.#pointerSelection = {
        pointerId: event.pointerId,
        anchor: hit.offset
      };
      this.#surface.setPointerCapture?.(event.pointerId);
      const position = this.#core.document.getPositionAt(hit.offset);
      this.#core.selections.setPrimary(Selection.cursor(position), 'pointer');
      this.#input.syncToInput();
      this.#syncRenderSelection();
      this.renderGutter();
    });
    this.#surface.addEventListener('dblclick', event => {
      if (event.button !== 0 || event.target.closest?.('button, .scrollbar')) return;
      const hit = this.#renderer?.getPositionAtCoordinates?.(
        event.clientX, event.clientY
      );
      if (!hit || !Number.isInteger(hit.offset)) return;
      const range = this.#getWordRange(hit.offset);
      if (!range || !Number.isInteger(range.start) ||
          !Number.isInteger(range.end) || range.end <= range.start) return;

      event.preventDefault();
      this.#pointerSelection = null;
      this.#textarea.focus({ preventScroll: true });
      const anchor = this.#core.document.getPositionAt(range.start);
      const active = this.#core.document.getPositionAt(range.end);
      this.#core.selections.setPrimary(new Selection(anchor, active), 'pointer-word-selection');
      this.#input.syncToInput();
      this.#syncRenderSelection();
      this.renderGutter();
    });
    this.#surface.addEventListener('click', event => {
      if (event.button !== 0 || event.detail < 3 ||
          event.target.closest?.('button, .scrollbar')) return;
      const hit = this.#renderer?.getPositionAtCoordinates?.(
        event.clientX, event.clientY
      );
      if (!hit || !Number.isInteger(hit.offset)) return;
      const range = this.#getLineRange(hit.offset);
      if (!range || !Number.isInteger(range.start) ||
          !Number.isInteger(range.end) || range.end < range.start) return;

      event.preventDefault();
      this.#pointerSelection = null;
      this.#textarea.focus({ preventScroll: true });
      const anchor = this.#core.document.getPositionAt(range.start);
      const active = this.#core.document.getPositionAt(range.end);
      this.#core.selections.setPrimary(new Selection(anchor, active), 'pointer-line-selection');
      this.#input.syncToInput();
      this.#syncRenderSelection();
      this.renderGutter();
    });
    this.#surface.addEventListener('pointermove', event => {
      if (event.pointerType === 'mouse' && !this.#pointerSelection) {
        const hoverHit = this.#renderer?.getPositionAtCoordinates?.(event.clientX, event.clientY);
        const source = this.#core.document.getText();
        const offset = hoverHit?.offset;
        const overText = Number.isInteger(offset) && offset >= 0 &&
          offset < source.length && source[offset] !== '\\n' && source[offset] !== '\\r';
        this.#surface.classList.toggle('text-cursor', overText);
        if (hoverHit && Number.isInteger(offset)) this.#onHover(offset, event);
        else this.#onHoverEnd();
      }
      const drag = this.#pointerSelection;
      if (!drag || drag.pointerId !== event.pointerId) return;
      const hit = this.#renderer?.getPositionAtCoordinates?.(
        event.clientX, event.clientY
      );
      if (!hit || !Number.isInteger(hit.offset)) return;
      event.preventDefault();
      const anchor = this.#core.document.getPositionAt(drag.anchor);
      const active = this.#core.document.getPositionAt(hit.offset);
      this.#core.selections.setPrimary(new Selection(anchor, active), 'pointer-selection');
      this.#input.syncToInput();
      this.#syncRenderSelection();
      this.renderGutter();
    });
    this.#surface.addEventListener('pointerleave', () => {
      this.#surface.classList.remove('text-cursor');
      this.#onHoverEnd();
    });
    const finishPointerSelection = event => {
      if (!this.#pointerSelection ||
          this.#pointerSelection.pointerId !== event.pointerId) return;
      this.#pointerSelection = null;
      if (this.#surface.hasPointerCapture?.(event.pointerId)) {
        this.#surface.releasePointerCapture(event.pointerId);
      }
    };
    this.#surface.addEventListener('pointerup', finishPointerSelection);
    this.#surface.addEventListener('pointercancel', finishPointerSelection);
    this.#surface.addEventListener('fold-toggle', event => {
      const id = event.detail?.id;
      if (!id || !this.expandFold(id)) return;
    });
    this.#surface.addEventListener('wheel', event => {
      if (event.ctrlKey || event.deltaY === 0) return;
      event.preventDefault();
      this.#setVisualScrollTop(this.#visualScrollTop + event.deltaY);
    }, { passive: false });
    this.#scrollbar.addEventListener('pointerdown', event => {
      const metrics = this.#renderer?.getScrollMetrics?.();
      if (!metrics || metrics.maxScrollTop <= 0) return;
      const bounds = this.#scrollbar.getBoundingClientRect();
      const thumbBounds = this.#scrollbarThumb.getBoundingClientRect();
      if (event.target !== this.#scrollbarThumb) {
        this.#setVisualScrollTop(
          (event.clientY - bounds.top) / Math.max(1, bounds.height) * metrics.maxScrollTop
        );
        return;
      }
      this.#scrollDrag = {
        pointerId: event.pointerId, startY: event.clientY,
        startScroll: this.#visualScrollTop, trackHeight: bounds.height,
        thumbHeight: thumbBounds.height, maxScroll: metrics.maxScrollTop
      };
      this.#scrollbar.classList.add('dragging');
      this.#scrollbar.setPointerCapture(event.pointerId);
    });
    this.#scrollbar.addEventListener('pointermove', event => {
      if (!this.#scrollDrag || this.#scrollDrag.pointerId !== event.pointerId) return;
      const drag = this.#scrollDrag;
      const travel = Math.max(1, drag.trackHeight - drag.thumbHeight);
      this.#setVisualScrollTop(drag.startScroll +
        (event.clientY - drag.startY) / travel * drag.maxScroll);
    });
    const endScrollDrag = event => {
      if (!this.#scrollDrag || this.#scrollDrag.pointerId !== event.pointerId) return;
      this.#scrollDrag = null;
      this.#scrollbar.classList.remove('dragging');
    };
    this.#scrollbar.addEventListener('pointerup', endScrollDrag);
    this.#scrollbar.addEventListener('pointercancel', endScrollDrag);
    this.#textarea.addEventListener('keydown', event => {
      if ((event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') ||
          event.shiftKey || event.ctrlKey || event.altKey || event.metaKey ||
          this.#input.isComposing) return;

      const selection = this.#core.selections.primary;
      if (!selection.isEmpty) return;
      const caret = this.#core.document.getOffsetAt(selection.active);
      const source = this.#core.document.getText();
      let target = -1;

      for (const range of this.#viewModel.collapsedRanges ?? []) {
        const startLineEnd = this.#viewModel.getLineEnd(range.startLine);
        const endLineStart = this.#viewModel.getLineStart(range.endLine);
        const endLineEnd = this.#viewModel.getLineEnd(range.endLine);
        const closingLine = source.slice(endLineStart, endLineEnd);
        const closingOffset = endLineStart + closingLine.length - closingLine.trimStart().length;

        if (event.key === 'ArrowRight' && caret === startLineEnd) {
          target = closingOffset;
          break;
        }
        if (event.key === 'ArrowLeft' && caret === closingOffset) {
          target = startLineEnd;
          break;
        }
      }

      if (target < 0) return;
      event.preventDefault();
      const position = this.#core.document.getPositionAt(target);
      this.#core.selections.setPrimary(Selection.cursor(position), 'fold-navigation');
      this.#input.syncToInput();
      this.#syncRenderSelection();
      this.renderGutter();
    });
    this.#textarea.addEventListener('focus', () => this.#syncRenderSelection());
    this.#textarea.addEventListener('blur', () => {
      // Blur updates caret visibility only. It must not expand a folded range
      // or move the viewport to a caret that is no longer being edited.
      this.#syncRenderSelection(false, {
        revealActiveLine: false,
        expandHiddenRange: false
      });
    });

    this.connect();
  }

  get core() { return this.#core; }
  get textarea() { return this.#textarea; }
  get input() { return this.#input; }
  get actions() { return this.#actions; }
  get rendererId() { return this.#rendererId; }
  getCursorCoordinates(offset = this.#textarea.selectionStart) {
    return this.#renderer?.getCursorCoordinates?.(offset) ?? null;
  }
  getPositionAtCoordinates(x, y) {
    return this.#renderer?.getPositionAtCoordinates?.(x, y) ?? null;
  }

  setRenderer(id = 'canvas') {
    const key = String(id || 'canvas').trim().toLowerCase();
    const RendererClass = rendererRegistry.get(key);
    if (!RendererClass) throw new Error(`Unknown renderer: ${key}`);
    if (this.#rendererId === key && this.#renderer) return this;
    if (this.#renderFrame) cancelAnimationFrame(this.#renderFrame);
    this.#renderFrame = 0;
    this.#renderPending = false;
    this.#renderCallback = null;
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
        this.scheduleRender();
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

  addSelectionAtOffset(offset) {
    const position = this.#core.document.getPositionAt(
      Math.max(0, Math.min(this.#core.document.length, offset))
    );
    this.#core.selections.add(Selection.cursor(position));
    this.#input.syncToInput();
    this.#syncRenderSelection();
    this.renderGutter();
    return this;
  }

  addNextOccurrence() {
    const document = this.#core.document;
    const source = document.getText();
    const primary = this.#core.selections.primary;
    let start = document.getOffsetAt(primary.start);
    let end = document.getOffsetAt(primary.end);
    if (start === end) {
      const word = this.#getWordRange(start);
      if (!word || !Number.isInteger(word.start) ||
          !Number.isInteger(word.end) || word.end <= word.start) return false;
      this.#core.selections.setPrimary(new Selection(
        document.getPositionAt(word.start),
        document.getPositionAt(word.end)
      ), 'select-occurrence');
      this.#input.syncToInput();
      this.#syncRenderSelection();
      this.renderGutter();
      return true;
    }
    const needle = source.slice(start, end);
    if (!needle) return false;
    let match = source.indexOf(needle, end);
    if (match < 0) match = source.indexOf(needle, 0);
    if (match < 0 || (match < end && match + needle.length > start)) return false;
    this.#core.selections.add(new Selection(
      document.getPositionAt(match),
      document.getPositionAt(match + needle.length)
    ), { primary: true });
    this.#input.syncToInput();
    this.#syncRenderSelection();
    this.renderGutter();
    return true;
  }

  addCursorOnAdjacentLine(direction) {
    const document = this.#core.document;
    const primary = this.#core.selections.primary;
    const active = document.getOffsetAt(primary.active);
    const position = document.getPositionAt(active);
    const line = position.line + Math.sign(direction);
    if (line < 0 || line >= document.lineCount) return false;
    const target = document.getOffsetAt({
      line,
      character: Math.min(position.character, document.getLine(line).length)
    });
    this.addSelectionAtOffset(target);
    this.#core.selections.set(
      this.#core.selections.value.withPrimary(this.#core.selections.size - 1),
      'add-line-cursor'
    );
    this.#input.syncToInput();
    this.#syncRenderSelection();
    return true;
  }

  applyMultiCursorInput(inputType, data = '') {
    const document = this.#core.document;
    const source = document.getText();
    const rawSelections = this.#core.selections.value.selections.map((selection, index) => {
      const anchor = document.getOffsetAt(selection.anchor);
      const active = document.getOffsetAt(selection.active);
      let start = Math.min(anchor, active);
      let end = Math.max(anchor, active);
      const result = typeof data === 'function'
        ? data({ selection, index, start, end, source })
        : data;
      let text = result && typeof result === 'object' && !Array.isArray(result)
        ? String(result.text ?? '')
        : String(result ?? '');
      let cursorOffset = result && typeof result === 'object' &&
        Number.isInteger(result.cursorOffset)
          ? Math.max(0, Math.min(text.length, result.cursorOffset))
          : text.length;
      if (inputType === 'deletePairedBackward') text = '';
      if (inputType === 'deletePairedBackward' && start === end) {
        const [open, close] = JSON.parse(String(data || '[]'));
        if (typeof open === 'string' && typeof close === 'string' &&
            source.slice(start - open.length, start) === open &&
            source.slice(start, start + close.length) === close) {
          start -= open.length;
          end += close.length;
        }
      } else if (
        (inputType === 'deleteContentBackward' || inputType === 'deleteWordBackward') &&
        start === end && start > 0
      ) {
        if (inputType === 'deleteWordBackward') {
          // Match the browser's word-delete intent instead of treating Ctrl+Backspace
          // as a one-code-point deletion.
          const before = source.slice(0, start);
          const match = before.match(/[\\s\\p{L}\\p{N}_$]+$/u);
          start = match ? start - match[0].length : start - 1;
        } else {
          const previous = source.codePointAt(start - (start > 1 &&
            source.charCodeAt(start - 1) >= 0xDC00 &&
            source.charCodeAt(start - 1) <= 0xDFFF ? 2 : 1));
          start -= previous > 0xFFFF ? 2 : 1;
        }
      }
      if (
        (inputType === 'deleteContentForward' || inputType === 'deleteWordForward') &&
        start === end && end < source.length
      ) {
        if (inputType === 'deleteWordForward') {
          const after = source.slice(end);
          const match = after.match(/^[\\s\\p{L}\\p{N}_$]+/u);
          end += match ? match[0].length : 1;
        } else {
          const next = source.codePointAt(end);
          end += next > 0xFFFF ? 2 : 1;
        }
      }
      return { start, end, text, cursorOffset, indices: [index] };
    }).sort((a, b) => a.start - b.start || a.end - b.end);

    // Coalesce duplicate or overlapping selections instead of silently falling
    // back to the browser's native single-cursor input.
    const groups = [];
    for (const item of rawSelections) {
      const previous = groups.at(-1);
      if (previous && (
        item.start < previous.end ||
        item.start === previous.start ||
        (item.start === previous.end && item.start === item.end && previous.start === previous.end)
      )) {
        previous.end = Math.max(previous.end, item.end);
        previous.indices.push(...item.indices);
      } else {
        groups.push({ ...item, indices: [...item.indices] });
      }
    }

    const nextOffsets = new Map();
    let shift = 0;
    for (const group of groups) {
      const nextOffset = group.start + shift + Math.min(group.cursorOffset, group.text.length);
      for (const index of group.indices) nextOffsets.set(index, nextOffset);
      shift += group.text.length - (group.end - group.start);
    }

    document.applyEdits(groups.map(group => ({
      range: [group.start, group.end],
      text: group.text
    })));

    const current = this.#core.selections.value;
    const next = [];
    const seen = new Map();
    let primaryIndex = 0;
    for (let index = 0; index < current.size; index++) {
      const offset = nextOffsets.get(index) ?? 0;
      const key = String(offset);
      let targetIndex = seen.get(key);
      if (targetIndex === undefined) {
        targetIndex = next.length;
        seen.set(key, targetIndex);
        next.push(Selection.cursor(document.getPositionAt(offset)));
      }
      if (index === current.primaryIndex) primaryIndex = targetIndex;
    }
    this.#core.selections.set(
      new SelectionSet(next, primaryIndex),
      'multi-cursor-edit'
    );
    this.#input.syncToInput();
    this.#syncRenderSelection();
    this.renderGutter();
    return true;
  }

  moveSelectionsByKey(key, { shift = false, ctrl = false, meta = false, alt = false } = {}) {
    const set = this.#core.selections.value;
    if (set.size < 2) return false;
    const document = this.#core.document;
    const source = document.getText();
    const wordModifier = ctrl || (alt && !meta);
    const moveWordLeft = offset => {
      let next = offset;
      while (next > 0 && /\\s/.test(source[next - 1])) next--;
      while (next > 0 && /[\\p{L}\\p{N}_$]/u.test(source[next - 1])) next--;
      return next;
    };
    const moveWordRight = offset => {
      let next = offset;
      while (next < source.length && /[\\p{L}\\p{N}_$]/u.test(source[next])) next++;
      while (next < source.length && /\\s/.test(source[next])) next++;
      return next;
    };
    const moveCodePoint = (offset, direction) => {
      if (direction < 0) {
        if (offset <= 0) return 0;
        const current = source.charCodeAt(offset - 1);
        return current >= 0xDC00 && current <= 0xDFFF &&
          offset > 1 && source.charCodeAt(offset - 2) >= 0xD800 &&
          source.charCodeAt(offset - 2) <= 0xDBFF ? offset - 2 : offset - 1;
      }
      if (offset >= source.length) return source.length;
      const current = source.charCodeAt(offset);
      return current >= 0xD800 && current <= 0xDBFF &&
        offset + 1 < source.length && source.charCodeAt(offset + 1) >= 0xDC00 &&
        source.charCodeAt(offset + 1) <= 0xDFFF ? offset + 2 : offset + 1;
    };
    const nextSelections = set.selections.map(selection => {
      const anchor = document.getOffsetAt(selection.anchor);
      const active = document.getOffsetAt(selection.active);
      const start = Math.min(anchor, active);
      const end = Math.max(anchor, active);
      let target = active;

      if (!shift && !selection.isEmpty && (key === 'ArrowLeft' || key === 'ArrowRight')) {
        target = key === 'ArrowLeft' ? start : end;
        return Selection.cursor(document.getPositionAt(target));
      }

      switch (key) {
        case 'ArrowLeft':
          target = wordModifier ? moveWordLeft(active) : moveCodePoint(active, -1);
          break;
        case 'ArrowRight':
          target = wordModifier ? moveWordRight(active) : moveCodePoint(active, 1);
          break;
        case 'ArrowUp':
        case 'ArrowDown': {
          const position = document.getPositionAt(active);
          const line = position.line + (key === 'ArrowUp' ? -1 : 1);
          if (line < 0 || line >= document.lineCount) break;
          target = document.getOffsetAt({
            line,
            character: Math.min(position.character, document.getLine(line).length)
          });
          break;
        }
        case 'Home': {
          if (ctrl || meta) target = 0;
          else {
            const line = document.getPositionAt(active).line;
            target = document.getOffsetAt({ line, character: 0 });
          }
          break;
        }
        case 'End': {
          if (ctrl || meta) target = source.length;
          else {
            const line = document.getPositionAt(active).line;
            target = document.getOffsetAt({
              line, character: document.getLine(line).length
            });
          }
          break;
        }
        default:
          return selection;
      }

      const position = document.getPositionAt(target);
      return shift
        ? new Selection(selection.anchor, position)
        : Selection.cursor(position);
    });

    this.#core.selections.set(
      new SelectionSet(nextSelections, set.primaryIndex),
      'multi-cursor-navigation'
    );
    this.#input.syncToInput();
    this.#syncRenderSelection();
    this.renderGutter();
    return true;
  }

  syncFromTextarea({ deferRender = false, preserveSelections = false } = {}) {
    this.#input.syncFromInput({ preserveSelections });
    this.#syncRenderSelection(deferRender);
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

  #syncRenderSelection(deferRender = false, {
    revealActiveLine = true,
    expandHiddenRange = true
  } = {}) {
    if (!this.#renderer || !this.#core?.document) return;
    const selection = this.#core.selections.primary;
    const anchor = this.#core.document.getOffsetAt(selection.anchor);
    const active = this.#core.document.getOffsetAt(selection.active);
    const selections = this.#core.selections.value.selections.map(item => {
      const selectionAnchor = this.#core.document.getOffsetAt(item.anchor);
      const selectionActive = this.#core.document.getOffsetAt(item.active);
      return {
        start: Math.min(selectionAnchor, selectionActive),
        end: Math.max(selectionAnchor, selectionActive),
        cursor: selectionActive
      };
    });
    const next = {
      start: Math.min(anchor, active),
      end: Math.max(anchor, active),
      cursor: active,
      selections,
      primaryIndex: this.#core.selections.value.primaryIndex,
      focused: this.#root.activeElement === this.#textarea
    };
    const activeLine = this.#core.document.getPositionAt(active).line;
    const hiddenRange = this.#viewModel.getRangeContainingLine(activeLine);
    if (expandHiddenRange && hiddenRange && activeLine < hiddenRange.endLine) {
      this.#viewModel.folding?.expand(hiddenRange.id);
      this.#onRender();
    }
    this.#renderModel = { ...(this.#renderModel ?? {}), selection: next };
    if (!deferRender) {
      // Selecting the whole document should not scroll the viewport to
      // the active endpoint at EOF; preserve the user's current view.
      const selectsWholeDocument = next.start === 0 &&
        next.end >= this.#core.document.length;
      if (revealActiveLine && !selectsWholeDocument) this.#revealActiveLine(active);
      this.#renderer.setSelection?.(next);
      this.#syncInputAnchor();
      this.#syncScrollbar();
    }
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

  expandFold(id) {
    const folding = this.#viewModel.folding;
    if (!folding?.expand(id)) return false;
    this.#viewModel.update({
      folding,
      lineCount: this.#core.document.lineCount
    });
    if (this.#renderModel) {
      this.#renderModel = { ...this.#renderModel, viewModel: this.#viewModel };
      this.#renderer?.render(this.#renderModel);
      this.renderGutter();
      this.syncScroll();
    }
    return true;
  }

  render({ source = this.#textarea.value, language = '', tokens = null, styles = {}, diagnostics = [], diagnosticDiff = null, folding = null } = {}) {
    debug.log('EditorView', 'render', { length: source.length, language, tokenCount: tokens?.length ?? null });
    this.setLanguage(language);
    this.renderHighlight(source, tokens, styles, diagnostics, diagnosticDiff, folding);
    this.renderGutter(source);
    this.renderStatus(source);
    return this;
  }

  renderHighlight(source, tokens, styles = {}, diagnostics = [], diagnosticDiff = null, folding = null) {
    this.#renderModel = {
      source,
      tokens,
      styles,
      diagnostics: Array.isArray(diagnostics) ? diagnostics : [],
      diagnosticDiff,
      viewModel: this.#viewModel.update({ folding, lineCount: this.#core.document.lineCount, source }),
      decorations: this.#core.decorations.value.decorations,
      plain: !Array.isArray(tokens),
      selection: this.#getRenderSelection()
    };
    this.scheduleRender();
    return this;
  }

  scheduleRender(callback = null) {
    if (typeof callback === 'function') this.#renderCallback = callback;
    this.#renderPending = true;
    if (this.#renderFrame || this.#rendering) return this;

    this.#renderFrame = requestAnimationFrame(() => {
      this.#renderFrame = 0;
      this.#rendering = true;
      try {
        const renderCallback = this.#renderCallback;
        this.#renderCallback = null;
        renderCallback?.();

        if (this.#renderPending) {
          this.#renderPending = false;
          if (this.#renderModel) {
            this.#renderer?.render(this.#renderModel);
            this.syncScroll();
          }
        }
      } finally {
        this.#rendering = false;
      }

      if (this.#renderPending || this.#renderCallback) this.scheduleRender();
    });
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
    const visibleLines = this.#viewModel.getVisibleLines(lineCount);
    const selectionStart = Math.min(this.#textarea.selectionStart, document.length);
    const documentLine = document.getPositionAt(selectionStart).line;
    let activeIndex = visibleLines.indexOf(documentLine);
    if (activeIndex < 0) {
      const containing = this.#viewModel.getRangeContainingLine(documentLine);
      if (containing) activeIndex = visibleLines.indexOf(containing.startLine);
    }
    const folding = this.#viewModel.folding;
    const signature = visibleLines.map(line => {
      const range = folding?.getRangeAtLine(line);
      return range ? `${line}:${range.id}:${folding.isCollapsed(range.id) ? 1 : 0}` : String(line);
    }).join(',');
    if (signature !== this.#gutter.dataset.signature) {
      const fragment = this.#gutter.ownerDocument.createDocumentFragment();
      for (const line of visibleLines) {
        const element = this.#gutter.ownerDocument.createElement('div');
        element.className = 'gutter-line';
        const range = folding?.getRangeAtLine(line);
        if (range) {
          const button = this.#gutter.ownerDocument.createElement('button');
          const collapsed = folding.isCollapsed(range.id);
          button.type = 'button';
          button.className = 'gutter-fold';
          button.dataset.foldId = range.id;
          button.textContent = collapsed ? '▸' : '▾';
          button.title = collapsed ? 'Expand' : 'Fold';
          button.setAttribute('aria-label', collapsed ? 'Expand folded region' : 'Fold region');
          element.append(button);
        } else {
          const spacer = this.#gutter.ownerDocument.createElement('span');
          spacer.className = 'gutter-fold';
          spacer.setAttribute('aria-hidden', 'true');
          element.append(spacer);
        }
        const number = this.#gutter.ownerDocument.createElement('span');
        number.textContent = line + 1;
        element.append(number);
        fragment.append(element);
      }
      this.#gutter.replaceChildren(fragment);
      this.#gutter.dataset.signature = signature;
      this.#gutterLines = [...visibleLines];
    }
    const nextActive = activeIndex >= 0 ? activeIndex : -1;
    if (nextActive !== this.#activeLine) {
      this.#gutter.children[this.#activeLine]?.classList.remove('active');
      this.#gutter.children[nextActive]?.classList.add('active');
      this.#activeLine = nextActive;
    }
    this.#lineCount = lineCount;
    return this;
  }

  renderStatus(source = this.#textarea.value) {
    this.#status.textContent = `${source.length} characters · ${this.#lineCount} lines`;
    return this;
  }

  refreshLayout() {
    const source = this.#renderModel?.source ?? this.#textarea.value;
    this.#renderer?.resize();
    if (this.#renderModel) {
      this.#viewModel.update({
        folding: this.#viewModel.folding,
        lineCount: this.#core.document.lineCount,
        source
      });
      this.#renderModel = { ...this.#renderModel, viewModel: this.#viewModel };
      this.#renderer?.render(this.#renderModel);
      this.renderGutter(source);
      this.renderStatus(source);
    }
    this.syncScroll();
    return this;
  }

  syncScroll() {
    const metrics = this.#renderer?.getScrollMetrics?.();
    if (metrics) this.#visualScrollTop = Math.min(this.#visualScrollTop, metrics.maxScrollTop);
    this.#renderer?.setViewport({
      scrollTop: this.#visualScrollTop,
      scrollLeft: this.#textarea.scrollLeft
    });
    this.#syncInputAnchor();
    this.#syncScrollbar();
    this.#gutter.scrollTop = this.#visualScrollTop;
    return this;
  }

  #setVisualScrollTop(value) {
    const metrics = this.#renderer?.getScrollMetrics?.();
    if (!metrics) return;
    this.#visualScrollTop = Math.max(0, Math.min(metrics.maxScrollTop, Number(value) || 0));
    this.#renderer.setViewport({
      scrollTop: this.#visualScrollTop,
      scrollLeft: this.#textarea.scrollLeft
    });
    this.#syncInputAnchor();
    this.#syncScrollbar();
    this.#gutter.scrollTop = this.#visualScrollTop;
  }

  #revealActiveLine(offset) {
    const document = this.#core.document;
    const viewPosition = this.#viewModel.convertModelOffsetToViewPosition(offset);
    const visualLine = viewPosition.line;
    const metrics = this.#renderer?.getScrollMetrics?.();
    if (!metrics) return;
    const top = metrics.paddingTop + visualLine * metrics.lineHeight;
    const bottom = top + metrics.lineHeight;
    let next = this.#visualScrollTop;
    if (top < next) next = top;
    else if (bottom > next + metrics.viewportHeight) next = bottom - metrics.viewportHeight;
    if (next !== this.#visualScrollTop) this.#setVisualScrollTop(next);
  }
  #syncInputAnchor() {
    const document = this.#core.document;
    const selection = this.#core.selections.primary;
    const offset = document.getOffsetAt(selection.active);
    const docLine = document.getPositionAt(offset).line;
    const viewPosition = this.#viewModel.convertModelOffsetToViewPosition(offset);
    const visualLine = viewPosition.line;
    const lineHeight = this.#renderer?.getScrollMetrics?.().lineHeight ?? 21.7;
    // The textarea keeps the original document for native editing/IME, but its
    // internal scroll origin is projected onto the visible row.
    const inputTop = Math.max(0, (docLine - visualLine) * lineHeight + this.#visualScrollTop);
    if (Math.abs(this.#textarea.scrollTop - inputTop) > 1) this.#textarea.scrollTop = inputTop;
  }

  #syncScrollbar() {
    const metrics = this.#renderer?.getScrollMetrics?.();
    if (!metrics || !this.#scrollbar || !this.#scrollbarThumb) return;
    const trackHeight = this.#scrollbar.clientHeight;
    const thumbHeight = Math.min(trackHeight, Math.max(24,
      trackHeight * trackHeight / Math.max(trackHeight, metrics.totalHeight)));
    const travel = Math.max(0, trackHeight - thumbHeight);
    const ratio = metrics.maxScrollTop > 0 ? this.#visualScrollTop / metrics.maxScrollTop : 0;
    this.#scrollbarThumb.style.height = `${thumbHeight}px`;
    this.#scrollbarThumb.style.transform = `translateY(${travel * ratio}px)`;
    this.#scrollbar.hidden = metrics.maxScrollTop <= 0;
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
    if (this.#renderFrame) {
      cancelAnimationFrame(this.#renderFrame);
      this.#renderFrame = 0;
    }
    this.#renderPending = false;
    this.#renderCallback = null;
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
