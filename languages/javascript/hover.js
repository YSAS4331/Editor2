/**
 * JavaScript hover information provider.
 * The Editor owns hover detection and Tooltip rendering; this module owns
 * interpretation of JavaScript semantic analysis for hovered or selected identifiers.
 */
export const provideJavaScriptHover = ({ source = '', selection, symbols = [] } = {}) => {
  const selected = selection?.text;
  const start = selection?.start;
  const end = selection?.end;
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

  const lineStart = source.lastIndexOf('\n', start - 1) + 1;
  const lineBreak = source.indexOf('\n', end);
  const lineEnd = lineBreak < 0 ? source.length : lineBreak;
  const signature = source.slice(lineStart, lineEnd).trim();

  const details = [
    `{weight:semibold}${selected}{/}`,
    `{badge:info}${String(symbol.kind || 'identifier')}{/}`
  ].filter(Boolean);

  return {
    key: `javascript-symbol:${start}:${end}:${symbol.scopeId}`,
    signature: { language: 'javascript', code: signature },
    content: details.join('  ·  ')
  };
};

export default provideJavaScriptHover;
