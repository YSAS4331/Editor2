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
      // Non-computed member/property keys are names, not receiver
      // expressions. Including them makes "obj.nested." resolve to the
      // Identifier "obj" when the key "nested" ends at the dot offset.
      let children = childNodes(node);
      if (node.type === 'MemberExpression' && !node.computed) {
        children = children.filter(child => child !== node.property);
      } else if (
        ['Property', 'ObjectProperty', 'MethodDefinition', 'PropertyDefinition'].includes(node.type) &&
        !node.computed
      ) {
        children = children.filter(child => child !== node.key);
      }
      for (const child of children) visit(child);
    };
    visit(ast);
    return best;
  }

  static resolve(ast, expression, { thisValue = null, memberIndex = null, symbols = [] } = {}) {
    const bindings = new Map();
    const reverseValues = new Map();
    const functions = new Map();
    const calls = [];
    const iterationBindings = [];
    const memberCalls = [];
    const addReverseValue = (name, value) => {
      if (!name || !value) return;
      const values = reverseValues.get(name) ?? [];
      values.push(value);
      reverseValues.set(name, values);
    };
    const collect = node => {
      if (!node || typeof node !== 'object' || typeof node.type !== 'string') return;
      if (node.type === 'VariableDeclarator' && node.id?.type === 'Identifier' && node.init) {
        bindings.set(node.id.name, node.init);
      } else if (node.type === 'FunctionDeclaration' && node.id) {
        bindings.set(node.id.name, node);
        functions.set(node.id.name, node);
      } else if (node.type === 'ClassDeclaration' && node.id) {
        bindings.set(node.id.name, node);
      } else if (node.type === 'AssignmentExpression' &&
          node.operator === '=' && node.left?.type === 'Identifier') {
        addReverseValue(node.left.name, node.right);
      } else if (node.type === 'ForOfStatement' || node.type === 'ForInStatement') {
        const declaration = node.left?.type === 'VariableDeclaration'
          ? node.left.declarations?.[0]?.id : node.left;
        if (declaration?.type === 'Identifier' && node.type === 'ForOfStatement') {
          iterationBindings.push({ name: declaration.name, source: node.right });
        }
      } else if (node.type === 'CallExpression') {
        if (node.callee?.type === 'Identifier') calls.push(node);
        if (node.callee?.type === 'MemberExpression') memberCalls.push(node);
      }
      for (const child of childNodes(node)) collect(child);
    };
    collect(ast);
    // Infer parameter values backwards from known call sites:
    // fn(value) -> parameter "value" can inherit the argument's shape.
    for (const call of calls) {
      const fn = functions.get(call.callee.name);
      if (!fn) continue;
      fn.params?.forEach((param, index) => {
        if (param?.type === 'Identifier' && call.arguments?.[index]) {
          addReverseValue(param.name, call.arguments[index]);
        }
      });
    }
    // The editor supplies visible symbols ordered from inner to outer scope.
    // Overlay them after the AST scan so lexical shadowing wins.
    for (const symbol of [...symbols].reverse()) {
      if (symbol?.name && symbol.initializer) bindings.set(symbol.name, symbol.initializer);
    }

    const classInfo = name => memberIndex?.classes?.find(item => item.name === name) ?? null;
    const object = members => ({ kind: 'object', members });
    const functionValue = (node, receiver) => ({ kind: 'function', node, receiver });
    const memberName = node => node?.computed
      ? (typeof node.property?.value === 'string' || typeof node.property?.value === 'number'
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
          if (!members.has(fieldName)) members.set(fieldName, {
            name: fieldName,
            kind: (current.instanceFunctions ?? []).includes(fieldName) ? 'function' : 'property'
          });
        }
        current = current.superClass ? classInfo(current.superClass) : null;
      }
      return { kind: 'class-instance', className: name, members: [...members.values()] };
    };
    const builtinMembers = {
      String: ['at','charAt','charCodeAt','codePointAt','concat','endsWith','includes','indexOf','lastIndexOf','localeCompare','match','matchAll','normalize','padEnd','padStart','repeat','replace','replaceAll','search','slice','split','startsWith','substring','toLowerCase','toLocaleLowerCase','toUpperCase','toLocaleUpperCase','trim','trimStart','trimEnd','valueOf','toString'],
      Array: ['at','concat','copyWithin','entries','every','fill','filter','find','findIndex','findLast','findLastIndex','flat','flatMap','forEach','includes','indexOf','join','keys','lastIndexOf','map','pop','push','reduce','reduceRight','reverse','shift','slice','some','sort','splice','toReversed','toSorted','toSpliced','unshift','values','with'],
      Promise: ['catch','finally','then']
    };
    const builtinValue = (type, element = null) => ({
      kind: 'builtin', builtin: type, element,
      members: (builtinMembers[type] ?? []).filter(name => name.trim()).map(name => ({
        name, kind: 'function', intrinsic: name, builtin: type
      }))
    });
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
    const parameterEnvironments = [];
    const inferredBindings = new Map();
    const resolve = (node, receiver = thisValue, seen = new Set(), depth = 0) => {
      if (!node || depth > 24) return null;
      if (visited.has(node)) return null;
      visited.add(node);
      try {
      if (node.type === 'ChainExpression' || node.type === 'ParenthesizedExpression') {
        return resolve(node.expression, receiver, seen, depth + 1);
      }
      if (node.type === 'Identifier') {
        for (let i = parameterEnvironments.length - 1; i >= 0; i--) {
          if (parameterEnvironments[i].has(node.name)) return parameterEnvironments[i].get(node.name);
        }
        if (inferredBindings.has(node.name)) return inferredBindings.get(node.name);
        if (seen.has(node.name)) return null;
        const init = bindings.get(node.name);
        const next = new Set(seen);
        next.add(node.name);
        const inferred = [];
        if (init) inferred.push(resolve(init, receiver, next, depth + 1));
        for (const value of reverseValues.get(node.name) ?? []) {
          inferred.push(resolve(value, receiver, next, depth + 1));
        }
        if (inferred.some(Boolean)) return merge(inferred);
        return classValue(memberIndex?.instances?.[node.name]) ??
          (classInfo(node.name) ? { kind: 'class', name: node.name } : null);
      }
      if (['StringLiteral','NumericLiteral','BooleanLiteral','NullLiteral','RegExpLiteral','Literal'].includes(node.type)) {
        if (node.type === 'StringLiteral' || typeof node.value === 'string') return builtinValue('String');
        if (node.type === 'NumericLiteral' || typeof node.value === 'number') return builtinValue('Number');
        if (node.type === 'RegExpLiteral') return builtinValue('RegExp');
        return null;
      }
      if (node.type === 'ArrayExpression') {
        const elements = (node.elements ?? []).filter(Boolean).map(element =>
          resolve(element.type === 'SpreadElement' ? element.argument : element, receiver, seen, depth + 1)
        ).filter(Boolean);
        return builtinValue('Array', merge(elements));
      }
      if (node.type === 'ThisExpression') return receiver;
      if (node.type === 'ObjectExpression') {
        const members = [];
        for (const property of node.properties ?? []) {
          if (property.type === 'SpreadElement') continue;
          const name = property.computed
            ? (typeof property.key?.value === 'string' || typeof property.key?.value === 'number'
                ? String(property.key.value) : null)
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
        // Promise is a global constructor with static methods as well as an instance type.
        if (node.object?.type === 'Identifier' && node.object.name === 'Promise') {
          const staticMethods = ['resolve', 'reject', 'all', 'allSettled', 'any', 'race'];
          const staticName = node.computed
            ? (node.property?.value != null ? String(node.property.value) : null)
            : node.property?.name ?? node.property?.value ?? null;
          if (staticMethods.includes(staticName)) {
            return { kind: 'intrinsic-function', intrinsic: `Promise.${staticName}`, receiver: null };
          }
        }
        const base = resolve(node.object, receiver, seen, depth + 1);
        const key = node.computed
          ? (node.property?.value != null ? String(node.property.value) : null)
          : node.property?.name ?? node.property?.value ?? null;
        if (base?.kind === 'builtin' && base.builtin === 'Array' && /^\d+$/.test(key ?? '')) {
          return base.element;
        }
        const member = base?.members?.find(item => item.name === key);
        if (!member) return null;
        if (member.intrinsic) return { kind: 'intrinsic-function', intrinsic: member.intrinsic, receiver: base };
        if (member.kind === 'function' && member.functionNode) {
          return functionValue(member.functionNode, member.functionNode.type === 'ArrowFunctionExpression' ? receiver : base);
        }
        return member.value ? resolve(member.value, base, seen, depth + 1) : null;
      }
      if (node.type === 'CallExpression') {
        const callee = resolve(node.callee, receiver, seen, depth + 1);
        if (callee?.kind === 'function') {
          const argumentValues = (node.arguments ?? []).map(argument =>
            resolve(argument.type === 'SpreadElement' ? argument.argument : argument, receiver, seen, depth + 1)
          );
          const result = resolveFunctionReturn(callee, seen, depth + 1, argumentValues);
          return callee.node?.async ? builtinValue('Promise', result) : result;
        }
        if (callee?.kind === 'class') return classValue(callee.name);
        if (callee?.kind === 'intrinsic-function') {
          const { intrinsic, receiver: target } = callee;
          if (intrinsic === 'Promise.resolve') {
            const value = node.arguments?.[0]
              ? resolve(node.arguments[0], receiver, seen, depth + 1)
              : null;
            return value?.kind === 'builtin' && value.builtin === 'Promise'
              ? value : builtinValue('Promise', value);
          }
          if (intrinsic === 'Promise.reject') return builtinValue('Promise', null);
          if (target?.builtin === 'Array') {
            if (intrinsic === 'map') {
              const callback = node.arguments?.[0];
              const fn = callback ? resolve(callback, target, seen, depth + 1) : null;
              const element = fn?.kind === 'function'
                ? resolveFunctionReturn(fn, seen, depth + 1, [target.element])
                : target.element;
              return builtinValue('Array', element);
            }
            if (intrinsic === 'filter') return builtinValue('Array', target.element);
            if (intrinsic === 'flatMap') {
              const callback = node.arguments?.[0];
              const fn = callback ? resolve(callback, target, seen, depth + 1) : null;
              const mapped = fn?.kind === 'function'
                ? resolveFunctionReturn(fn, seen, depth + 1, [target.element])
                : null;
              // flatMap removes one array layer from each callback result.
              return builtinValue('Array',
                mapped?.kind === 'builtin' && mapped.builtin === 'Array'
                  ? mapped.element : mapped);
            }
            if (intrinsic === 'flat') {
              return builtinValue('Array',
                target.element?.kind === 'builtin' && target.element.builtin === 'Array'
                  ? target.element.element : target.element);
            }
            if (['slice','concat','toReversed','toSorted','toSpliced'].includes(intrinsic)) {
              return builtinValue('Array', target.element);
            }
            if (['find','findLast','pop','shift','at'].includes(intrinsic)) return target.element;
            if (['every','some','includes','indexOf','lastIndexOf'].includes(intrinsic)) return null;
          }
          if (target?.builtin === 'String' && ['split','match','matchAll'].includes(intrinsic)) {
            return builtinValue('Array', intrinsic === 'split' ? builtinValue('String') : null);
          }
          if (target?.builtin === 'Promise' && intrinsic === 'then') {
            const callback = node.arguments?.[0];
            const fn = callback ? resolve(callback, target, seen, depth + 1) : null;
            const result = fn?.kind === 'function'
              ? resolveFunctionReturn(fn, seen, depth + 1, [target.element])
              : target.element;
            // Promise.then adopts a returned Promise instead of nesting it.
            return result?.kind === 'builtin' && result.builtin === 'Promise'
              ? result : builtinValue('Promise', result);
          }
          return null;
        }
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
      if (node.type === 'AwaitExpression') {
        const value = resolve(node.argument, receiver, seen, depth + 1);
        return value?.kind === 'builtin' && value.builtin === 'Promise' ? value.element : value;
      }
      return null;
      } finally {
        visited.delete(node);
      }
    };

    const resolveFunctionReturn = (fn, seen, depth, argumentValues = []) => {
      const node = fn.node;
      if (!node || activeFunctions.has(node)) return null;
      activeFunctions.add(node);
      const parameters = new Map();
      node.params?.forEach((parameter, index) => {
        if (parameter?.type === 'Identifier' && argumentValues[index]) {
          parameters.set(parameter.name, argumentValues[index]);
        }
      });
      parameterEnvironments.push(parameters);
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
        parameterEnvironments.pop();
        activeFunctions.delete(node);
      }
    };

    const addInferredBinding = (name, value) => {
      if (!name || !value) return;
      const existing = inferredBindings.get(name);
      inferredBindings.set(name, existing ? merge([existing, value]) : value);
    };
    // for (const item of items): item receives the array element shape.
    for (const binding of iterationBindings) {
      const source = resolve(binding.source, thisValue);
      if (source?.kind === 'builtin' && source.builtin === 'Array') {
        addInferredBinding(binding.name, source.element);
      }
    }
    // Callback parameters inherit the receiver element for Array methods,
    // or the fulfilled value for Promise.then. catch receives a rejection
    // reason and finally receives no argument, so neither is inferred here.
    for (const call of memberCalls) {
      const method = memberName(call.callee);
      const target = resolve(call.callee.object, thisValue);
      let argumentValue = null;
      if (target?.kind === 'builtin' && target.builtin === 'Array' &&
          ['map','filter','find','findLast','findIndex','findLastIndex','some','every','forEach','flatMap'].includes(method)) {
        argumentValue = target.element;
      } else if (target?.kind === 'builtin' && target.builtin === 'Promise' &&
          method === 'then') {
        argumentValue = target.element;
      }
      const callback = call.arguments?.[0];
      if (!argumentValue || !callback ||
          !['ArrowFunctionExpression','FunctionExpression'].includes(callback.type)) continue;
      const parameter = callback.params?.[0];
      if (parameter?.type === 'Identifier') addInferredBinding(parameter.name, argumentValue);
    }

    return resolve(expression, thisValue);
  }
}

export default MemberResolver;
