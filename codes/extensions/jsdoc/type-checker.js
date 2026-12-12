const PRIMITIVES = new Set([
  'string', 'number', 'boolean', 'bigint', 'symbol', 'null', 'undefined',
  'object', 'Function', 'function', 'Array'
]);

const unwrap = node => {
  while (node && ['ParenthesizedExpression', 'TSAsExpression', 'TypeCastExpression'].includes(node.type)) {
    node = node.expression ?? node.typeAnnotation ?? null;
  }
  return node;
};

function inferExpression(node) {
  node = unwrap(node);
  if (!node) return null;
  switch (node.type) {
    case 'Literal':
      if (node.regex) return 'RegExp';
      if (node.bigint != null) return 'bigint';
      if (node.value === null) return 'null';
      return typeof node.value;
    case 'StringLiteral': case 'TemplateLiteral': return 'string';
    case 'NumericLiteral': return 'number';
    case 'BooleanLiteral': return 'boolean';
    case 'BigIntLiteral': return 'bigint';
    case 'RegExpLiteral': return 'RegExp';
    case 'ArrayExpression': return 'Array';
    case 'ObjectExpression': case 'NewExpression': return 'object';
    case 'FunctionExpression': case 'ArrowFunctionExpression': case 'FunctionDeclaration': return 'Function';
    case 'UnaryExpression':
      if (node.operator === '!') return 'boolean';
      if (node.operator === 'typeof') return 'string';
      if (node.operator === 'void') return 'undefined';
      if (node.operator === 'delete') return 'boolean';
      if (['+', '-', '~'].includes(node.operator)) return node.operator === '+' && inferExpression(node.argument) === 'string' ? 'number' : 'number';
      return null;
    case 'BinaryExpression':
      if (['==', '!=', '===', '!==', '<', '<=', '>', '>=', 'in', 'instanceof'].includes(node.operator)) return 'boolean';
      if (node.operator === '+') {
        const left = inferExpression(node.left), right = inferExpression(node.right);
        return left === 'string' || right === 'string' ? 'string' :
          left && right ? 'number' : null;
      }
      if (['-', '*', '/', '%', '**', '|', '&', '^', '<<', '>>', '>>>'].includes(node.operator)) return 'number';
      return null;
    case 'LogicalExpression':
      return inferExpression(node.left) === inferExpression(node.right)
        ? inferExpression(node.left) : null;
    case 'ConditionalExpression':
      return inferExpression(node.consequent) === inferExpression(node.alternate)
        ? inferExpression(node.consequent) : null;
    case 'SequenceExpression':
      return inferExpression(node.expressions?.at(-1));
    case 'AwaitExpression': return null;
    case 'ChainExpression': return inferExpression(node.expression);
    default: return null;
  }
}

function declaredNames(type) {
  if (!type) return null;
  if (type.kind === 'union') {
    const names = type.types.flatMap(item => declaredNames(item) ?? []);
    return names.length ? names : null;
  }
  if (type.kind === 'nullable') {
    const names = declaredNames(type.type);
    return names ? [...names, 'null', 'undefined'] : null;
  }
  if (type.kind === 'nonNullable') return declaredNames(type.type);
  if (type.kind === 'array') return ['Array'];
  if (type.kind === 'function') return ['Function'];
  if (type.kind === 'object') return ['object'];
  if (type.kind !== 'name') return null;
  const name = type.name;
  if (['any', 'unknown', '*'].includes(name)) return null;
  if (PRIMITIVES.has(name)) return [name === 'function' ? 'Function' : name];
  // Unknown/user-defined names are intentionally not guessed.
  return null;
}

function isCompatible(expected, actual) {
  if (!expected || !actual) return true;
  if (expected.kind === 'union') return expected.types.some(item => isCompatible(item, actual));
  if (expected.kind === 'nullable') return actual === 'null' || actual === 'undefined' || isCompatible(expected.type, actual);
  if (expected.kind === 'nonNullable') return actual !== 'null' && actual !== 'undefined' && isCompatible(expected.type, actual);
  const names = declaredNames(expected);
  return !names || names.includes(actual) ||
    (names.includes('object') && ['Array', 'RegExp', 'Date', 'Map', 'Set', 'WeakMap', 'WeakSet'].includes(actual));
}

