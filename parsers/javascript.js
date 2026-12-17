import { Parser } from './parser.js';

const PRECEDENCE = new Map([
  [',',1],['=',2],['+=',2],['-=',2],['*=',2],['/=',2],['%=',2],['**=',2],['<<=',2],['>>=',2],['>>>=',2],['&=',2],['|=',2],['^=',2],['&&=',2],['||=',2],['??=',2],
  ['?',3],['??',4],['||',4],['&&',5],['|',6],['^',7],['&',8],
  ['==',9],['!=',9],['===',9],['!==',9],['<',10],['>',10],['<=',10],['>=',10],
  ['in',10],['instanceof',10],['<<',11],['>>',11],['>>>',11],
  ['+',12],['-',12],['*',13],['/',13],['%',13],['**',14]
]);
const ASSIGN = new Set(['=','+=','-=','*=','/=','%=','**=','<<=','>>=','>>>=','&=','|=','^=','&&=','||=','??=']);
const PREFIX = new Set(['!','~','+','-','typeof','void','delete','await','yield']);

function findSmallestReparseableStatement(root, position) {
  let best = null;
  const visited = new Set();
  const statementTypes = new Set([
    'BlockStatement','EmptyStatement','ExpressionStatement','VariableDeclaration',
    'UsingDeclaration','FunctionDeclaration','ClassDeclaration','IfStatement',
    'SwitchStatement','ForStatement','ForInStatement','ForOfStatement','WhileStatement',
    'DoWhileStatement','ReturnStatement','ThrowStatement','BreakStatement',
    'ContinueStatement','TryStatement','WithStatement','LabeledStatement',
    'DebuggerStatement','ImportDeclaration','ExportNamedDeclaration',
    'ExportDefaultDeclaration','ExportAllDeclaration'
  ]);
  const visit = (value, path, ancestors) => {
    if (!value || typeof value !== 'object' || visited.has(value)) return;
    visited.add(value);
    if (Array.isArray(value)) {
      value.forEach((item, index) => visit(item, [...path, index], ancestors));
      return;
    }
    const isNode = typeof value.type === 'string' &&
      Number.isInteger(value.start) && Number.isInteger(value.end);
    const nextAncestors = isNode
      ? [...ancestors, { node: value, path }]
      : ancestors;
    if (isNode && statementTypes.has(value.type) &&
        value.start <= position && position <= value.end) {
      const span = value.end - value.start;
      if (!best || span < best.node.end - best.node.start) {
        best = { node: value, path, ancestors: nextAncestors };
      }
    }
    for (const [key, child] of Object.entries(value)) {
      if (key === 'parent' || key === 'scope' || key === 'analysis') continue;
      if (child && typeof child === 'object') visit(child, [...path, key], nextAncestors);
    }
  };
  visit(root, [], []);
  return best;
}

function findSmallestAstNode(root, position) {
  let best = null;
  const visited = new Set();
  const visit = value => {
    if (!value || typeof value !== 'object' || visited.has(value)) return;
    visited.add(value);
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    if (typeof value.type === 'string' &&
        Number.isInteger(value.start) && Number.isInteger(value.end) &&
        value.start <= position && position <= value.end) {
      const span = value.end - value.start;
      if (!best || span < best.end - best.start) best = value;
    }
    for (const [key, child] of Object.entries(value)) {
      if (key === 'parent' || key === 'scope' || key === 'analysis') continue;
      if (child && typeof child === 'object') visit(child);
    }
  };
  visit(root);
  return best;
}

export class JavaScriptParser extends Parser {

