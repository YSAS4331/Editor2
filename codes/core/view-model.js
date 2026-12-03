/**
 * EditorViewModel — maps document lines to visible editor rows.
 * Source offsets and folding state remain owned by the document/folding model.
 */
export class EditorViewModel {
  #folding = null;
  #lineCount = 1;
  #visibleLines = null;
  constructor({ folding = null, lineCount = 1 } = {}) { this.update({ folding, lineCount }); }
  update({ folding = this.#folding, lineCount = this.#lineCount } = {}) {
    const count = Math.max(1, Number.isInteger(lineCount) ? lineCount : 1);
    this.#visibleLines = null;
    this.#folding = folding;
    this.#lineCount = count;
    return this;
  }
  get folding() { return this.#folding; }
  get lineCount() { return this.#lineCount; }
  get visibleLineCount() { return this.getVisibleLines().length; }
  get collapsedCount() { return this.#folding?.collapsedCount ?? 0; }
  get collapsedRanges() { return this.#folding?.collapsedRanges ?? []; }
  getVisibleLines(lineCount = this.#lineCount) {
    const count = Math.max(1, Number.isInteger(lineCount) ? lineCount : this.#lineCount);
    if (count !== this.#lineCount) return this.#folding?.getVisibleLines?.(count) ??
      Array.from({ length: count }, (_, index) => index);
    if (!this.#visibleLines) this.#visibleLines = this.#folding?.getVisibleLines?.(count) ??
      Object.freeze(Array.from({ length: count }, (_, index) => index));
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
}
export default EditorViewModel;
