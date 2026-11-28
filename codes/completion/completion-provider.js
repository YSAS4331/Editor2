/**
 * CompletionProvider — language-agnostic completion candidate builder.
 *
 * Language lexers may expose static keywords/contextualKeywords arrays.
 * Semantic symbols are supplied by the analyzer and remain language-owned.
 */
export class CompletionProvider {
  static complete({ lexer = null, symbols = [], prefix = '', limit = 30 } = {}) {
    const query = String(prefix ?? '');
    const normalized = query.toLocaleLowerCase();
    const items = new Map();

    const add = item => {
      if (!item?.label || !item.insertText) return;
      if (!item.label.toLocaleLowerCase().startsWith(normalized)) return;
      if (item.label === query) return;
      if (!items.has(item.label)) items.set(item.label, Object.freeze(item));
    };

    for (const keyword of lexer?.keywords ?? []) {
      add({ label: keyword, insertText: keyword, kind: 'keyword', detail: 'Keyword' });
    }
    for (const keyword of lexer?.contextualKeywords ?? []) {
      add({ label: keyword, insertText: keyword, kind: 'keyword', detail: 'Contextual keyword' });
    }
    for (const literal of lexer?.literals ?? []) {
      add({ label: literal, insertText: literal, kind: 'constant', detail: 'Literal' });
    }
    for (const symbol of symbols) {
      if (!symbol?.name) continue;
      const kind = symbol.kind === 'function' ? 'function' :
        symbol.kind === 'class' ? 'class' :
        symbol.kind === 'param' ? 'parameter' : 'variable';
      add({
        label: symbol.name,
        insertText: symbol.name,
        kind,
        detail: symbol.kind
      });
    }

    const rank = { variable: 0, parameter: 0, function: 1, class: 2, keyword: 3 };
    return Object.freeze([...items.values()]
      .sort((a, b) => (rank[a.kind] ?? 9) - (rank[b.kind] ?? 9) || a.label.localeCompare(b.label))
      .slice(0, Math.max(1, limit)));
  }
}

export default CompletionProvider;
