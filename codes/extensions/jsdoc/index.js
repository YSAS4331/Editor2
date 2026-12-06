import { analyzeJSDoc } from './analyzer.js';
import { createJSDocCompletionRule } from './completion.js';
import { parseJSDoc } from './parser.js';
import { JSDocTypeParser } from './type-parser.js';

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
    for (const param of target?.params ?? []) {
      if (!findBindingNode(param, declaration, symbol.name)) continue;
      const tag = association.doc.tags.find(item =>
        ['param', 'arg', 'argument'].includes(item.name) &&
        (item.namePath === symbol.name ||
          item.namePath?.split('.').at(-1) === symbol.name)
      );
      if (tag) return { association, parameter: tag };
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
      if (context.document.version === version) {
        latest = result;
        latestVersion = version;
      }
      return result;
    };

    context.on('change', () => {
      latest = null;
      latestVersion = -1;
    });

    const disposeHover = context.hover.add({
      id: 'jsdoc-documentation',
      priority: 100,
      provide: async hoverContext => {
        const identifier = hoverContext.identifier;
        if (!identifier) return null;
        const result = await analyze(hoverContext.source);
        const symbol = (hoverContext.symbols ?? []).find(item =>
          isMatchingIdentifier(item, identifier)
        );
        if (!symbol) return null;

        const match = getAssociation(result, symbol);
        if (!match) return null;
        const { association, parameter } = match;
        const tags = association.doc.tags;
        const isFunction = ['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression', 'MethodDefinition'].includes(association.target?.type);
        const typeTag = parameter ?? tags.find(tag =>
          tag.name === 'type' ||
          (['returns', 'return'].includes(tag.name) && isFunction)
        );
        const type = formatType(typeTag?.type);
        const kind = parameter ? 'parameter' : String(symbol.kind || 'symbol');
        const documentedParams = tags
          .filter(tag => ['param', 'arg', 'argument'].includes(tag.name) && tag.namePath)
          .map(tag => `${tag.namePath}: ${formatType(tag.type) ?? 'unknown'}`);
        const summary = parameter
          ? `(${kind}) ${symbol.name}${type ? `: ${type}` : ''}`
          : isFunction
            ? `(function) ${symbol.name}(${documentedParams.join(', ')})${type ? `: ${type}` : ''}`
            : `(${kind}) ${symbol.name}${type ? `: ${type}` : ''}`;

        const lines = [`**${summary}**`];
        if (association.doc.description) lines.push(association.doc.description);
        for (const tag of tags) {
          const tagType = formatType(tag.type);
          const formattedType = tagType ? ` {${tagType}}` : '';
          const name = tag.namePath ? ` ${tag.namePath}` : '';
          const description = tag.description ? ` — ${tag.description}` : '';
          lines.push(`**@${tag.name}**${formattedType}${name}${description}`);
        }
        return {
          key: `jsdoc:${association.doc.start}:${association.doc.end}:${identifier.text}`,
          content: lines.join('\\n\\n'),
          signature: null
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
