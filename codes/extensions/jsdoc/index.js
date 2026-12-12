import { analyzeJSDoc } from './analyzer.js';
import { createJSDocCompletionRule } from './completion.js';
import { parseJSDoc } from './parser.js';
import { JSDocTypeParser } from './type-parser.js';
import { checkJSDocTypes } from './type-checker.js';


const findCallAtOffset = (ast, offset, source, { argumentsOnly = false } = {}) => {
  let match = null;
  const visit = node => {
    if (!node || typeof node !== 'object' || !Number.isInteger(node.start) ||
        !Number.isInteger(node.end) || offset < node.start || offset > node.end) return;
    if (node.type === 'CallExpression' || node.type === 'OptionalCallExpression') {
      const callee = node.callee;
      const identifier = callee?.type === 'Identifier'
        ? callee
        : callee?.type === 'MemberExpression' && !callee.computed &&
          callee.property?.type === 'Identifier' ? callee.property : null;
      if (identifier) {
        const openParen = source.indexOf('(', callee.end);
        const closeParen = node.end - 1;
        const inArguments = openParen >= callee.end && closeParen > openParen &&
          source[closeParen] === ')' && offset > openParen && offset <= closeParen;
        const inCallee = offset >= identifier.start && offset <= identifier.end;
        if ((!argumentsOnly && (inArguments || inCallee)) || (argumentsOnly && inArguments)) {
          if (!match || node.end - node.start < match.node.end - match.node.start) {
            let activeParameter = 0;
            for (let index = 0; index < (node.arguments ?? []).length; index++) {
              if (offset > node.arguments[index].end) activeParameter = index + 1;
              else { activeParameter = index; break; }
            }
            match = { node, identifier, inArguments, activeParameter };
          }
        }
      }
    }
    for (const [key, value] of Object.entries(node)) {
      if (['type', 'start', 'end', 'embedded'].includes(key)) continue;
      if (Array.isArray(value)) value.forEach(visit);
      else if (value && typeof value === 'object') visit(value);
    }
  };
  visit(ast);
  return match;
};

const formatType = node => {
  if (!node) return null;
  switch (node.kind) {
    case 'name': return node.arguments?.length
      ? `${node.name}<${node.arguments.map(formatType).join(', ')}>`
      : node.name;
    case 'union': return node.types.map(formatType).join(' | ');
    case 'array': return `${formatType(node.element)}[]`;
    case 'nullable': return `?${formatType(node.type)}`;
    case 'nonNullable': return `!${formatType(node.type)}`;
    case 'rest': return `...${formatType(node.type)}`;
    case 'function': return `(${node.parameters.map(param =>
      `${param.rest ? '...' : ''}${param.name}${param.optional ? '?' : ''}: ${formatType(param.type)}`
    ).join(', ')}) => ${formatType(node.returns)}`;
    case 'object': return `{${node.properties.map(item =>
      `${item.name}${item.optional ? '?' : ''}: ${formatType(item.type) ?? 'unknown'}`
    ).join(', ')}}`;
    default: return null;
  }
};

const containsRange = (node, start, end) => {
  if (!node || typeof node !== 'object') return false;
  if (Number.isInteger(node.start) && Number.isInteger(node.end) &&
      node.start <= start && node.end >= end) return true;
  return Object.entries(node).some(([key, value]) => {
    if (['type', 'start', 'end', 'embedded'].includes(key)) return false;
    return Array.isArray(value)
      ? value.some(child => containsRange(child, start, end))
      : value && typeof value === 'object' && containsRange(value, start, end);
  });
};

const isMatchingIdentifier = (symbol, identifier) =>
  symbol.name === identifier.text && (
    (symbol.declaration?.start === identifier.start &&
      symbol.declaration?.end === identifier.end) ||
    symbol.references?.some(reference =>
      (reference.node?.start === identifier.start &&
        reference.node?.end === identifier.end) ||
      (reference.start === identifier.start &&
        reference.end === identifier.end)
    ) ||
    symbol.writes?.some(reference =>
      (reference.node?.start === identifier.start &&
        reference.node?.end === identifier.end) ||
      (reference.start === identifier.start &&
        reference.end === identifier.end)
    )
  );