  static parseIncremental(tokens, source, previousSource, previousTokens, previousResult, context = {}) {
    const previousBody = previousResult?.ast?.body;
    if (typeof previousSource !== 'string' || !Array.isArray(previousTokens) ||
        !Array.isArray(previousBody) || !previousBody.length ||
        typeof source !== 'string' || source === previousSource) {
      const result = this.parse(tokens, source, context);
      return Object.freeze({
        ...result,
        incremental: Object.freeze({
          mode: 'full-fallback',
          fallbackReason: source === previousSource
            ? 'unchanged-source'
            : !Array.isArray(previousBody) || !previousBody.length
              ? 'missing-previous-ast'
              : !Array.isArray(previousTokens)
                ? 'missing-previous-tokens'
                : typeof previousSource !== 'string'
                  ? 'missing-previous-source'
                  : 'invalid-source'
        })
      });
    }

    let prefix = 0;
    const shared = Math.min(source.length, previousSource.length);
    while (prefix < shared && source.charCodeAt(prefix) === previousSource.charCodeAt(prefix)) prefix++;
    let suffix = 0;
    while (suffix < previousSource.length - prefix && suffix < source.length - prefix &&
      source.charCodeAt(source.length - 1 - suffix) === previousSource.charCodeAt(previousSource.length - 1 - suffix)) suffix++;
    const oldEnd = previousSource.length - suffix;
    const newEnd = source.length - suffix;
    const delta = source.length - previousSource.length;

    // Reparse the smallest safe top-level statement region, with one
    // neighboring statement on either side to preserve ASI/context edges.
    const targetNode = findSmallestAstNode(previousResult.ast, prefix);
    const targetTopLevelIndex = previousBody.findIndex(item =>
      targetNode && item.start <= targetNode.start && targetNode.end <= item.end
    );
    let first = targetTopLevelIndex >= 0
      ? targetTopLevelIndex
      : previousBody.findIndex(item => item.end >= prefix);
    if (first < 0) first = previousBody.length - 1;
    let last = first;
    for (let index = first; index < previousBody.length; index++) {
      if (previousBody[index].start <= oldEnd) last = index;
      else break;
    }
    first = Math.max(0, first - 1);
    last = Math.min(previousBody.length - 1, Math.max(last, first) + 1);

    const previousRegionStart = previousBody[first].start;
    // An edit before the first reparsed statement (for example, inside a leading
    // block comment) shifts that statement in the new source. The old start
    // offset must move with it, just like the region end already does.
    const regionStart = previousRegionStart >= oldEnd
      ? previousRegionStart + delta
      : previousRegionStart;
    const oldRegionEnd = previousBody[last].end;
    const regionEnd = oldRegionEnd >= oldEnd ? oldRegionEnd + delta : oldRegionEnd;
    const newRegionEnd = Math.max(regionStart, Math.min(source.length, regionEnd));
    const regionTokens = tokens.filter(token => token.start >= regionStart && token.end <= newRegionEnd);

    const changedText = previousSource.slice(prefix, oldEnd) + source.slice(prefix, newEnd);
    // Structural edits can change statement ownership beyond the edited node.
    // Keep those on the conservative full-parse path until boundary tracking exists.
    const structuralCharacters = ['{', '}', '(', ')', '[', ']', ';', '`', '\\n', '\\r']
      .filter(char => changedText.includes(char));
    if (structuralCharacters.length) {
      const result = this.parse(tokens, source, context);
      return Object.freeze({
        ...result,
        incremental: Object.freeze({
          mode: 'full-fallback',
          fallbackReason: 'structural-edit',
          structuralCharacters,
          changedRange: Object.freeze({ oldStart: prefix, oldEnd, newEnd }),
          changedText
        })
      });
    }
    const strictMode = regionStart > 0 && (context.strictMode ?? (
      previousBody[0]?.start === 0 &&
      previousSource.slice(0, previousBody[0].end).trimStart().startsWith('"use strict"')
    ));
    const statementTarget = findSmallestReparseableStatement(previousResult.ast, prefix);
    const isNestedStatement = statementTarget?.path?.length > 2;
    let nestedParseDetails = null;
    if (isNestedStatement && statementTarget.node.start <= prefix &&
        oldEnd <= statementTarget.node.end) {
      const target = statementTarget.node;
      const targetStart = target.start >= oldEnd ? target.start + delta : target.start;
      const targetEnd = target.end >= oldEnd ? target.end + delta : target.end;
      const targetTokens = tokens.filter(token =>
        token.start >= targetStart && token.end <= targetEnd
      );
      const functionContext = [...(statementTarget.ancestors ?? [])]
        .reverse()
        .find(({ node }) => [
          'FunctionDeclaration',
          'FunctionExpression',
          'ArrowFunctionExpression'
        ].includes(node.type));
      const parsedTarget = this.parse(targetTokens, source, {
        ...context,
        strictMode,
        asyncDepth: functionContext?.node.async ? 1 : 0,
        generatorDepth: functionContext?.node.generator ? 1 : 0,
        functionDepth: functionContext ? 1 : 0
      });
      const parsedNode = parsedTarget.ast?.body?.length === 1
        ? parsedTarget.ast.body[0]
        : null;
      nestedParseDetails = {
        tokenCount: targetTokens.length,
        bodyCount: parsedTarget.ast?.body?.length ?? 0,
        parsedNodeType: parsedNode?.type ?? null,
        parsedStart: parsedNode?.start ?? null,
        parsedEnd: parsedNode?.end ?? null,
        diagnosticCount: parsedTarget.diagnostics?.length ?? 0
      };
      if (parsedNode && parsedNode.type === target.type) {
        const shiftSubtree = (value, amount) => {
          if (Array.isArray(value)) return value.map(item => shiftSubtree(item, amount));
          if (!value || typeof value !== 'object') return value;
          const shifted = {};
          for (const [key, item] of Object.entries(value)) {
            shifted[key] = (key === 'start' || key === 'end') && typeof item === 'number'
              ? item + amount
              : shiftSubtree(item, amount);
          }
          return Object.freeze(shifted);
        };
        const replacePath = (value, path, depth = 0) => {
          if (depth === path.length) return parsedNode;
          if (Array.isArray(value)) {
            return Object.freeze(value.map((item, index) => {
              if (index === path[depth]) return replacePath(item, path, depth + 1);
              return item && Number.isInteger(item.start) && item.start >= oldEnd && delta
                ? shiftSubtree(item, delta)
                : item;
            }));
          }
          if (!value || typeof value !== 'object') return value;
          const key = path[depth];
          const next = {};
          for (const [name, item] of Object.entries(value)) {
            if (name === key) next[name] = replacePath(item, path, depth + 1);
            else next[name] = item && Number.isInteger(item.start) && item.start >= oldEnd && delta
              ? shiftSubtree(item, delta)
              : item;
          }
          if (Number.isInteger(value.end)) next.end = value.end + delta;
          return Object.freeze(next);
        };
        const ast = replacePath(previousResult.ast, statementTarget.path);
        const diagnostics = [];
        for (const diagnostic of previousResult.diagnostics ?? []) {
          if (diagnostic.end <= target.start) diagnostics.push(diagnostic);
          else if (diagnostic.start >= target.end) diagnostics.push(delta ? shiftSubtree(diagnostic, delta) : diagnostic);
        }
        diagnostics.push(...(parsedTarget.diagnostics ?? []));
        const result = this.createResult(ast, diagnostics);
        return Object.freeze({
          ...result,
          incremental: Object.freeze({
            mode: 'ast-guided-node',
            targetNode: targetNode?.type ?? null,
            targetRange: targetNode
              ? Object.freeze({ start: targetNode.start, end: targetNode.end })
              : null,
            reparseNode: target.type,
            reparseRange: Object.freeze({ start: targetStart, end: targetEnd }),
            reusedBefore: 0,
            reusedAfter: 0,
            replacedTopLevelNodes: 0
          })
        });
      }
    }
    const parsedRegion = this.parse(regionTokens, source, { ...context, strictMode });
    const replacement = parsedRegion.ast?.body ?? [];

    const shift = (value, amount) => {
      if (Array.isArray(value)) return value.map(item => shift(item, amount));
      if (!value || typeof value !== 'object') return value;
      const result = {};
      for (const [key, item] of Object.entries(value)) {
        if ((key === 'start' || key === 'end') && typeof item === 'number') result[key] = item + amount;
        else result[key] = shift(item, amount);
      }
      return Object.freeze(result);
    };

    // Preserve unchanged nested AST nodes inside reparsed top-level statements.
    // This gives semantic-analysis caches stable identities below the Program body.
    const nodeText = (node, text) =>
      node && typeof node.type === 'string' &&
      Number.isInteger(node.start) && Number.isInteger(node.end)
        ? text.slice(node.start, node.end)
        : null;
    const mergeUnchanged = (oldValue, newValue) => {
      if (Array.isArray(newValue)) {
        const oldItems = Array.isArray(oldValue) ? oldValue : [];
        const used = new Set();
        return newValue.map((next, index) => {
          if (!next || typeof next !== 'object') return next;
          const nextText = nodeText(next, source);
          let match = -1;
          if (nextText !== null) {
            match = oldItems.findIndex((candidate, candidateIndex) =>
              !used.has(candidateIndex) &&
              candidate?.type === next.type &&
              nodeText(candidate, previousSource) === nextText
            );
          }
          if (match >= 0) {
            used.add(match);
            const candidate = oldItems[match];
            return candidate.start === next.start
              ? candidate
              : shift(candidate, next.start - candidate.start);
          }
          const positional = oldItems[index];
          if (positional && next && positional.type === next.type) used.add(index);
          return mergeUnchanged(positional, next);
        });
      }
      if (!newValue || typeof newValue !== 'object') return newValue;
      if (typeof newValue.type === 'string') {
        const oldText = nodeText(oldValue, previousSource);
        const newText = nodeText(newValue, source);
        if (oldValue?.type === newValue.type && oldText !== null && oldText === newText) {
          return oldValue.start === newValue.start
            ? oldValue
            : shift(oldValue, newValue.start - oldValue.start);
        }
      }
      const result = {};
      for (const [key, value] of Object.entries(newValue)) {
        result[key] = Array.isArray(value)
          ? mergeUnchanged(oldValue?.[key], value)
          : value && typeof value === 'object'
            ? mergeUnchanged(oldValue?.[key], value)
            : value;
      }
      return Object.freeze(result);
    };
    const oldRegion = previousBody.slice(first, last + 1);
    const mergedReplacement = mergeUnchanged(oldRegion, replacement);
    const before = previousBody.slice(0, first);
    const after = previousBody.slice(last + 1).map(item => delta ? shift(item, delta) : item);
    const body = [...before, ...mergedReplacement, ...after];
    const ast = this.createNode('Program', 0, source.length, {
      sourceType: context.sourceType ?? previousResult.ast.sourceType ?? 'script',
      body
    });

    const diagnostics = [];
    for (const diagnostic of previousResult.diagnostics ?? []) {
      if (diagnostic.end <= regionStart) diagnostics.push(diagnostic);
      else if (diagnostic.start >= oldRegionEnd) diagnostics.push(delta ? shift(diagnostic, delta) : diagnostic);
    }
    diagnostics.push(...(parsedRegion.diagnostics ?? []));
    const result = this.createResult(ast, diagnostics);
    return Object.freeze({
      ...result,
      incremental: Object.freeze({
        mode: 'ast-guided-statement-region',
        targetNode: targetNode?.type ?? null,
        targetRange: targetNode
          ? Object.freeze({ start: targetNode.start, end: targetNode.end })
          : null,
        reparseNode: previousBody[first]?.type ?? null,
        reparseRange: Object.freeze({ start: regionStart, end: newRegionEnd }),
        reusedBefore: first,
        reusedAfter: previousBody.length - last - 1,
        replacedTopLevelNodes: replacement.length,
        nestedCandidate: statementTarget?.node?.type ?? null,
        nestedCandidateRange: statementTarget?.node
          ? Object.freeze({ start: statementTarget.node.start, end: statementTarget.node.end })
          : null,
        nestedCandidatePathLength: statementTarget?.path?.length ?? 0,
        nestedFallbackReason: !statementTarget
          ? 'no-statement-candidate'
          : !isNestedStatement
            ? 'candidate-not-nested'
            : statementTarget.node.start > prefix || oldEnd > statementTarget.node.end
              ? 'edit-outside-candidate'
              : 'nested-fragment-parse-failed',
        nestedParseDetails
      })
    });
  }

