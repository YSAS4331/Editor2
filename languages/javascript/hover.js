/**
 * JavaScript hover information provider.
 * The Editor owns hover detection and Tooltip rendering; this module owns
 * interpretation of JavaScript semantic analysis for selected identifiers.
 */
export const provideJavaScriptHover = ({ selection, symbols = [] } = {}) => {
  const selected = selection?.text;
  const start = selection?.start;
  const end = selection?.end;
  if (!selected || !Number.isInteger(start) || !Number.isInteger(end)) return null;

  const symbol = symbols.find(item =>
    item.name === selected && (
      (item.declaration?.start === start && item.declaration?.end === end) ||
      item.references?.some(node => node.start === start && node.end === end) ||
      item.writes?.some(node => node.start === start && node.end === end)
    )
  );
  if (!symbol) return null;

  const details = [
    `{weight:semibold}${selected}{/}`,
    `{badge:info}${String(symbol.kind || 'identifier')}{/}`,
    symbol.scope ? `Scope: ${symbol.scope}` : '',
    `References: ${symbol.references?.length ?? 0}`,
    symbol.mutable === false ? '{badge:neutral}Immutable{/}' : ''
  ].filter(Boolean);

  return {
    key: `javascript-symbol:${start}:${end}:${symbol.scopeId}`,
    content: details.join('  ·  ')
  };
};

export default provideJavaScriptHover;