const findBindingNode = (pattern, target, name) => {
  if (!pattern || typeof pattern !== 'object') return false;
  if (pattern === target) return true;
  if (pattern.type === 'Identifier' && pattern.name === name &&
      pattern.start === target?.start && pattern.end === target?.end) return true;
  if (pattern.type === 'RestElement') return findBindingNode(pattern.argument, target, name);
  if (pattern.type === 'AssignmentPattern') return findBindingNode(pattern.left, target, name);
  if (pattern.type === 'ArrayPattern') return pattern.elements?.some(item =>
    findBindingNode(item, target, name)
  ) ?? false;
  if (pattern.type === 'ObjectPattern') return pattern.properties?.some(property =>
    property.type === 'RestElement'
      ? findBindingNode(property.argument, target, name)
      : findBindingNode(property.value, target, name)
  ) ?? false;
  return false;
};

const getAssociationAtIdentifier = (result, identifier) => {
  for (const association of result.associations) {
    const target = association.target;
    const declarationNode = target?.id ?? target?.key;
    if (declarationNode?.name === identifier.text &&
        declarationNode.start === identifier.start &&
        declarationNode.end === identifier.end) {
      return { association, parameter: null, symbolName: identifier.text };
    }
    const functionNode = target?.type === 'VariableDeclarator' ? target.init : target;
    const functionType = association.doc.tags.find(item => item.name === 'type')?.type;
    for (const [paramIndex, param] of (functionNode?.params ?? []).entries()) {
      const findAtRange = pattern => {
        if (!pattern || typeof pattern !== 'object') return null;
        if (pattern.type === 'Identifier' &&
            pattern.name === identifier.text &&
            pattern.start === identifier.start &&
            pattern.end === identifier.end) return pattern;
        if (pattern.type === 'RestElement') return findAtRange(pattern.argument);
        if (pattern.type === 'AssignmentPattern') return findAtRange(pattern.left);
        if (pattern.type === 'ArrayPattern') {
          for (const item of pattern.elements ?? []) {
            const found = findAtRange(item);
            if (found) return found;
          }
        }
        if (pattern.type === 'ObjectPattern') {
          for (const property of pattern.properties ?? []) {
            const found = findAtRange(property.type === 'RestElement'
              ? property.argument : property.value);
            if (found) return found;
          }
        }
        return null;
      };
      const binding = findAtRange(param);
      if (!binding) continue;
      const tag = association.doc.tags.find(item =>
        ['param', 'arg', 'argument'].includes(item.name) &&
        (item.namePath === identifier.text ||
          item.namePath?.split('.').at(-1) === identifier.text)
      );
      if (tag) return { association, parameter: tag, symbolName: identifier.text };
      const typedParameter = functionType?.kind === 'function'
        ? functionType.parameters?.[paramIndex] : null;
      if (typedParameter) return {
        association,
        parameter: { type: typedParameter.type, description: '' },
        symbolName: identifier.text
      };
    }
  }
  return null;
};

