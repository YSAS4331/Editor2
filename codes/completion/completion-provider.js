/**
 * CompletionProvider — language-agnostic completion coordinator.
 *
 * Language definitions own completion grammar, candidate generation,
 * member resolution, and ranking. This class only delegates and normalizes
 * the provider result for the editor UI.
 */
export class CompletionProvider {
  static complete(options = {}) {
    const { language = null, lexer = null, source = '', position = source.length, limit = 30, force = false } = options;
    const provider = language?.completion?.provider ?? lexer?.completionProvider ?? null;
    const empty = {
      items: Object.freeze([]),
      prefix: '',
      from: position,
      to: position,
      shouldShow: false
    };
    if (!provider || typeof provider.complete !== 'function') {
      const before = source.slice(0, position);
      const prefix = before.match(/[\\w$-]+$/)?.[0] ?? '';
      const context = { ...options, before, prefix };
      const rules = [
        ...(language?.completion?.rules ?? []),
        ...(options.extensions?.getCompletionRules?.(context) ?? [])
      ].filter(rule => typeof rule?.match === 'function' && rule.match(context))
        .sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));
      const items = [];
      let showWithoutPrefix = false;

      for (const rule of rules) {
        if (!prefix && !rule.showWithoutPrefix && !force) continue;
        const candidates = typeof rule.items === 'function' ? rule.items(context) : rule.items;
        for (const item of candidates ?? []) {
          if (!item?.label || !item.insertText) continue;
          if (prefix && !item.extension &&
              !String(item.label).toLocaleLowerCase().startsWith(prefix.toLocaleLowerCase())) continue;
          if (!prefix && !rule.showWithoutPrefix) continue;
          showWithoutPrefix ||= Boolean(rule.showWithoutPrefix);
          items.push(Object.freeze({
            ...item,
            replaceFrom: Number.isInteger(item.replaceFrom) ? item.replaceFrom : position - prefix.length,
            replaceTo: Number.isInteger(item.replaceTo) ? item.replaceTo : position
          }));
        }
      }

      const resultItems = items.slice(0, Math.max(1, limit));
      return Object.freeze({
        items: Object.freeze(resultItems),
        prefix,
        from: resultItems[0]?.replaceFrom ?? position - prefix.length,
        to: resultItems[0]?.replaceTo ?? position,
        shouldShow: resultItems.length > 0 && (Boolean(prefix) || showWithoutPrefix || force)
      });
    }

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
