/**
 * AST-driven semantic highlighting.
 *
 * The Lexer owns lexical categories. This layer uses parsed syntax to add
 * contextual styling without changing the Lexer's tokenization decisions.
 */
export function applyAstHighlights(tokens, ast) {
  if (!Array.isArray(tokens) || !ast) return tokens;

  const contextual = new Set();
  const visit = value => {
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }

    const isMember = value.type === 'MethodDefinition' || value.type === 'Property';
    const keyStart = value.key?.start;
    if (isMember && Number.isFinite(value.start) && Number.isFinite(keyStart)) {
      const prefixTokens = tokens.filter(token =>
        token.type === 'identifier' &&
        token.start >= value.start &&
        token.end <= keyStart
      );
      const expected = [];
      if (value.type === 'MethodDefinition' && value.static) expected.push('static');
      if (value.kind === 'get' || value.kind === 'set') expected.push(value.kind);

      const fn = value.type === 'Property' ? value.value : value;
      if (fn?.async) expected.push('async');

      for (const word of expected) {
        const token = prefixTokens.find(item => item.value === word && !contextual.has(item.start));
        if (token) contextual.add(token.start);
      }
    }

    for (const [key, child] of Object.entries(value)) {
      if (key === 'start' || key === 'end' || key === 'type') continue;
      if (child && typeof child === 'object') visit(child);
    }
  };
  visit(ast);

  if (!contextual.size) return tokens;
  return tokens.map(token => contextual.has(token.start)
    ? Object.freeze({ ...token, type: 'contextualKeyword' })
    : token
  );
}

export default applyAstHighlights;
