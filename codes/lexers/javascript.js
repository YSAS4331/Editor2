import { Lexer } from './lexer.js';

const KEYWORDS = new Set([
  'break','case','catch','class','const','continue','debugger','default',
  'delete','do','else','export','extends','finally','for','function','if',
  'import','in','instanceof','let','new','return','super','switch','this','throw',
  'try','typeof','var','void','while','with','enum'
]);
const CONTEXTUAL_KEYWORDS = new Set([
  'as','async','await','from','get','of','set','static','using','yield'
]);
const LITERALS = new Set(['true','false','null']);
const OPERATORS = [
  '>>>=','**=','&&=','||=','??=','===','!==','>>>','<<=','>>=','...',
  '=>','==','!=','<=','>=','++','--','&&','||','??','?.','+=','-=',
  '*=','/=','%=','**','<<','>>','&=','|=','^=','+','-','*','/','%',
  '&','|','^','!','~','=','<','>','?'
].sort((a, b) => b.length - a.length);
const PUNCTUATION = new Set(['(',')','{','}','[',']',';',',','. ','.',':']);
const REGEX_PREFIX_KEYWORDS = new Set([
  'return','throw','case','delete','void','typeof','instanceof','in',
  'of','yield','await','else','do'
]);
const identifierStart = /^[$_\p{ID_Start}]$/u;
const identifierPart = /^[$_\u200C\u200D\p{ID_Continue}]$/u;
const pointAt = (source, index) => source.codePointAt(index);
const pointLength = point => point > 0xFFFF ? 2 : 1;
const identifierStartAt = (source, index) => {
  const point = pointAt(source, index);
  return point !== undefined && identifierStart.test(String.fromCodePoint(point));
};
const identifierPartAt = (source, index) => {
  const point = pointAt(source, index);
  return point !== undefined && identifierPart.test(String.fromCodePoint(point));
};
const unicodeEscapeAt = (source, index) => {
  if (source[index] !== '\\' || source[index + 1] !== 'u') return null;
  if (source[index + 2] === '{') {
    const end = source.indexOf('}', index + 3);
    if (end < 0) return null;
    const raw = source.slice(index + 3, end);
    if (!/^[0-9a-f]{1,6}$/i.test(raw)) return null;
    const point = Number.parseInt(raw, 16);
    return point <= 0x10FFFF ? { point, end: end + 1 } : null;
  }
  const raw = source.slice(index + 2, index + 6);
  return /^[0-9a-f]{4}$/i.test(raw)
    ? { point: Number.parseInt(raw, 16), end: index + 6 }
    : null;
};
const isDigit = c => c >= '0' && c <= '9';
const isHex = c => !!c && /[0-9a-f]/i.test(c);
const isBinary = c => c === '0' || c === '1';
const isOctal = c => c >= '0' && c <= '7';
const isWordPart = c => !!c && /[$\w]/u.test(c);
const CONTROL_HEADERS = new Set(['if', 'for', 'while', 'switch', 'catch', 'with']);
function getJavaScriptCompletionContext(significant) {
  const stack = [];
  for (let i = 0; i < significant.length; i++) {
    const token = significant[i];
    if (token.value === '{') {
      let boundary = i - 1;
      while (boundary >= 0 && !['{', '}', ';'].includes(significant[boundary].value)) boundary--;
      const header = significant.slice(boundary + 1, i);
      const values = header.map(item => item.value);
      let kind = 'block';
      if (values.includes('class')) {
        kind = 'class';
      } else if (values.includes('=>') || values.includes('function')) {
        kind = 'function';
      } else {
        const closeParen = values.lastIndexOf(')');
        const openParen = values.lastIndexOf('(');
        const methodName = openParen > 0 ? values[openParen - 1] : null;
        if (closeParen >= 0 && openParen >= 0 && closeParen > openParen &&
            methodName && !CONTROL_HEADERS.has(methodName)) {
          kind = methodName === 'constructor' ? 'constructor' : 'function';
        }
      }
      stack.push(kind);
    } else if (token.value === '}' && token.type !== 'template-expression-end') {
      stack.pop();
    }
  }
  const nearestFunction = [...stack].reverse().find(kind =>
    kind === 'function' || kind === 'constructor'
  );
  return Object.freeze({
    insideClass: stack.includes('class'),
    insideFunction: !!nearestFunction,
    insideConstructor: nearestFunction === 'constructor'
  });
}

function regexMayStart(previous, previousBefore) {
  if (!previous) return true;
  // A keyword after a member-access operator is a property name, not a
  // regex-prefix keyword (for example: obj.delete / 2 or obj?.in / 2).
  if (previousBefore?.value === '.' || previousBefore?.value === '?.') return false;
  if (['identifier','property','function','className','constant','number','string','template','regex','boolean','null'].includes(previous.type)) return false;
  if (['this','super'].includes(previous.value)) return false;
  if (REGEX_PREFIX_KEYWORDS.has(previous.value)) return true;
  return ![')',']','}','++','--'].includes(previous.value);
}


