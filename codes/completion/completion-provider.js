/**
 * CompletionProvider — language-agnostic completion coordinator.
 *
 * Language definitions own completion grammar, candidate generation,
 * member resolution, and ranking. This class only delegates and normalizes
 * the provider result for the editor UI.
 */
export class CompletionProvider {
  static complete(options = {}) {
    const { language = null, lexer = null, source = '', position = source.length, limit = 30 } = options;
    const provider = language?.completion?.provider ?? lexer?.completionProvider ?? null;
    const empty = {
      items: Object.freeze([]),
      prefix: '',
      from: position,
      to: position,
      shouldShow: false
    };
    if (!provider || typeof provider.complete !== 'function') return Object.freeze(empty);

    const result = provider.complete(options);
    if (!result || typeof result !== 'object') return Object.freeze(empty);

    const items = Array.isArray(result.items)
      ? result.items.slice(0, Math.max(1, limit)).map(item =>
          Object.isFrozen(item) ? item : Object.freeze({ ...item })
        )
      : [];
    return Object.freeze({
      ...result,
      items: Object.freeze(items),
      prefix: typeof result.prefix === 'string' ? result.prefix : '',
      from: Number.isInteger(result.from) ? result.from : position,
      to: Number.isInteger(result.to) ? result.to : position,
      shouldShow: Boolean(result.shouldShow && items.length)
    });
  }
}

export default CompletionProvider;