function walk(node, visit, parent = null) {
  if (!node || typeof node !== 'object') return;
  if (typeof node.type === 'string') visit(node, parent);
  for (const [key, value] of Object.entries(node)) {
    if (['type', 'start', 'end', 'loc', 'range', 'tokens', 'comments', 'embedded'].includes(key)) continue;
    if (Array.isArray(value)) value.forEach(child => walk(child, visit, node));
    else if (value && typeof value === 'object') walk(value, visit, node);
  }
}

function getDeclaredType(association) {
  return association?.doc?.tags?.find(tag => tag.name === 'type')?.type ?? null;
}

export function hasTypeCheckDirective(source) {
  const text = String(source ?? '').replace(/^\uFEFF/, '');
  const leading = text.match(/^(?:#![^\r\n]*(?:\r?\n|$)|\s|\/\*[\s\S]*?\*\/|\/\/[^\r\n]*(?:\r?\n|$))*/)?.[0] ?? '';
  if (/@ts-nocheck\b/.test(leading)) return false;
  return /@ts-check\b/.test(leading);
}

export function checkJSDocTypes(source, ast, associations = [], symbols = []) {
  source = String(source ?? '');
  if (!ast || !hasTypeCheckDirective(source)) return Object.freeze([]);
  const typedBindings = [];
  const diagnostics = [];

  for (const association of associations) {
    const expected = getDeclaredType(association);
    const target = association.target;
    if (!expected || target?.type !== 'VariableDeclarator' || target.id?.type !== 'Identifier') continue;
    const symbol = symbols.find(item => item.declaration?.start === target.id.start &&
      item.declaration?.end === target.id.end);
    typedBindings.push({ name: target.id.name, type: expected, declaration: target.id, symbol });
    const actual = inferExpression(target.init);
    if (!actual || isCompatible(expected, actual)) continue;
    const value = target.init;
    diagnostics.push(Object.freeze({
      message: `Type '${actual}' is not assignable to type '${association.doc.tags.find(tag => tag.name === 'type')?.type ? formatType(expected) : 'unknown'}'.`,
      start: value?.start ?? target.id.start,
      end: value?.end ?? target.id.end,
      severity: 'error',
      code: 'jsdoc-type-mismatch',
      source: 'JSDoc'
    }));
  }

  // Check subsequent direct assignments to variables with an explicit @type.
  walk(ast, node => {
    if (node.type !== 'AssignmentExpression' || node.operator !== '=' ||
        node.left?.type !== 'Identifier') return;
    const binding = typedBindings.find(item =>
      item.name === node.left.name &&
      item.symbol?.writes?.some(write =>
        write?.start === node.left.start && write?.end === node.left.end
      )
    );
    if (!binding) return;
    const actual = inferExpression(node.right);
    if (!actual || isCompatible(binding.type, actual)) return;
    diagnostics.push(Object.freeze({
      message: `Type '${actual}' is not assignable to type '${formatType(binding.type)}'.`,
      start: node.right.start,
      end: node.right.end,
      severity: 'error',
      code: 'jsdoc-type-mismatch',
      source: 'JSDoc'
    }));
  });

  return Object.freeze(diagnostics);
}

function formatType(type) {
  if (!type) return 'unknown';
  if (type.kind === 'name') return type.name;
  if (type.kind === 'union') return type.types.map(formatType).join(' | ');
  if (type.kind === 'array') return `${formatType(type.element)}[]`;
  if (type.kind === 'nullable') return `?${formatType(type.type)}`;
  if (type.kind === 'nonNullable') return `!${formatType(type.type)}`;
  if (type.kind === 'function') return 'Function';
  if (type.kind === 'object') return 'object';
  return 'unknown';
}

export default checkJSDocTypes;
