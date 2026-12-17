/**
 * CompletionProvider — context-aware, language-agnostic completion.
 * Lexers can describe grammar-aware completion rules without coupling
 * the editor UI to a particular programming language.
 */
import { MemberResolver } from '../../completion/member-resolver.js';
import { ScopeAnalyzer } from '../../analyzers/index.js';
import { languageRegistry } from '../registry.js';

const getBindingInitializer = (symbol, symbols, symbolByName, visited = new Set()) => {
  if (!symbol || visited.has(symbol)) return null;
  visited.add(symbol);

  let expression = symbol.initializer ?? null;

  // Destructuring from an identifier (for example, { foo: a } = obj)
  // stores the identifier "obj" as the initializer. Follow that binding
  // to the object/array initializer before resolving the binding path.
  while (expression?.type === 'Identifier') {
    const source = symbolByName.get(expression.name);
    if (!source || visited.has(source)) return null;
    visited.add(source);
    expression = source.initializer ?? null;
  }

  for (const segment of symbol.bindingPath ?? []) {
    if (!expression) return null;
    if (segment.type === 'property' || segment.type === 'computed') {
      if (expression.type !== 'ObjectExpression') return null;
      const key = segment.key;
      const property = [...(expression.properties ?? [])].reverse().find(item => {
        if (item.type === 'SpreadElement') return false;
        const propertyKey = item.key?.name ?? item.key?.value;
        return propertyKey === key;
      });
      if (!property) return null;
      expression = property.value;
    } else if (segment.type === 'index') {
      if (expression.type !== 'ArrayExpression') return null;
      expression = expression.elements?.[segment.index] ?? null;
    } else {
      // A rest binding represents a newly-created aggregate, not the
      // initializer of one specific property.
      return null;
    }

    // A property itself may alias another variable.
    while (expression?.type === 'Identifier') {
      const source = symbolByName.get(expression.name);
      if (!source || visited.has(source)) return null;
      visited.add(source);
      expression = source.initializer ?? null;
    }
  }
  return expression;
};

