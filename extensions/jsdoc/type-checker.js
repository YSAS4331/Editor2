const UNKNOWN = null;
const ANY_NAMES = new Set(['*', 'any', 'unknown']);
const PRIMITIVE_TYPES = new Set(['string', 'number', 'boolean', 'bigint', 'symbol', 'undefined', 'null']);
const BUILTIN_TYPES = new Map([
  ['String', 'string'], ['Number', 'number'], ['Boolean', 'boolean'],
  ['BigInt', 'bigint'], ['Symbol', 'symbol'], ['Function', 'function'],
  ['Array', 'array'], ['Object', 'object'], ['RegExp', 'RegExp'],
  ['Date', 'Date'], ['Map', 'Map'], ['Set', 'Set'],
  ['WeakMap', 'WeakMap'], ['WeakSet', 'WeakSet'], ['Promise', 'Promise'],
  ['Error', 'Error']
]);

const unwrap = node => {
  while (node && ['ParenthesizedExpression', 'TSAsExpression', 'TypeCastExpression'].includes(node.type)) {
    node = node.expression ?? node.typeAnnotation ?? null;
  }
  return node;
};

function inferExpression(node) {
  node = unwrap(node);
  if (!node) return UNKNOWN;
  switch (node.type) {
    case 'Literal':
      if (node.regex) return { kind: 'instance', name: 'RegExp' };
      if (node.bigint != null) return { kind: 'primitive', name: 'bigint' };
      if (node.value === null) return { kind: 'primitive', name: 'null' };
      return { kind: 'primitive', name: typeof node.value };
    case 'StringLiteral': case 'TemplateLiteral': return { kind: 'primitive', name: 'string' };
    case 'NumericLiteral': return { kind: 'primitive', name: 'number' };
    case 'BooleanLiteral': return { kind: 'primitive', name: 'boolean' };
    case 'BigIntLiteral': return { kind: 'primitive', name: 'bigint' };
    case 'RegExpLiteral': return { kind: 'instance', name: 'RegExp' };
    case 'ArrayExpression':
      return { kind: 'array', elements: (node.elements ?? []).map(inferExpression).filter(Boolean) };
    case 'ObjectExpression':
      return {
        kind: 'object',
        properties: (node.properties ?? []).filter(item => item.type !== 'SpreadElement').map(item => {
          const key = item.key?.name ?? item.key?.value;
          return key == null ? null : { name: String(key), type: inferExpression(item.value ?? item.argument) };
        }).filter(Boolean)
      };
    case 'NewExpression': {
      const name = node.callee?.name ?? node.callee?.property?.name;
      return name ? { kind: 'instance', name } : { kind: 'object' };
    }
    case 'FunctionExpression': case 'ArrowFunctionExpression': case 'FunctionDeclaration':
      return { kind: 'primitive', name: 'function' };
    case 'UnaryExpression':
      if (node.operator === '!') return { kind: 'primitive', name: 'boolean' };
      if (node.operator === 'typeof') return { kind: 'primitive', name: 'string' };
      if (node.operator === 'void') return { kind: 'primitive', name: 'undefined' };
      if (node.operator === 'delete') return { kind: 'primitive', name: 'boolean' };
      if (['+', '-', '~'].includes(node.operator)) return { kind: 'primitive', name: 'number' };
      return UNKNOWN;
    case 'BinaryExpression':
      if (['==', '!=', '===', '!==', '<', '<=', '>', '>=', 'in', 'instanceof'].includes(node.operator)) {
        return { kind: 'primitive', name: 'boolean' };
      }
      if (node.operator === '+') {
        const left = inferExpression(node.left), right = inferExpression(node.right);
        if (left?.name === 'string' || right?.name === 'string') return { kind: 'primitive', name: 'string' };
        if (left && right) return { kind: 'primitive', name: 'number' };
        return UNKNOWN;
      }
      if (['-', '*', '/', '%', '**', '|', '&', '^', '<<', '>>', '>>>'].includes(node.operator)) {
        return { kind: 'primitive', name: 'number' };
      }
      return UNKNOWN;
    case 'LogicalExpression': case 'ConditionalExpression': {
      const left = inferExpression(node.left ?? node.consequent);
      const right = inferExpression(node.right ?? node.alternate);
      return left && right && isActualCompatible(left, right) ? left : UNKNOWN;
    }
    case 'SequenceExpression': return inferExpression(node.expressions?.at(-1));
    case 'ChainExpression': return inferExpression(node.expression);
    case 'AwaitExpression': return UNKNOWN;
    default: return UNKNOWN;
  }
}

