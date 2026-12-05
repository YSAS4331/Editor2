/**
 * JavaScript hover information provider.
 * The Editor owns hover detection and Tooltip rendering; this module owns
 * interpretation of JavaScript semantic analysis for the identifier under
 * the pointer or an explicitly selected identifier.
 */
export const provideJavaScriptHover = ({
  source = '', offset = 0, selection, symbols = []
} = {}) => {
  let target = selection;

  // A text selection is optional. When absent, resolve the identifier at the
  // pointer offset so ordinary mouse hover works without selecting text.
  if (!target && Number.isInteger(offset) && offset >= 0 && offset < source.length) {
    const isIdentifierPart = char => /[\p{L}\p{N}_$]/u.test(char);
    let start = offset;
    let end = offset;

    if (isIdentifierPart(source[start]) && !/\p{N}/u.test(source[start])) {
      while (start > 0 && isIdentifierPart(source[start - 1])) start--;
      while (end < source.length && isIdentifierPart(source[end])) end++;
      const text = source.slice(start, end);
      if (/^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(text)) {
        target = { start, end, text };
      }
    }
  }

  const selected = target?.text;
  const start = target?.start;
  const end = target?.end;
  if (!selected || !Number.isInteger(start) || !Number.isInteger(end)) return null;

  const symbol = symbols.find(item =>
    item.name === selected && (
      (item.declaration?.start === start && item.declaration?.end === end) ||
      item.references?.some(reference =>
        (reference.node?.start === start && reference.node?.end === end) ||
        (reference.start === start && reference.end === end)
      ) ||
      item.writes?.some(reference =>
        (reference.node?.start === start && reference.node?.end === end) ||
        (reference.start === start && reference.end === end)
      )
    )
  );
  if (!symbol) return null;

  // A symbol's declaration is the source of truth; never preview the use site.
  const declaration = symbol.declaration;
  const declarationStart = Number.isInteger(declaration?.start)
    ? declaration.start
    : start;
  const lineStart = source.lastIndexOf('\n', declarationStart - 1) + 1;
  const lineBreak = source.indexOf('\n', declarationStart);
  const lineEnd = lineBreak < 0 ? source.length : lineBreak;
  const definition = source.slice(lineStart, lineEnd).trim();

  const kind = String(symbol.kind || 'identifier');
  const kindLabel = kind === 'param' ? 'parameter' : kind;

  return {
    key: `javascript-symbol:${start}:${end}:${symbol.scopeId}`,
    content: `{weight:semibold}(${kindLabel}) ${selected}: any{/}`,
    signature: definition
      ? { language: 'javascript', code: definition }
      : null,
    signaturePlacement: 'bottom'
  };
};

export default provideJavaScriptHover;