const getSourceAssociationAtIdentifier = (source, identifier, parsed) => {
  const docs = parsed.docs ?? [];
  for (const doc of docs) {
    const rest = source.slice(doc.end);
    const gap = rest.match(/^\s*/)?.[0] ?? '';
    const declarationStart = doc.end + gap.length;
    const tail = source.slice(declarationStart);
    const functionMatch = /^(?:export\s+default\s+|export\s+)?(?:async\s+)?function\s*([\w$]+)\s*\(/.exec(tail);
    if (!functionMatch) continue;

    const name = functionMatch[1];
    const nameStart = declarationStart + functionMatch[0].indexOf(name);
    const nameEnd = nameStart + name.length;
    const openParen = declarationStart + functionMatch[0].lastIndexOf('(');
    let depth = 0;
    let closeParen = -1;
    for (let index = openParen; index < source.length; index++) {
      if (source[index] === '(') depth++;
      else if (source[index] === ')' && --depth === 0) {
        closeParen = index;
        break;
      }
    }
    if (closeParen < 0) continue;

    const params = source.slice(openParen + 1, closeParen);
    const paramRanges = [];
    let segmentStart = openParen + 1;
    let nested = 0;
    for (let index = segmentStart; index <= closeParen; index++) {
      const char = source[index];
      if (char === '(' || char === '[' || char === '{') nested++;
      else if (char === ')' || char === ']' || char === '}') nested--;
      if ((char === ',' && nested === 0) || index === closeParen) {
        const segment = source.slice(segmentStart, index);
        const match = /^(\s*(?:\.\.\.)?)([\w$]+)/.exec(segment);
        if (match) {
          const start = segmentStart + match[1].length;
          paramRanges.push({ name: match[2], start, end: start + match[2].length });
        }
        segmentStart = index + 1;
      }
    }

    const target = { type: 'FunctionDeclaration', params: [] };
    const association = { doc, target, name };
    if (identifier.start === nameStart && identifier.end === nameEnd &&
        identifier.text === name) {
      return { association, parameter: null, symbolName: name };
    }
    const parameter = paramRanges.find(item =>
      item.name === identifier.text &&
      item.start === identifier.start && item.end === identifier.end
    );
    if (parameter) {
      const tag = doc.tags.find(item =>
        ['param', 'arg', 'argument'].includes(item.name) &&
        (item.namePath === parameter.name ||
          item.namePath?.split('.').at(-1) === parameter.name)
      );
      if (tag) return { association, parameter: tag, symbolName: parameter.name };
    }
  }
  return null;
};

const getAssociation = (result, symbol) => {
  const declaration = symbol.declaration;
  if (!declaration) return null;

  for (const association of result.associations) {
    const target = association.target;
    const declarationNode = target?.id ?? target?.key;
    if (association.name === symbol.name && (
      declarationNode === declaration ||
      (declarationNode?.name === symbol.name &&
        declarationNode.start === declaration.start &&
        declarationNode.end === declaration.end)
    )) return { association, parameter: null };

    // Match parameter binding identifiers by AST identity or exact source range.
    // This also supports destructured and default-valued parameters.
    const functionNode = target?.type === 'VariableDeclarator' ? target.init : target;
    const functionType = association.doc.tags.find(item => item.name === 'type')?.type;
    for (const [paramIndex, param] of (functionNode?.params ?? []).entries()) {
      if (!findBindingNode(param, declaration, symbol.name)) continue;
      const tag = association.doc.tags.find(item =>
        ['param', 'arg', 'argument'].includes(item.name) &&
        (item.namePath === symbol.name ||
          item.namePath?.split('.').at(-1) === symbol.name)
      );
      if (tag) return { association, parameter: tag };
      const typedParameter = functionType?.kind === 'function'
        ? functionType.parameters?.[paramIndex] : null;
      if (typedParameter) return {
        association,
        parameter: { type: typedParameter.type, description: '' }
      };
    }
  }
  return null;
};

export const JSDocExtension = Object.freeze({
  name: 'JSDoc',

  activate(context) {
    let latest = null;
    let latestVersion = -1;

    const analyze = async (source = context.editor.value) => {
      source = String(source ?? '');
      const version = context.document.version;
      if (latest && latestVersion === version) return latest;
      const parsed = await context.editor.parse();
      const result = analyzeJSDoc(source, parsed?.ast ?? null);
      const semantic = await context.editor.analyze();
      if (context.document.version === version) {
        context.diagnostics.replaceAll(
          checkJSDocTypes(source, parsed?.ast ?? null, result.associations, semantic?.symbols ?? [])
        );
        latest = result;
        latestVersion = version;
      }
      return result;
    };

    context.on('change', () => {
      latest = null;
      latestVersion = -1;
      context.diagnostics.clear();
      void analyze(context.editor.value).catch(() => {});
    });
    void analyze().catch(() => {});

    const disposeHover = context.hover.add({
      id: 'jsdoc-documentation',
      priority: 100,
      provide: async hoverContext => {
        const identifier = hoverContext.identifier;
        if (!identifier && !hoverContext.isCallSignature) return null;
        const result = await analyze(hoverContext.source);
        if (hoverContext.isCallSignature) {
          const call = findCallAtOffset(hoverContext.ast, hoverContext.offset, hoverContext.source, { argumentsOnly: true });
          if (!call) return null;
          const functionName = call.identifier.name;
          const association = result.associations.find(item => item.name === functionName);
          if (!association) return null;
          const target = association.target;
          const functionNode = target?.type === 'VariableDeclarator' ? target.init : target;
          if (!['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression', 'MethodDefinition'].includes(functionNode?.type)) return null;
          const tags = association.doc.tags;
          const functionType = tags.find(tag => tag.name === 'type')?.type?.kind === 'function'
            ? tags.find(tag => tag.name === 'type').type : null;
          const paramTags = tags.filter(tag => ['param', 'arg', 'argument'].includes(tag.name) && tag.namePath);
          const findParamTag = name => paramTags.find(tag => tag.namePath === name || tag.namePath?.split('.').at(-1) === name);
          const parameters = (functionNode.params ?? []).map(param => {
            const name = param.type === 'RestElement'
              ? param.argument?.name
              : param.type === 'AssignmentPattern' ? param.left?.name : param.name;
            if (!name) return null;
            const tag = findParamTag(name);
            const typedParameter = functionType?.parameters?.[functionNode.params.indexOf(param)];
            const type = formatType(tag?.type ?? typedParameter?.type);
            const optional = tag?.optional || typedParameter?.optional || param.type === 'AssignmentPattern';
            return {
              name,
              tag,
              display: `${param.type === 'RestElement' ? '...' : ''}${name}${optional ? '?' : ''}${type ? `: ${type}` : ''}`
            };
          }).filter(Boolean);
          const activeParameter = parameters[call.activeParameter] ?? null;
          const lines = [
            `Argument ${Math.min(call.activeParameter + 1, Math.max(parameters.length, 1))} of ${parameters.length}`
          ];
          if (activeParameter?.tag?.description) lines.push(activeParameter.tag.description);
          return {
            key: `jsdoc-call:${association.doc.start}:${association.doc.end}:${call.node.start}:${call.activeParameter}`,
            content: lines.join('\n\n'),
            signature: {
              code: `${functionName}(${parameters.map(param => param.display).join(', ')})${functionType?.returns ? `: ${formatType(functionType.returns)}` : ''}`,
              language: 'javascript',
              wrap: true
            }
          };
        }
        if (!identifier) return null;
        const callAtIdentifier = findCallAtOffset(
          hoverContext.ast, identifier.start, hoverContext.source
        );
        if (callAtIdentifier &&
            callAtIdentifier.identifier.start === identifier.start &&
            callAtIdentifier.identifier.end === identifier.end) {
          const functionName = callAtIdentifier.identifier.name;
          const association = result.associations.find(item => item.name === functionName);
          const target = association?.target;
          const functionNode = target?.type === 'VariableDeclarator' ? target.init : target;
          if (association && [
            'FunctionDeclaration', 'FunctionExpression',
            'ArrowFunctionExpression', 'MethodDefinition'
          ].includes(functionNode?.type)) {
            const tags = association.doc.tags;
            const functionType = tags.find(tag => tag.name === 'type')?.type?.kind === 'function'
              ? tags.find(tag => tag.name === 'type').type : null;
            const paramTags = tags.filter(tag =>
              ['param', 'arg', 'argument'].includes(tag.name) && tag.namePath
            );
            const findParamTag = name => paramTags.find(tag =>
              tag.namePath === name || tag.namePath?.split('.').at(-1) === name
            );
            const parameters = (functionNode.params ?? []).map((param, index) => {
              const name = param.type === 'RestElement'
                ? param.argument?.name
                : param.type === 'AssignmentPattern' ? param.left?.name : param.name;
              if (!name) return null;
              const tag = findParamTag(name);
              const typedParameter = functionType?.parameters?.[index];
              const type = formatType(tag?.type ?? typedParameter?.type);
              const optional = tag?.optional || typedParameter?.optional || param.type === 'AssignmentPattern';
              return `${param.type === 'RestElement' ? '...' : ''}${name}${optional ? '?' : ''}${type ? `: ${type}` : ''}`;
            }).filter(Boolean);
            const returnTag = tags.find(tag => ['returns', 'return'].includes(tag.name));
            const returnType = formatType(returnTag?.type ?? functionType?.returns);
            const asyncPrefix = functionNode.async || tags.some(tag => tag.name === 'async')
              ? 'async ' : '';
            const description = association.doc.description ?? '';
            return {
              key: `jsdoc-call-identifier:${callAtIdentifier.node.start}:${association.doc.start}`,
              content: description,
              signature: {
                code: `${asyncPrefix}${functionName}(${parameters.join(', ')})${returnType ? `: ${returnType}` : ''}`,
                language: 'javascript',
                wrap: true
              }
            };
          }
        }
        const symbol = (hoverContext.symbols ?? []).find(item =>
          isMatchingIdentifier(item, identifier)
        ) ?? null;

        // Prefer semantic symbol binding, but keep JSDoc usable even when a
        // language analyzer omits or reshapes a symbol reference. Declaration
        // and parameter identifiers can be resolved directly from the parsed AST.
        const match = (symbol ? getAssociation(result, symbol) : null) ??
          getAssociationAtIdentifier(result, identifier) ??
          getSourceAssociationAtIdentifier(hoverContext.source, identifier, result);
        if (!match) return null;
        const { association, parameter } = match;
        const symbolName = symbol?.name ?? match.symbolName;
        const tags = association.doc.tags;
        const target = association.target;
        const functionNode = target?.type === 'VariableDeclarator' ? target.init : target;
        const isFunction = [
          'FunctionDeclaration', 'FunctionExpression',
          'ArrowFunctionExpression', 'MethodDefinition'
        ].includes(functionNode?.type);
        const paramTags = tags.filter(tag =>
          ['param', 'arg', 'argument'].includes(tag.name) && tag.namePath
        );
        const findParamTag = name => paramTags.find(tag =>
          tag.namePath === name || tag.namePath?.split('.').at(-1) === name
        );
        const kind = parameter ? 'parameter' : String(symbol?.kind || 'symbol');

        // Hovering a parameter should describe only that parameter, never the
        // complete function documentation block.
        if (parameter) {
          const type = formatType(parameter.type);
          return {
            key: `jsdoc:${association.doc.start}:${association.doc.end}:parameter:${identifier.start}`,
            content: parameter.description ?? '',
            signature: {
              code: `(parameter) ${symbolName}${type ? `: ${type}` : ''}`,
              language: 'javascript'
            }
          };
        }

        if (isFunction) {
          const functionName = functionNode?.id?.name ?? association.name ?? symbolName;
          const functionType = tags.find(tag => tag.name === 'type')?.type?.kind === 'function'
            ? tags.find(tag => tag.name === 'type').type : null;
          const params = (functionNode?.params ?? []).map((param, index) => {
            const name = param.type === 'RestElement'
              ? param.argument?.name
              : param.type === 'AssignmentPattern' ? param.left?.name : param.name;
            if (!name) return null;
            const tag = findParamTag(name);
            const typedParameter = functionType?.parameters?.[index];
            const type = formatType(tag?.type ?? typedParameter?.type);
            const optional = tag?.optional || typedParameter?.optional || param.type === 'AssignmentPattern';
            return `${param.type === 'RestElement' || typedParameter?.rest ? '...' : ''}${name}${optional ? '?' : ''}${type ? `: ${type}` : ''}`;
          }).filter(Boolean);
          if (!params.length) {
            for (const tag of paramTags) {
              const type = formatType(tag.type);
              params.push(`${tag.namePath}${tag.optional ? '?' : ''}${type ? `: ${type}` : ''}`);
            }
          }
          const returnTag = tags.find(tag => ['returns', 'return'].includes(tag.name));
          const returnType = formatType(returnTag?.type ?? functionType?.returns);
          const signature = `${functionNode?.async || tags.some(tag => tag.name === 'async') ? 'async ' : ''}function ${functionName}(${params.join(', ')})${returnType ? `: ${returnType}` : ''}`;
          const lines = [];
          if (association.doc.description) lines.push(association.doc.description);
          if (returnTag?.description) lines.push(`Returns: ${returnTag.description}`);
          const deprecated = tags.find(tag => tag.name === 'deprecated');
          if (deprecated) lines.push(`Deprecated${deprecated.description ? `: ${deprecated.description}` : ''}`);
          return {
            key: `jsdoc:${association.doc.start}:${association.doc.end}:function:${identifier.start}`,
            content: lines.join('\n\n'),
            signature: { code: signature, language: 'javascript', wrap: true }
          };
        }

        const typeTag = tags.find(tag => tag.name === 'type');
        const type = formatType(typeTag?.type);
        return {
          key: `jsdoc:${association.doc.start}:${association.doc.end}:${identifier.text}`,
          content: association.doc.description ?? '',
          signature: {
            code: `(${kind}) ${symbolName}${type ? `: ${type}` : ''}`,
            language: 'javascript'
          }
        };
      }
    });

    return Object.freeze({
      parse: parseJSDoc,
      analyze,
      get result() { return latest; },
      get version() { return latestVersion; },
      getType: expression => JSDocTypeParser.parse(expression),
      getFor: async node => (await analyze()).getFor(node),
      getTypedefs: async () => (await analyze()).typedefs,
      disposeHover
    });
  },

  deactivate(context, api) {
    api?.disposeHover?.();
  },

  getCompletionRules() {
    return [createJSDocCompletionRule()];
  }
});

export { parseJSDoc } from './parser.js';
export { analyzeJSDoc } from './analyzer.js';
export { JSDocTypeParser } from './type-parser.js';
export default JSDocExtension;
