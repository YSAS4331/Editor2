function escapeAttribute(value) {
  return String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

function collectTabStops(nodes, result = []) {
  for (const node of nodes) {
    for (const stop of node.tabStops ?? []) result.push(stop.index);
    collectTabStops(node.children ?? [], result);
  }
  return result;
}

function renderNode(node, depth, unit, state, options, baseOffset = 0) {
  const indent = unit.repeat(depth);
  const tag = node.tag;
  const attrs = [];
  if (node.id) attrs.push('id="' + escapeAttribute(node.id) + '"');
  if (node.classes.length) attrs.push(options.classAttrName + '="' + escapeAttribute(node.classes.join(' ')) + '"');
  for (const attr of node.attributes) {
    attrs.push(attr.value === null ? attr.name : attr.name + '="' + escapeAttribute(attr.value) + '"');
  }
  const opening = '<' + tag + (attrs.length ? ' ' + attrs.join(' ') : '');
  const isVoid = options.voidTags.has(tag.toLowerCase());
  const isEmpty = !node.children.length && !node.hasText;

  if (isVoid || (options.selfClosingSlash && isEmpty)) {
    const result = indent + opening + (options.selfClosingSlash ? ' />' : '>');
    if (state.cursorOffset == null && !isVoid) state.cursorOffset = baseOffset + indent.length + result.trimStart().length;
    return result;
  }

  const openTag = opening + '>';
  const closeTag = '</' + tag + '>';

  if (node.hasText && !node.children.length) {
    const result = indent + openTag + node.text + closeTag;
    for (const stop of node.tabStops ?? []) {
      state.tabStops.push({
        index: stop.index,
        start: baseOffset + indent.length + openTag.length + stop.start,
        end: baseOffset + indent.length + openTag.length + stop.end,
        explicit: stop.explicit
      });
    }
    if (state.cursorOffset == null && !node.text.length) state.cursorOffset = baseOffset + indent.length + openTag.length;
    return result;
  }

  if (!node.children.length) {
    const result = indent + openTag + closeTag;
    if (state.cursorOffset == null) state.cursorOffset = baseOffset + indent.length + openTag.length;
    return result;
  }

  const childIndent = unit.repeat(depth + 1);
  const body = [];
  if (node.hasText) {
    body.push(childIndent + node.text);
    for (const stop of node.tabStops ?? []) {
      state.tabStops.push({
        index: stop.index,
        start: baseOffset + indent.length + openTag.length + 1 + childIndent.length + stop.start,
        end: baseOffset + indent.length + openTag.length + 1 + childIndent.length + stop.end,
        explicit: stop.explicit
      });
    }
  }
  for (const child of node.children) {
    body.push(renderNode(child, depth + 1, unit, state, options,
      baseOffset + indent.length + openTag.length + 1));
  }
  return indent + openTag + '\n' + body.join('\n') + '\n' + indent + closeTag;
}

export function generateHTML(nodes, {
  indent = '  ',
  tags = {},
  classAttrName = 'class',
  selfClosingSlash = false
} = {}) {
  const options = {
    voidTags: new Set(tags.void ?? []),
    classAttrName: String(classAttrName || 'class'),
    selfClosingSlash: Boolean(selfClosingSlash)
  };
  const explicit = collectTabStops(nodes).filter(Number.isInteger);
  const maxExplicit = explicit.length ? Math.max(...explicit) : 0;
  const state = { cursorOffset: null, tabStops: [], nextImplicit: maxExplicit + 1 };
  const rendered = [];
  let offset = 0;
  for (const node of nodes) {
    const output = renderNode(node, 0, indent, state, options, offset);
    rendered.push(output);
    offset += output.length + 1;
  }
  const text = rendered.join('\n');
  const selections = state.tabStops
    .map(stop => ({ ...stop, index: Number.isInteger(stop.index) ? stop.index : state.nextImplicit++ }))
    .sort((a, b) => a.index - b.index)
    .map(({ start, end }) => ({ start, end }));
  return Object.freeze({
    text,
    cursorOffset: state.cursorOffset ?? text.length,
    ...(selections.length ? { selections: Object.freeze(selections) } : {})
  });
}
