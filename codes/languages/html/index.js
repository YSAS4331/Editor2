import { HTMLLexer } from '../../lexers/html.js';
import { HTMLParser } from '../../parsers/html.js';
import { parseEmmet } from '../../emmet/parser.js';

const HTML_TAGS = Object.freeze([
  'a','abbr','address','area','article','aside','audio','b','base','bdi','bdo',
  'blockquote','body','br','button','canvas','caption','cite','code','col',
  'colgroup','data','datalist','dd','del','details','dfn','dialog','div','dl',
  'dt','em','embed','fieldset','figcaption','figure','footer','form','h1','h2',
  'h3','h4','h5','h6','head','header','hgroup','hr','html','i','iframe','img',
  'input','ins','kbd','label','legend','li','link','main','map','mark','menu',
  'meta','meter','nav','noscript','object','ol','optgroup','option','output',
  'p','picture','pre','progress','q','rp','rt','ruby','s','samp','script',
  'search','section','select','slot','small','source','span','strong','style',
  'sub','summary','sup','table','tbody','td','template','textarea','tfoot',
  'th','thead','time','title','tr','track','u','ul','var','video','wbr'
]);

const HTML_VOID_TAGS = Object.freeze([
  'area','base','br','col','embed','hr','img','input','link','meta',
  'param','source','track','wbr'
]);

const GLOBAL_ATTRIBUTES = Object.freeze([
  'accesskey','autocapitalize','autofocus','class','contenteditable','dir',
  'draggable','enterkeyhint','hidden','id','inert','inputmode','is','itemid',
  'itemprop','itemref','itemscope','itemtype','lang','nonce','popover',
  'role','slot','spellcheck','style','tabindex','title','translate'
]);

const TAG_ATTRIBUTES = Object.freeze({
  a: ['download','href','hreflang','ping','referrerpolicy','rel','target','type'],
  img: ['alt','crossorigin','decoding','fetchpriority','height','ismap','loading','sizes','src','srcset','usemap','width'],
  script: ['async','crossorigin','defer','integrity','nomodule','referrerpolicy','src','type'],
  link: ['as','crossorigin','href','hreflang','imagesizes','imagesrcset','integrity','media','referrerpolicy','rel','sizes','type'],
  input: ['accept','alt','autocomplete','checked','dirname','disabled','form','formaction','formenctype','formmethod','formnovalidate','formtarget','height','list','max','maxlength','min','minlength','multiple','name','pattern','placeholder','readonly','required','size','src','step','type','value','width'],
  button: ['disabled','form','formaction','formenctype','formmethod','formnovalidate','formtarget','name','type','value'],
  form: ['accept-charset','action','autocomplete','enctype','method','name','novalidate','rel','target'],
  label: ['for','form'],
  textarea: ['autocomplete','cols','dirname','disabled','form','maxlength','minlength','name','placeholder','readonly','required','rows','wrap'],
  select: ['autocomplete','disabled','form','multiple','name','required','size'],
  option: ['disabled','label','selected','value'],
  meta: ['charset','content','http-equiv','name'],
  iframe: ['allow','allowfullscreen','height','loading','name','referrerpolicy','sandbox','src','srcdoc','width'],
  video: ['autoplay','controls','crossorigin','height','loop','muted','playsinline','poster','preload','src','width'],
  audio: ['autoplay','controls','crossorigin','loop','muted','preload','src'],
  source: ['media','sizes','src','srcset','type'],
  td: ['colspan','headers','rowspan'],
  th: ['colspan','headers','rowspan','scope','abbr']
});

function getOpenElements(node, position, closingStart, result = []) {
  if (!node || typeof node !== 'object') return result;
  if (node.type === 'Element' && node.start < position &&
      !node.selfClosing && !node.void &&
      (node.endTagStart == null || node.endTagStart >= position || node.endTagStart >= closingStart)) {
    result.push(node);
  }
  for (const child of node.children ?? []) getOpenElements(child, position, closingStart, result);
  return result;
}

function completionItem(label, kind, detail = '') {
  return { label, insertText: label, kind, detail };
}

