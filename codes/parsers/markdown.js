import { Parser } from './parser.js';

const freeze = value => {
  if (Array.isArray(value.children)) {
    value.children.forEach(freeze);
    Object.freeze(value.children);
  }
  return Object.freeze(value);
};
const make = (type, start, end, extra = {}) => ({ type, start, end, ...extra });
const blank = line => /^[ \t]*$/.test(line.text);
const heading = line => line.text.match(/^ {0,3}(#{1,6})(?:[ \t]+|$)/);
const quote = line => line.text.match(/^ {0,3}>[ \t]?/);
const list = line => line.text.match(/^( {0,3})([-+*]|[0-9]{1,9}[.)])([ \t]+|$)/);
const fence = line => line.text.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
const rule = line => /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/.test(line.text);
const referenceDefinition = line => /^ {0,3}\[[^\]]+\]:/.test(line.text);

function splitLines(source) {
  const out = [];
  let start = 0;
  while (start < source.length) {
    const nl = source.indexOf('\n', start);
    const end = nl < 0 ? source.length : nl;
    out.push({ text: source.slice(start, end).replace(/\r$/, ''), start, end, next: nl < 0 ? end : nl + 1 });
    start = nl < 0 ? source.length : nl + 1;
  }
  if (!source.length || source.endsWith('\n')) out.push({ text: '', start: source.length, end: source.length, next: source.length });
  return out;
}

function parseInline(source, start, end, refs) {
  const out = [];
  let i = start, plain = start;
  const add = (type, a, b, extra = {}) => { if (b > a) out.push(make(type, a, b, extra)); };
  const flush = at => { if (at > plain) add('Text', plain, at, { value: source.slice(plain, at) }); };
  while (i < end) {
    const rest = source.slice(i, end);
    let m;
    if ((m = rest.match(/^(\*\*\*|___)(?=\S)([\s\S]*?\S)\1/))) {
      flush(i);
      const outerEnd = i + m[0].length;
      add('Emphasis', i, outerEnd, {
        children: [make('Strong', i + 1, outerEnd - 1, {
          children: [make('Text', i + 3, outerEnd - 3, { value: source.slice(i + 3, outerEnd - 3) })]
        })]
      });
      i = outerEnd; plain = i; continue;
    }
    if ((m = rest.match(/^(`+)([\s\S]*?)\1(?!`)/))) {
      const raw = m[2].replace(/\n/g, ' ');
      const value = raw.length > 1 && raw.startsWith(' ') && raw.endsWith(' ') && raw.trim() ? raw.slice(1, -1) : raw;
      flush(i); add('CodeSpan', i, i + m[0].length, { value });
      i += m[0].length; plain = i; continue;
    }
    if ((m = rest.match(/^\\([!"#$%&'()*+,\-./:;<=>?@\[\]\\^_{}|~])/))) {
      flush(i); add('Escape', i, i + m[0].length, { value: m[1] }); i += m[0].length; plain = i; continue;
    }
    if ((m = rest.match(/^(!?)\[([^\]]+)\]\((<[^>]*>|[^ )]+)(?:[ \t]+["']([^"']*)["'])?\)/))) {
      flush(i);
      add(m[1] ? 'Image' : 'Link', i, i + m[0].length, {
        label: m[2], destination: m[3].replace(/^<|>$/g, ''), title: m[4] ?? null,
        children: m[1] ? undefined : parseInline(source, i + 1, i + 1 + m[2].length, refs)
      });
      i += m[0].length; plain = i; continue;
    }
    if ((m = rest.match(/^(!?)\[([^\]]+)\](?:\[([^\]]*)\])?/))) {
      const key = (m[3] || m[2]).trim().toLowerCase().replace(/\s+/g, ' ');
      if (refs.has(key)) {
        const ref = refs.get(key);
        flush(i);
        add(m[1] ? 'Image' : 'Link', i, i + m[0].length, {
          label: m[2], destination: ref.destination, title: ref.title,
          children: m[1] ? undefined : parseInline(source, i + 1, i + 1 + m[2].length, refs)
        });
        i += m[0].length; plain = i; continue;
      }
    }
    if ((m = rest.match(/^<((?:https?:\/\/|mailto:)[^ >]+)>/i))) {
      flush(i); add('Autolink', i, i + m[0].length, { label: m[1], destination: m[1] });
      i += m[0].length; plain = i; continue;
    }
    if ((m = rest.match(/^(\*\*|__)(\S[\s\S]*?\S)\1/)) || (m = rest.match(/^(\*|_)(\S[^\n]*?\S)\1/))) {
      flush(i);
      add(m[1].length === 2 ? 'Strong' : 'Emphasis', i, i + m[0].length, {
        children: parseInline(source, i + m[1].length, i + m[0].length - m[1].length, refs)
      });
      i += m[0].length; plain = i; continue;
    }
    i++;
  }
  flush(end);
  return out;
}

export class MarkdownParser extends Parser {
  static langMap = ['markdown', 'md'];

