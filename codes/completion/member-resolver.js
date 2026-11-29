/**
 * Resolves member completion receivers from JavaScript AST expressions.
 * This deliberately works on syntax trees, not source-text patterns.
 */
const expressionTypes = new Set([
  'Identifier', 'ThisExpression', 'Super', 'ObjectExpression',
  'ArrayExpression', 'FunctionExpression', 'ArrowFunctionExpression',
  'ClassExpression', 'NewExpression', 'CallExpression', 'MemberExpression',
  'ChainExpression', 'ParenthesizedExpression', 'ConditionalExpression',
  'SequenceExpression', 'AssignmentExpression', 'AwaitExpression'
]);

const childNodes = node => {
  const result = [];
  for (const [key, value] of Object.entries(node ?? {})) {
    if (['type', 'start', 'end'].includes(key)) continue;
    if (Array.isArray(value)) result.push(...value.filter(item => item && typeof item.type === 'string'));
    else if (value && typeof value.type === 'string') result.push(value);
  }
  return result;
};

export class MemberResolver {
  static findReceiver(ast, end) {
    let best = null;
    const visit = node => {
      if (!node || typeof node !== 'object' || typeof node.type !== 'string') return;
      if (expressionTypes.has(node.type) && Number.isFinite(node.start) &&
          Number.isFinite(node.end) && node.end <= end) {
        if (!best || node.end > best.end ||
            (node.end === best.end && node.start < best.start)) best = node;
      }
      for (const child of childNodes(node)) visit(child);
    };
    visit(ast);
    return best;
  }

