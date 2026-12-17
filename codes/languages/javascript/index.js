import { JavaScriptLexer } from '../../lexers/javascript.js';
import { JavaScriptParser } from '../../parsers/javascript.js';
import { JavaScriptCompletionProvider } from './completion.js';
import { provideJavaScriptHover } from './hover.js';
import { collectFoldingRanges } from '../folding.js';

const FOLDABLE_NODES = new Set([
  'BlockStatement', 'StaticBlock', 'ClassBody', 'IfStatement',
  'ObjectExpression', 'ObjectPattern', 'ArrayExpression', 'ArrayPattern',
  'TemplateLiteral', 'ImportAttributes'
]);

export const JavaScriptLanguage = Object.freeze({
  id: 'javascript',
  aliases: Object.freeze(['js', 'mjs', 'cjs']),
  lexer: JavaScriptLexer,
  parser: JavaScriptParser,
  hover: Object.freeze({ provide: provideJavaScriptHover }),
  extensions: Object.freeze({
    TabStops: Object.freeze({ enabled: true }),
    UserSnippets: Object.freeze({ enabled: true }),
    BracketPairColorizer: Object.freeze({ enabled: true }),
    JSDoc: Object.freeze({ enabled: true })
  }),
  styles: Object.freeze({
    keyword: 'var(--one-keyword)', contextualKeyword: 'var(--one-keyword)',
    function: 'var(--one-function)', className: 'var(--one-class)',
    property: 'var(--one-property)', constant: 'var(--one-constant)',
    number: 'var(--one-number)', string: 'var(--one-string)',
    template: 'var(--one-string)', regex: 'var(--one-string)',
    comment: 'var(--one-comment)', punctuation: 'var(--one-punc)',
    operator: 'var(--one-punc)', boolean: 'var(--one-keyword)',
    null: 'var(--one-keyword)', invalid: 'var(--one-error)'
  }),
  editor: Object.freeze({
    folding: Object.freeze({
      enabled: true,
      getRanges: ({ ast, source }) => {
        const branchBlocks = new Set();
        const chainedIfStatements = new Set();
        const visited = new Set();
        const visit = value => {
          if (!value || typeof value !== 'object' || visited.has(value)) return;
          visited.add(value);
          if (Array.isArray(value)) {
            for (const item of value) visit(item);
            return;
          }
          if (value.type === 'IfStatement') {
            for (const branch of [value.consequent, value.alternate]) {
              if (branch?.type === 'BlockStatement') {
                branchBlocks.add(`${branch.start}:${branch.end}`);
              }
            }
            // "else if" is represented as an IfStatement nested in the
            // previous statement's alternate. It belongs to the same
            // conditional chain, so only the chain's first IfStatement
            // should create a fold range. A normal nested if in a branch
            // remains an independent foldable range.
            if (value.alternate?.type === 'IfStatement') {
              chainedIfStatements.add(
                `${value.alternate.start}:${value.alternate.end}`
              );
            }
          }
          for (const [key, child] of Object.entries(value)) {
            if (key === 'parent' || key === 'scope' || key === 'analysis') continue;
            if (child && typeof child === 'object') visit(child);
          }
        };
        visit(ast);
        return collectFoldingRanges(ast, source, FOLDABLE_NODES)
          .filter(range =>
            !branchBlocks.has(`${range.start}:${range.end}`) &&
            !(range.kind === 'IfStatement' &&
              chainedIfStatements.has(`${range.start}:${range.end}`))
          );
      }
    }),
    indent: Object.freeze({
      enabled: true,
      tabSize: 2,
      insertSpaces: true,
      rules: Object.freeze(
        ['{', '[', '('].map(open => Object.freeze({
          type: 'string',
          open,
          close: ({ '{': '}', '[': ']', '(': ')' })[open],
          indent: 1
        }))
      )
    }),
    pairs: Object.freeze({
      enabled: true,
      rules: Object.freeze([
        Object.freeze({
          type: 'function',
          keys: Object.freeze(['{']),
          match: context => context.event?.key === '{' &&
            context.before.endsWith('$') && context.token?.type === 'template'
              ? { open: '{', close: '}', cursorOffset: 1 }
              : null
        }),
        ...['(', '[', '{'].map(open => Object.freeze({
          type: 'string',
          open,
          close: ({ '(': ')', '[': ']', '{': '}' })[open],
          notIn: Object.freeze(['string', 'template', 'comment', 'regex'])
        })),
        ...['"', "'", '`'].map(open => Object.freeze({
          type: 'string',
          open,
          close: open,
          skipIfNext: true,
          notIn: Object.freeze(['string', 'template', 'comment', 'regex'])
        }))
      ])
    }),
    completion: Object.freeze({}),
    comments: Object.freeze({
      enabled: true,
      rules: Object.freeze([Object.freeze({
        type: 'function',
        match: () => ({
          line: '//',
          linePadding: ' ',
          block: Object.freeze(['/*', '*/']),
          emptyBlockContent: ' '
        })
      })])
    }),
    formatting: Object.freeze({})
  }),
  completion: Object.freeze({
    provider: JavaScriptCompletionProvider,
    memberAccess: Object.freeze(['.', '?.']),
    priorities: Object.freeze({
      member: 120,
      local: 110,
      outerScope: 95,
      scopeDistancePenalty: 3,
      keyword: 70,
      contextualKeyword: 65,
      literal: 55,
      snippet: 45,
      global: 20
    }),
    sort: (a, b) => (b.priority - a.priority) || a.label.localeCompare(b.label),
    getContext: JavaScriptLexer.getCompletionContext,
    rules: JavaScriptLexer.completionRules,
    keywords: JavaScriptLexer.keywords,
    contextualKeywords: JavaScriptLexer.contextualKeywords,
    literals: JavaScriptLexer.literals,
    globals: JavaScriptLexer.globals
  })
});

export default JavaScriptLanguage;