  static parse(tokens = [], source = '') {
    if (!Array.isArray(tokens) || typeof source !== 'string') throw new TypeError('MarkdownParser.parse expects tokens and source');
    const lines = splitLines(source);
    const refs = new Map();
    for (const line of lines) {
      const m = line.text.match(/^ {0,3}\[([^\]]+)\]:[ \t]*<?([^\s>]+)>?(?:[ \t]+["'(]([^"')]+)["')])?[ \t]*$/);
      if (m) refs.set(m[1].trim().toLowerCase().replace(/\s+/g, ' '), { destination: m[2], title: m[3] ?? null });
    }

    const parseBlocks = (input, level = 0) => {
      const out = [];
      let i = 0;
      while (i < input.length) {
        const line = input[i];
        if (blank(line) || referenceDefinition(line)) { i++; continue; }
        const f = fence(line);
        if (f) {
          const marker = f[1], body = [];
          let j = i + 1, closed = false;
          for (; j < input.length; j++) {
            const close = input[j].text.match(/^ {0,3}(`+|~+)[ \t]*$/);
            if (close && close[1][0] === marker[0] && close[1].length >= marker.length) { closed = true; break; }
            body.push(input[j]);
          }
          const last = closed ? input[j] : input[Math.max(i, j - 1)];
          const info = f[2].trim();
          out.push(make('CodeBlock', line.start, last.next, {
            language: info.split(/[ \t]+/)[0] || null, info, fence: marker, closed,
            value: body.map(x => source.slice(x.start, x.end)).join('\n')
          }));
          i = closed ? j + 1 : input.length; continue;
        }
        const h = heading(line);
        if (h) {
          const start = line.start + h[0].length;
          const value = source.slice(start, line.end).replace(/[ \t]+#+[ \t]*$/, '');
          out.push(make('Heading', line.start, line.end, { depth: h[1].length, children: parseInline(source, start, start + value.length, refs) }));
          i++; continue;
        }
        if (rule(line)) { out.push(make('ThematicBreak', line.start, line.end)); i++; continue; }

        const q = quote(line);
        if (q) {
          const inner = [];
          let j = i;
          while (j < input.length) {
            const mark = quote(input[j]);
            if (!mark) break;
            inner.push({ ...input[j], text: input[j].text.slice(mark[0].length), start: input[j].start + mark[0].length });
            j++;
          }
          out.push(make('Blockquote', line.start, input[j - 1].next, { children: parseBlocks(inner, level + 1) }));
          i = j; continue;
        }

        const marker = list(line);
        if (marker && level < 12) {
          const ordered = /^[0-9]/.test(marker[2]);
          const items = [];
          let j = i;
          while (j < input.length) {
            const current = list(input[j]);
            if (!current || /^[0-9]/.test(current[2]) !== ordered) break;
            const indent = current[1].length;
            const firstStart = input[j].start + current[0].length;
            const itemLines = [{ ...input[j], text: input[j].text.slice(current[0].length), start: firstStart }];
            let k = j + 1;
            while (k < input.length && !blank(input[k])) {
              const next = list(input[k]);
              if (next && next[1].length <= indent) break;
              const spaces = input[k].text.match(/^ */)[0].length;
              if (spaces <= indent && (heading(input[k]) || fence(input[k]) || quote(input[k]) || rule(input[k]))) break;
              const cut = Math.min(input[k].text.length, indent + 2);
              itemLines.push({ ...input[k], text: input[k].text.slice(cut), start: input[k].start + cut });
              k++;
            }
            items.push(make('ListItem', input[j].start, itemLines.at(-1).next, { marker: current[2], children: parseBlocks(itemLines, level + 1) }));
            j = k;
            if (j < input.length && blank(input[j])) {
              let next = j;
              while (next < input.length && blank(input[next])) next++;
              if (next >= input.length || !list(input[next]) || /^[0-9]/.test(list(input[next])[2]) !== ordered) break;
              j = next;
            }
          }
          out.push(make('List', line.start, items.at(-1)?.end ?? line.end, {
            ordered, startNumber: ordered ? Number(marker[2].match(/^[0-9]+/)[0]) : null, children: items
          }));
          i = j; continue;
        }

        if (/^(?: {4}|\t)/.test(line.text)) {
          const body = [];
          let j = i;
          while (j < input.length && (/^(?: {4}|\t)/.test(input[j].text) || blank(input[j]))) {
            body.push(input[j].text.replace(/^(?: {4}|\t)/, '')); j++;
          }
          while (body.length && body.at(-1) === '') body.pop();
          out.push(make('CodeBlock', line.start, input[Math.max(i, j - 1)].next, { language: null, info: '', value: body.join('\n'), closed: true, indented: true }));
          i = j; continue;
        }

        const paragraph = [line];
        let j = i + 1;
        const setextUnderline = value => /^ {0,3}(?:=+|-+)[ \t]*$/.test(value);
        while (j < input.length && !blank(input[j]) && !heading(input[j]) && !fence(input[j]) && !list(input[j]) && !quote(input[j]) && !rule(input[j]) && !setextUnderline(input[j].text)) paragraph.push(input[j++]);
        if (j < input.length && setextUnderline(input[j].text)) {
          const underline = input[j].text.trim();
          const start = line.start + (line.text.match(/^ */)[0].length);
          const end = paragraph.at(-1).end;
          out.push(make('Heading', line.start, input[j].end, {
            depth: underline[0] === '=' ? 1 : 2,
            children: parseInline(source, start, end, refs)
          }));
          i = j + 1; continue;
        }
        const start = line.start + (line.text.match(/^ */)[0].length);
          out.push(make('Heading', line.start, input[j].end, { depth: underline[0] === '=' ? 1 : 2, children: parseInline(source, start, line.end, refs) }));
          i = j + 1; continue;
        }
        const start = line.start + (line.text.match(/^ */)[0].length);
        const end = paragraph.at(-1).end;
        out.push(make('Paragraph', line.start, paragraph.at(-1).next, { children: parseInline(source, start, end, refs) }));
        i = j;
      }
      return out;
    };

    return this.createResult(freeze(make('Document', 0, source.length, {
      children: parseBlocks(lines),
      references: Object.freeze(Object.fromEntries(refs))
    })), []);
  }
}
export default MarkdownParser;
