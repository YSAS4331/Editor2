/**
 * EditorViewModel — projects document positions into visible editor positions.
 *
 * The document remains the source of truth. Folding only changes the view
 * projection; offsets are UTF-16 offsets in the original document.
 */
export class EditorViewModel {
  #folding = null;
  #lineCount = 1;
  #source = '';
  #lineStarts = [0];
  #lineEnds = [0];
  #visibleLines = null;
  #viewLines = Object.freeze([]);

  constructor({ folding = null, lineCount = 1, source = '' } = {}) {
    this.update({ folding, lineCount, source });
  }

  update({ folding = this.#folding, lineCount = this.#lineCount, source = folding?.source ?? this.#source } = {}) {
    const text = String(source ?? '');
    const count = Math.max(1, Number.isInteger(lineCount) ? lineCount : 1);
    const starts = [0];
    const ends = [];
    for (let index = 0; index < text.length; index++) {
      if (text.charCodeAt(index) === 10) {
        ends.push(index);
        starts.push(index + 1);
      }
    }
    ends.push(text.length);
    while (starts.length < count) {
      starts.push(text.length);
      ends.push(text.length);
    }
    if (starts.length > count) {
      starts.length = count;
      ends.length = count;
    }

    this.#folding = folding;
    this.#lineCount = count;
    this.#source = text;
    this.#lineStarts = starts;
    this.#lineEnds = ends;
    this.#visibleLines = null;
    this.#buildViewLines();
    return this;
  }

  get folding() { return this.#folding; }
  /**
   * Immutable display projection. Each ViewLine contains model-backed text
   * elements and, where applicable, one atomic virtual fold placeholder.
   * Pixel geometry deliberately remains the renderer's responsibility.
   */
  get viewLines() { return this.#viewLines; }

  getViewLines() { return this.#viewLines; }

  getViewLine(visualLine) {
    if (!Number.isInteger(visualLine) || visualLine < 0) return null;
    return this.#viewLines[visualLine] ?? null;
  }

  /** Map a UTF-16 model offset into an abstract ViewLine column. */
  modelToView(offset, affinity = 'after') {
    const target = Math.max(0, Math.min(this.#source.length, Number(offset) || 0));
    const model = this.getPositionAtOffset(target);
    const containing = this.getRangeContainingLine(model.line);
    if (containing) {
      const visualLine = this.getVisualLine(containing.startLine);
      const viewLine = this.getViewLine(visualLine);
      const placeholder = viewLine?.elements.find(element =>
        element.type === 'fold-placeholder'
      );
      if (placeholder) {
        const closingText = viewLine.elements.find(element =>
          element.type === 'text' && element.sourceLine === containing.endLine
        );
        if (model.line === containing.endLine &&
            closingText && target >= closingText.modelStart) {
          return {
            line: visualLine,
            column: closingText.viewStartColumn +
              Math.min(closingText.modelEnd, target) - closingText.modelStart,
            affinity,
            hidden: false,
            closing: true,
            element: closingText
          };
        }
        const side = target <= placeholder.modelStart || affinity === 'before'
          ? 'before'
          : 'after';
        return {
          line: visualLine,
          column: side === 'before' ? placeholder.viewStartColumn : placeholder.viewEndColumn,
          affinity: side,
          hidden: true,
          element: placeholder
        };
      }
    }

    const visualLine = this.getVisualLine(model.line);
    const viewLine = this.getViewLine(visualLine);
    if (!viewLine) return { line: -1, column: 0, affinity, hidden: false, element: null };
    const element = viewLine.elements.find(item =>
      item.type === 'text' && target >= item.modelStart && target <= item.modelEnd
    ) ?? viewLine.elements.at(-1) ?? null;
    const column = element?.type === 'text'
      ? element.viewStartColumn + Math.max(0, Math.min(element.modelEnd, target) - element.modelStart)
      : 0;
    return { line: visualLine, column, affinity, hidden: false, element };
  }

  /** Map an abstract ViewLine column to a UTF-16 model offset. */
  viewToModel(position, affinity = 'after') {
    const visualLine = Math.max(0, Number(position?.line) || 0);
    const viewLine = this.getViewLine(visualLine);
    if (!viewLine) return this.#source.length;
    const column = Math.max(0, Number(position?.column) || 0);
    for (const element of viewLine.elements) {
      if (element.type === 'fold-placeholder' &&
          column >= element.viewStartColumn && column <= element.viewEndColumn) {
        if (column <= element.viewStartColumn) return element.modelStart;
        if (column >= element.viewEndColumn) return element.modelEnd;
        return affinity === 'before' ? element.modelStart : element.modelEnd;
      }
      if (element.type === 'text' &&
          column >= element.viewStartColumn && column <= element.viewEndColumn) {
        return Math.min(element.modelEnd,
          element.modelStart + column - element.viewStartColumn);
      }
    }
    const last = viewLine.elements.at(-1);
    return last?.type === 'text' ? last.modelEnd : viewLine.modelEnd;
  }

  #buildViewLines() {
    const visibleLines = this.getVisibleLines();
    const collapsedAtLine = new Map();
    for (const range of this.collapsedRanges) {
      // Ranges are outermost-first for a shared start line.
      if (!collapsedAtLine.has(range.startLine)) {
        collapsedAtLine.set(range.startLine, range);
      }
    }
    const lines = [];

    for (let visualLine = 0; visualLine < visibleLines.length; visualLine++) {
      const documentLine = visibleLines[visualLine];
      const lineStart = this.#lineStarts[documentLine] ?? 0;
      const lineEnd = this.#lineEnds[documentLine] ?? lineStart;
      const range = collapsedAtLine.get(documentLine);
      const elements = [];
      let viewModelEnd = lineEnd;

      if (!range) {
        elements.push(Object.freeze({
          type: 'text',
          modelStart: lineStart,
          modelEnd: lineEnd,
          viewStartColumn: 0,
          viewEndColumn: lineEnd - lineStart
        }));
      } else {
        const closingStart = this.#lineStarts[range.endLine] ?? range.end;
        const closingEnd = this.#lineEnds[range.endLine] ?? closingStart;
        const closingText = this.#source.slice(closingStart, closingEnd);
        const indentLength = closingText.length - closingText.trimStart().length;
        const closingOffset = closingStart + indentLength;
        viewModelEnd = closingEnd;
        const lineLength = lineEnd - lineStart;

        if (lineLength) {
          elements.push(Object.freeze({
            type: 'text',
            modelStart: lineStart,
            modelEnd: lineEnd,
            viewStartColumn: 0,
            viewEndColumn: lineLength
          }));
        }
        elements.push(Object.freeze({
          type: 'fold-placeholder',
          rangeId: range.id,
          modelStart: lineEnd,
          modelEnd: closingOffset,
          viewStartColumn: lineLength + 1,
          viewEndColumn: lineLength + 2,
          label: '[…]'
        }));
        if (closingOffset < closingEnd) {
          elements.push(Object.freeze({
            type: 'text',
            modelStart: closingOffset,
            modelEnd: closingEnd,
            viewStartColumn: lineLength + 2,
            viewEndColumn: lineLength + 2 + closingEnd - closingOffset,
            sourceLine: range.endLine
          }));
        }
      }

      lines.push(Object.freeze({
        visualLine,
        documentLine,
        modelStart: lineStart,
        modelEnd: viewModelEnd,
        elements: Object.freeze(elements)
      }));
    }

    this.#viewLines = Object.freeze(lines);
  }
  get lineCount() { return this.#lineCount; }
  get source() { return this.#source; }
  get visibleLineCount() { return this.getVisibleLines().length; }
  get collapsedCount() { return this.#folding?.collapsedCount ?? 0; }
  get collapsedRanges() { return this.#folding?.collapsedRanges ?? []; }

  getVisibleLines(lineCount = this.#lineCount) {
    const count = Math.max(1, Number.isInteger(lineCount) ? lineCount : this.#lineCount);
    if (count !== this.#lineCount) {
      return this.#folding?.getVisibleLines?.(count) ??
        Array.from({ length: count }, (_, index) => index);
    }
    if (!this.#visibleLines) {
      this.#visibleLines = this.#folding?.getVisibleLines?.(count) ??
        Object.freeze(Array.from({ length: count }, (_, index) => index));
    }
    return this.#visibleLines;
  }

  getVisualLine(documentLine) {
    if (!Number.isInteger(documentLine) || documentLine < 0 || documentLine >= this.#lineCount) return -1;
    const visible = this.getVisibleLines();
    let low = 0, high = visible.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (visible[middle] < documentLine) low = middle + 1;
      else high = middle;
    }
    return visible[low] === documentLine ? low : -1;
  }

  getDocumentLine(visualLine) {
    if (!Number.isInteger(visualLine) || visualLine < 0) return -1;
    return this.getVisibleLines()[visualLine] ?? -1;
  }

  getRangeContainingLine(documentLine) {
    if (!Number.isInteger(documentLine) || documentLine < 0) return null;
    return this.collapsedRanges.find(range =>
      documentLine > range.startLine && documentLine <= range.endLine) ?? null;
  }

  getVisualLineForDocumentLine(documentLine) {
    const direct = this.getVisualLine(documentLine);
    if (direct >= 0) return direct;
    const range = this.getRangeContainingLine(documentLine);
    return range ? this.getVisualLine(range.startLine) : -1;
  }

  getRangeAtDocumentLine(documentLine) {
    return this.#folding?.getRangeAtLine?.(documentLine) ?? null;
  }

  getLineStart(line) { return this.#lineStarts[line] ?? -1; }
  getLineEnd(line) { return this.#lineEnds[line] ?? -1; }

  getPositionAtOffset(offset) {
    const target = Math.max(0, Math.min(this.#source.length, Number(offset) || 0));
    let low = 0, high = this.#lineStarts.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (this.#lineStarts[middle] <= target) low = middle + 1;
      else high = middle;
    }
    const line = Math.max(0, low - 1);
    return { line, column: Math.min(target, this.#lineEnds[line]) - this.#lineStarts[line] };
  }

  getOffsetAtPosition(position) {
    const line = Math.max(0, Math.min(this.#lineCount - 1, Number(position?.line) || 0));
    const column = Math.max(0, Number(position?.column) || 0);
    return Math.min(this.#lineEnds[line], this.#lineStarts[line] + column);
  }

  /** Convert a source offset to its projected visual line and column. */
  convertModelOffsetToViewPosition(offset) {
    const model = this.getPositionAtOffset(offset);
    const range = this.getRangeContainingLine(model.line);
    if (!range) {
      return { line: this.getVisualLine(model.line), column: model.column, hidden: false, range: null };
    }

    const start = this.#lineStarts[range.startLine] ?? 0;
    const startEnd = this.#lineEnds[range.startLine] ?? start;
    const endStart = this.#lineStarts[range.endLine] ?? range.end;
    const endEnd = this.#lineEnds[range.endLine] ?? endStart;
    const closingLine = this.#source.slice(endStart, endEnd);
    const closing = closingLine.trimStart();
    const indent = closingLine.length - closing.length;
    const placeholderLength = '[…]'.length;
    if (model.line === range.endLine) {
      return {
        line: this.getVisualLine(range.startLine),
        column: startEnd - start + 1 + placeholderLength + Math.max(0, model.column - indent),
        hidden: false,
        closing: true,
        range
      };
    }
    return {
      line: this.getVisualLine(range.startLine),
      column: startEnd - start,
      hidden: true,
      range
    };
  }

  /** Convert a projected visual position back to a source offset. */
  convertViewPositionToModelOffset(position) {
    const visualLine = Math.max(0, Number(position?.line) || 0);
    const documentLine = this.getDocumentLine(visualLine);
    if (documentLine < 0) return this.#source.length;
    const column = Math.max(0, Number(position?.column) || 0);
    const range = this.#folding?.getRangeAtLine?.(documentLine);
    if (range && this.#folding.isCollapsed(range)) {
      const start = this.#lineStarts[documentLine] ?? 0;
      const end = this.#lineEnds[documentLine] ?? start;
      const placeholderColumn = end - start + 1;
      if (column > placeholderColumn) {
        const closingStart = this.#lineStarts[range.endLine] ?? range.end;
        const closingEnd = this.#lineEnds[range.endLine] ?? closingStart;
        const closingLine = this.#source.slice(closingStart, closingEnd);
        const indent = closingLine.length - closingLine.trimStart().length;
        return Math.min(closingEnd, closingStart + indent + column - placeholderColumn - '[…]'.length);
      }
      return Math.min(end, start + column);
    }
    return this.getOffsetAtPosition({ line: documentLine, column });
  }
}

export default EditorViewModel;
