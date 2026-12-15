/**
 * DiagnosticManager — language-independent diagnostic state and diffing.
 * Parser and Analyzer produce diagnostics; this class owns their snapshots.
 */
export class DiagnosticManager {
  #source = null;
  #diagnostics = Object.freeze([]);
  #diff = Object.freeze({ added: Object.freeze([]), removed: Object.freeze([]), updated: Object.freeze([]), unchanged: Object.freeze([]) });

  get source() { return this.#source; }
  getDiagnostics() { return this.#diagnostics; }
  getDiff() { return this.#diff; }

  reset() {
    this.#source = null;
    this.#diagnostics = Object.freeze([]);
    this.#diff = this.#createDiff();
    return this.#diff;
  }

  update(source, diagnostics = []) {
    const nextSource = String(source ?? '');
    const next = Array.isArray(diagnostics) ? diagnostics
      .filter(item => item && typeof item === 'object')
      .map(item => Object.freeze({
        ...item,
        message: String(item.message ?? ''),
        start: Number.isFinite(item.start) ? item.start : 0,
        end: Number.isFinite(item.end) ? item.end : (Number.isFinite(item.start) ? item.start : 0),
        severity: item.severity ?? 'error',
        code: item.code ?? 'diagnostic',
        source: item.source ?? 'unknown'
      })) : [];

    if (this.#source === nextSource && this.#sameSnapshot(this.#diagnostics, next)) {
      this.#diff = this.#createDiff({ unchanged: next });
      return this.#diff;
    }

    const oldBuckets = this.#bucket(this.#diagnostics);
    const nextBuckets = this.#bucket(next);
    const added = [], removed = [], updated = [], unchanged = [];

    for (const [key, current] of nextBuckets) {
      const previous = oldBuckets.get(key) ?? [];
      const paired = Math.min(previous.length, current.length);
      for (let i = 0; i < paired; i++) {
        const before = previous[i], after = current[i];
        if (before.start === after.start && before.end === after.end) unchanged.push(after);
        else updated.push(Object.freeze({ before, after }));
      }
      added.push(...current.slice(paired));
    }
    for (const [key, previous] of oldBuckets) {
      const current = nextBuckets.get(key) ?? [];
      removed.push(...previous.slice(current.length));
    }

    this.#source = nextSource;
    this.#diagnostics = Object.freeze(next);
    this.#diff = this.#createDiff({ added, removed, updated, unchanged });
    return this.#diff;
  }

  #bucket(items) {
    const buckets = new Map();
    for (const item of items) {
      // Ignore offsets in the identity so edits that shift an issue become "updated".
      const key = JSON.stringify([item.source, item.code, item.message, item.severity]);
      const bucket = buckets.get(key) ?? [];
      bucket.push(item);
      buckets.set(key, bucket);
    }
    for (const bucket of buckets.values()) bucket.sort((a, b) => a.start - b.start || a.end - b.end);
    return buckets;
  }

  #sameSnapshot(a, b) {
    return a.length === b.length && a.every((item, index) => {
      const other = b[index];
      return item.message === other.message && item.start === other.start &&
        item.end === other.end && item.severity === other.severity &&
        item.code === other.code && item.source === other.source;
    });
  }

  #createDiff(value = {}) {
    return Object.freeze({
      added: Object.freeze([...(value.added ?? [])]),
      removed: Object.freeze([...(value.removed ?? [])]),
      updated: Object.freeze([...(value.updated ?? [])]),
      unchanged: Object.freeze([...(value.unchanged ?? [])])
    });
  }
}

export default DiagnosticManager;
