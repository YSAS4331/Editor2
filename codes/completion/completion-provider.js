/**
 * CompletionProvider — context-aware, language-agnostic completion.
 * Lexers can describe grammar-aware completion rules without coupling
 * the editor UI to a particular programming language.
 */
export class CompletionProvider {
  static complete({ lexer = null, symbols = [], source = '', position = source.length, limit = 30, force = false } = {}) {
    const before = source.slice(0, position);
    const match = before.match(/[$_\p{ID_Continue}]+$/u);
    const prefix = match?.[0] ?? '';
    const tokens = lexer?.tokenize?.(source) ?? [];

    // Never offer code completions inside strings, templates, or comments.
    const insideLiteralOrComment = tokens.some(token => {
      if (token.type === 'comment') {
        return token.start <= position && position <= token.end;
      }
      if (['string', 'template', 'invalid'].includes(token.type)) {
        return token.start <= position && position < token.end;
      }
      return false;
    });
    if (insideLiteralOrComment) {
      return Object.freeze({
        items: Object.freeze([]), prefix,
        from: position - prefix.length, to: position,
        shouldShow: false
      });
    }

    const significant = tokens.filter(token =>
      token.type !== 'plain' && token.type !== 'comment' && token.end <= position
    );
    const previous = significant.at(-1) ?? null;
    const completionContext = lexer?.getCompletionContext?.(significant) ?? Object.freeze({
      insideClass: false,
      insideFunction: false,
      insideConstructor: false
    });
    const context = Object.freeze({
      source, before, position, prefix, tokens, significant, previous,
      previousWord: previous?.value ?? '',
      linePrefix: before.slice(before.lastIndexOf('\n') + 1),
      completionContext,
      symbols
    });

    const candidates = [];
    let contextMatched = false;
    let showWithoutPrefix = false;
    for (const rule of lexer?.completionRules ?? []) {
      if (typeof rule.match !== 'function' || !rule.match(context)) continue;
      contextMatched = true;
      if (rule.showWithoutPrefix) showWithoutPrefix = true;
      const values = typeof rule.items === 'function' ? rule.items(context) : rule.items;
      for (const item of values ?? []) candidates.push({ ...item, _priority: rule.priority ?? 0 });
    }

    if ((prefix || force) && context.previousWord !== 'extends') {
      for (const keyword of lexer?.keywords ?? []) {
        if (keyword === 'super' && !completionContext.insideClass) continue;
        if (['const', 'let', 'var', 'return', 'break', 'continue'].includes(keyword) &&
            !completionContext.insideFunction) continue;
        candidates.push({
          label: keyword, insertText: keyword, kind: 'keyword', detail: 'Keyword', _priority: 30
        });
      }
      for (const keyword of lexer?.contextualKeywords ?? []) candidates.push({
        label: keyword, insertText: keyword, kind: 'keyword', detail: 'Contextual keyword', _priority: 35
      });
      for (const literal of lexer?.literals ?? []) candidates.push({
        label: literal, insertText: literal, kind: 'constant', detail: 'Literal', _priority: 20
      });
      for (const symbol of symbols) {
        if (!symbol?.name) continue;
        candidates.push({
          label: symbol.name, insertText: symbol.name,
          kind: symbol.kind === 'function' ? 'function' : symbol.kind === 'class' ? 'class' : symbol.kind === 'param' ? 'parameter' : 'variable',
          detail: symbol.kind, _priority: 10
        });
      }
    }

    const items = new Map();
    for (const item of candidates) {
      if (!item?.label || !item.insertText) continue;
      if (prefix && !item.label.toLocaleLowerCase().startsWith(prefix.toLocaleLowerCase())) continue;
      if (item.label === prefix) continue;
      const old = items.get(item.label);
      if (!old || item._priority < old._priority) items.set(item.label, Object.freeze({
        label: item.label, insertText: item.insertText,
        kind: item.kind ?? 'text', detail: item.detail ?? ''
      }));
    }
    const rank = { variable: 0, parameter: 0, function: 1, class: 2, snippet: 3, keyword: 4, constant: 5 };
    const result = [...items.values()].sort((a,b) =>
      (rank[a.kind] ?? 9) - (rank[b.kind] ?? 9) || a.label.localeCompare(b.label)
    ).slice(0, Math.max(1, limit));

    return Object.freeze({
      items: Object.freeze(result), prefix,
      from: position - prefix.length, to: position,
      // Automatic completion requires actual typed text. Empty-prefix
      // suggestions are reserved for an explicit Ctrl+Space request.
      shouldShow: result.length > 0 && (Boolean(prefix) || showWithoutPrefix || force)
    });
  }
}
export default CompletionProvider;
