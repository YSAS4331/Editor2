/**
 * FoldingModel — language-independent folding state and source/visual line map.
 *
 * Ranges use UTF-16 source offsets with an exclusive end. The model does not
 * mutate the document; it only determines which source lines are visible.
 */
export class FoldingModel {
  #source = '';
  #ranges = Object.freeze([]);
  #collapsed = new Set();
  #visibleLines = null;
  #lineStarts = [0];

  get source() { return this.#source; }
  get ranges() { return this.#ranges; }
  get collapsedRanges() {
    return this.#ranges.filter(range => this.#collapsed.has(range.id));
  }
  get size() { return this.#ranges.length; }
  get collapsedCount() { return this.#collapsed.size; }

  setRanges(ranges, source = this.#source) {
    if (typeof source !== 'string') throw new TypeError('source must be a string');
    if (!Array.isArray(ranges)) throw new TypeError('ranges must be an array');

    const starts = [0];
    for (let index = 0; index < source.length; index++) {
      if (source.charCodeAt(index) === 10) starts.push(index + 1);
    }
    const lineAt = offset => {
      let low = 0;
      let high = starts.length;
      while (low < high) {
        const middle = (low + high) >>> 1;
        if (starts[middle] <= offset) low = middle + 1;
        else high = middle;
      }
      return Math.max(0, low - 1);
    };

    const previousCollapsed = this.#collapsed;
    const previousCollapsedRanges = this.#ranges
      .filter(range => previousCollapsed.has(range.id));
    const previousSignatures = previousCollapsedRanges
      .map(range => this.#signature(range, this.#source, this.#lineStarts));
    const next = [];
    const ids = new Set();
    for (const candidate of ranges) {
      if (!candidate || !Number.isInteger(candidate.start) ||
          !Number.isInteger(candidate.end) || candidate.start < 0 ||
          candidate.end <= candidate.start || candidate.end > source.length) continue;

      const startLine = lineAt(candidate.start);
      const endLine = lineAt(candidate.end - 1);
      if (endLine <= startLine) continue;

      const kind = String(candidate.kind ?? 'region');
      const id = String(candidate.id ?? `${candidate.start}:${candidate.end}:${kind}`);
      if (ids.has(id)) continue;
      ids.add(id);
      next.push(Object.freeze({
        id, start: candidate.start, end: candidate.end, kind,
        startLine, endLine
      }));
    }

    next.sort((a, b) =>
      a.startLine - b.startLine || b.endLine - a.endLine || a.start - b.start
    );

    this.#source = source;
    this.#lineStarts = starts;
    this.#ranges = Object.freeze(next);
    const preserved = new Set();

    // Reserve exact-ID matches before attempting signature-based recovery.
    // A new outer JSON object can have the same signature as a collapsed
    // nested object. If signature recovery runs first, it may collapse the
    // outer object before the nested range's exact ID is encountered.
    for (const range of next) {
      if (!previousCollapsed.has(range.id)) continue;
      preserved.add(range.id);
      const previousRange = previousCollapsedRanges.find(item => item.id === range.id);
      if (!previousRange) continue;
      const signature = this.#signature(previousRange, this.#source, this.#lineStarts);
      const match = previousSignatures.indexOf(signature);
      if (match >= 0) previousSignatures.splice(match, 1);
    }

    // Only unmatched ranges may inherit a remaining collapsed signature.
    for (const range of next) {
      if (previousCollapsed.has(range.id)) continue;
      const signature = this.#signature(range, source, starts);
      const match = previousSignatures.indexOf(signature);
      if (match < 0) continue;
      preserved.add(range.id);
      previousSignatures.splice(match, 1);
    }
    this.#collapsed = preserved;
    this.#visibleLines = null;
    return this;
  }

  has(rangeOrId) {
    const id = typeof rangeOrId === 'string' ? rangeOrId : rangeOrId?.id;
    return this.#ranges.some(range => range.id === id);
  }

  isCollapsed(rangeOrId) {
    const id = typeof rangeOrId === 'string' ? rangeOrId : rangeOrId?.id;
    return this.#collapsed.has(id);
  }

  collapse(rangeOrId) {
    const range = this.#resolve(rangeOrId);
    if (!range || this.#collapsed.has(range.id)) return false;
    this.#collapsed.add(range.id);
    this.#visibleLines = null;
    return true;
  }

  expand(rangeOrId) {
    const range = this.#resolve(rangeOrId);
    if (!range || !this.#collapsed.delete(range.id)) return false;
    this.#visibleLines = null;
    return true;
  }

  toggle(rangeOrId) {
    const range = this.#resolve(rangeOrId);
    if (!range) return false;
    return this.isCollapsed(range.id)
      ? this.expand(range.id)
      : this.collapse(range.id);
  }

  collapseAll() {
    const before = this.#collapsed.size;
    for (const range of this.#ranges) this.#collapsed.add(range.id);
    this.#visibleLines = null;
    return this.#collapsed.size !== before;
  }

  expandAll() {
    if (!this.#collapsed.size) return false;
    this.#collapsed.clear();
    this.#visibleLines = null;
    return true;
  }

  getVisibleLines(lineCount = this.#lineStarts.length) {
    if (this.#visibleLines && this.#visibleLines.length <= lineCount) {
      return this.#visibleLines;
    }

    const hidden = new Uint8Array(Math.max(0, lineCount));
    for (const range of this.#ranges) {
      if (!this.#collapsed.has(range.id)) continue;
      for (let line = range.startLine + 1; line <= range.endLine && line < lineCount; line++) {
        hidden[line] = 1;
      }
    }

    const visible = [];
    for (let line = 0; line < lineCount; line++) {
      if (!hidden[line]) visible.push(line);
    }
    this.#visibleLines = Object.freeze(visible);
    return this.#visibleLines;
  }

  getVisualLine(documentLine) {
    if (!Number.isInteger(documentLine) || documentLine < 0) return -1;
    const visible = this.getVisibleLines();
    let low = 0;
    let high = visible.length;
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

  getRangeAtLine(line) {
    if (!Number.isInteger(line) || line < 0) return null;

    // The view currently exposes one gutter control per source line. When
    // multiple nested regions start on the same line, prefer the innermost
    // range so folding a nested construct does not accidentally fold its
    // parent block as well.
    let match = null;
    for (const range of this.#ranges) {
      if (range.startLine !== line) continue;
      if (!match ||
          range.start > match.start ||
          (range.start === match.start && range.end < match.end)) {
        match = range;
      }
    }
    return match;
  }

  #signature(range, source, starts) {
    const lineStart = starts[range.startLine] ?? 0;
    const nextLineStart = starts[range.startLine + 1] ?? source.length;
    const lineEnd = nextLineStart > lineStart && source.charCodeAt(nextLineStart - 1) === 10
      ? nextLineStart - 1
      : nextLineStart;
    return `${range.kind}\\u0000${source.slice(lineStart, lineEnd).trim()}`;
  }

  #resolve(rangeOrId) {
    const id = typeof rangeOrId === 'string' ? rangeOrId : rangeOrId?.id;
    return this.#ranges.find(range => range.id === id) ?? null;
  }
}

export default FoldingModel;
