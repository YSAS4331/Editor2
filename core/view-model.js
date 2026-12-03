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
    return this;
  }

  get folding() { return this.#folding; }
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
