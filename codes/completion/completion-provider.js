/**
 * CompletionProvider — context-aware, language-agnostic completion.
 * Lexers can describe grammar-aware completion rules without coupling
 * the editor UI to a particular programming language.
 */
export class CompletionProvider {
  static complete({ lexer = null, symbols = [], memberIndex = null, source = '', position = source.length, limit = 30, force = false } = {}) {
    const before = source.slice(0, position);
    const match = before.match(/[$_\p{ID_Continue}]+$/u);
    const prefix = match?.[0] ?? '';
    const tokens = lexer?.tokenize?.(source) ?? [];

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
    const completionContext = lexer?.getCompletionContext?.(significant) ?? Object.freeze({
      insideClass: false,
      insideFunction: false,
      insideConstructor: false
    });
    const visibleSymbols = symbols.filter(symbol =>
      !(completionContext.insideClass && !completionContext.insideFunction && symbol.kind === 'param')
    );
    const classDirectBody = completionContext.insideClass && !completionContext.insideFunction;
    const context = Object.freeze({
      source, before, position, prefix, tokens, significant, previous,
      previousWord: previous?.value ?? '',
      linePrefix: before.slice(before.lastIndexOf('\n') + 1),
      completionContext,
      symbols: visibleSymbols
    });

    const candidates = [];
    const lastSignificant = significant.at(-1);
    // The JavaScript lexer reclassifies names after a dot as "property".
    // Treat every identifier-like token as a possible partial member name.
    const memberTokenTypes = new Set([
      'identifier', 'className', 'property', 'function',
      'contextualKeyword', 'keyword', 'constant'
    ]);
    const isMemberSeparator = token => token?.value === '.' || token?.value === '?.';
    const hasMemberPrefix = memberTokenTypes.has(lastSignificant?.type) &&
      isMemberSeparator(significant.at(-2));
    const dot = hasMemberPrefix ? significant.at(-2) :
      isMemberSeparator(lastSignificant) ? lastSignificant : null;
    if (dot) {
      // Read the complete dotted receiver (a.b.c), not just its final token.
      const path = [];
      let cursor = significant.length - (hasMemberPrefix ? 3 : 2);
      while (cursor >= 0 && memberTokenTypes.has(significant[cursor]?.type)) {
        path.unshift(significant[cursor].value);
        if (cursor < 2 || significant[cursor - 1]?.value !== '.') break;
        cursor -= 2;
      }
      const baseName = path.shift();
      const memberNames = [];
      const functionMembers = new Set();
      const classInfo = name => memberIndex?.classes?.find(item => item.name === name) ?? null;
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
      const resolveShape = (name, segments = []) => {
        let shape = memberIndex?.objects?.[name] ?? null;
        let className = memberIndex?.instances?.[name] ?? null;
        for (const segment of segments) {
          if (shape) {
            const item = shape.find(member => member.name === segment);
            shape = item?.object ?? null;
            className = item?.className ?? null;
          } else if (className) {
            const info = classInfo(className);
            // Class members may themselves be initialized to object literals only
            // when represented by a known field; no speculative shape is inferred.
            className = null;
          } else return null;
        }
        return { shape, className };
      };
      if (baseName === 'this' || baseName === 'super') {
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
          if (baseName === 'this') {
            addClassMembers(currentClass, 'instance');
          } else {
            // super resolves against the superclass prototype, not instance fields.
            addClassMembers(classInfo(currentClass?.superClass), 'instance', true, false);
          }
        }
      } else {
        // Support the common fluent pattern where an object method returns this:
        // builder.step1(). -> resolve back to builder's known object shape.
        const fluentMatch = before.match(/([$\p{ID_Start}][$\p{ID_Continue}]*)\.([$\p{ID_Start}][$\p{ID_Continue}]*)\(\)\.[_$\p{ID_Continue}]*$/u);
        const fluentShape = fluentMatch
          ? memberIndex?.objects?.[fluentMatch[1]]?.find(member =>
              member.name === fluentMatch[2] && member.returnsThis
            ) ? memberIndex.objects[fluentMatch[1]] : null
          : null;
        const resolved = fluentShape
          ? { shape: fluentShape, className: null }
          : baseName ? resolveShape(baseName, path) : null;
        if (resolved?.shape) {
          for (const member of resolved.shape) {
            memberNames.push(member.name);
            if (member.kind === 'function') functionMembers.add(member.name);
          }
        } else if (resolved?.className) {
          addClassMembers(classInfo(resolved.className), 'instance');
        } else if (!path.length) {
          const info = classInfo(baseName);
          if (info) addClassMembers(info, 'static');
        }
      }
      for (const name of [...new Set(memberNames)]) {
        candidates.push({
          label: name, insertText: name,
          kind: functionMembers.has(name) ? 'function' : 'property',
          detail: functionMembers.has(name) ? 'Method' : 'Property', _priority: -10
        });
      }
    }
    let contextMatched = false;
    let showWithoutPrefix = false;
    for (const rule of lexer?.completionRules ?? []) {
      if (classDirectBody && !['class-constructor', 'class-static'].includes(rule.id)) continue;
      if (typeof rule.match !== 'function' || !rule.match(context)) continue;
      contextMatched = true;
      if (rule.showWithoutPrefix) showWithoutPrefix = true;
      const values = typeof rule.items === 'function' ? rule.items(context) : rule.items;
      for (const item of values ?? []) candidates.push({ ...item, _priority: rule.priority ?? 0 });
    }