const emmetRule = Object.freeze({
  id: 'html-emmet',
  priority: -40,
  showWithoutPrefix: true,
  match: ({ source, position, tokens, language }) => {
    if (!language?.emmet?.apply) return false;
    const lineStart = source.lastIndexOf('\n', position - 1) + 1;
    const line = source.slice(lineStart, position);
    const match = line.match(/^([\t ]*)(\S+)$/);
    if (!match) return false;

    const abbreviationStart = lineStart + match[1].length;
    const token = tokens.find(item =>
      item.type === 'text' &&
      item.start <= abbreviationStart &&
      abbreviationStart < item.end
    );
    if (!token) return false;

    if (typeof language.emmet.options?.snippets?.[match[2]]?.text === 'string') {
      return true;
    }
    try {
      parseEmmet(match[2], language.emmet.options);
      return true;
    } catch {
      return false;
    }
  },
  items: ({ source, position }) => {
    const lineStart = source.lastIndexOf('\n', position - 1) + 1;
    const line = source.slice(lineStart, position);
    const match = line.match(/^([\t ]*)(\S+)$/);
    if (!match) return [];

    const replaceFrom = lineStart + match[1].length;
    return [{
      label: match[2],
      insertText: match[2],
      kind: 'Emmet',
      detail: 'Expand Emmet abbreviation',
      replaceFrom,
      replaceTo: position
    }];
  }
});

const tagRule = Object.freeze({
  id: 'html-tag-name',
  priority: -20,
  showWithoutPrefix: true,
  match: ({ before }) => /<\s*[A-Za-z]?[\w:-]*$/.test(before),
  items: () => HTML_TAGS.map(tag => {
    const voidElement = HTML_VOID_TAGS.includes(tag);
    const insertText = voidElement ? tag + '>' : tag + '></' + tag + '>';
    return {
      ...completionItem(tag, 'class', 'HTML element'),
      insertText,
      ...(!voidElement ? { cursorOffset: tag.length + 1 } : {})
    };
  })
});

const closingTagRule = Object.freeze({
  id: 'html-closing-tag',
  priority: -30,
  showWithoutPrefix: true,
  match: ({ before }) => /<\/\s*[A-Za-z]?[\w:-]*$/.test(before),
  items: ({ ast, position, before }) => {
    const closingStart = before.lastIndexOf('</');
    const open = getOpenElements(ast, position, closingStart)
      .sort((a, b) => b.start - a.start);
    const seen = new Set();
    return open.filter(node => {
      const name = node.tagName.toLowerCase();
      if (seen.has(name)) return false;
      seen.add(name);
      return true;
    }).map(node => completionItem(node.tagName, 'class', 'Open element'));
  }
});

const attributeRule = Object.freeze({
  id: 'html-attribute-name',
  priority: -10,
  showWithoutPrefix: true,
  match: ({ before }) =>
    /<([A-Za-z][\w:-]*)\s+[^<>]*$/.test(before) &&
    !/=\s*[^\s]*$/.test(before),
  items: ({ before }) => {
    const tag = before.match(/<([A-Za-z][\w:-]*)\b/)?.[1]?.toLowerCase();
    if (!tag) return [];
    const used = new Set(
      [...before.matchAll(/(?:^|\s)([A-Za-z_:][\w:.-]*)(?=\s*(?:=|$))/g)]
        .map(match => match[1].toLowerCase())
    );
    const names = [...new Set([
      ...GLOBAL_ATTRIBUTES,
      ...(TAG_ATTRIBUTES[tag] ?? [])
    ])].filter(name => !used.has(name));
    return names.map(name => completionItem(name, 'property', 'HTML attribute'));
  }
});

