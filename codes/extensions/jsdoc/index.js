import { analyzeJSDoc } from './analyzer.js';
import { createJSDocCompletionRule } from './completion.js';
import { parseJSDoc } from './parser.js';
import { JSDocTypeParser } from './type-parser.js';

const formatType = node => {
  if (!node) return 'any';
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
      `${item.name}${item.optional ? '?' : ''}: ${formatType(item.type)}`
    ).join(', ')}}`;
    default: return 'any';
  }
};

export const JSDocExtension = Object.freeze({
  name: 'JSDoc',

  activate(context) {
    let latest = null;
    let latestVersion = -1;

    const analyze = async (source = context.editor.value) => {
      source = String(source ?? '');
      const version = context.document.version;
      const parsed = await context.editor.parse();
      const result = analyzeJSDoc(source, parsed?.ast ?? null);
      latest = result;
      latestVersion = version;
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
        const result = await analyze(source);
        const symbol = (hoverContext.symbols ?? []).find(item =>
          item.name === identifier.text && (
            (item.declaration?.start === identifier.start &&
              item.declaration?.end === identifier.end) ||
            item.references?.some(reference =>
              (reference.node?.start === identifier.start &&
                reference.node?.end === identifier.end) ||
              (reference.start === identifier.start &&
                reference.end === identifier.end)
            )
          )
        );
        if (!symbol?.declaration) return null;
        const association = result.associations.find(item =>
          item.target?.start === symbol.declaration.start &&
          item.target?.end === symbol.declaration.end
        );
        if (!association) return null;
        const lines = [];
        if (association.doc.description) lines.push(association.doc.description);
        for (const tag of association.doc.tags) {
          const type = tag.type ? ` {${formatType(tag.type)}}` : '';
          const name = tag.namePath ? ` ${tag.namePath}` : '';
          const description = tag.description ? ` — ${tag.description}` : '';
          lines.push(`**@${tag.name}**${type}${name}${description}`);
        }
        return {
          key: `jsdoc:${association.doc.start}:${association.doc.end}`,
          content: lines.join('\\n\\n') || 'JSDoc documentation',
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
