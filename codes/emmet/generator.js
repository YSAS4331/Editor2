import { VOID_ELEMENTS } from './parser.js';

function escapeAttribute(value) {
  return String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

function renderNode(node, depth, unit, state, baseOffset = 0) {
  const indent = unit.repeat(depth);
  const tag = node.tag;
  const attrs = [];
  if (node.id) attrs.push('id="' + escapeAttribute(node.id) + '"');
  if (node.classes.length) attrs.push('class="' + escapeAttribute(node.classes.join(' ')) + '"');
  for (const attr of node.attributes) {
    attrs.push(attr.value === null ? attr.name : attr.name + '="' + escapeAttribute(attr.value) + '"');
  }
  const opening = '<' + tag + (attrs.length ? ' ' + attrs.join(' ') : '') + '>';
  if (VOID_ELEMENTS.has(tag.toLowerCase())) return indent + opening;
  const children = node.children.map(child => renderNode(child, depth + 1, unit, state, baseOffset + indent.length + opening.length + 1));
  if (!children.length && !node.text) {
    const result = indent + opening + '</' + tag + '>';
    if (state.cursorOffset == null) state.cursorOffset = baseOffset + indent.length + opening.length;
    return result;
  }
  if (!children.length) {
    const result = indent + opening + node.text + '</' + tag + '>';
    if (state.cursorOffset == null) state.cursorOffset = baseOffset + indent.length + opening.length + node.text.length;
    return result;
  }
  const body = node.text ? [unit.repeat(depth + 1) + node.text, ...children] : children;
  return indent + opening + '\n' + body.join('\n') + '\n' + indent + '</' + tag + '>';
}

export function generateHTML(nodes, { indent = '  ' } = {}) {
  const state = { cursorOffset: null };
  const rendered = [];
  let offset = 0;
  for (const node of nodes) {
    const output = renderNode(node, 0, indent, state, offset);
    rendered.push(output);
    offset += output.length + 1;
  }
  const text = rendered.join('\n');
  return Object.freeze({ text, cursorOffset: state.cursorOffset ?? text.length });
}
