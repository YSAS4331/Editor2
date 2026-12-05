import { Parser } from './parser.js';

function freezeNode(node) {
  if (Array.isArray(node.children)) {
    for (const child of node.children) freezeNode(child);
    Object.freeze(node.children);
  }
  return Object.freeze(node);
}

export class MarkdownParser extends Parser {
  static langMap = ['markdown', 'md'];

  static parse(tokens = [], source = '') {
    if (typeof source !== 'string' || !Array.isArray(tokens)) {
      throw new TypeError('MarkdownParser.parse expects tokens and source');
    }
    const children = [];
    const diagnostics = [];
    let lineTokens = [];
    const toInlineNode = token => {
      const raw = token.value;
      if (token.type === 'strong' || token.type === 'emphasis' || token.type === 'code') {
        const delimiter = token.type === 'strong' ? 2 : 1;
        return {
          type: token.type === 'code' ? 'CodeSpan' : token.type === 'strong' ? 'Strong' : 'Emphasis',
          start: token.start, end: token.end,
          value: token.type === 'code' ? raw.replace(/^\`+|\`+$/g, '') : raw.slice(delimiter, -delimiter)
        };
      }
      if (token.type === 'link' || token.type === 'image') {
        const match = raw.match(/^!?\[([^\]]*)\]\(([^\s)]+)(?:\s+"([^"]*)")?\)$/);
        return {
          type: token.type === 'link' ? 'Link' : 'Image',
          start: token.start, end: token.end,
          label: match?.[1] ?? raw, destination: match?.[2] ?? '', title: match?.[3] ?? null
        };
      }
      return { type: 'Text', start: token.start, end: token.end, value: raw };
    };
    const flush = () => {
      if (!lineTokens.length) return;
      const first = lineTokens[0], last = lineTokens.at(-1), marker = first.type;
      if (marker === 'thematic-break') {
        children.push({ type: 'ThematicBreak', start: first.start, end: last.end });
      } else {
        const heading = marker === 'heading-marker';
        const listItem = marker === 'list-marker';
        const quote = marker === 'quote-marker';
        const inlineTokens = (heading || listItem || quote) ? lineTokens.slice(1) : lineTokens;
        const inline = inlineTokens.filter(token => token.type !== 'newline').map(toInlineNode);
        const start = first.start, end = last.end;
        if (heading) children.push({ type: 'Heading', depth: first.level, start, end, children: inline });
        else if (listItem) children.push({ type: 'ListItem', ordered: Boolean(first.ordered), start, end, children: inline });
        else if (quote) children.push({ type: 'Blockquote', start, end, children: inline });
        else if (inline.length) children.push({ type: 'Paragraph', start, end, children: inline });
      }
      lineTokens = [];
    };
    for (const token of tokens) {
      if (token.type === 'code-block') {
        flush();
        children.push({
          type: 'CodeBlock', start: token.start, end: token.end,
          language: token.language, info: token.info,
          value: source.slice(token.contentStart, token.contentEnd), closed: token.closed
        });
      } else if (token.type === 'newline') {
        flush();
      } else {
        lineTokens.push(token);
      }
    }
    flush();
    return this.createResult(freezeNode({
      type: 'Document', start: 0, end: source.length, children
    }), diagnostics);
  }
}
export default MarkdownParser;
