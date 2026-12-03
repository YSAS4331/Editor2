/**
 * HTML completion provider.
 *
 * Adapts the HTML language's declarative completion rules to the current
 * language completion-provider interface.
 */
export class HTMLCompletionProvider {
  static complete({
    language = null,
    source = '',
    position = source.length,
    limit = 30,
    ast = null
  } = {}) {
    const before = source.slice(0, position);
    const rules = [...(language?.completion?.rules ?? [])]
      .filter(rule => typeof rule.match === 'function' && rule.match({ before, source, position, ast }))
      .sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));

    for (const rule of rules) {
      const prefix = before.match(/[A-Za-z_:][\\w:.-]*$/)?.[0] ?? '';
      const items = typeof rule.items === 'function'
        ? rule.items({ ast, position, before, source, prefix })
        : [];
      if (!items.length) continue;
      return Object.freeze({
        items: Object.freeze(items.slice(0, Math.max(1, limit)).map(item =>
          Object.freeze({
            ...item,
            replaceFrom: position - prefix.length,
            replaceTo: position
          })
        )),
        prefix,
        from: position - prefix.length,
        to: position,
        shouldShow: true
      });
    }

    return Object.freeze({
      items: Object.freeze([]),
      prefix: '',
      from: position,
      to: position,
      shouldShow: false
    });
  }
}

export default HTMLCompletionProvider;
