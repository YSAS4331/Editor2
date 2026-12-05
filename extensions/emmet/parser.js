function readUntil(source, state, stops) {
  const start = state.index;
  while (state.index < source.length && !stops.includes(source[state.index])) state.index++;
  return source.slice(start, state.index);
}

function resolveAlias(name, type, aliases) {
  const alias = aliases.find(item => item?.type === type && item.name === name);
  return typeof alias?.value === 'string' ? alias.value : name;
}

function cloneNode(node, parent = null) {
  const copy = {
    ...node,
    classes: [...node.classes],
    attributes: node.attributes.map(item => ({ ...item })),
    tabStops: (node.tabStops ?? []).map(item => ({ ...item })),
    children: [],
    parent
  };
  copy.children = node.children.map(child => cloneNode(child, copy));
  return copy;
}

function parseText(source, state) {
  const text = [];
  const tabStops = [];
  let depth = 1;
  while (state.index < source.length && depth > 0) {
    if (source[state.index] === '$' && source[state.index + 1] === '{') {
      const match = source.slice(state.index).match(/^\$\{(\d+)(?::([^{}]*))?\}/);
      if (match) {
        const index = Number(match[1]);
        const value = match[2] ?? '';
        const start = text.join('').length;
        text.push(value);
        tabStops.push({ index, start, end: start + value.length, explicit: true });
        state.index += match[0].length;
        continue;
      }
    }

    const char = source[state.index++];
    if (char === '{') {
      depth++;
      text.push(char);
    } else if (char === '}') {
      depth--;
      if (depth > 0) text.push(char);
    } else {
      text.push(char);
    }
  }
  if (depth !== 0) throw new SyntaxError('Unclosed text node');

  const value = text.join('');
  if (!value.length && !tabStops.length) {
    tabStops.push({ index: null, start: 0, end: 0, explicit: false });
  }
  return { text: value, tabStops, hasText: true };
}

function parseElement(source, state, options) {
  let tag = '';
  if (/[A-Za-z]/.test(source[state.index] ?? '')) {
    tag = readUntil(source, state, '#.[{*: >+^)');
    tag = resolveAlias(tag, 'tag', options.aliases);
    if (options.known?.size && !options.known.has(tag)) {
      throw new SyntaxError(`Unknown tag: ${tag}`);
    }
  }
  const node = {
    tag: tag || 'div', id: '', classes: [], attributes: [],
    text: '', hasText: false, tabStops: [], children: [], parent: null, count: 1
  };

  while (state.index < source.length) {
    const char = source[state.index];
    if (char === '#' || char === '.') {
      state.index++;
      const value = readUntil(source, state, '#.[{*: >+^)');
      if (!value) throw new SyntaxError('Expected an id or class name');
      if (char === '#') node.id = resolveAlias(value, 'id', options.aliases);
      else node.classes.push(resolveAlias(value, 'class', options.aliases));
    } else if (char === '[') {
      state.index++;
      const raw = readUntil(source, state, ']');
      if (source[state.index] !== ']') throw new SyntaxError('Unclosed attribute list');
      state.index++;
      for (const part of raw.trim().split(/\s+/).filter(Boolean)) {
        const match = part.match(/^([\w:-]+)(?:=(.*))?$/);
        if (!match) throw new SyntaxError('Invalid attribute');
        let value = match[2];
        if (value === undefined) value = null;
        else if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
        else if (!value) value = '';
        node.attributes.push({ name: match[1], value });
      }
    } else if (char === '{') {
      state.index++;
      Object.assign(node, parseText(source, state));
    } else if (char === ':') {
      state.index++;
      const type = readUntil(source, state, '#.[{*: >+^)');
      if (!type) throw new SyntaxError('Expected input type');
      node.attributes.push({ name: 'type', value: type });
    } else if (char === '*') {
      state.index++;
      const count = readUntil(source, state, '>+^)');
      if (!/^\d+$/.test(count) || Number(count) < 1 || Number(count) > 100) throw new SyntaxError('Invalid repetition count');
      node.count = Number(count);
      break;
    } else break;
  }
  return node;
}

export function parseEmmet(source, options = {}) {
  const tags = options.tags ?? {};
  const known = new Set(tags.known ?? []);
  const aliases = Array.isArray(options.aliases) ? options.aliases : [];
  const normalized = { known, aliases };
  const value = String(source ?? '').trim();
  if (!value) throw new SyntaxError('Empty abbreviation');

  const hasOperator = /[>+^#.[{*(:]/.test(value);
  if (options.requireOperator && !hasOperator) throw new SyntaxError('An Emmet operator is required');
  const isKnownAlias = aliases.some(item => item?.type === 'tag' && item.name === value);
  if (!options.requireOperator && known.size && !hasOperator && !known.has(value) && !isKnownAlias) {
    throw new SyntaxError('Unknown bare tag abbreviation');
  }

  const state = { index: 0 };
  const roots = [];
  let parent = null;
  let last = null;

  while (state.index < value.length) {
    const char = value[state.index];
    if (/\s/.test(char)) { state.index++; continue; }
    if (char === '>') {
      if (!last) throw new SyntaxError('Missing parent element');
      parent = last;
      last = null;
      state.index++;
      continue;
    }
    if (char === '+') {
      parent = last?.parent ?? null;
      last = null;
      state.index++;
      continue;
    }
    if (char === '^') {
      parent = parent?.parent ?? null;
      last = null;
      state.index++;
      continue;
    }
    if (char === '(') {
      state.index++;
      const groupStart = state.index;
      let depth = 1;
      while (state.index < value.length && depth) {
        if (value[state.index] === '(') depth++;
        else if (value[state.index] === ')') depth--;
        if (depth) state.index++;
      }
      if (depth) throw new SyntaxError('Unclosed group');
      const group = parseEmmet(value.slice(groupStart, state.index), options);
      state.index++;
      const countMatch = value.slice(state.index).match(/^\*(\d+)/);
      const count = countMatch ? Math.min(100, Number(countMatch[1])) : 1;
      if (countMatch) state.index += countMatch[0].length;
      const copies = [];
      for (let i = 0; i < count; i++) copies.push(...group.map(node => cloneNode(node)));
      for (const node of copies) {
        node.parent = parent;
        if (parent) parent.children.push(node);
        else roots.push(node);
      }
      last = copies.at(-1) ?? last;
      continue;
    }

    const node = parseElement(value, state, normalized);
    const copies = Array.from({ length: node.count }, (_, index) => ({
      ...node,
      id: node.id ? (node.count > 1 ? node.id + (index + 1) : node.id) : '',
      classes: [...node.classes],
      attributes: node.attributes.map(item => ({ ...item })),
      tabStops: node.tabStops.map(item => ({ ...item })),
      children: [],
      parent
    }));
    for (const copy of copies) {
      if (parent) parent.children.push(copy);
      else roots.push(copy);
    }
    last = copies.at(-1);
    if (state.index < value.length && !'>+^)'.includes(value[state.index]) && !/\s/.test(value[state.index])) {
      throw new SyntaxError('Unexpected abbreviation token');
    }
  }
  if (!roots.length) throw new SyntaxError('Empty abbreviation');
  return roots;
}
