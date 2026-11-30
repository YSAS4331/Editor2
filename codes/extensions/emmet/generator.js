function escapeAttribute(value) {
  return String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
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
  const isEmpty = !node.children.length && !node.text;

  if (isVoid || (options.selfClosingSlash && isEmpty)) {
    const result = indent + opening + (options.selfClosingSlash ? ' />' : '>');
    if (state.cursorOffset == null && !isVoid) state.cursorOffset = baseOffset + indent.length + result.trimStart().length;
    return result;
  }

  const openTag = opening + '>';
  const children = node.children.map(child =>
    renderNode(child, depth + 1, unit, state, options, baseOffset + indent.length + openTag.length + 1)
  );
  if (isEmpty) {
    const result = indent + openTag + '</' + tag + '>';
    if (state.cursorOffset == null) state.cursorOffset = baseOffset + indent.length + openTag.length;
    return result;
  }
  if (!children.length) {
    const result = indent + openTag + node.text + '</' + tag + '>';
    if (state.cursorOffset == null) state.cursorOffset = baseOffset + indent.length + openTag.length + node.text.length;
    return result;
  }
  const body = node.text ? [unit.repeat(depth + 1) + node.text, ...children] : children;
  return indent + openTag + '\n' + body.join('\n') + '\n' + indent + '</' + tag + '>';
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
  const state = { cursorOffset: null };
  const rendered = [];
  let offset = 0;
  for (const node of nodes) {
    const output = renderNode(node, 0, indent, state, options, offset);
    rendered.push(output);
    offset += output.length + 1;
  }
  const text = rendered.join('\n');
  return Object.freeze({ text, cursorOffset: state.cursorOffset ?? text.length });
}
