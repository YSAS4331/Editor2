import { parseJSDoc } from './parser.js';

const DECLARATIONS = new Set([
  'FunctionDeclaration','FunctionExpression','ArrowFunctionExpression',
  'ClassDeclaration','ClassExpression','VariableDeclarator',
  'MethodDefinition','PropertyDefinition'
]);

function walk(node, visit, parent = null, key = null) {
  if (!node || typeof node !== 'object') return;
  if (typeof node.type === 'string') visit(node, parent, key);
  for (const [name, value] of Object.entries(node)) {
    if (['type','start','end','embedded'].includes(name)) continue;
    if (Array.isArray(value)) value.forEach(child => walk(child, visit, node, name));
    else if (value && typeof value === 'object') walk(value, visit, node, name);
  }
}

function declarationName(node) {
  if (node?.type === 'Identifier') return node.name;
  return node.id?.name ?? node.key?.name ?? node.key?.value ?? null;
}

export function analyzeJSDoc(source, ast = null) {
  const parsed = parseJSDoc(source);
  const declarations = [];
  if (ast) walk(ast, (node, parent, key) => {
    if (!DECLARATIONS.has(node.type)) return;
    if (node.type === 'VariableDeclarator') {
      // A VariableDeclarator starts at its binding identifier, after `const`/`let`/`var`.
      // Associate its JSDoc using the containing VariableDeclaration start instead.
      const declaration = parent?.type === 'VariableDeclaration' ? parent : node;
      declarations.push({ node, parent, name: declarationName(node.id), start: declaration.start, end: node.end });
      return;
    }
    declarations.push({ node, parent, name: declarationName(node), start: node.start, end: node.end });
  });

  const associations = [];
  for (const doc of parsed.docs) {
    const target = declarations
      .filter(item => item.start >= doc.end && /^\s*$/.test(source.slice(doc.end, item.start)))
      .sort((a,b) => a.start - b.start)[0] ?? null;
    if (target) associations.push(Object.freeze({ doc, target: target.node, name: target.name, kind: target.node.type }));
  }

  const typedefs = new Map();
  for (const doc of parsed.docs) {
    const typedef = doc.tags.find(tag => tag.name === 'typedef' && tag.namePath);
    if (!typedef) continue;
    typedefs.set(typedef.namePath, Object.freeze({
      name: typedef.namePath,
      type: typedef.type ?? null,
      properties: Object.freeze(doc.tags.filter(tag => tag.name === 'property' || tag.name === 'prop')
        .map(tag => Object.freeze({ name: tag.namePath, type: tag.type ?? null, optional: tag.optional ?? false, description: tag.description })))
    }));
  }

  return Object.freeze({
    ...parsed,
    associations: Object.freeze(associations),
    typedefs,
    getFor(node) { return associations.find(item => item.target === node)?.doc ?? null; }
  });
}

export default analyzeJSDoc;
