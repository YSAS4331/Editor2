const VOID_ELEMENTS = new Set([
  'area','base','br','col','embed','hr','img','input','link','meta',
  'param','source','track','wbr'
]);

function readUntil(source, state, stops) {
  const start = state.index;
  while (state.index < source.length && !stops.includes(source[state.index])) {
    if (source[state.index] === '\\' && state.index + 1 < source.length) state.index += 2;
    else state.index++;
  }
  return source.slice(start, state.index).replace(/\\([\\.#{}[\\]()>+^*])/g, '$1');
}

function parseElement(source, state) {
  let tag = '';
  if (/[A-Za-z]/.test(source[state.index] ?? '')) {
    tag = readUntil(source, state, '#.[{* >+^)');
  }
  const node = { tag: tag || 'div', id: '', classes: [], attributes: [], text: '', children: [], parent: null, count: 1 };

  while (state.index < source.length) {
    const char = source[state.index];
    if (char === '#' || char === '.') {
      state.index++;
      const value = readUntil(source, state, '#.[{* >+^)');
      if (!value) throw new SyntaxError('Expected an id or class name');
      if (char === '#') node.id = value;
      else node.classes.push(value);
    } else if (char === '[') {
      state.index++;
      const raw = readUntil(source, state, ']');
      if (source[state.index] !== ']') throw new SyntaxError('Unclosed attribute list');
      state.index++;
      for (const part of raw.trim().split(/\\s+(?![^\\[]*\\])/).filter(Boolean)) {
        const match = part.match(/^([\\w:-]+)(?:=(.*))?$/);
        if (!match) throw new SyntaxError('Invalid attribute');
        let value = match[2];
        if (value === undefined) value = null;
        else if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
        else if (!value) value = '';
        node.attributes.push({ name: match[1], value });
      }
    } else if (char === '{') {
      state.index++;
      node.text = readUntil(source, state, '}');
      if (source[state.index] !== '}') throw new SyntaxError('Unclosed text node');
      state.index++;
    } else if (char === ':') {
      state.index++;
      const type = readUntil(source, state, '#.[{* >+^)');
      if (!type) throw new SyntaxError('Expected input type');
      node.attributes.push({ name: 'type', value: type });
    } else if (char === '*') {
      state.index++;
      const count = readUntil(source, state, '>+^)');
      if (!/^\\d+$/.test(count) || Number(count) < 1 || Number(count) > 100) throw new SyntaxError('Invalid repetition count');
      node.count = Number(count);
      break;
    } else break;
  }
  return node;
}

export function parseEmmet(source) {
  const state = { index: 0 };
  const roots = [];
  let parent = null;
  let last = null;
  const stack = [];

  while (state.index < source.length) {
    const char = source[state.index];
    if (/\\s/.test(char)) { state.index++; continue; }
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
      while (state.index < source.length && depth) {
        if (source[state.index] === '(') depth++;
        else if (source[state.index] === ')') depth--;
        if (depth) state.index++;
      }
      if (depth) throw new SyntaxError('Unclosed group');
      const groupSource = source.slice(groupStart, state.index);
      state.index++;
      const group = parseEmmet(groupSource);
      const countMatch = source.slice(state.index).match(/^\*(\d+)/);
      const count = countMatch ? Math.min(100, Number(countMatch[1])) : 1;
      if (countMatch) state.index += countMatch[0].length;
      const copies = [];
      for (let i = 0; i < count; i++) {
        const clone = structuredClone(group);
        copies.push(...clone);
      }
      for (const node of copies) {
        node.parent = parent;
        if (parent) parent.children.push(node);
        else roots.push(node);
      }
      last = copies.at(-1) ?? last;
      continue;
    }

    const node = parseElement(source, state);
    const copies = Array.from({ length: node.count }, (_, index) => ({
      ...node, id: node.id ? (node.count > 1 ? node.id + (index + 1) : node.id) : '',
      classes: [...node.classes], attributes: node.attributes.map(item => ({ ...item })),
      children: [], parent
    }));
    for (const copy of copies) {
      if (parent) parent.children.push(copy);
      else roots.push(copy);
    }
    last = copies.at(-1);
    if (state.index < source.length && !'>+^)'.includes(source[state.index]) && !/\\s/.test(source[state.index])) {
      throw new SyntaxError('Unexpected abbreviation token');
    }
  }
  if (!roots.length) throw new SyntaxError('Empty abbreviation');
  return roots;
}

export { VOID_ELEMENTS };
