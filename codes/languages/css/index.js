import { CSSLexer } from '../../lexers/css.js';
import { CSSParser } from '../../parsers/css.js';
import { collectFoldingRanges } from '../folding.js';


/**
 * Resolve the CSS rule ancestry at a source offset.
 *
 * The returned path is ordered from the outermost qualified rule to the
 * innermost one. At-rules are intentionally excluded from selector ancestry.
 */
export function getCSSNestingContext(ast, offset) {
  if (!ast || !Number.isFinite(offset)) return null;

  const path = [];
  const visit = node => {
    if (!node || node.type !== 'Rule'
      || !Number.isFinite(node.start) || !Number.isFinite(node.end)
      || offset < node.start || offset > node.end) return false;

    path.push(node);
    for (const child of node.children ?? []) {
      if (child.type === 'Rule' && visit(child)) break;
    }
    return true;
  };

  for (const child of ast.children ?? []) {
    if (child.type === 'Rule' && visit(child)) break;
  }

  if (!path.length) return null;

  const selectors = path.map(node => node.selector);
  const rule = path[path.length - 1];
  return Object.freeze({
    rule,
    path: Object.freeze([...path]),
    selectors: Object.freeze(selectors),
    selector: rule.selector,
    parentSelector: selectors.length > 1 ? selectors[selectors.length - 2] : null,
    rootSelector: selectors[0],
    depth: path.length
  });
}

const FOLDABLE_NODES = new Set(['Rule', 'AtRule', 'Comment']);

const CSS_PROPERTIES = Object.freeze([
  'accent-color','align-content','align-items','align-self','animation','animation-delay',
  'animation-direction','animation-duration','animation-fill-mode','animation-iteration-count',
  'animation-name','appearance','aspect-ratio','backdrop-filter','background','background-color',
  'background-image','background-position','background-repeat','background-size','border',
  'border-bottom','border-color','border-radius','border-style','border-width','bottom','box-shadow',
  'box-sizing','color','column-gap','content','cursor','display','filter','flex','flex-basis',
  'flex-direction','flex-flow','flex-grow','flex-shrink','flex-wrap','float','font','font-family',
  'font-size','font-style','font-weight','gap','grid','grid-area','grid-template-columns',
  'grid-template-rows','height','justify-content','left','letter-spacing','line-height','margin',
  'max-height','max-width','min-height','min-width','opacity','order','outline','overflow',
  'overflow-x','overflow-y','padding','position','right','text-align','text-decoration',
  'text-overflow','text-transform','top','transform','transition','user-select','vertical-align',
  'visibility','white-space','width','z-index'
]);

const CSS_VALUES = Object.freeze([
  'absolute','auto','block','border-box','center','cover','currentColor','flex','grid','hidden',
  'inherit','initial','inline','inline-block','!important','none','normal','relative','repeat',
  'revert','static','transparent','unset','visible'
]);

const propertyRule = Object.freeze({
  id: 'css-property',
  priority: -10,
  showWithoutPrefix: true,
  match: ({ before }) => /(?:^|[;{]\s*)[-\w]*$/.test(before),
  items: ({ before }) => {
    const prefix = before.match(/(?:^|[;{]\s*)([-\w]*)$/)?.[1] ?? '';
    return CSS_PROPERTIES.filter(value => value.startsWith(prefix)).map(label => ({
      label, insertText: label, kind: 'property', detail: 'CSS property'
    }));
  }
});

export const CSSLanguage = Object.freeze({
  id: 'css',
  aliases: Object.freeze(['css3']),
  lexer: CSSLexer,
  parser: CSSParser,
  styles: Object.freeze({
    comment: 'var(--one-comment)',
    'at-keyword': 'var(--one-keyword)',
    'at-rule-value': 'var(--one-fg)',
    selector: 'var(--one-class)',
    'selector-punctuation': 'var(--one-punc)',
    property: 'var(--one-property)',
    value: 'var(--one-string)',
    'selector-function': 'var(--one-function)',
    function: 'var(--one-function)',
    string: 'var(--one-string)',
    hash: 'var(--one-number)',
    number: 'var(--one-number)',
    dimension: 'var(--one-number)',
    important: 'var(--one-keyword)',
    punctuation: 'var(--one-punc)',
    operator: 'var(--one-operator)',
    whitespace: 'var(--one-fg)'
  }),
  editor: Object.freeze({
    folding: Object.freeze({
      enabled: true,
      getRanges: ({ ast, source }) => collectFoldingRanges(ast, source, FOLDABLE_NODES)
    }),
    indent: Object.freeze({
      increase: /^\s*(?:[^{}]+)?\{\s*$/,
      decrease: /^\s*\}\s*;?/
    }),
    pairs: Object.freeze({
      enabled: true,
      rules: Object.freeze([
        ...['(', '[', '{'].map(open => Object.freeze({
          type: 'string',
          open,
          close: ({ '(': ')', '[': ']', '{': '}' })[open],
          notIn: Object.freeze(['string', 'comment'])
        })),
        ...['"', "'"].map(open => Object.freeze({
          type: 'string',
          open,
          close: open,
          skipIfNext: true,
          notIn: Object.freeze(['string', 'comment'])
        }))
      ])
    }),
    comments: Object.freeze({
      enabled: true,
      rules: Object.freeze([Object.freeze({
        type: 'function',
        match: () => ({
          block: Object.freeze(['/*', '*/']),
          blockPadding: ' ',
          emptyBlockContent: ''
        })
      })])
    }),
    completion: Object.freeze({}),
    formatting: Object.freeze({})
  }),
  completion: Object.freeze({ rules: Object.freeze([propertyRule]) })
});

export default CSSLanguage;