function formatType(type) {
  if (!type) return 'unknown';
  if (type.kind === 'name') return type.arguments?.length
    ? `${type.name}<${type.arguments.map(formatType).join(', ')}>`
    : type.name;
  if (type.kind === 'union') return type.types.map(formatType).join(' | ');
  if (type.kind === 'array') return `${formatType(type.element)}[]`;
  if (type.kind === 'nullable') return `?${formatType(type.type)}`;
  if (type.kind === 'nonNullable') return `!${formatType(type.type)}`;
  if (type.kind === 'rest') return `...${formatType(type.type)}`;
  if (type.kind === 'function') return 'Function';
  if (type.kind === 'object') return 'object';
  return 'unknown';
}

function actualName(actual) {
  if (!actual) return 'unknown';
  if (actual.kind === 'primitive') return actual.name;
  if (actual.kind === 'array') return 'Array';
  if (actual.kind === 'instance') return actual.name;
  return 'object';
}

function resolveNamedType(type, typedefs, seen = new Set()) {
  if (type?.kind !== 'name' || !typedefs?.has(type.name) || seen.has(type.name)) return null;
  const definition = typedefs.get(type.name);
  const nextSeen = new Set(seen).add(type.name);
  if (definition.properties?.length) return {
    type: { kind: 'object', properties: definition.properties },
    seen: nextSeen
  };
  if (definition.type) return { type: definition.type, seen: nextSeen };
  return null;
}

function expectedMatchesActual(expected, actual, typedefs, seen = new Set()) {
  if (!expected || !actual) return true;
  if (expected.kind === 'union') return expected.types.some(item =>
    expectedMatchesActual(item, actual, typedefs, seen)
  );
  if (expected.kind === 'nullable') {
    return actualName(actual) === 'null' || actualName(actual) === 'undefined' ||
      expectedMatchesActual(expected.type, actual, typedefs, seen);
  }
  if (expected.kind === 'nonNullable') {
    return actualName(actual) !== 'null' && actualName(actual) !== 'undefined' &&
      expectedMatchesActual(expected.type, actual, typedefs, seen);
  }
  if (expected.kind === 'rest') return expectedMatchesActual(expected.type, actual, typedefs, seen);
  if (expected.kind === 'array') {
    if (actual.kind !== 'array') return false;
    return actual.elements.every(item => expectedMatchesActual(expected.element, item, typedefs, seen));
  }
  if (expected.kind === 'function') return actual.kind === 'primitive' && actual.name === 'function';
  if (expected.kind === 'object') {
    if (actual.kind !== 'object') return false;
    return expected.properties.every(property => {
      const found = actual.properties.find(item => item.name === property.name);
      if (!found) return Boolean(property.optional);
      return expectedMatchesActual(property.type, found.type, typedefs, seen);
    });
  }
  if (expected.kind !== 'name') return true;

  const name = expected.name;
  if (ANY_NAMES.has(name)) return true;
  if (PRIMITIVE_TYPES.has(name)) {
    return actual.kind === 'primitive' && actual.name === name;
  }
  if (name === 'object') return ['object', 'array', 'instance'].includes(actual.kind);
  if (name === 'Function' || name === 'function') {
    return actual.kind === 'primitive' && actual.name === 'function';
  }
  if (name === 'Array') {
    if (actual.kind !== 'array') return false;
    const elementType = expected.arguments?.[0];
    return !elementType || actual.elements.every(item =>
      expectedMatchesActual(elementType, item, typedefs, seen)
    );
  }
  if (name === 'Object') return ['object', 'array', 'instance'].includes(actual.kind);

  const builtin = BUILTIN_TYPES.get(name);
  if (builtin) {
    if (builtin === 'array') return actual.kind === 'array';
    if (builtin === 'object') return ['object', 'array', 'instance'].includes(actual.kind);
    if (builtin === 'function') return actual.kind === 'primitive' && actual.name === 'function';
    if (PRIMITIVE_TYPES.has(builtin)) return actual.kind === 'primitive' && actual.name === builtin;
    return actual.kind === 'instance' && actual.name === name;
  }

  const resolved = resolveNamedType(expected, typedefs, seen);
  if (resolved) return expectedMatchesActual(resolved.type, actual, typedefs, resolved.seen);
  // Unresolved external/ambient names are unknown, not an assumed mismatch.
  return true;
}

