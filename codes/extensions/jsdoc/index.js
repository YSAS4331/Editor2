import { analyzeJSDoc } from './analyzer.js';
import { createJSDocCompletionRule } from './completion.js';
import { parseJSDoc } from './parser.js';
import { JSDocTypeParser } from './type-parser.js';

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

    return Object.freeze({
      parse: parseJSDoc,
      analyze,
      get result() { return latest; },
      get version() { return latestVersion; },
      getType: expression => JSDocTypeParser.parse(expression),
      getFor: async node => (await analyze()).getFor(node),
      getTypedefs: async () => (await analyze()).typedefs
    });
  },

  getCompletionRules() {
    return [createJSDocCompletionRule()];
  }
});

export { parseJSDoc } from './parser.js';
export { analyzeJSDoc } from './analyzer.js';
export { JSDocTypeParser } from './type-parser.js';
export default JSDocExtension;