  static resolve(ast, expression, { thisValue = null, memberIndex = null, symbols = [] } = {}) {
    const bindings = new Map();
    const collect = node => {
      if (!node || typeof node !== 'object' || typeof node.type !== 'string') return;
      if (node.type === 'VariableDeclarator' && node.id?.type === 'Identifier' && node.init) {
        bindings.set(node.id.name, node.init);
      } else if (node.type === 'FunctionDeclaration' && node.id) {
        bindings.set(node.id.name, node);
      } else if (node.type === 'ClassDeclaration' && node.id) {
        bindings.set(node.id.name, node);
      }
      for (const child of childNodes(node)) collect(child);
    };
    collect(ast);
    // The editor supplies visible symbols ordered from inner to outer scope.
    // Overlay them after the AST scan so lexical shadowing wins.
    for (const symbol of [...symbols].reverse()) {
      if (symbol?.name && symbol.initializer) bindings.set(symbol.name, symbol.initializer);
    }

    const classInfo = name => memberIndex?.classes?.find(item => item.name === name) ?? null;
    const object = members => ({ kind: 'object', members });
    const functionValue = (node, receiver) => ({ kind: 'function', node, receiver });
    const memberName = node => node?.computed
      ? (node.property?.type === 'Literal' || /Literal$/.test(node.property?.type ?? '')
          ? String(node.property.value) : null)
      : node?.property?.name ?? node?.property?.value ?? null;
    const classValue = name => {
      const info = classInfo(name);
      if (!info) return null;
      const members = new Map();
      const visitedClasses = new Set();
      let current = info;
      while (current && !visitedClasses.has(current.name)) {
        visitedClasses.add(current.name);
        const methods = new Map((current.instanceMethods ?? []).map(method => [method.name, method.node]));
        for (const memberName of current.instance ?? []) {
          if (!members.has(memberName)) {
            members.set(memberName, {
              name: memberName,
              kind: (current.instanceFunctions ?? []).includes(memberName) ? 'function' : 'property',
              functionNode: methods.get(memberName) ?? null
            });
          }
        }
        for (const fieldName of current.instanceFields ?? []) {
          if (!members.has(fieldName)) members.set(fieldName, { name: fieldName, kind: 'property' });
        }
        current = current.superClass ? classInfo(current.superClass) : null;
      }
      return { kind: 'class-instance', className: name, members: [...members.values()] };
    };
    const merge = values => {
      const shapes = values.filter(value => value?.kind === 'object' || value?.kind === 'class-instance');
      if (!shapes.length) return values.find(Boolean) ?? null;
      const members = new Map();
      for (const shape of shapes) for (const member of shape.members ?? []) {
        if (!members.has(member.name)) members.set(member.name, member);
      }
      return object([...members.values()]);
    };

    const visited = new Set();
    const activeFunctions = new Set();
    const resolve = (node, receiver = thisValue, seen = new Set(), depth = 0) => {
      if (!node || depth > 24) return null;
      if (visited.has(node)) return null;
      visited.add(node);
      try {
      if (node.type === 'ChainExpression' || node.type === 'ParenthesizedExpression') {
        return resolve(node.expression, receiver, seen, depth + 1);
      }
      if (node.type === 'Identifier') {
        if (seen.has(node.name)) return null;
        const init = bindings.get(node.name);
        if (!init) return classValue(memberIndex?.instances?.[node.name]) ??
          (classInfo(node.name) ? { kind: 'class', name: node.name } : null);
        const next = new Set(seen);
        next.add(node.name);
        return resolve(init, receiver, next, depth + 1);
      }
      if (node.type === 'ThisExpression') return receiver;
      if (node.type === 'ObjectExpression') {
        const members = [];
        for (const property of node.properties ?? []) {
          if (property.type === 'SpreadElement') continue;
          const name = property.computed
            ? (/Literal$/.test(property.key?.type ?? '') ? String(property.key.value) : null)
            : property.key?.name ?? property.key?.value ?? null;
          if (!name) continue;
          const value = property.value;
          const isFunction = property.method || ['FunctionExpression', 'ArrowFunctionExpression'].includes(value?.type);
          members.push({
            name,
            kind: isFunction ? 'function' : 'property',
            value,
            functionNode: isFunction ? value : null
          });
        }
        return object(members);
      }
      if (node.type === 'NewExpression' && node.callee?.type === 'Identifier') {
        return classValue(node.callee.name);
      }
      if (node.type === 'MemberExpression') {
        const base = resolve(node.object, receiver, seen, depth + 1);
        const name = memberName(node);
        const member = base?.members?.find(item => item.name === name);
        if (!member) return null;
        if (member.kind === 'function' && member.functionNode) {
          return functionValue(member.functionNode, member.functionNode.type === 'ArrowFunctionExpression' ? receiver : base);
        }
        return member.value ? resolve(member.value, base, seen, depth + 1) : null;
      }
      if (node.type === 'CallExpression') {
        const callee = resolve(node.callee, receiver, seen, depth + 1);
        if (callee?.kind === 'function') return resolveFunctionReturn(callee, seen, depth + 1);
        if (callee?.kind === 'class') return classValue(callee.name);
        return null;
      }
      if (node.type === 'FunctionExpression' || node.type === 'FunctionDeclaration' ||
          node.type === 'ArrowFunctionExpression') return functionValue(node, receiver);
      if (node.type === 'ConditionalExpression') {
        return merge([
          resolve(node.consequent, receiver, seen, depth + 1),
          resolve(node.alternate, receiver, seen, depth + 1)
        ]);
      }
      if (node.type === 'SequenceExpression') return resolve(node.right, receiver, seen, depth + 1);
      if (node.type === 'AssignmentExpression') return resolve(node.right, receiver, seen, depth + 1);
      if (node.type === 'AwaitExpression') return resolve(node.argument, receiver, seen, depth + 1);
      return null;
      } finally {
        visited.delete(node);
      }
    };

    const resolveFunctionReturn = (fn, seen, depth) => {
      const node = fn.node;
      if (!node || activeFunctions.has(node)) return null;
      activeFunctions.add(node);
      try {
      if (node.type === 'ArrowFunctionExpression' && node.body?.type !== 'BlockStatement') {
        return resolve(node.body, fn.receiver, seen, depth + 1);
      }
      const returns = [];
      const walk = current => {
        if (!current || typeof current !== 'object' || typeof current.type !== 'string') return;
        if (current !== node && ['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'].includes(current.type)) return;
        if (current.type === 'ReturnStatement') {
          if (current.argument) returns.push(resolve(current.argument, fn.receiver, seen, depth + 1));
          return;
        }
        for (const child of childNodes(current)) walk(child);
      };
      walk(node.body);
      return merge(returns);
      } finally {
        activeFunctions.delete(node);
      }
    };

    return resolve(expression, thisValue);
  }
}

export default MemberResolver;