function isActualCompatible(left, right) {
  return left.kind === right.kind &&
    (left.name == null || right.name == null || left.name === right.name);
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

function createDiagnostic(expected, actual, value) {
  return Object.freeze({
    message: `Type '${actualName(actual)}' is not assignable to type '${formatType(expected)}'.`,
    start: value?.start ?? 0,
    end: value?.end ?? value?.start ?? 0,
    severity: 'error',
    code: 'jsdoc-type-mismatch',
    source: 'JSDoc'
  });
}

export function hasTypeCheckDirective(source) {
  const text = String(source ?? '').replace(/^\uFEFF/, '');
  const leading = text.match(/^(?:#![^\r\n]*(?:\r?\n|$)|\s|\/\*[\s\S]*?\*\/|\/\/[^\r\n]*(?:\r?\n|$))*/)?.[0] ?? '';
  if (/@ts-nocheck\b/.test(leading)) return false;
  return /@ts-check\b/.test(leading);
}

function functionNodeOf(target) {
  return target?.type === 'VariableDeclarator' ? target.init : target;
}

function isFunctionNode(node) {
  return ['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'].includes(node?.type);
}

function parameterName(parameter) {
  if (parameter?.type === 'RestElement') return parameterName(parameter.argument);
  if (parameter?.type === 'AssignmentPattern') return parameterName(parameter.left);
  return parameter?.type === 'Identifier' ? parameter.name : null;
}

function visitFunctionBody(node, visit, root = true) {
  if (!node || typeof node !== 'object') return;
  if (!root && isFunctionNode(node)) return;
  if (typeof node.type === 'string') visit(node);
  for (const [key, value] of Object.entries(node)) {
    if (['type', 'start', 'end', 'loc', 'range', 'tokens', 'comments', 'embedded'].includes(key)) continue;
    if (Array.isArray(value)) value.forEach(child => visitFunctionBody(child, visit, false));
    else if (value && typeof value === 'object') visitFunctionBody(value, visit, false);
  }
}

function getParameterType(doc, parameter) {
  const name = parameterName(parameter);
  return doc?.tags?.find(item =>
    ['param', 'arg', 'argument'].includes(item.name) &&
    (item.namePath === name || item.namePath?.split('.').at(-1) === name)
  )?.type ?? null;
}

export function checkJSDocTypes(source, ast, associations = [], symbols = [], typedefs = new Map()) {
  source = String(source ?? '');
  if (!ast || !hasTypeCheckDirective(source)) return Object.freeze([]);
  const typedBindings = [];
  const typedFunctions = [];
  const diagnostics = [];

  for (const association of associations) {
    const expected = getDeclaredType(association);
    const target = association.target;
    if (expected && target?.type === 'VariableDeclarator' && target.id?.type === 'Identifier') {
      const symbol = symbols.find(item => item.declaration?.start === target.id.start &&
        item.declaration?.end === target.id.end);
      typedBindings.push({ name: target.id.name, type: expected, declaration: target.id, symbol });
      const actual = inferExpression(target.init);
      if (actual && !expectedMatchesActual(expected, actual, typedefs)) {
        diagnostics.push(createDiagnostic(expected, actual, target.init ?? target.id));
      }
    }

    const fn = functionNodeOf(target);
    if (!isFunctionNode(fn)) continue;
    const parameters = (fn.params ?? []).map(parameter => ({
      type: getParameterType(association.doc, parameter)
    }));
    const returnTag = association.doc?.tags?.find(item =>
      ['returns', 'return'].includes(item.name)
    );
    if (parameters.some(item => item.type)) {
      typedFunctions.push({ name: association.name, parameters });
    }
    if (returnTag?.type) {
      visitFunctionBody(fn.body, node => {
        if (node.type !== 'ReturnStatement') return;
        const actual = node.argument
          ? inferExpression(node.argument)
          : { kind: 'primitive', name: 'undefined' };
        if (actual && !expectedMatchesActual(returnTag.type, actual, typedefs)) {
          diagnostics.push(createDiagnostic(returnTag.type, actual, node.argument ?? node));
        }
      });
    }
  }

  walk(ast, node => {
    if (node.type !== 'CallExpression' || node.callee?.type !== 'Identifier') return;
    const fn = typedFunctions.find(item => item.name === node.callee.name);
    if (!fn) return;
    for (let index = 0; index < Math.min(node.arguments?.length ?? 0, fn.parameters.length); index++) {
      const expected = fn.parameters[index].type;
      const argument = node.arguments[index];
      if (!expected || argument?.type === 'SpreadElement') continue;
      const actual = inferExpression(argument);
      if (actual && !expectedMatchesActual(expected, actual, typedefs)) {
        diagnostics.push(createDiagnostic(expected, actual, argument));
      }
    }
  });

  // Re-check writes only when the lexical analyzer identifies the same binding.
  walk(ast, node => {
    if (node.type !== 'AssignmentExpression' || node.operator !== '=' ||
        node.left?.type !== 'Identifier') return;
    const binding = typedBindings.find(item =>
      item.name === node.left.name &&
      item.symbol?.writes?.some(write =>
        (write?.start === node.left.start && write?.end === node.left.end) ||
        (write?.node?.start === node.left.start && write?.node?.end === node.left.end)
      )
    );
    if (!binding) return;
    const actual = inferExpression(node.right);
    if (!actual || expectedMatchesActual(binding.type, actual, typedefs)) return;
    diagnostics.push(createDiagnostic(binding.type, actual, node.right));
  });

  return Object.freeze(diagnostics);
}

export default checkJSDocTypes;