  static parse(tokens, source, context = {}) {
    const input = tokens.filter(t => t.type !== 'plain' && t.type !== 'comment');
    const diagnostics = [];
    let i = 0, previous = null;
    const moduleMode = context.sourceType === 'module';
    const explicitScriptMode = context.sourceType === 'script';
    const firstToken = input[0];
    const hasUseStrictDirective = firstToken?.type==='string' &&
      firstToken.value.slice(1,-1)==='use strict';
    let strictDepth = moduleMode || hasUseStrictDirective || context.strictMode ? 1 : 0;
    let asyncDepth = context.asyncDepth ?? 0;
    let generatorDepth = context.generatorDepth ?? 0;
    let functionDepth = context.functionDepth ?? 0;
    const cur = (n=0) => input[i+n] ?? null;
    const val = (n=0) => cur(n)?.value ?? '';
    const start = t => t?.start ?? source.length;
    const node = (type, a, b, props={}) => this.createNode(type, a, Math.max(a,b), props);
    const report = (message, token=cur(), code='js-syntax') => {
      const a=start(token), b=token?.end ?? a;
      if (!diagnostics.some(d=>d.start===a && d.end===b && d.message===message))
        diagnostics.push(this.createDiagnostic(message,a,b,{code}));
    };
    const take = () => { const t=cur(); if(t){i++;previous=t;} return t; };
    const eat = s => val()===s ? take() : null;
    const expect = (s,msg=`「${s}」が必要です。`) => eat(s) || (report(msg),null);
    const isId = t => !!t && ['identifier','contextualKeyword','function','property','className','constant'].includes(t.type);
    const isMethodKeyAt = offset => {
      const token = cur(offset);
      if (!token) return false;
      if (token.value === '[') {
        let depth = 0;
        for (let n = offset; n < input.length; n++) {
          if (input[n].value === '[') depth++;
          else if (input[n].value === ']' && --depth === 0) {
            return input[n + 1]?.value === '(';
          }
        }
        return false;
      }
      return ['identifier','contextualKeyword','function','property','className','constant','string','number','keyword'].includes(token.type)
        && val(offset + 1) === '(';
    };
    const isAccessorPrefix = () =>
      ['get','set'].includes(val()) && isMethodKeyAt(1);
    const isAsyncMethodPrefix = () =>
      val() === 'async' && (isMethodKeyAt(1) || val(1) === '*' && isMethodKeyAt(2));
    const id = () => {
      const t=cur();
      if(isId(t) || t?.type==='keyword' && ['async','get','set','static','of','from','as','await','yield','let'].includes(t.value)) {
        if (strictDepth && ['implements','interface','package','private','protected','public','static','yield','let'].includes(t.value)) {
          report(`「${t.value}」は strict mode では識別子として使用できません。`,t,'js-strict-reserved-word');
        }
        if ((asyncDepth>0 || moduleMode) && t.value==='await') {
          report('await はこの位置で識別子として使用できません。',t,'js-await-reserved');
        }
        if (generatorDepth>0 && t.value==='yield') {
          report('yield はジェネレーター内で識別子として使用できません。',t,'js-yield-reserved');
        }
        take(); return node('Identifier',t.start,t.end,{name:t.value});
      }
      report('識別子が必要です。');
      if(t && ![';',',',')','}',']'].includes(t.value)) take();
      return node('Identifier',start(t),start(t),{name:''});
    };
    const propertyName = () => {
      const t=cur();
      if (!t) return id();
      if (t.type==='keyword' || isId(t)) {
        take();
        return node('Identifier',t.start,t.end,{name:t.value});
      }
      return primary();
    };
    const checkBindingName = identifier => {
      if (!identifier) return;
      const name=identifier.name;
      const token=input.find(item=>item.start===identifier.start);
      const alwaysReserved=['break','case','catch','class','const','continue','debugger','default','delete','do','else','export','extends','false','finally','for','function','if','import','in','instanceof','new','null','return','super','switch','this','throw','true','try','typeof','var','void','while','with','enum'];
      if (alwaysReserved.includes(name)) {
        report(`「${name}」は識別子として使用できません。`,token,'js-reserved-binding');
      }
      if (strictDepth && ['implements','interface','package','private','protected','public','static','yield','let'].includes(name)) {
        report(`「${name}」は strict mode では識別子として使用できません。`,token,'js-strict-reserved-word');
      }
      if ((moduleMode || asyncDepth>0) && name==='await') {
        report('await はこの位置で識別子として使用できません。',token,'js-await-reserved');
      }
      if ((strictDepth || generatorDepth>0) && name==='yield') {
        report('yield はこの位置で識別子として使用できません。',token,'js-yield-reserved');
      }
      if (strictDepth && ['eval','arguments'].includes(name)) {
        report(`「${name}」は strict mode で宣言できません。`,token,'js-strict-binding');
      }
    };
    const bindingIdentifier = () => {
      const identifier=id();
      checkBindingName(identifier);
      return identifier;
    };
    const validateStrictPattern = pattern => {
      if (!pattern) return;
      if (pattern.type==='Identifier') {
        if (['eval','arguments'].includes(pattern.name)) checkBindingName(pattern);
        if (strictDepth && ['implements','interface','package','private','protected','public','static','yield','let'].includes(pattern.name)) {
          report(`「${pattern.name}」は strict mode では宣言できません。`,input.find(token=>token.start===pattern.start),'js-strict-reserved-word');
        }
      } else if (pattern.type==='RestElement') validateStrictPattern(pattern.argument);
      else if (pattern.type==='AssignmentPattern') validateStrictPattern(pattern.left);
      else if (pattern.type==='ArrayPattern') pattern.elements?.forEach(validateStrictPattern);
      else if (pattern.type==='ObjectPattern') pattern.properties?.forEach(property => {
        if (property.type==='RestElement') validateStrictPattern(property.argument);
        else if (property.shorthand) validateStrictPattern(property.value);
        else validateStrictPattern(property.value);
      });
    };
    const lineBreakBeforeCurrent = () => !!(previous && cur() &&
      /[\r\n\u2028\u2029]/.test(source.slice(previous.end,cur().start)));
    const semi = () => { if(eat(';')) return; if(cur() && val()!=='}' && !lineBreakBeforeCurrent()) report('文の終わりに「;」が必要です。'); };
    const block = () => {
      const open=expect('{'), body=[];
      while(cur() && val()!=='}') { const before=i; body.push(statement()); if(i===before) take(); }
      const close=expect('}','ブロックが閉じられていません。');
      return node('BlockStatement',open?.start ?? start(previous),close?.end ?? previous?.end ?? start(previous),{body});
    };
    const binding = () => {
      if(eat('...')) {
        const s=previous.start, argument=binding();
        return node('RestElement',s,argument.end,{argument});
      }
      if(val()==='{') {
        const open=take(), properties=[];
        while(cur() && val()!=='}') {
          if(eat('...')) {
            const s=previous.start, argument=binding();
            properties.push(node('RestElement',s,argument.end,{argument}));
          } else {
            const key=propertyName();
            let value=key;
            const shorthand=!eat(':');
            if(shorthand) checkBindingName(key);
            else value=binding();
            if(eat('=')) {
              const right=assignment();
              value=node('AssignmentPattern',value.start,right.end,{left:value,right});
            }
            properties.push(node('Property',key.start,value.end,{key,value,shorthand}));
          }
          if(!eat(',')) break;
        }
        const close=expect('}');
        return node('ObjectPattern',open.start,close?.end ?? previous?.end ?? open.end,{properties});
      }
      if(val()==='[') {
        const open=take(), elements=[];
        while(cur() && val()!==']') {
          if(eat(',')){elements.push(null);continue;}
          let element=binding();
          if(eat('=')) {
            const right=assignment();
            element=node('AssignmentPattern',element.start,right.end,{left:element,right});
          }
          elements.push(element);
          if(!eat(','))break;
        }
        const close=expect(']');
        return node('ArrayPattern',open.start,close?.end ?? previous?.end ?? open.end,{elements});
      }
      return bindingIdentifier();
    };
    const parameters = () => {
      expect('('); const params=[];
      while(cur() && val()!==')') {
        const p=binding(); params.push(p);
        if(eat('=')){const right=assignment(); params[params.length-1]=node('AssignmentPattern',p.start,right.end,{left:p,right});}
        if(!eat(','))break;
      }
      expect(')'); return params;
    };
    const functionNode = (declaration=true, async=false) => {
      const s=start(cur()); if(async)take(); expect('function'); const generator=!!eat('*');
      let name=null; if(val()!=='(')name=bindingIdentifier(); else if(declaration)report('関数宣言には名前が必要です。');
      const outerAsyncDepth=asyncDepth, outerGeneratorDepth=generatorDepth, outerFunctionDepth=functionDepth, outerStrictDepth=strictDepth;
      asyncDepth=async?outerAsyncDepth+1:0;
      generatorDepth=generator?outerGeneratorDepth+1:0;
      functionDepth=outerFunctionDepth+1;
      const params=parameters();
      const bodyHasStrictDirective = val()==='{' && cur(1)?.type==='string' &&
        cur(1).value.slice(1,-1)==='use strict';
      if (bodyHasStrictDirective) {
        strictDepth++;
        if (!outerStrictDepth) {
          if (name) validateStrictPattern(name);
          params.forEach(validateStrictPattern);
        }
      }
      const body=block();
      if (bodyHasStrictDirective) strictDepth--;
      asyncDepth=outerAsyncDepth;
      generatorDepth=outerGeneratorDepth;
      functionDepth=outerFunctionDepth;
      return node(declaration?'FunctionDeclaration':'FunctionExpression',s,body.end,{id:name,params,body,async,generator});
    };
    const variable = (withSemi=true, allowIn=true) => {
      const kw=take(), declarations=[];
      do {
        const s=start(cur()), bindingId=binding(); let init=null;
        if(eat('='))init=assignment(allowIn);
        else if(kw.value==='const' && withSemi)report('const 宣言には初期値が必要です。',cur(),'js-const-initializer');
        declarations.push(node('VariableDeclarator',s,init?.end ?? bindingId.end,{id:bindingId,init}));
      } while(eat(','));
      if(withSemi)semi();
      return node('VariableDeclaration',kw.start,previous?.end ?? declarations.at(-1)?.end ?? kw.end,{kind:kw.value,declarations});
    };
    const usingDeclaration = (withSemi=true, allowIn=true, awaitFlag=false, declarationStart=null, forHead=false) => {
      const kw=expect('using');
      if (awaitFlag && !asyncDepth && (explicitScriptMode || (moduleMode && functionDepth>0))) {
        report('await using はモジュールまたは async 関数内でのみ使用できます。',kw,'js-await-using-context');
      }
      const declarations=[];
      const bindingStart=start(cur());
      const bindingId=binding();
      if (bindingId.type !== 'Identifier') {
        report('using 宣言には単純な識別子が必要です。', input.find(token => token.start === bindingStart) ?? cur(), 'js-using-binding');
      }
      let init=null;
      if (eat('=')) init=assignment(allowIn);
      else if (!forHead) report('using 宣言には初期値が必要です。',cur(),'js-using-initializer');
      declarations.push(node('VariableDeclarator',bindingStart,init?.end ?? bindingId.end,{id:bindingId,init}));
      if (!forHead) {
        while (eat(',')) {
          const s=start(cur()), nextBinding=binding();
          if (nextBinding.type !== 'Identifier') report('using 宣言には単純な識別子が必要です。',input.find(token=>token.start===s) ?? cur(),'js-using-binding');
          let nextInit=null;
          if (eat('=')) nextInit=assignment(allowIn);
          else report('using 宣言には初期値が必要です。',cur(),'js-using-initializer');
          declarations.push(node('VariableDeclarator',s,nextInit?.end ?? nextBinding.end,{id:nextBinding,init:nextInit}));
        }
        if (withSemi) semi();
      }
      const startAt=declarationStart ?? kw?.start ?? bindingStart;
      return node('UsingDeclaration',startAt,previous?.end ?? declarations.at(-1)?.end ?? kw?.end ?? startAt,{
        kind:awaitFlag?'await using':'using',
        await:awaitFlag,
        declarations
      });
    };
    const statement = () => {
      if(eat(';'))return node('EmptyStatement',previous.start,previous.end);
      if(val()==='{')return block();
      if(isId(cur()) && val(1)===':') {
        const label=id();
        take();
        const body=statement();
        if (['VariableDeclaration','UsingDeclaration','ClassDeclaration'].includes(body.type)) {
          report('ラベルの直後にこの宣言を置くことはできません。',input.find(token=>token.start===body.start),'js-labeled-declaration');
        }
        return node('LabeledStatement',label.start,body.end,{label,body});
      }
      if(val()==='with') {
        const keyword=take();
        if (strictDepth) report('with 文は strict mode では使用できません。',keyword,'js-with-strict');
        expect('(');
        const object=expression();
        expect(')');
        const body=statement();
        return node('WithStatement',keyword.start,body.end,{object,body});
      }
      if(val()==='const' || val()==='var' ||
          val()==='let' && cur(1) && !['=',';','(','.','?.',')'].includes(val(1))) return variable();
      if(val()==='using' && isId(cur(1))) return usingDeclaration(true,true,false);
      if(val()==='await' && val(1)==='using' && isId(cur(2))) {
        const awaitToken=take();
        return usingDeclaration(true,true,true,awaitToken.start);
      }
      if(val()==='function')return functionNode(true);
      if(val()==='async' && val(1)==='function')return functionNode(true,true);
      if(val()==='if') {
        const s=take().start; expect('(');const test=expression();expect(')');const consequent=statement();
        const alternate=eat('else')?statement():null;
        return node('IfStatement',s,alternate?.end ?? consequent.end,{test,consequent,alternate});
      }
      if(val()==='try') {
        const s=take().start;
        const blockNode=val()==='{' ? block() : (report('try の後にブロックが必要です。'), statement());
        let handler=null, finalizer=null;
        if(eat('catch')) {
          const catchStart=previous.start;
          let param=null;
          if(eat('(')) {
            param=binding();
            expect(')');
          }
          const body=val()==='{' ? block() : (report('catch の後にブロックが必要です。'), statement());
          handler=node('CatchClause',catchStart,body.end,{param,body});
        }
        if(eat('finally')) {
          finalizer=val()==='{' ? block() : (report('finally の後にブロックが必要です。'), statement());
        }
        if(!handler && !finalizer) report('try には catch または finally が必要です。',previous);
        return node('TryStatement',s,finalizer?.end ?? handler?.end ?? blockNode.end,{
          block:blockNode,handler,finalizer
        });
      }
      if(val()==='do') {
        const s=take().start, body=statement();
        expect('while'); expect('('); const test=expression(); expect(')'); semi();
        return node('DoWhileStatement',s,previous?.end ?? test.end,{body,test});
      }
      if(val()==='switch') {
        const s=take().start; expect('('); const discriminant=expression(); expect(')'); expect('{');
        const cases=[];
        while(cur() && val()!=='}') {
          const cs=start(cur()); let test=null;
          if(eat('case')) test=expression();
          else if(eat('default')) test=null;
          else { report('case または default が必要です。'); take(); continue; }
          expect(':'); const consequent=[];
          while(cur() && !['case','default','}'].includes(val())) consequent.push(statement());
          cases.push(node('SwitchCase',cs,consequent.at(-1)?.end ?? previous?.end ?? cs,{test,consequent}));
        }
        const close=expect('}');
        return node('SwitchStatement',s,close?.end ?? previous?.end ?? s,{discriminant,cases});
      }
      if(val()==='while') {
        const s=take().start;expect('(');const test=expression();expect(')');const body=statement();
        return node('WhileStatement',s,body.end,{test,body});
      }
      if(val()==='for') {
        const s=take().start;const awaitFlag=!!eat('await');
        if (awaitFlag && !asyncDepth && (explicitScriptMode || (moduleMode && functionDepth>0))) report('for await はモジュールまたは async 関数内でのみ使用できます。',previous,'js-for-await-context');
        expect('(');let init=null;
        if(val()!==';') {
          const declarationAwait=val()==='await' && val(1)==='using';
          if (declarationAwait) {
            const awaitToken=take();
            init=usingDeclaration(false,false,true,awaitToken.start,true);
          } else if (val()==='using' && isId(cur(1))) {
            init=usingDeclaration(false,false,false,null,true);
          } else {
            init=['const','let','var'].includes(val())?variable(false,false):expression(0,false);
          }
        }
        if(val()==='in'||val()==='of') {
          const op=take().value,right=expression();expect(')');const body=statement();
          if (init?.type==='UsingDeclaration' && op!=='of') report('using 宣言は for...of でのみ使用できます。',input.find(token=>token.start===init.start) ?? previous,'js-using-for-of');
          if (init?.type==='UsingDeclaration' && init.declarations?.some(item=>item.init)) report('for...of の using 宣言に初期値は指定できません。',input.find(token=>token.start===init.start) ?? previous,'js-using-for-of-initializer');
          return node(op==='in'?'ForInStatement':'ForOfStatement',s,body.end,{left:init,right,body,await:awaitFlag});
        }
        if(init?.type==='UsingDeclaration') report('using 宣言は for...of で使用してください。',input.find(token=>token.start===init.start) ?? previous,'js-using-for-of');
        expect(';');const test=val()===';'?null:expression();expect(';');const update=val()===')'?null:expression();expect(')');const body=statement();
        return node('ForStatement',s,body.end,{init,test,update,body});
      }
      if(val()==='return'||val()==='throw') {
        const kw=take();let argument=null;
        if(!lineBreakBeforeCurrent() && cur() && val()!==';' && val()!=='}')argument=expression();
        if(kw.value==='throw' && !argument)report('throw の後に式が必要です。',kw);
        semi();return node(kw.value==='return'?'ReturnStatement':'ThrowStatement',kw.start,previous?.end ?? kw.end,{argument});
      }
      if(val()==='break'||val()==='continue') {
        const kw=take();let label=null;if(!lineBreakBeforeCurrent()&&isId(cur()))label=id();semi();
        return node(kw.value==='break'?'BreakStatement':'ContinueStatement',kw.start,previous?.end ?? kw.end,{label});
      }
      if(val()==='debugger'){const t=take();semi();return node('DebuggerStatement',t.start,previous?.end ?? t.end);}
      if(val()==='class')return classNode(true);
      if(val()==='import' && val(1)!=='(' && val(1)!=='.')return importNode();
      if(val()==='export')return exportNode();
      const s=start(cur()), expr=expression();semi();
      return node('ExpressionStatement',s,previous?.end ?? expr.end,{expression:expr});
    };
    const classNode = (declaration=false) => {
      const s=take().start;let name=null;if(val()!=='extends'&&val()!=='{')name=bindingIdentifier();
      else if(declaration)report('class 宣言には名前が必要です。');
      let superClass=null;if(eat('extends'))superClass=expression(15);
      const previousStrictDepth=strictDepth;
      strictDepth++;
      const open=expect('{'), body=[];
      const classKey = () => {
        // The lexer emits a private name (for example, #run) as one
        // identifier token, so consume that token directly.
        if(cur()?.value.startsWith('#')) {
          const privateToken=take();
          return node('PrivateIdentifier',privateToken.start,privateToken.end,{
            name:privateToken.value.slice(1)
          });
        }
        if(eat('[')) { const key=expression(); const close=expect(']'); return node('ComputedPropertyName',key.start,close?.end ?? key.end,{expression:key}); }
        return propertyName();
      };
      while(cur()&&val()!=='}') {
        if(eat(';'))continue;
        const m=start(cur());
        let isStatic=false, kind='method', async=false, generator=false;
        if(val()==='static' && val(1)==='{') {
          const staticToken=take();
          const outerAsyncDepth=asyncDepth, outerGeneratorDepth=generatorDepth, outerFunctionDepth=functionDepth;
          asyncDepth=0; generatorDepth=0; functionDepth=outerFunctionDepth+1;
          const staticBody=block();
          asyncDepth=outerAsyncDepth; generatorDepth=outerGeneratorDepth; functionDepth=outerFunctionDepth;
          body.push(node('StaticBlock',staticToken.start,staticBody.end,{body:staticBody.body}));
          continue;
        }
        if(val()==='static' && !['(',';','=','}'].includes(val(1))) { take(); isStatic=true; }
        if(isAsyncMethodPrefix()) { take(); async=true; }
        if(eat('*')) generator=true;
        if(isAccessorPrefix()) kind=take().value;
        const key=classKey();
        // A normal instance method named "constructor" is the class
        // constructor, not an instance member available through instances.
        if (!isStatic && kind === 'method' && key.type === 'Identifier' &&
            key.name === 'constructor') kind = 'constructor';
        if(val()==='(') {
          const outerAsyncDepth=asyncDepth, outerGeneratorDepth=generatorDepth, outerFunctionDepth=functionDepth;
          asyncDepth=async?outerAsyncDepth+1:0;
          generatorDepth=generator?outerGeneratorDepth+1:0;
          functionDepth=outerFunctionDepth+1;
          const params=parameters(), methodBody=block();
          asyncDepth=outerAsyncDepth; generatorDepth=outerGeneratorDepth; functionDepth=outerFunctionDepth;
          body.push(node('MethodDefinition',m,methodBody.end,{key,params,body:methodBody,static:isStatic,kind,async,generator}));
        } else {
          let value=null;
          if(eat('=')) value=assignment();
          const end=value?.end ?? key.end;
          if(eat(';')) {}
          body.push(node('PropertyDefinition',m,previous?.end ?? end,{key,value,static:isStatic}));
        }
      }
      const close=expect('}');
      strictDepth=previousStrictDepth;
      const classBody=node('ClassBody',open?.start ?? s,close?.end ?? previous?.end ?? s,{body});
      return node(declaration?'ClassDeclaration':'ClassExpression',s,classBody.end,{id:name,superClass,body:classBody});
    };
    const importNode = () => {
      const s=take().start,specifiers=[];
      if (explicitScriptMode) report('import の宣言はモジュール内でのみ使用できます。',previous,'js-import-context');
      let sourceNode=null, phase='evaluation';
      if ((val()==='defer' && val(1)==='*') ||
          (val()==='source' && isId(cur(1)) && val(2)==='from')) {
        phase=take().value;
      }
      if(cur()?.type==='string') sourceNode=primary();
      else {
        if(isId(cur())) {
          const local=bindingIdentifier();
          specifiers.push(node('ImportDefaultSpecifier',local.start,local.end,{local}));
          eat(',');
        }
        if(eat('*')) {
          expect('as');
          const local=bindingIdentifier();
          specifiers.push(node('ImportNamespaceSpecifier',local.start,local.end,{local}));
        } else if(eat('{')) {
          while(cur()&&val()!=='}') {
            const imported=cur()?.type==='string' ? primary() : propertyName();
            const local=eat('as') ? bindingIdentifier() : imported;
            specifiers.push(node('ImportSpecifier',imported.start,local.end,{imported,local}));
            if(!eat(',')) break;
          }
          expect('}');
        }
        if(eat('from')) sourceNode=primary();
      }
      let attributes=null;
      if (eat('with')) {
        const open=expect('{'), entries=[];
        while(cur()&&val()!=='}') {
          const key=cur()?.type==='string' ? primary() : propertyName();
          expect(':');
          const value=primary();
          entries.push(node('ImportAttribute',key.start,value.end,{key,value}));
          if(!eat(',')) break;
        }
        const close=expect('}');
        attributes=node('ImportAttributes',open?.start ?? previous?.start ?? s,close?.end ?? previous?.end ?? s,{entries});
      }
      semi();
      return node('ImportDeclaration',s,previous?.end ?? sourceNode?.end ?? s,{
        specifiers,source:sourceNode,phase,attributes
      });
    };
    const exportNode = () => {
      const s=take().start;let declaration=null,exportKind='named',specifiers=[];
      if(eat('default')){exportKind='default';declaration=val()==='function'?functionNode(false):val()==='class'?classNode(false):expression();if(!['FunctionExpression','ClassExpression'].includes(declaration.type))semi();}
      else if(eat('*')){
        exportKind='all';
        if(eat('as')) {
          const asToken=previous, exported=propertyName();
          specifiers.push(node('ExportNamespaceSpecifier',asToken.start,exported.end,{exported}));
        }
        if(eat('from')) declaration=primary();
        semi();
      }
      else if(eat('{')){
        while(cur()&&val()!=='}'){
          const local=id(), exported=eat('as')?propertyName():local;
          specifiers.push(node('ExportSpecifier',local.start,exported.end,{local,exported}));
          if(!eat(','))break;
        }
        expect('}');
        if(eat('from'))declaration=primary();
        semi();
      }
      else declaration=statement();
      return node(exportKind==='default'?'ExportDefaultDeclaration':exportKind==='all'?'ExportAllDeclaration':'ExportNamedDeclaration',s,previous?.end ?? declaration?.end ?? s,{declaration,specifiers,source:exportKind==='all'?declaration:null});
    };
    const expression = (min=0,allowIn=true) => {
      let left=prefix(allowIn);
      left=postfix(left);
      while(cur()) {
        const op=val();
        if(op==='?' && min<=3){take();const consequent=assignment(allowIn);expect(':');const alternate=assignment(allowIn);left=node('ConditionalExpression',left.start,alternate.end,{test:left,consequent,alternate});continue;}
        const p=PRECEDENCE.get(op);if(p===undefined||p<min||(!allowIn&&op==='in'))break;
        take();const right=expression(p+(ASSIGN.has(op)||op==='**'?0:1),allowIn);
        left=node(ASSIGN.has(op)?'AssignmentExpression':op===','?'SequenceExpression':['&&','||','??'].includes(op)?'LogicalExpression':'BinaryExpression',left.start,right.end,{operator:op,left,right});
      }
      return left;
    };
    const assignment = (allowIn=true) => expression(2,allowIn);
    const prefix = allowIn => {
      const t=cur();if(!t){report('式が必要です。');return node('InvalidExpression',source.length,source.length);}
      const contextualAwait = t.value==='await' && (asyncDepth>0 || moduleMode);
      const contextualYield = t.value==='yield' && generatorDepth>0;
      if((PREFIX.has(t.value) && (t.value!=='await' || contextualAwait) && (t.value!=='yield' || contextualYield))||t.value==='++'||t.value==='--'){
        if (t.value==='await' && moduleMode && functionDepth>0 && asyncDepth===0) {
          report('await 式はモジュール直下または async 関数内でのみ使用できます。',t,'js-await-context');
        }
        take();
        if(t.value==='yield' && (val()===';'||val()==='}'||!cur()||lineBreakBeforeCurrent()))
          return node('YieldExpression',t.start,t.end,{argument:null,delegate:false});
        const delegate=t.value==='yield' && !!eat('*');
        // Await binds around a complete postfix expression: `await fetch()`
        // must parse as AwaitExpression(CallExpression), not CallExpression(AwaitExpression).
        const argument=t.value==='yield' ? assignment(allowIn) :
          t.value==='await' ? postfix(prefix(allowIn)) : prefix(allowIn);
        if(t.value==='yield') return node('YieldExpression',t.start,argument.end,{argument,delegate});
        const type=t.value==='await'?'AwaitExpression':t.value==='++'||t.value==='--'?'UpdateExpression':'UnaryExpression';
        return node(type,t.start,argument.end,{operator:t.value,argument,prefix:true});
      }
      if(t.value==='async' && val(1)==='function') return functionNode(false,true);
      if(t.value==='async' && val(1)==='(') {
        let depth=0, close=-1;
        for(let j=i+1;j<input.length;j++) {
          if(input[j].value==='(') depth++;
          else if(input[j].value===')' && --depth===0) { close=j; break; }
        }
        if(close>=0 && input[close+1]?.value==='=>') {
          const asyncToken=take();
          const outerAsyncDepth=asyncDepth, outerGeneratorDepth=generatorDepth, outerFunctionDepth=functionDepth;
          asyncDepth=outerAsyncDepth+1; generatorDepth=0; functionDepth=outerFunctionDepth+1;
          const params=parameters(); expect('=>');
          const body=val()==='{'?block():assignment();
          asyncDepth=outerAsyncDepth; generatorDepth=outerGeneratorDepth; functionDepth=outerFunctionDepth;
          return node('ArrowFunctionExpression',asyncToken.start,body.end,{params,body,async:true,expression:body.type!=='BlockStatement'});
        }
      }
      if(t.value==='(') {
        let depth=0, close=-1;
        for(let j=i;j<input.length;j++) {
          if(input[j].value==='(') depth++;
          else if(input[j].value===')' && --depth===0) { close=j; break; }
        }
        if(close>=0 && input[close+1]?.value==='=>') {
          const outerAsyncDepth=asyncDepth, outerGeneratorDepth=generatorDepth, outerFunctionDepth=functionDepth;
          const params=parameters();
          expect('=>');
          asyncDepth=0; generatorDepth=0; functionDepth=outerFunctionDepth+1;
          const body=val()==='{'?block():assignment();
          asyncDepth=outerAsyncDepth; generatorDepth=outerGeneratorDepth; functionDepth=outerFunctionDepth;
          return node('ArrowFunctionExpression',t.start,body.end,{params,body,async:false,expression:body.type!=='BlockStatement'});
        }
      }
      if(t.value==='async' && isId(cur(1)) && val(2)==='=>') {
        const asyncToken=take(), parameter=id(); take();
        const outerAsyncDepth=asyncDepth, outerGeneratorDepth=generatorDepth, outerFunctionDepth=functionDepth;
        asyncDepth=outerAsyncDepth+1; generatorDepth=0; functionDepth=outerFunctionDepth+1;
        const body=val()==='{'?block():assignment();
        asyncDepth=outerAsyncDepth; generatorDepth=outerGeneratorDepth; functionDepth=outerFunctionDepth;
        return node('ArrowFunctionExpression',asyncToken.start,body.end,{params:[parameter],body,async:true,expression:body.type!=='BlockStatement'});
      }
      if(t.value==='function')return functionNode(false);
      if(t.value==='class')return classNode(false);
      if(t.value==='new' && val(1)==='.' && val(2)==='target') {
        const keyword=take(); take(); const property=take();
        if (functionDepth===0) report('new.target は関数内でのみ使用できます。',keyword,'js-new-target-context');
        return node('MetaProperty',keyword.start,property.end,{
          meta:node('Identifier',keyword.start,keyword.end,{name:'new'}),
          property:node('Identifier',property.start,property.end,{name:'target'})
        });
      }
      if(t.value==='import' && val(1)==='.' && ['meta','defer','source'].includes(val(2))) {
        const keyword=take(); take(); const property=take();
        if (property.value==='meta' && explicitScriptMode) report('import.meta はモジュール内でのみ使用できます。',keyword,'js-import-meta-context');
        const meta=node('MetaProperty',keyword.start,property.end,{
          meta:node('Identifier',keyword.start,keyword.end,{name:'import'}),
          property:node('Identifier',property.start,property.end,{name:property.value})
        });
        if(property.value==='meta') return meta;
        if(eat('(')) {
          const args=[];
          while(cur()&&val()!==')') { args.push(assignment()); if(!eat(',')) break; }
          const close=expect(')');
          return node('ImportExpression',keyword.start,close?.end ?? previous?.end ?? property.end,{
            source:args[0] ?? null,
            options:args[1] ?? null,
            phase:property.value
          });
        }
        report('import.defer または import.source の後には「(」が必要です。',cur());
        return meta;
      }
      if(t.value==='import' && val(1)==='(') {
        const keyword=take(); take();
        const args=[];
        while(cur()&&val()!==')') { args.push(assignment()); if(!eat(',')) break; }
        const close=expect(')');
        return node('ImportExpression',keyword.start,close?.end ?? previous?.end ?? keyword.end,{
          source:args[0] ?? null,
          options:args[1] ?? null,
          phase:'evaluation'
        });
      }
      if(t.value==='new'){
        take();
        let callee=primary();
        while(cur()) {
          if(eat('.')) { const property=propertyName(); callee=node('MemberExpression',callee.start,property.end,{object:callee,property,computed:false}); continue; }
          if(eat('?.')) { const property=propertyName(); callee=node('MemberExpression',callee.start,property.end,{object:callee,property,computed:false,optional:true}); continue; }
          if(eat('[')) { const property=expression(); const close=expect(']'); callee=node('MemberExpression',callee.start,close?.end ?? property.end,{object:callee,property,computed:true}); continue; }
          break;
        }
        const args=[];
        if(eat('(')) {
          while(cur()&&val()!==')') {
            if(eat('...')) { const s=previous.start, argument=assignment(); args.push(node('SpreadElement',s,argument.end,{argument})); }
            else args.push(assignment());
            if(!eat(',')) break;
          }
          const close=expect(')');
          return node('NewExpression',t.start,close?.end ?? previous?.end ?? callee.end,{callee,arguments:args});
        }
        return node('NewExpression',t.start,callee.end,{callee,arguments:args});
      }
      if(t.value==='this'||t.value==='super'){take();return node(t.value==='this'?'ThisExpression':'Super',t.start,t.end);}
      return primary();
    };
    const primary = () => {
      const t=cur();if(!t){report('式が必要です。');return node('InvalidExpression',source.length,source.length);}
      if(['number','string','boolean','null','regex'].includes(t.type)){
        take();const kind={number:'NumericLiteral',string:'StringLiteral',boolean:'BooleanLiteral',null:'NullLiteral',regex:'RegExpLiteral'}[t.type];
        return node(kind,t.start,t.end,{value:t.type==='string'?t.value.slice(1,-1):t.type==='null'?null:t.type==='boolean'?t.value==='true':t.type==='number'?Number(t.value.replaceAll('_','')):t.value,raw:t.value});
      }
      if(t.type==='template'){
        const first=take(), quasis=[], expressions=[];
        let current=first, end=first.end, head=true;
        while(current) {
          const hasExpression=val()==='${';
          let raw=current.value;
          const elementStart=current.start+(head&&raw.startsWith('`')?1:0);
          const elementEnd=current.end+(!hasExpression&&raw.endsWith('`')?-1:0);
          if(head&&raw.startsWith('`')) raw=raw.slice(1);
          if(!hasExpression&&raw.endsWith('`')) raw=raw.slice(0,-1);
          quasis.push(node('TemplateElement',elementStart,elementEnd,{value:raw,raw,tail:!hasExpression}));
          end=current.end;
          if(!hasExpression) break;
          take();
          const expr=expression();
          expressions.push(expr);
          const close=expect('}','テンプレートリテラルの式を閉じる「}」が必要です。');
          if(close) end=close.end;
          current=cur();
          if(current?.type!=='template') { report('テンプレートリテラルの続きが必要です。',current); break; }
          take();
          end=current.end;
          head=false;
        }
        return node('TemplateLiteral',first.start,end,{quasis,expressions});
      }
      if(isId(t)||t.type==='keyword'&&['await','yield','async'].includes(t.value)){
        if (strictDepth && ['implements','interface','package','private','protected','public','static','yield','let'].includes(t.value)) {
          report(`「${t.value}」は strict mode では識別子として使用できません。`,t,'js-strict-reserved-word');
        }
        take();return node('Identifier',t.start,t.end,{name:t.value});
      }
      if(eat('(')){const s=previous.start,inner=expression(),close=expect(')');return node('ParenthesizedExpression',s,close?.end ?? inner.end,{expression:inner});}
      if(val()==='['){const open=take(),elements=[];while(cur()&&val()!==']'){if(eat(',')){elements.push(null);continue;}elements.push(eat('...')?(()=>{const a=assignment();return node('SpreadElement',a.start,a.end,{argument:a});})():assignment());if(!eat(','))break;}const close=expect(']');return node('ArrayExpression',open.start,close?.end ?? previous?.end ?? open.end,{elements});}
      if(val()==='{'){
        const open=take(),properties=[];
        while(cur()&&val()!=='}') {
          const s=start(cur());
          if(eat('...')) {
            const a=assignment();
            properties.push(node('SpreadElement',s,a.end,{argument:a}));
          } else {
            let async=false, generator=false, kind='init', computed=false;
            if(isAsyncMethodPrefix()) { take(); async=true; }
            if(eat('*')) generator=true;
            if(isAccessorPrefix()) kind=take().value;
            let key;
            if(eat('[')) { const expressionKey=expression(); const close=expect(']'); key=node('ComputedPropertyName',expressionKey.start,close?.end ?? expressionKey.end,{expression:expressionKey}); computed=true; }
            else key=propertyName();
            let valueNode=key, shorthand=true, method=false;
            if(eat(':')) { valueNode=assignment(); shorthand=false; }
            else if(val()==='(') {
              const outerAsyncDepth=asyncDepth, outerGeneratorDepth=generatorDepth, outerFunctionDepth=functionDepth;
              asyncDepth=async?outerAsyncDepth+1:0;
              generatorDepth=generator?outerGeneratorDepth+1:0;
              functionDepth=outerFunctionDepth+1;
              const params=parameters();
              const methodBody=block();
              asyncDepth=outerAsyncDepth; generatorDepth=outerGeneratorDepth; functionDepth=outerFunctionDepth;
              valueNode=node('FunctionExpression',key.start,methodBody.end,{id:null,params,body:methodBody,async,generator,expression:false});
              shorthand=false; method=true;
            } else if(async || generator || kind!=='init') report('メソッド定義が必要です。',cur());
            properties.push(node('Property',s,valueNode.end,{key,value:valueNode,shorthand,method,kind,computed}));
          }
          if(!eat(','))break;
        }
        const close=expect('}');
        return node('ObjectExpression',open.start,close?.end ?? previous?.end ?? open.end,{properties});
      }
      report('式として使用できないトークンです。',t);take();return node('InvalidExpression',t.start,t.end,{value:t.value});
    };
    const postfix = initial => {
      let e=initial;
      while(cur()) {
        if(eat('.')){const property=propertyName();e=node('MemberExpression',e.start,property.end,{object:e,property,computed:false});continue;}
        if(eat('?.')){const property=propertyName();e=node('MemberExpression',e.start,property.end,{object:e,property,computed:false,optional:true});continue;}
        if(eat('[')){const property=expression(),close=expect(']');e=node('MemberExpression',e.start,close?.end ?? property.end,{object:e,property,computed:true});continue;}
        if(eat('(')){
          const args=[];
          while(cur()&&val()!==')') {
            if(eat('...')) { const s=previous.start, argument=assignment(); args.push(node('SpreadElement',s,argument.end,{argument})); }
            else args.push(assignment());
            if(!eat(',')) break;
          }
          const close=expect(')');
          e=node('CallExpression',e.start,close?.end ?? previous?.end ?? e.end,{callee:e,arguments:args});
          continue;
        }
        if(val()==='++'||val()==='--'){const op=take();e=node('UpdateExpression',e.start,op.end,{operator:op.value,argument:e,prefix:false});continue;}
        if(eat('=>')){
          let params=e.type==='ParenthesizedExpression'?[e.expression]:[e];
          if(params.length===1 && params[0]?.type==='SequenceExpression') {
            const flatten=expressionNode=>expressionNode?.type==='SequenceExpression'
              ? [...flatten(expressionNode.left),...flatten(expressionNode.right)]
              : [expressionNode];
            params=flatten(params[0]);
          }
          const outerAsyncDepth=asyncDepth, outerGeneratorDepth=generatorDepth, outerFunctionDepth=functionDepth;
          asyncDepth=0; generatorDepth=0; functionDepth=outerFunctionDepth+1;
          const body=val()==='{'?block():assignment();
          asyncDepth=outerAsyncDepth; generatorDepth=outerGeneratorDepth; functionDepth=outerFunctionDepth;
          e=node('ArrowFunctionExpression',e.start,body.end,{params,body,async:false,expression:body.type!=='BlockStatement'});
          continue;
        }
        break;
      }
      return e;
    };
    const program=[];
    while(cur()){const before=i;program.push(statement());if(i===before){report('解析を続行できません。');take();}}
    const ast=node('Program',0,source.length,{sourceType:context.sourceType ?? 'script',body:program});
    return this.createResult(ast,diagnostics);
  }
}
export default JavaScriptParser;
