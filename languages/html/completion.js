/**
 * HTML completion provider.
 *
 * Combines language-owned HTML rules with active extension rules (such as
 * Emmet), then normalizes candidate filtering and replacement ranges.
 */
import { JavaScriptCompletionProvider } from '../javascript/completion.js';

export class HTMLCompletionProvider {
  static complete({
    language = null,
    extensions = null,
    tokens = [],
    source = '',
    position = source.length,
    limit = 30,
    ast = null,
    externalContexts = []
  } = {}) {
    // Delegate script bodies to the JavaScript provider. It resolves the
    // embedded region, parses only its contents, and translates replacement
    // offsets back into the host HTML document.
    const embeddedLanguage = language?.lexer?.getEmbeddedLanguageAt?.(source, position);
    if (embeddedLanguage === 'javascript') {
      return JavaScriptCompletionProvider.complete({
        lexer: language.lexer,
        language,
        tokens,
        source,
        position,
        limit,
        ast,
        extensions,
        externalContexts
      });
    }

    const before = source.slice(0, position);
    const context = { before, source, position, ast, tokens, language, extensions };
    const extensionRules = extensions?.getCompletionRules?.(context) ?? [];
    const rules = [
      ...(language?.completion?.rules ?? []),
      ...extensionRules
    ]
      .filter(rule => typeof rule.match === 'function' && rule.match(context))
      .sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));

    for (const rule of rules) {
      const prefix = before.match(/[A-Za-z_:][\w:.-]*$/)?.[0] ?? '';
      const candidates = typeof rule.items === 'function'
        ? rule.items({ ...context, prefix })
        : [];
      if (!Array.isArray(candidates) || !candidates.length) continue;

      const filtered = prefix
        ? candidates.filter(item =>
            (item.extension || String(item.label ?? '').toLowerCase().startsWith(prefix.toLowerCase()))
          )
        : candidates.filter(item => rule.showWithoutPrefix !== false);
      if (!filtered.length) continue;

      const items = filtered.slice(0, Math.max(1, limit)).map(item => {
        const replaceFrom = Number.isInteger(item.replaceFrom)
          ? item.replaceFrom
          : position - prefix.length;
        const replaceTo = Number.isInteger(item.replaceTo)
          ? item.replaceTo
          : position;
        return Object.freeze({ ...item, replaceFrom, replaceTo });
      });

      return Object.freeze({
        items: Object.freeze(items),
        prefix,
        from: items[0].replaceFrom,
        to: items[0].replaceTo,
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