    if (classDirectBody && !dot && (prefix || force) &&
        'this'.startsWith(prefix.toLowerCase())) {
      candidates.push({
        label: 'this', insertText: 'this', kind: 'keyword',
        detail: 'Current instance', _priority: 0
      });
    }

    if ((prefix || force) && !dot && !classDirectBody && context.previousWord !== 'extends') {
      for (const keyword of lexer?.keywords ?? []) {
        if (keyword === 'super' && !completionContext.insideClass) continue;
        if (['const', 'let', 'var', 'return', 'break', 'continue'].includes(keyword) &&
            completionContext.insideClass && !completionContext.insideFunction) continue;
        candidates.push({
          label: keyword, insertText: keyword, kind: 'keyword', detail: 'Keyword', _priority: 30
        });
      }
      for (const keyword of lexer?.contextualKeywords ?? []) candidates.push({
        label: keyword, insertText: keyword, kind: 'keyword', detail: 'Contextual keyword', _priority: 35
      });
      for (const literal of lexer?.literals ?? []) candidates.push({
        label: literal, insertText: literal, kind: 'constant', detail: 'Literal', _priority: 20
      });
      for (const name of lexer?.globals ?? []) candidates.push({
        label: name, insertText: name, kind: 'variable', detail: 'JavaScript global', _priority: 15
      });
      for (const symbol of visibleSymbols) {
        if (!symbol?.name) continue;
        candidates.push({
          label: symbol.name, insertText: symbol.name,
          kind: ['function', 'function-name'].includes(symbol.kind) ||
            ['FunctionExpression', 'ArrowFunctionExpression'].includes(symbol.initializer?.type)
              ? 'function'
              : ['class', 'class-name'].includes(symbol.kind) ||
                symbol.initializer?.type === 'ClassExpression' ? 'class'
              : symbol.kind === 'param' ? 'parameter'
              : 'variable',
          detail: symbol.kind === 'const' &&
            ['FunctionExpression', 'ArrowFunctionExpression'].includes(symbol.initializer?.type)
              ? 'function'
              : symbol.kind,
          _priority: 10
        });
      }
    }

    const items = new Map();
    for (const item of candidates) {
      if (!item?.label || !item.insertText) continue;
      if (prefix && !item.label.toLocaleLowerCase().startsWith(prefix.toLocaleLowerCase())) continue;
      if (item.label === prefix && !['variable', 'parameter', 'function', 'class'].includes(item.kind)) continue;
      const old = items.get(item.label);
      if (!old || item._priority < old._priority) items.set(item.label, Object.freeze({
        label: item.label, insertText: item.insertText,
        kind: item.kind ?? 'text', detail: item.detail ?? ''
      }));
    }
    const rank = { variable: 0, parameter: 0, function: 1, class: 2, snippet: 3, keyword: 4, constant: 5 };
    const result = [...items.values()].sort((a,b) =>
      (rank[a.kind] ?? 9) - (rank[b.kind] ?? 9) || a.label.localeCompare(b.label)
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
export default CompletionProvider;