function classifyJavaScriptTokens(tokens, prefixTokens = []) {
  const significant = [
    ...prefixTokens
      .filter(token => token.type !== 'plain' && token.type !== 'comment')
      .map(token => ({ token, index: -1 })),
    ...tokens.map((token, index) => ({ token, index }))
  ].filter(({ token }) => token.type !== 'plain' && token.type !== 'comment');
  const control = new Set(['if','for','while','switch','catch','with']);
  for (let n = 0; n < significant.length; n++) {
    const { token, index } = significant[n];
    const before = significant[n - 1]?.token;
    const after = significant[n + 1]?.token;
    if (index < 0 || token.type !== 'identifier') continue;
    let type = null;
    if (before?.value === 'function') type = 'function';
    else if (before?.value === 'class' || before?.value === 'extends') type = 'className';
    else if (before?.value === '.' || before?.value === '?.') type = 'property';
    else if (after?.value === ':' && before?.value !== '?') type = 'property';
    else if (after?.value === '(' && !control.has(token.value) && !CONTEXTUAL_KEYWORDS.has(token.value)) type = 'function';
    else if (/^[A-Z][A-Z0-9_]*$/.test(token.value)) type = 'constant';
    if (type) tokens[index] = Object.freeze({ ...token, type });
  }
  return tokens;
}
function splitSourceLines(source) {
  const lines = source.match(/[^\r\n\u2028\u2029]*(?:\r\n|\r|\n|\u2028|\u2029)|[^\r\n\u2028\u2029]+$/g) ?? [];
  if (!lines.length) return [''];
  if (/[\r\n\u2028\u2029]$/.test(source)) lines.push('');
  return lines;
}
function tokenContextSignature(tokens) {
  const valueLike = new Set([
    'identifier','property','function','className','constant',
    'number','string','template','regex','boolean','null'
  ]);
  return tokens.filter(token => token.type !== 'plain' && token.type !== 'comment')
    .slice(-2).map(token => [
      valueLike.has(token.type) ? 'value' : token.type,
      token.value
    ]);
}

function hasUnterminatedTemplate(tokens) {
  const stack = [];
  for (const token of tokens) {
    if (token.type === 'template-expression-start') {
      if (stack.length) stack.at(-1).inExpression = true;
      continue;
    }
    if (token.type === 'template-expression-end') {
      if (stack.length) stack.at(-1).inExpression = false;
      continue;
    }
    if (token.type !== 'template') continue;

    const starts = token.value.startsWith('`');
    const ends = token.value.endsWith('`');
    if (starts && ends && token.value.length > 1) continue;
    if (starts && ends) {
      if (stack.length && !stack.at(-1).inExpression) stack.pop();
      else stack.push({ start: token.start, inExpression: false });
    } else if (starts) {
      stack.push({ start: token.start, inExpression: false });
    } else if (ends && stack.length) {
      stack.pop();
    }
  }
  return stack.length > 0;
}

function createLineTokenCache(source, tokens) {
  const lines = splitSourceLines(source);
  const rows = [];
  let offset = 0;
  let carried = [];

  for (const line of lines) {
    const start = offset;
    const end = start + line.length;
    const rowTokens = [];

    for (const token of tokens) {
      if (token.start >= end || token.end <= start) continue;
      const tokenStart = Math.max(token.start, start);
      const tokenEnd = Math.min(token.end, end);
      if (tokenEnd <= tokenStart) continue;
      // A token spanning physical lines needs a stateful line scanner.
      // Do not seed the incremental cache with a lossy split.
      if (token.type !== 'plain' && (token.start < start || token.end > end)) return null;

      const contextualType = ['property','function','className','constant'].includes(token.type)
        ? 'identifier'
        : token.type;
      rowTokens.push(Object.freeze({
        ...token,
        type: contextualType,
        value: source.slice(tokenStart, tokenEnd),
        start: tokenStart - start,
        end: tokenEnd - start
      }));
    }

    rows.push({
      text: line,
      tokens: rowTokens,
      startContext: tokenContextSignature(carried)
    });
    carried = [
      ...carried,
      ...rowTokens.filter(token => token.type !== 'plain' && token.type !== 'comment')
    ].slice(-2);
    offset = end;
  }

  return rows;
}

