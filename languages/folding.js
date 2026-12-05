/**
 * Shared folding-range collection for language definitions.
 *
 * Language providers choose which AST node types are foldable. Returned
 * positions are UTF-16 source offsets; the editor maps them to visual lines.
 */
export function collectFoldingRanges(ast, source, nodeTypes, options = {}) {
  if (!ast || typeof source !== 'string' || !(nodeTypes instanceof Set)) return [];

  const ranges = [];
  const visited = new Set();
  const startLines = [0];
  for (let index = 0; index < source.length; index++) {
    if (source.charCodeAt(index) === 10) startLines.push(index + 1);
  }

  const lineAt = offset => {
    let low = 0;
    let high = startLines.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (startLines[middle] <= offset) low = middle + 1;
      else high = middle;
    }
    return Math.max(0, low - 1);
  };

  const visit = value => {
    if (!value || typeof value !== 'object' || visited.has(value)) return;
    visited.add(value);

    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }

    if (nodeTypes.has(value.type) &&
        Number.isInteger(value.start) && Number.isInteger(value.end) &&
        value.start >= 0 && value.end > value.start &&
        value.end <= source.length &&
        (!options.filter || options.filter(value, source))) {
      const startLine = lineAt(value.start);
      const endLine = lineAt(value.end - 1);
      if (endLine > startLine) {
        ranges.push(Object.freeze({
          start: value.start,
          end: value.end,
          kind: value.type
        }));
      }
    }

    for (const [key, child] of Object.entries(value)) {
      if (key === 'parent' || key === 'scope' || key === 'analysis') continue;
      if (child && typeof child === 'object') visit(child);
    }
  };

  visit(ast);
  ranges.sort((a, b) => a.start - b.start || b.end - a.end);
  return Object.freeze(ranges);
}

export default collectFoldingRanges;
