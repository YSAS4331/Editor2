/**
 * Lightweight TextMate-style snippet parser and tab-stop session.
 * Supported forms: $1, ${1}, ${1:default}, ${1|one,two|}, $0, and $$.
 */

export function parseSnippet(template) {
  const source = String(template ?? '');
  const tabstops = [];
  let text = '';

  for (let i = 0; i < source.length;) {
    if (source[i] !== '$') {
      text += source[i++];
      continue;
    }

    if (source[i + 1] === '$') {
      text += '$';
      i += 2;
      continue;
    }

    const short = source.slice(i).match(/^\$(\d+)/);
    if (short) {
      const index = Number(short[1]);
      const start = text.length;
      tabstops.push({ index, start, end: start });
      i += short[0].length;
      continue;
    }

    if (source[i + 1] === '{') {
      const match = source.slice(i).match(/^\$\{(\d+)(?::([^{}]*))?\}/);
      const choices = source.slice(i).match(/^\$\{(\d+)\|([^{}]*)\|\}/);
      const token = choices ?? match;
      if (token) {
        const index = Number(token[1]);
        const value = choices ? token[2].split(',')[0] : (token[2] ?? '');
        const start = text.length;
        text += value;
        tabstops.push({
          index, start, end: text.length,
          ...(choices ? { choices: token[2].split(',') } : {})
        });
        i += token[0].length;
        continue;
      }
    }

    text += '$';
    i++;
  }

  tabstops.sort((a, b) => a.index - b.index || a.start - b.start);
  return Object.freeze({
    text,
    tabstops: Object.freeze(tabstops.map(stop => Object.freeze(stop)))
  });
}

export class SnippetSession {
  #stops;
  #active = 0;
  #offset;

  constructor(tabstops = [], offset = 0) {
    this.#offset = Number(offset) || 0;
    const groups = new Map();
    for (const stop of tabstops) {
      if (!Number.isInteger(stop.index) || stop.index < 0 ||
          !Number.isInteger(stop.start) || !Number.isInteger(stop.end)) continue;
      if (!groups.has(stop.index)) groups.set(stop.index, []);
      groups.get(stop.index).push({
        start: stop.start + this.#offset,
        end: stop.end + this.#offset
      });
    }
    this.#stops = [...groups.entries()]
      .sort(([a], [b]) => a === 0 ? 1 : b === 0 ? -1 : a - b)
      .map(([index, ranges]) => ({ index, ...ranges[0] }));
  }

  current() {
    const stop = this.#stops[this.#active];
    return stop ? { start: stop.start, end: stop.end, index: stop.index } : null;
  }

  move(direction = 1) {
    const next = this.#active + (direction < 0 ? -1 : 1);
    if (next < 0 || next >= this.#stops.length) return null;
    this.#active = next;
    return this.current();
  }

  update(previousText, nextText) {
    const before = String(previousText ?? '');
    const after = String(nextText ?? '');
    if (before === after) return true;

    let prefix = 0;
    while (prefix < before.length && prefix < after.length &&
           before[prefix] === after[prefix]) prefix++;
    let suffix = 0;
    while (suffix < before.length - prefix && suffix < after.length - prefix &&
           before[before.length - 1 - suffix] === after[after.length - 1 - suffix]) suffix++;
    const oldEnd = before.length - suffix;
    const newEnd = after.length - suffix;
    const delta = newEnd - oldEnd;
    const active = this.#stops[this.#active];

    for (const stop of this.#stops) {
      if (oldEnd <= stop.start) {
        stop.start += delta;
        stop.end += delta;
      } else if (prefix >= stop.start && oldEnd <= stop.end) {
        stop.end += delta;
      } else if (prefix === oldEnd && prefix === stop.start) {
        stop.start += delta;
        stop.end += delta;
      } else if (prefix < stop.end && oldEnd > stop.start) {
        if (stop === active) return false;
        if (oldEnd <= stop.end) stop.end += delta;
        else return false;
      }
    }
    return true;
  }

  get active() { return !!this.current(); }
}