export class JavaScriptCompletionProvider {
  static complete({ lexer = null, language = null, tokens: providedTokens = null, symbols = [], scopeDistance = null, memberIndex = null, externalContexts = [], ast = null, source = '', position = source.length, limit = 30, force = false, extensions = null } = {}) {
    // Delegate embedded-language completion through the active Lexer's
    // region contract. The provider and Editor do not know host-language syntax.
    const embeddedRegion = lexer?.getEmbeddedRegionAt?.(source, position);
    if (embeddedRegion &&
        Number.isInteger(embeddedRegion.start) &&
        Number.isInteger(embeddedRegion.end) &&
        embeddedRegion.start >= 0 &&
        embeddedRegion.end >= embeddedRegion.start &&
        embeddedRegion.end <= source.length &&
        position >= embeddedRegion.start &&
        position <= embeddedRegion.end) {
      const embeddedLanguage = languageRegistry.get(embeddedRegion.language);
      const embeddedLexer = embeddedLanguage?.lexer;
      const embeddedParser = embeddedLanguage?.parser;
      if (embeddedLanguage && embeddedLexer) {
        const embeddedSource = source.slice(embeddedRegion.start, embeddedRegion.end);
        const embeddedPosition = position - embeddedRegion.start;
        const tokens = embeddedLexer.tokenize(embeddedSource);
        const parsed = embeddedParser?.parse?.(tokens, embeddedSource) ?? null;
        const analysis = parsed?.ast
          ? ScopeAnalyzer.analyze(parsed.ast, embeddedSource)
          : null;
        const embeddedProvider = embeddedLanguage.completion?.provider;
        const result = embeddedProvider?.complete?.({
          lexer: embeddedLexer,
          language: embeddedLanguage,
          symbols: analysis?.symbols ?? [],
          memberIndex: analysis?.memberIndex ?? null,
          ast: parsed?.ast ?? null,
          source: embeddedSource,
          position: embeddedPosition,
          limit,
          force,
          extensions,
          externalContexts
        }) ?? { items: [], prefix: '', from: embeddedPosition, to: embeddedPosition, shouldShow: false };
        return Object.freeze({
          ...result,
          from: result.from + embeddedRegion.start,
          to: result.to + embeddedRegion.start
        });
      }
    }

    const before = source.slice(0, position);
    // Editor callers pass the exact token snapshot for this source. Keep the
    // fallback for standalone/embedded callers without a supplied snapshot.
    const tokens = Array.isArray(providedTokens)
      ? providedTokens
      : lexer?.tokenize?.(source) ?? [];
    // Derive the partial identifier from lexer tokens, not source-text regex.
    const identifierTokenTypes = new Set(['identifier', 'className', 'property', 'function', 'contextualKeyword', 'keyword', 'constant', 'tag', 'attribute']);
    const prefixToken = tokens.find(token =>
      identifierTokenTypes.has(token.type) && token.start <= position && position <= token.end
    );
    const prefix = prefixToken ? source.slice(prefixToken.start, position) : '';

    // Never offer code completions inside strings, templates, or comments.
    const insideLiteralOrComment = tokens.some(token => {
      if (token.type === 'comment') {
        return token.start <= position && position <= token.end;
      }
      if (['string', 'template', 'invalid'].includes(token.type)) {
        return token.start <= position && position < token.end;
      }
      return false;
    });
    if (insideLiteralOrComment) {
      return Object.freeze({
        items: Object.freeze([]), prefix,
        from: position - prefix.length, to: position,
        shouldShow: false
      });
    }

    const significant = tokens.filter(token =>
      token.type !== 'plain' && token.type !== 'comment' && token.end <= position
    );
    const previous = significant.at(-1) ?? null;
    const completionContext = language?.completion?.getContext?.(significant) ?? lexer?.getCompletionContext?.(significant) ?? Object.freeze({
      insideClass: false,
      insideFunction: false,
      insideConstructor: false
    });
    const visibleSymbols = symbols.filter(symbol =>
      !(completionContext.insideClass && !completionContext.insideFunction && symbol.kind === 'param')
    );

    // External contexts are supplied by the host application. The JavaScript
    // provider consumes only its own language payload and keeps the current
    // document's lexical scopes independent from external declarations.
    const externalJavaScriptContexts = (externalContexts ?? [])
      .map(context => ({ id: context?.id, data: context?.languages?.javascript }))
      .filter(context => context.data && typeof context.data === 'object');
    const externalSymbols = externalJavaScriptContexts.flatMap(context =>
      Array.isArray(context.data.symbols) ? context.data.symbols : []
    );
    const externalMemberIndexes = externalJavaScriptContexts
      .map(context => context.data.memberIndex ?? context.data.analysis?.memberIndex)
      .filter(index => index && typeof index === 'object');
    const resolvedMemberIndex = externalMemberIndexes.length
      ? {
          ...(memberIndex ?? {}),
          classes: [
            ...(memberIndex?.classes ?? []),
            ...externalMemberIndexes.flatMap(index => index.classes ?? [])
          ],
          instances: Object.assign(
            {},
            ...externalMemberIndexes.map(index => index.instances ?? {}),
            memberIndex?.instances ?? {}
          )
        }
      : memberIndex;
    // Current-document bindings are appended last so they shadow external
    // declarations with the same name during receiver resolution.
    const resolverSymbols = [...symbols, ...externalSymbols];
    const classDirectBody = completionContext.insideClass && !completionContext.insideFunction;
    const context = Object.freeze({
      source, before, position, prefix, tokens, significant, previous, ast, language, extensions,
      previousWord: previous?.value ?? '',
      linePrefix: before.slice(before.lastIndexOf('\n') + 1),
      completionContext,
      symbols: visibleSymbols
    });

    const symbolByName = new Map([...externalSymbols, ...symbols].map(symbol => [symbol.name, symbol]));
    const candidates = [];
    const priorities = language?.completion?.priorities ?? {};
    const lastSignificant = significant.at(-1);
    // The JavaScript lexer reclassifies names after a dot as "property".
    // Treat every identifier-like token as a possible partial member name.
    const memberTokenTypes = new Set([
      'identifier', 'className', 'property', 'function',
      'contextualKeyword', 'keyword', 'constant'
    ]);
    const memberAccess = language?.completion?.memberAccess ?? ['.', '?.'];
    const isMemberSeparator = token => memberAccess.includes(token?.value);
    const hasMemberPrefix = memberTokenTypes.has(lastSignificant?.type) &&
      isMemberSeparator(significant.at(-2));
    const dot = hasMemberPrefix ? significant.at(-2) :
      isMemberSeparator(lastSignificant) ? lastSignificant : null;
    if (dot) {
      const memberNames = [];
      const functionMembers = new Set();
      const classInfo = name => resolvedMemberIndex?.classes?.find(item => item.name === name) ?? null;
      const addClassMembers = (info, mode = 'instance', includeInherited = true, includeFields = true) => {
        const seen = new Set();
        let current = info;
        while (current && !seen.has(current.name)) {
          seen.add(current.name);
          const names = mode === 'static' ? current.static : current.instance;
          const functions = mode === 'static' ? current.staticFunctions : current.instanceFunctions;
          memberNames.push(...(names ?? []));
          for (const name of functions ?? []) functionMembers.add(name);
          if (includeFields && mode === 'instance' && current === info) memberNames.push(...(current.instanceFields ?? []));
          if (!includeInherited) break;
          current = classInfo(current.superClass);
        }
      };

      const receiver = MemberResolver.findReceiver(ast, dot.start);
      if (receiver?.type === 'ThisExpression' || receiver?.type === 'Super') {
        if (completionContext.insideClass && completionContext.insideFunction) {
          const stack = [];
          for (let i = 0; i < significant.length - 2; i++) {
            const token = significant[i];
            if (token.value === '{') {
              let boundary = i - 1;
              while (boundary >= 0 && !['{','}',';'].includes(significant[boundary].value)) boundary--;
              const header = significant.slice(boundary + 1, i);
              const classIndex = header.findIndex(item => item.value === 'class');
              stack.push(classIndex >= 0 ? (header[classIndex + 1]?.value ?? null) : null);
            } else if (token.value === '}') stack.pop();
          }
          const className = [...stack].reverse().find(Boolean);
          const currentClass = classInfo(className);
          if (receiver.type === 'ThisExpression') addClassMembers(currentClass, 'instance');
          else addClassMembers(classInfo(currentClass?.superClass), 'instance', true, false);
        }
      } else {
        const resolved = receiver
          ? MemberResolver.resolve(ast, receiver, { memberIndex: resolvedMemberIndex, symbols: resolverSymbols })
          : null;
        if (resolved?.kind === 'object' || resolved?.kind === 'class-instance' || resolved?.kind === 'builtin') {
          for (const member of resolved.members ?? []) {
            memberNames.push(member.name);
            if (member.kind === 'function') functionMembers.add(member.name);
          }
        } else if (resolved?.kind === 'class') {
          addClassMembers(classInfo(resolved.name), 'static');
        }
      }

      for (const name of [...new Set(memberNames)]) {
        candidates.push({
          label: name, insertText: name,
          kind: functionMembers.has(name) ? 'function' : 'property',
          detail: functionMembers.has(name) ? 'Method' : 'Property',
          priority: priorities.member ?? 120, _priority: -10
        });
      }
    }
    let contextMatched = false;
    let showWithoutPrefix = false;
    for (const rule of [...(language?.completion?.rules ?? lexer?.completionRules ?? []), ...(extensions?.getCompletionRules?.({ source, position, tokens, language }) ?? [])]) {
      // Member access is a distinct syntactic context. Only meta-property
      // rules may contribute keyword-like candidates after a dot.
      if (dot && !['import-meta-property', 'new-target-property'].includes(rule.id)) continue;
      if (classDirectBody && !['class-constructor', 'class-static'].includes(rule.id)) continue;
      if (typeof rule.match !== 'function' || !rule.match(context)) continue;
      contextMatched = true;
      if (rule.showWithoutPrefix) showWithoutPrefix = true;
      const values = typeof rule.items === 'function' ? rule.items(context) : rule.items;
      for (const item of values ?? []) candidates.push({
        ...item,
        priority: Number.isFinite(item.priority)
          ? item.priority
          : priorities[item.priorityGroup ?? item.kind] ?? priorities.snippet ?? 45,
        _priority: rule.priority ?? 0
      });
    }

    if (classDirectBody && !dot && (prefix || force) &&
        'this'.startsWith(prefix.toLowerCase())) {
      candidates.push({
        label: 'this', insertText: 'this', kind: 'keyword',
        detail: 'Current instance', priority: priorities.keyword ?? 70, _priority: 0
      });
    }

    if ((prefix || force) && !dot && !classDirectBody && context.previousWord !== 'extends') {
      for (const keyword of language?.completion?.keywords ?? lexer?.keywords ?? []) {
        if (keyword === 'super' && !completionContext.insideClass) continue;
        if (['const', 'let', 'var', 'return', 'break', 'continue'].includes(keyword) &&
            completionContext.insideClass && !completionContext.insideFunction) continue;
        candidates.push({
          label: keyword, insertText: keyword, kind: 'keyword', detail: 'Keyword',
          priority: priorities.keyword ?? 70, _priority: 30
        });
      }
      for (const keyword of language?.completion?.contextualKeywords ?? lexer?.contextualKeywords ?? []) candidates.push({
        label: keyword, insertText: keyword, kind: 'keyword', detail: 'Contextual keyword',
        priority: priorities.contextualKeyword ?? 65, _priority: 35
      });
      for (const literal of language?.completion?.literals ?? lexer?.literals ?? []) candidates.push({
        label: literal, insertText: literal, kind: 'constant', detail: 'Literal',
        priority: priorities.literal ?? 55, _priority: 20
      });
      for (const name of language?.completion?.globals ?? lexer?.globals ?? []) candidates.push({
        label: name, insertText: name, kind: 'global', detail: 'JavaScript global',
        priority: priorities.global ?? 20, _priority: 15
      });
      for (const symbol of visibleSymbols) {
        if (!symbol?.name) continue;
        const initializer = getBindingInitializer(symbol, symbols, symbolByName);
        const isFunction = ['function', 'function-name'].includes(symbol.kind) ||
          ['FunctionExpression', 'ArrowFunctionExpression'].includes(initializer?.type);
        const isClass = ['class', 'class-name'].includes(symbol.kind) ||
          initializer?.type === 'ClassExpression';
        candidates.push({
          label: symbol.name, insertText: symbol.name,
          kind: isFunction ? 'function'
            : isClass ? 'class'
            : symbol.kind === 'param' ? 'parameter'
            : 'variable',
          detail: isFunction && symbol.kind === 'const'
            ? 'function'
            : symbol.kind,
          priority: (scopeDistance?.get(symbol.scopeId) ?? 0) === 0
            ? priorities.local ?? 110
            : (priorities.outerScope ?? 95) - (scopeDistance?.get(symbol.scopeId) ?? 1) * (priorities.scopeDistancePenalty ?? 3),
          _priority: 10
        });
      }
      const localNames = new Set(symbols.map(symbol => symbol?.name).filter(Boolean));
      for (const symbol of externalSymbols) {
        if (!symbol?.name || localNames.has(symbol.name)) continue;
        const initializer = getBindingInitializer(symbol, resolverSymbols, symbolByName);
        const isFunction = ['function', 'function-name'].includes(symbol.kind) ||
          ['FunctionExpression', 'ArrowFunctionExpression'].includes(initializer?.type);
        const isClass = ['class', 'class-name'].includes(symbol.kind) ||
          initializer?.type === 'ClassExpression';
        candidates.push({
          label: symbol.name, insertText: symbol.name,
          kind: isFunction ? 'function' : isClass ? 'class' : 'variable',
          detail: symbol.kind ?? 'External symbol',
          priority: priorities.outerScope ?? 95,
          _priority: 9
        });
      }
    }

    const items = new Map();
    for (const item of candidates) {
      if (!item?.label || !item.insertText) continue;
      if (prefix && !item.label.toLocaleLowerCase().startsWith(prefix.toLocaleLowerCase())) continue;
      if (item.label === prefix && !['variable', 'parameter', 'function', 'class'].includes(item.kind)) continue;
      const old = items.get(item.label);
      if (!old || (item.priority ?? 0) > (old.priority ?? 0) ||
          ((item.priority ?? 0) === (old.priority ?? 0) && (item._priority ?? 0) < (old._priority ?? 0))) {
        items.set(item.label, Object.freeze({
          label: item.label, insertText: item.insertText,
          kind: item.kind ?? 'text', detail: item.detail ?? '',
          priority: Number.isFinite(item.priority) ? item.priority : 0,
          ...(Number.isInteger(item.cursorOffset) ? { cursorOffset: item.cursorOffset } : {}),
          ...(Number.isInteger(item.replaceFrom) ? { replaceFrom: item.replaceFrom } : {}),
          ...(Number.isInteger(item.replaceTo) ? { replaceTo: item.replaceTo } : {}),
          ...(typeof item.extension === 'string' ? { extension: item.extension } : {})
        }));
      }
    }
    const sortCandidates = language?.completion?.sort;
    const result = [...items.values()].sort((a, b) =>
      typeof sortCandidates === 'function'
        ? sortCandidates(a, b, context)
        : (b.priority - a.priority) || a.label.localeCompare(b.label)
    ).slice(0, Math.max(1, limit));

    return Object.freeze({
      items: Object.freeze(result), prefix,
      from: position - prefix.length, to: position,
      // Automatic completion requires actual typed text. Empty-prefix
      // suggestions are reserved for an explicit Ctrl+Space request.
      shouldShow: result.length > 0 && (Boolean(prefix) || showWithoutPrefix || force || Boolean(dot))
    });
  }
}
export default JavaScriptCompletionProvider;
