/**
 * AST-driven semantic highlighting.
 *
 * The Lexer owns lexical categories. This layer uses parsed syntax to add
 * contextual styling without changing the Lexer's tokenization decisions.
 */
export function applyAstHighlights(tokens, ast) {
  if (!Array.isArray(tokens) || !ast) return tokens;

  const contextual = new Set();
  const semanticTypes = new Map();
  const findIdentifier = (word, start, end) => {
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
    let low = 0;
    let high = tokens.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (tokens[middle].start < start) low = middle + 1;
      else high = middle;
    }
    for (let index = low; index < tokens.length && tokens[index].start < end; index++) {
      const token = tokens[index];
      if (['identifier','property','function','className','contextualKeyword'].includes(token.type) &&
          token.value === word && token.end <= end && !contextual.has(token.start)) return token;
    }
    return null;
  };
  const markBetween = (word, start, end) => {
    const token = findIdentifier(word, start, end);
    if (token) contextual.add(token.start);
  };

  const visit = value => {
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }

    // MemberExpression properties are syntax-level names, not lexical variables.
    // Let the AST be authoritative for both `foo.bar` and `foo?.bar`.
    if (value.type === 'MemberExpression' && !value.computed &&
        value.property?.type === 'Identifier' && Number.isFinite(value.property.start)) {
      semanticTypes.set(value.property.start, 'property');
    }

    if ((value.type === 'MethodDefinition' || value.type === 'Property' || value.type === 'PropertyDefinition') &&
        Number.isFinite(value.start) && Number.isFinite(value.key?.start)) {
      const prefixStart = value.start;
      const prefixEnd = value.key.start;
      if ((value.type === 'MethodDefinition' && value.kind === 'method') ||
          (value.type === 'Property' && value.method && value.kind === 'init')) {
        semanticTypes.set(value.key.start, 'function');
      }
      if ((value.type === 'MethodDefinition' || value.type === 'PropertyDefinition') && value.static) {
        markBetween('static', prefixStart, prefixEnd);
      }
      if (value.kind === 'get' || value.kind === 'set') {
        markBetween(value.kind, prefixStart, prefixEnd);
      }
      const fn = value.type === 'Property' ? value.value : value;
      if (fn?.async) markBetween('async', prefixStart, prefixEnd);
    }

    if ((value.type === 'ClassDeclaration' || value.type === 'ClassExpression') &&
        value.superClass) {
      markBetween('extends', value.id?.end ?? value.start, value.superClass.start);
    }

    if (value.type === 'ForOfStatement' && value.left && value.right) {
      markBetween('of', value.left.end, value.right.start);
    }
    if (value.type === 'VariableDeclaration') {
      const firstBinding = value.declarations?.[0]?.id;
      if (firstBinding && ['let','const','var'].includes(value.kind)) {
        markBetween(value.kind, value.start, firstBinding.start);
      }
    }
    if (value.type === 'UsingDeclaration') {
      const firstBinding = value.declarations?.[0]?.id;
      if (firstBinding) {
        markBetween('using', value.start, firstBinding.start);
        if (value.await) markBetween('await', value.start, firstBinding.start);
      }
    }
    if (value.type === 'ImportDeclaration' && value.phase && value.phase !== 'evaluation') {
      const firstSpecifier = value.specifiers?.[0];
      if (firstSpecifier) markBetween(value.phase, value.start, firstSpecifier.start);
    }
    if (value.type === 'ImportExpression' && ['defer','source'].includes(value.phase)) {
      markBetween(value.phase, value.start, value.source?.start ?? value.end);
    }
    if (value.type === 'MetaProperty' && value.meta && value.property) {
      markBetween(value.property.name, value.meta.end, value.property.end);
    }
    if (value.type === 'StaticBlock') markBetween('static', value.start, value.body?.[0]?.start ?? value.end);

    if (value.type === 'ImportDeclaration' && value.source) {
      const lastSpecifier = value.specifiers?.at(-1);
      markBetween('from', lastSpecifier?.end ?? value.start, value.source.start);
    }
    if (value.type === 'ImportSpecifier' && value.imported && value.local) {
      markBetween('as', value.imported.end, value.local.start);
    }
    if (value.type === 'ImportNamespaceSpecifier' && value.local) {
      markBetween('as', value.start, value.local.start);
    }
    if (value.type === 'ExportSpecifier' && value.local && value.exported) {
      markBetween('as', value.local.end, value.exported.start);
    }

    if (value.type === 'YieldExpression') {
      markBetween('yield', value.start, value.argument?.start ?? value.end);
    }
    if (value.type === 'AwaitExpression') {
      // Await is currently lexed as a reserved keyword; this range is kept
      // here so the semantic highlighter can own it if the Lexer changes.
      markBetween('await', value.start, value.argument?.start ?? value.end);
    }

    if (value.async && ['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'].includes(value.type)) {
      const first = value.id?.start ?? value.params?.[0]?.start ?? value.body?.start ?? value.end;
      markBetween('async', value.start, first);
    }

    for (const [key, child] of Object.entries(value)) {
      if (key === 'start' || key === 'end' || key === 'type') continue;
      if (child && typeof child === 'object') visit(child);
    }
  };
  visit(ast);

  if (!contextual.size && !semanticTypes.size) return tokens;
  return tokens.map(token => {
    if (contextual.has(token.start)) {
      return Object.freeze({ ...token, type: 'contextualKeyword' });
    }
    const type = semanticTypes.get(token.start);
    return type ? Object.freeze({ ...token, type }) : token;
  });
}

export default applyAstHighlights;