export const HTMLLanguage = Object.freeze({
  id: 'html',
  extends: 'markup',
  embeddedLanguages: Object.freeze({
    script: Object.freeze({
      default: 'javascript',
      types: Object.freeze({
        'application/json': 'json',
        'application/ld+json': 'json',
        'importmap': 'json'
      })
    }),
    style: Object.freeze({ default: 'css' })
  }),
  aliases: Object.freeze(['htm', 'xhtml']),
  lexer: HTMLLexer,
  parser: HTMLParser,
  emmet: Object.freeze({
    apply: true,
    options: Object.freeze({
      tags: Object.freeze({
        void: HTML_VOID_TAGS,
        known: HTML_TAGS
      }),
      requireOperator: false,
      aliases: Object.freeze([
        // { name: 'bq', type: 'tag', value: 'blockquote' },
        // { name: 'btn', type: 'class', value: 'button' },
        // { name: 'app', type: 'id', value: 'app' }
      ]),
      snippets: (() => {
        const documentSnippet = Object.freeze({
          text: '<!DOCTYPE html>\n<html lang="en">\n  <head>\n    <meta charset="UTF-8">\n    <meta name="viewport" content="width=device-width, initial-scale=1.0">\n    <title>${1:}</title>\n  </head>\n  <body>\n    ${2:}\n  </body>\n</html>$0',
          cursorOffset: '<!DOCTYPE html>\n<html lang="en">\n  <head>\n    <meta charset="UTF-8">\n    <meta name="viewport" content="width=device-width, initial-scale=1.0">\n    <title></title>\n  </head>\n  <body>\n    '.length
        });
        return Object.freeze({
          doc: documentSnippet,
          '!': documentSnippet,
          document: documentSnippet
        });
      })(),
      classAttrName: 'class',
      selfClosingSlash: false
    })
  }),
  styles: Object.freeze({
    tag: 'var(--one-class)', 'tag-bracket': 'var(--one-punc)',
    attribute: 'var(--one-property)', 'attribute-equals': 'var(--one-punc)',
    string: 'var(--one-string)', 'unquoted-attribute': 'var(--one-string)',
    comment: 'var(--one-comment)', doctype: 'var(--one-keyword)',
    declaration: 'var(--one-keyword)', entity: 'var(--one-number)',
    text: 'var(--one-fg)', invalid: 'var(--one-error)'
  }),
  editor: Object.freeze({
    indent: Object.freeze({
      increase: /^\s*<(?!\/|!|\?)[\w:-]+\b[^>]*>\s*$/,
      decrease: /^\s*<\/[\w:-]+\s*>/
    }),
    pairs: Object.freeze({
      enabled: true,
      rules: Object.freeze([
        ...['{', '[', '('].map(open => ({
          type: 'function',
          close: ({ '{': '}', '[': ']', '(': ')' })[open],
          match: context => {
            const close = ({ '{': '}', '[': ']', '(': ')' })[open];
            if (context.event.key === 'Backspace') {
              return context.source.slice(context.start - 1, context.start) === open &&
                context.source[context.start] === close ? { open, close } : null;
            }
            if (context.event.key !== open || context.token?.language) return null;
            const lineStart = context.source.lastIndexOf('\n', context.start - 1) + 1;
            const before = context.source.slice(lineStart, context.start).trim();
            if (open === '(' && !before) return { open, close, cursorOffset: 1 };
            const abbreviation = before.replace(/[>+^]+$/, '');
            if (!abbreviation) return null;
            try {
              parseEmmet(abbreviation, HTMLLanguage.emmet.options);
              return { open, close, cursorOffset: 1 };
            } catch { return null; }
          }
        })),
        {
          type: 'function',
          close: '"',
          match: context => {
            const { source, start, event, ast, token } = context;
            if (event.key === 'Backspace') {
              return source[start - 1] === '"' && source[start] === '"'
                ? { open: '"', close: '"' } : null;
            }
            if (event.key !== '"' || token?.type === 'string' || token?.language || !ast) return null;
            const visit = node => {
              if (!node || typeof node !== 'object') return false;
              if (node.type === 'Element' && node.start < start) {
                const opening = source.slice(node.start, start);
                const prefix = '<' + node.tagName;
                const rest = opening.slice(prefix.length);
                if (opening.toLowerCase().startsWith(prefix.toLowerCase()) &&
                    /^\s/.test(rest) && !/[<>]/.test(rest) &&
                    /[\w:-]\s*=\s*$/.test(rest)) return true;
              }
              return (node.children ?? []).some(visit);
            };
            return visit(ast) ? { open: '"', close: '"', cursorOffset: 1 } : null;
          }
        },
        {
          type: 'function',
          match: ({ before, event, token }) => {
            if (event.key !== '>' || token?.type === 'string') return null;
            const match = before.match(/<([A-Za-z][\w:-]*)(?:\s[^<>]*)?$/);
            if (!match || /\/$/.test(before)) return null;
            const tagName = match[1];
            if (HTML_VOID_TAGS.includes(tagName.toLowerCase())) return null;
            return { open: '>', close: '</' + tagName + '>', cursorOffset: 1 };
          }
        }
      ])
    }),
    comments: Object.freeze({ line: null, block: Object.freeze(['<!--', '-->']) }),
    completion: Object.freeze({}), formatting: Object.freeze({})
  }),
  completion: Object.freeze({
    rules: Object.freeze([emmetRule, closingTagRule, tagRule, attributeRule])
  })
});

export default HTMLLanguage;