export class JavaScriptLexer extends Lexer {
  static _lastIncrementalStats = null;
  static langMap = ['js', 'javascript', 'mjs', 'cjs'];
  static lineTokenCaches = new WeakMap();
  static keywords = Object.freeze([...KEYWORDS]);
  static contextualKeywords = Object.freeze([...CONTEXTUAL_KEYWORDS]);
  static specialIdentifiers = Object.freeze(['meta','target']);
  static futureReservedWords = Object.freeze(['implements','interface','package','private','protected','public']);
  static legacyFutureReservedWords = Object.freeze(['abstract','boolean','byte','char','double','final','float','goto','int','long','native','short','synchronized','throws','transient','volatile']);
  static literals = Object.freeze([...LITERALS]);
  static globals = Object.freeze(["globalThis","Infinity","NaN","undefined","eval","isFinite","isNaN","parseFloat","parseInt","decodeURI","decodeURIComponent","encodeURI","encodeURIComponent","Object","Function","Boolean","Symbol","Error","AggregateError","EvalError","RangeError","ReferenceError","SyntaxError","TypeError","URIError","Number","BigInt","Math","Date","String","RegExp","Array","Int8Array","Uint8Array","Uint8ClampedArray","Int16Array","Uint16Array","Int32Array","Uint32Array","Float32Array","Float64Array","BigInt64Array","BigUint64Array","Map","Set","WeakMap","WeakSet","ArrayBuffer","SharedArrayBuffer","Atomics","DataView","JSON","Promise","Reflect","Proxy","Intl","WebAssembly"]);
  static getCompletionContext(significant) {
    return getJavaScriptCompletionContext(significant);
  }
  static completionRules = Object.freeze([
    {
      id: 'declaration-binding',
      priority: 0,
      match: ({ previousWord }) => ['const', 'let', 'var'].includes(previousWord),
      items: () => [
        { label: 'name = …', insertText: 'name = ', kind: 'snippet', detail: 'Variable declaration' }
      ]
    },
    {
      id: 'import-meta-property',
      priority: 0,
      showWithoutPrefix: true,
      match: ({ significant, prefix }) =>
        (significant.at(-1)?.value==='.' && significant.at(-2)?.value==='import') ||
        (significant.at(-2)?.value==='.' && significant.at(-3)?.value==='import' &&
          ['meta','defer','source'].some(value=>value.startsWith(prefix.toLowerCase()))),
      items: () => [
        { label: 'meta', insertText: 'meta', kind: 'keyword', detail: 'Module metadata' },
        { label: 'defer', insertText: 'defer', kind: 'keyword', detail: 'Deferred import' },
        { label: 'source', insertText: 'source', kind: 'keyword', detail: 'Module source import' }
      ]
    },
    {
      id: 'new-target-property',
      priority: 0,
      showWithoutPrefix: true,
      match: ({ significant, prefix }) =>
        (significant.at(-1)?.value==='.' && significant.at(-2)?.value==='new') ||
        (significant.at(-2)?.value==='.' && significant.at(-3)?.value==='new' && 'target'.startsWith(prefix.toLowerCase())),
      items: () => [
        { label: 'target', insertText: 'target', kind: 'keyword', detail: 'New target meta-property' }
      ]
    },
    {
      id: 'import-phase',
      priority: 0,
      match: ({ previousWord, significant, prefix }) =>
        previousWord === 'import' ||
        (significant.at(-2)?.value === 'import' && ['defer','source'].some(value => value.startsWith(prefix.toLowerCase()))),
      items: () => [
        { label: 'defer', insertText: 'defer', kind: 'keyword', detail: 'Deferred module evaluation' },
        { label: 'source', insertText: 'source', kind: 'keyword', detail: 'Module source phase' }
      ]
    },
    {
      id: 'using-binding',
      priority: 0,
      match: ({ previousWord, significant }) =>
        previousWord === 'using' || significant.at(-2)?.value === 'using',
      items: () => [
        { label: 'resource = …', insertText: 'resource = ', kind: 'snippet', detail: 'Resource declaration' }
      ]
    },
    {
      id: 'function-name',
      priority: 0,
      match: ({ previousWord }) => previousWord === 'function',
      items: () => [
        { label: 'name() {}', insertText: 'name() {}', kind: 'snippet', detail: 'Function declaration' }
      ]
    },
    {
      id: 'class-extends-keyword',
      priority: 0,
      match: ({ prefix, significant, position }) => {
        if (!prefix || !'extends'.startsWith(prefix.toLowerCase())) return false;
        const beforePrefix = significant.filter(token => token.end <= position - prefix.length);
        const last = beforePrefix.at(-1);
        const previous = beforePrefix.at(-2);
        const anonymousClassExpression = last?.value === 'class' &&
          ['=', '(', ':', 'return', '=>', ',', '['].includes(previous?.value);
        return anonymousClassExpression;
      },
      items: () => [
        { label: 'extends', insertText: 'extends', kind: 'keyword', detail: 'Class heritage' }
      ]
    },
    {
      id: 'class-extends',
      priority: 0,
      showWithoutPrefix: true,
      match: ({ previousWord }) => previousWord === 'extends',
      items: ({ symbols, significant, position, prefix }) => {
        const beforePrefix = significant.filter(token => token.end <= position - prefix.length);
        const extendsIndex = beforePrefix.length - 1;
        const className = beforePrefix[extendsIndex - 2]?.value === 'class'
          ? beforePrefix[extendsIndex - 1]?.value
          : null;
        return symbols
        .filter(symbol => (
          symbol.kind === 'class' || symbol.initializer?.type === 'ClassExpression'
        ) && symbol.name !== className)
        .map(symbol => ({
          label: symbol.name,
          insertText: symbol.name,
          kind: 'class',
          detail: 'Class'
        }));
      }
    },
    {
      id: 'class-constructor',
      priority: 0,
      match: ({ prefix, completionContext }) =>
        Boolean(prefix) && 'constructor'.startsWith(prefix.toLowerCase()) &&
        completionContext.insideClass && !completionContext.insideFunction,
      items: () => [
        { label: 'constructor', insertText: 'constructor', kind: 'keyword', detail: 'Class constructor' }
      ]
    },
    {
      id: 'class-static',
      priority: 0,
      match: ({ prefix, completionContext }) =>
        Boolean(prefix) && 'static'.startsWith(prefix.toLowerCase()) &&
        completionContext.insideClass && !completionContext.insideFunction,
      items: () => [
        { label: 'static', insertText: 'static', kind: 'keyword', detail: 'Static member modifier' }
      ]
    },
    {
      id: 'super-completion',
      priority: 0,
      match: ({ prefix, completionContext }) =>
        Boolean(prefix) && 'super'.startsWith(prefix.toLowerCase()) &&
        completionContext.insideClass && completionContext.insideFunction,
      items: () => [
        { label: 'super', insertText: 'super', kind: 'keyword', detail: 'Superclass access' }
      ]
    },
    {
      id: 'type-operand',
      priority: 5,
      showWithoutPrefix: true,
      match: ({ previousWord }) => ['typeof', 'instanceof'].includes(previousWord),
      items: ({ symbols, previousWord }) => symbols.map(symbol => ({
        label: symbol.name,
        insertText: symbol.name,
        kind: symbol.kind === 'class' || symbol.initializer?.type === 'ClassExpression' ? 'class' :
          symbol.kind === 'function' ||
          ['FunctionExpression', 'ArrowFunctionExpression'].includes(symbol.initializer?.type)
            ? 'function' : 'variable',
        detail: previousWord === 'instanceof' && symbol.kind === 'class'
          ? 'Class' : symbol.kind
      }))
    },
    {
      id: 'initializer-value',
      priority: 5,
      match: ({ previousWord }) => ['=', 'return'].includes(previousWord),
      items: ({ symbols, before }) => {
        const declarationInitializer = /\b(?:const|let|var)\s+[$_\p{ID_Continue}]+\s*=\s*$/u.test(before);
        return [
          ...[...LITERALS, 'undefined', 'NaN', 'Infinity'].map(value => ({
            label: value, insertText: value, kind: 'constant', detail: 'JavaScript value'
          })),
          ...symbols.map(symbol => ({
            label: symbol.name, insertText: symbol.name,
            kind: symbol.kind === 'function' ? 'function' : 'variable',
            detail: symbol.kind
          })),
          ...(declarationInitializer ? [
            { label: '() => { … }', insertText: '() => {\n  \n}', kind: 'snippet', detail: 'Arrow function (block body)' },
            { label: 'value => value', insertText: 'value => value', kind: 'snippet', detail: 'Arrow function (expression body)' }
          ] : [])
        ];
      }
    },
    {
      id: 'statement-keywords',
      priority: 20,
      match: ({ previousWord, completionContext }) =>
        completionContext.insideFunction && [';', '{', '}', ':'].includes(previousWord),
      items: () => [
        ...['const', 'let', 'var', 'function', 'class', 'if', 'for', 'while', 'return', 'import', 'export', 'async'].map(value => ({
          label: value, insertText: value, kind: 'keyword', detail: 'Statement'
        }))
      ]
    }
  ]);
  static editor = Object.freeze({
    indent: Object.freeze({
      enabled: true,
      tabSize: 2,
      insertSpaces: true,
      rules: Object.freeze([
        ...['{', '[', '('].map(open => Object.freeze({
          type: 'string',
          open,
          close: ({ '{': '}', '[': ']', '(': ')' })[open],
          indent: 1
        }))
      ])
    }),
    pairs: Object.freeze({
      enabled: true,
      rules: Object.freeze([
        Object.freeze({
          type: 'function',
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
    comments: Object.freeze({}),
    formatting: Object.freeze({})
  });


  static tokenizeByLineIncremental(source, previousSource, previousTokens, context = {}) {
    if (typeof source !== 'string' || typeof previousSource !== 'string' ||
        !Array.isArray(previousTokens)) return null;
    this._lastLineTokenStats = null;

    const oldLines = splitSourceLines(previousSource);
    const newLines = splitSourceLines(source);
    const oldRows = [];
    const cachedRows = this.lineTokenCaches.get(previousTokens);
    let oldOffset = 0;
    let carried = [];

    if (cachedRows?.length === oldLines.length &&
        cachedRows.every((row, index) => row.text === oldLines[index])) {
      oldRows.push(...cachedRows);
    } else {
      for (const line of oldLines) {
        const rowStart = oldOffset;
        const rowEnd = rowStart + line.length;
        const rowTokens = [];
        for (const token of previousTokens) {
          if (token.start >= rowEnd || token.end <= rowStart) continue;
          const start = Math.max(token.start, rowStart);
          const end = Math.min(token.end, rowEnd);
          if (end <= start) continue;
          if (token.type !== 'plain' && (token.start < rowStart || token.end > rowEnd)) return null;
          const contextualType = ['property','function','className','constant'].includes(token.type)
            ? 'identifier'
            : token.type;
          rowTokens.push(Object.freeze({
            ...token,
            type: contextualType,
            value: previousSource.slice(start, end),
            start: start - rowStart,
            end: end - rowStart
          }));
        }
        oldRows.push({ text: line, tokens: rowTokens, startContext: tokenContextSignature(carried) });
        carried = [
          ...carried,
          ...rowTokens.filter(token => token.type !== 'plain' && token.type !== 'comment')
        ].slice(-2);
        oldOffset = rowEnd;
      }
    }

    if (previousTokens.some(token =>
      token.type !== 'plain' && /[\r\n\u2028\u2029]/.test(token.value)
    )) return null;
    if (hasUnterminatedTemplate(previousTokens)) return null;

    let prefix = 0;
    while (prefix < oldLines.length && prefix < newLines.length &&
           oldLines[prefix] === newLines[prefix]) prefix++;
    let suffix = 0;
    while (suffix < oldLines.length - prefix && suffix < newLines.length - prefix &&
           oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]) suffix++;

    const rows = oldRows.slice(0, prefix);
    carried = [];
    for (const row of rows) {
      carried = [...carried, ...row.tokens.filter(t => t.type !== 'plain' && t.type !== 'comment')].slice(-2);
    }

    const oldSuffixStart = oldLines.length - suffix;
    const lineDelta = newLines.length - oldLines.length;
    let relexedLineCount = 0;
    let reusedLineCount = prefix;

    for (let lineIndex = prefix; lineIndex < newLines.length; lineIndex++) {
      const oldIndex = lineIndex - lineDelta;
      if (suffix > 0 && oldIndex >= oldSuffixStart &&
          oldLines[oldIndex] === newLines[lineIndex] &&
          JSON.stringify(tokenContextSignature(carried)) === JSON.stringify(oldRows[oldIndex].startContext)) {
        rows.push(...oldRows.slice(oldIndex));
        reusedLineCount += oldRows.length - oldIndex;
        break;
      }

      const line = newLines[lineIndex];
      const rowTokens = this.tokenize(line, {
        ...context, deferClassification: true,
        initialPrevious: carried.at(-1) ?? null,
        initialPreviousBefore: carried.at(-2) ?? null,
        prefixTokens: carried
      });
      if (rowTokens.some(token => token.type === 'invalid') ||
          hasUnterminatedTemplate(rowTokens)) return null;

      rows.push({ text: line, tokens: rowTokens, startContext: tokenContextSignature(carried) });
      carried = [...carried, ...rowTokens.filter(t => t.type !== 'plain' && t.type !== 'comment')].slice(-2);
      relexedLineCount++;
    }

    const tokens = [];
    let offset = 0;
    for (const row of rows) {
      for (const token of row.tokens) {
        const start = token.start + offset;
        const end = token.end + offset;
        tokens.push(Object.freeze({ ...token, value: source.slice(start, end), start, end }));
      }
      offset += row.text.length;
    }
    const mergedTokens = [];
    for (const token of tokens) {
      const previous = mergedTokens.at(-1);
      if (token.type === 'plain' && previous?.type === 'plain' && previous.end === token.start) {
        mergedTokens[mergedTokens.length - 1] = Object.freeze({
          ...previous,
          value: source.slice(previous.start, token.end),
          end: token.end
        });
      } else {
        mergedTokens.push(token);
      }
    }
    const result = this.validateTokens(source, classifyJavaScriptTokens(mergedTokens));
    this.lineTokenCaches.set(result, rows);
    this._lastLineTokenStats = Object.freeze({
      lineCount: newLines.length, relexedLineCount, reusedLineCount,
      mode: 'line-incremental'
    });
    return result;
  }

  /**
   * Re-tokenize from a safe lexical boundary after an edit.
   * Template literals are conservatively handled by a full pass because
   * their interpolation state can span arbitrary lines.
   */
  static tokenizeIncremental(source, previousSource, previousTokens, context = {}) {
    if (typeof source !== 'string' || typeof previousSource !== 'string' ||
        !Array.isArray(previousTokens) || !previousTokens.length) {
      return this.tokenize(source, context);
    }
    if (source === previousSource) return previousTokens;

    this._lastIncrementalStats = Object.freeze({
      path: 'starting',
      previousSourceLength: previousSource.length,
      sourceLength: source.length
    });
    // Complete single-line template literals are handled by the line cache.
    // Multi-line or unterminated templates still fall back to the safe scanner.

    let commonPrefix = 0;
    const sharedLength = Math.min(source.length, previousSource.length);
    while (commonPrefix < sharedLength &&
           source.charCodeAt(commonPrefix) === previousSource.charCodeAt(commonPrefix)) {
      commonPrefix++;
    }

    let commonSuffix = 0;
    while (commonSuffix < previousSource.length - commonPrefix &&
           commonSuffix < source.length - commonPrefix &&
           previousSource.charCodeAt(previousSource.length - 1 - commonSuffix) ===
             source.charCodeAt(source.length - 1 - commonSuffix)) {
      commonSuffix++;
    }
    const oldChangeEnd = previousSource.length - commonSuffix;
    const newChangeEnd = source.length - commonSuffix;
    const delta = source.length - previousSource.length;

    // Locate complete template-literal ranges, including their \${...}
    // expressions and any nested template literals.
    const templateRanges = [];
    const templateStack = [];
    for (const token of previousTokens) {
      if (token.type === 'template-expression-start') {
        if (templateStack.length) templateStack.at(-1).inExpression = true;
        continue;
      }
      if (token.type === 'template-expression-end') {
        if (templateStack.length) templateStack.at(-1).inExpression = false;
        continue;
      }
      if (token.type !== 'template') continue;

      const starts = token.value.startsWith('`');
      const ends = token.value.endsWith('`');
      if (starts && ends && token.value.length > 1) {
        templateRanges.push({ start: token.start, end: token.end });
      } else if (starts && ends) {
        if (templateStack.length && !templateStack.at(-1).inExpression) {
          const opened = templateStack.pop();
          templateRanges.push({ start: opened.start, end: token.end });
        } else {
          templateStack.push({ start: token.start, inExpression: false });
        }
      } else if (starts) {
        templateStack.push({ start: token.start, inExpression: false });
      } else if (ends && templateStack.length) {
        const opened = templateStack.pop();
        templateRanges.push({ start: opened.start, end: token.end });
      }
    }

    const enclosingTemplate = templateRanges
      .filter(range => range.start <= commonPrefix && commonPrefix < range.end &&
        oldChangeEnd <= range.end)
      .sort((a, b) => b.start - a.start || a.end - b.end)[0];

    this._lastIncrementalStats = Object.freeze({
      path: enclosingTemplate ? 'template-range' : 'no-enclosing-template',
      commonPrefix,
      oldChangeEnd,
      newChangeEnd,
      delta,
      templateRanges,
      enclosingTemplate: enclosingTemplate ?? null
    });

    if (enclosingTemplate) {
      const restartOffset = enclosingTemplate.start;
      const oldTemplateEnd = enclosingTemplate.end;
      const newTemplateEnd = oldTemplateEnd + delta;
      const prefixTokens = previousTokens.filter(token => token.end <= restartOffset);
      const previousSignificant = [...prefixTokens].reverse()
        .find(token => token.type !== 'plain' && token.type !== 'comment') ?? null;

      // If the edit changes a template delimiter or escape, its closing
      // boundary may move. Re-scan from this template to EOF in that case.
      const oldChanged = previousSource.slice(commonPrefix, oldChangeEnd);
      const newChanged = source.slice(commonPrefix, newChangeEnd);
      const boundarySensitive = /[\`\\$\{\}\/\[\]]/.test(oldChanged + newChanged);
      this._lastIncrementalStats = Object.freeze({
        ...this._lastIncrementalStats,
        boundarySensitive,
        restartOffset,
        oldTemplateEnd,
        newTemplateEnd
      });

      if (!boundarySensitive && newTemplateEnd <= source.length) {
        const regionSource = source.slice(restartOffset, newTemplateEnd);
        const regionTokens = this.tokenize(regionSource, {
          ...context,
          initialPrevious: previousSignificant,
          prefixTokens: previousSignificant ? [
            ...prefixTokens.filter(token => token.type !== 'plain' && token.type !== 'comment').slice(-2)
          ] : []
        }).map(token => Object.freeze({
          ...token,
          start: token.start + restartOffset,
          end: token.end + restartOffset
        }));

        const last = regionTokens.at(-1);
        if (last?.type === 'template' && last.value.endsWith('\`') &&
            last.end === newTemplateEnd) {
          const suffixTokens = previousTokens
            .filter(token => token.start >= oldTemplateEnd)
            .map(token => Object.freeze({
              ...token,
              start: token.start + delta,
              end: token.end + delta
            }));
          this._lastIncrementalStats = Object.freeze({
            ...this._lastIncrementalStats,
            path: 'template-range-bounded-rescan'
          });
          return [...prefixTokens, ...regionTokens, ...suffixTokens];
        }
      }

      const suffixSource = source.slice(restartOffset);
      const suffixTokens = this.tokenize(suffixSource, {
        ...context,
        initialPrevious: previousSignificant,
        prefixTokens: previousSignificant ? [
          ...prefixTokens.filter(token => token.type !== 'plain' && token.type !== 'comment').slice(-2)
        ] : []
      }).map(token => Object.freeze({
        ...token,
        start: token.start + restartOffset,
        end: token.end + restartOffset
      }));
      this._lastIncrementalStats = Object.freeze({
        ...this._lastIncrementalStats,
        path: 'template-range-to-eof'
      });
      return [...prefixTokens, ...suffixTokens];
    }

    const lineTokens = this.tokenizeByLineIncremental(source, previousSource, previousTokens, context);
    if (lineTokens) {
      this._lastIncrementalStats = Object.freeze({
        path: 'line-incremental',
        ...(this._lastLineTokenStats ?? {})
      });
      return lineTokens;
    }

    // If a template is unterminated, its lexical state is not safely
    // resumable. Otherwise restart a few tokens before the edit to preserve
    // context-sensitive token classification.
    if (previousTokens.some(token => token.type === 'template')) {
      this._lastIncrementalStats = Object.freeze({
        ...this._lastIncrementalStats,
        path: 'full-rescan-previous-template'
      });
      return this.tokenize(source, context);
    }

    let changedIndex = previousTokens.findIndex(token => token.end > commonPrefix);
    if (changedIndex < 0) changedIndex = previousTokens.length;
    const restartIndex = Math.max(0, changedIndex - 3);
    const restartOffset = previousTokens[restartIndex]?.start ?? 0;
    const prefixTokens = previousTokens.slice(0, restartIndex);
    const previousSignificant = [...prefixTokens].reverse()
      .find(token => token.type !== 'plain' && token.type !== 'comment') ?? null;

    const suffixSource = source.slice(restartOffset);
    const suffixTokens = this.tokenize(suffixSource, {
      ...context,
      initialPrevious: previousSignificant,
      prefixTokens: previousSignificant ? [
          ...prefixTokens.filter(token => token.type !== 'plain' && token.type !== 'comment').slice(-2)
        ] : []
    }).map(token => Object.freeze({
      ...token,
      start: token.start + restartOffset,
      end: token.end + restartOffset
    }));

    this._lastIncrementalStats = Object.freeze({
      ...this._lastIncrementalStats,
      path: 'suffix-rescan',
      restartOffset,
      restartIndex
    });
    return [...prefixTokens, ...suffixTokens];
  }

  static styles = Object.freeze({
    keyword: 'var(--one-keyword)',
    contextualKeyword: 'var(--one-keyword)',
    string: 'var(--one-string)',
    template: 'var(--one-string)',
    'template-expression-start': 'var(--one-punc)',
    'template-expression-end': 'var(--one-punc)',
    number: 'var(--one-number)',
    comment: 'var(--one-comment)',
    operator: 'var(--one-punc)',
    punctuation: 'var(--one-punc)',
    boolean: 'var(--one-keyword)',
    null: 'var(--one-keyword)',
    identifier: 'var(--one-fg)',
    function: 'var(--one-function)',
    property: 'var(--one-property)',
    className: 'var(--one-class)',
    constant: 'var(--one-constant)',
    regex: 'var(--one-string)',
    invalid: 'var(--one-error)'
  });

  static tokenize(source, context = {}) {
    if (typeof source !== 'string') throw new TypeError('source must be a string');

    const tokens = [];
    let previous = context.initialPrevious ?? null;
    const prefixContext = (context.prefixTokens ?? [])
      .filter(token => token.type !== 'plain' && token.type !== 'comment');
    let previousBefore = context.initialPreviousBefore ??
      (prefixContext.length > 1 ? prefixContext.at(-2) : null);
    const push = (type, start, end) => {
      if (end <= start) return null;
      const token = this.createToken(source, type, start, end);
      tokens.push(token);
      if (type !== 'plain' && type !== 'comment') {
        previousBefore = previous;
        previous = token;
      }
      return token;
    };

    const scanQuotedString = (start, quote) => {
      let i = start + 1;
      while (i < source.length) {
        const c = source[i];
        if (c === quote) return { end: i + 1, valid: true };
        if (c === '\\') {
          i++;
          if (i < source.length && source[i] === '\r' && source[i + 1] === '\n') i += 2;
          else if (i < source.length) i++;
          continue;
        }
        if (c === '\n' || c === '\r' || c === '\u2028' || c === '\u2029') {
          return { end: i, valid: false };
        }
        i++;
      }
      return { end: source.length, valid: false };
    };

    const scanNumber = start => {
      let i = start;
      const digits = predicate => {
        let count = 0;
        while (i < source.length) {
          if (predicate(source[i])) {
            i++;
            count++;
          } else if (source[i] === '_' && count > 0 && predicate(source[i + 1])) {
            i++;
          } else break;
        }
        return count;
      };

      if (source[i] === '0' && /[xX]/.test(source[i + 1] || '')) {
        i += 2;
        const count = digits(isHex);
        if (source[i] === 'n') i++;
        return { end: i, valid: count > 0 && !isWordPart(source[i]) };
      }
      if (source[i] === '0' && /[bB]/.test(source[i + 1] || '')) {
        i += 2;
        const count = digits(isBinary);
        if (source[i] === 'n') i++;
        return { end: i, valid: count > 0 && !isWordPart(source[i]) };
      }
      if (source[i] === '0' && /[oO]/.test(source[i + 1] || '')) {
        i += 2;
        const count = digits(isOctal);
        if (source[i] === 'n') i++;
        return { end: i, valid: count > 0 && !isWordPart(source[i]) };
      }

      if (source[i] !== '.') digits(isDigit);
      if (source[i] === '.') {
        i++;
        digits(isDigit);
      }
      if (/[eE]/.test(source[i] || '')) {
        i++;
        if (/[+-]/.test(source[i] || '')) i++;
        if (!isDigit(source[i])) return { end: i, valid: false };
        digits(isDigit);
      }

      if (source[i] === 'n') {
        i++;
        const raw = source.slice(start, i - 1);
        return { end: i, valid: !raw.includes('.') && !/[eE]/.test(raw) };
      }
      return { end: i, valid: true };
    };

    const scanRegex = start => {
      let i = start + 1;
      let inClass = false;
      while (i < source.length) {
        const c = source[i];
        if (c === '\\') {
          i += 2;
          continue;
        }
        if (c === '\n' || c === '\r' || c === '\u2028' || c === '\u2029') return null;
        if (c === '[') inClass = true;
        else if (c === ']') inClass = false;
        else if (c === '/' && !inClass) {
          i++;
          while (i < source.length && identifierPartAt(source, i)) i += pointLength(pointAt(source, i));
          return i;
        }
        i++;
      }
      return null;
    };

    const scanTemplate = (start, initial = true) => {
      let i = start + (initial ? 1 : 0);
      while (i < source.length) {
        if (source[i] === '\\') {
          i += 2;
          continue;
        }
        if (source.charCodeAt(i) === 96) return { end: i + 1, closed: true };
        if (source[i] === '$' && source[i + 1] === '{') {
          return { end: i, expression: true };
        }
        i++;
      }
      return { end: source.length, closed: false };
    };

    const scanCode = (start, stopAtTemplateBrace = false) => {
      let i = start;
      let braceDepth = 0;

      while (i < source.length) {
        const begin = i;
        const c = source[i];
        const next = source[i + 1];

        if (/\s/u.test(c)) {
          i++;
          while (i < source.length && /\s/u.test(source[i])) i++;
          push('plain', begin, i);
          continue;
        }

        if (stopAtTemplateBrace && c === '}' && braceDepth === 0) {
          push('template-expression-end', i, i + 1);
          return i + 1;
        }

        if (c === '/' && next === '/') {
          i += 2;
          while (i < source.length && !['\n','\r','\u2028','\u2029'].includes(source[i])) i++;
          push('comment', begin, i);
          continue;
        }
        if (c === '/' && next === '*') {
          i += 2;
          while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) i++;
          const closed = i < source.length;
          if (closed) i += 2;
          push(closed ? 'comment' : 'invalid', begin, i);
          continue;
        }

        if (c === "'" || c === '"') {
          const result = scanQuotedString(i, c);
          i = result.end;
          push(result.valid ? 'string' : 'invalid', begin, i);
          continue;
        }

        if (source.charCodeAt(i) === 96) {
          let cursor = i;
          let closed = false;
          while (cursor < source.length) {
            const part = scanTemplate(cursor, cursor === i);
            if (part.end > cursor) push('template', cursor, part.end);
            cursor = part.end;
            if (part.closed) {
              closed = true;
              break;
            }
            if (!part.expression) break;
            push('template-expression-start', cursor, cursor + 2);
            cursor += 2;
            const expressionEnd = scanCode(cursor, true);
            if (expressionEnd === cursor && cursor >= source.length) break;
            cursor = expressionEnd;
          }
          i = cursor;
          if (!closed && i >= source.length) {
            const last = tokens[tokens.length - 1];
            if (last?.type === 'template') {
              tokens[tokens.length - 1] = Object.freeze({ ...last, type: 'invalid' });
            }
          }
          continue;
        }

        if (c === '/' && regexMayStart(previous, previousBefore)) {
          const end = scanRegex(i);
          if (end !== null) {
            i = end;
            push('regex', begin, i);
            continue;
          }
        }

        if (isDigit(c) || (c === '.' && isDigit(next))) {
          const result = scanNumber(i);
          i = Math.max(result.end, i + 1);
          push(result.valid ? 'number' : 'invalid', begin, i);
          continue;
        }

        if (c === '#' && identifierStartAt(source, i + 1)) {
          i++;
          i += pointLength(pointAt(source, i));
          while (i < source.length && identifierPartAt(source, i)) {
            i += pointLength(pointAt(source, i));
          }
          push('identifier', begin, i);
          continue;
        }

        if (identifierStartAt(source, i) || unicodeEscapeAt(source, i)) {
          let word = '';
          let first = true;
          while (i < source.length) {
            const escape = unicodeEscapeAt(source, i);
            const point = escape ? escape.point : pointAt(source, i);
            if (point === undefined) break;
            const character = String.fromCodePoint(point);
            if (!(first ? identifierStart : identifierPart).test(character)) break;
            word += character;
            i = escape ? escape.end : i + pointLength(point);
            first = false;
          }
          const type = LITERALS.has(word) ? (word === 'null' ? 'null' : 'boolean') :
            word === 'super' ? 'identifier' :
            KEYWORDS.has(word) ? 'keyword' : 'identifier';
          push(type, begin, i);
          continue;
        }

        const operator = OPERATORS.find(value => source.startsWith(value, i));
        if (operator) {
          i += operator.length;
          push('operator', begin, i);
          continue;
        }

        if (PUNCTUATION.has(c)) {
          i++;
          push('punctuation', begin, i);
          if (c === '{') braceDepth++;
          else if (c === '}' && braceDepth > 0) braceDepth--;
          continue;
        }

        i++;
        push('invalid', begin, i);
      }

      return i;
    };

    scanCode(0);
    if (!context.deferClassification) classifyJavaScriptTokens(tokens, context.prefixTokens ?? []);
    const result = this.validateTokens(source, tokens);
    // Seed the per-line cache during the initial full pass. The first edit
    // can then reuse row data directly instead of rebuilding it by scanning
    // every token against every source line.
    if (!context.deferClassification) {
      const rows = createLineTokenCache(source, result);
      if (rows) this.lineTokenCaches.set(result, rows);
    }
    return result;
  }
}

export default JavaScriptLexer;
