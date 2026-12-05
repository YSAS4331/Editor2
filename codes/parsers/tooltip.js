import { MarkdownParser } from './markdown.js';

const BUILTIN_ELEMENTS = Object.freeze({
  color: Object.freeze(['red', 'green', 'blue', 'yellow', 'muted', 'default']),
  weight: Object.freeze(['normal', 'medium', 'semibold', 'bold']),
  size: Object.freeze(['small', 'normal', 'large']),
  badge: Object.freeze(['error', 'warning', 'success', 'info', 'neutral'])
});

const freezeTree = node => {
  if (Array.isArray(node.children)) {
    node.children = node.children.map(freezeTree);
    Object.freeze(node.children);
  }
  return Object.freeze(node);
};

const textNode = (start, end, value) => ({
  type: 'Text', start, end, value
});

/**
 * TooltipParser — Markdown plus safe, nested inline presentation elements.
 *
 * Syntax: {name:value}content{/name}
 * The shorthand close {/} closes the innermost open element.
 */
export class TooltipParser extends MarkdownParser {
  static langMap = ['tooltip'];
  static #elements = new Map(
    Object.entries(BUILTIN_ELEMENTS).map(([name, values]) => [name, new Set(values)])
  );

  static registerElement(name, values = []) {
    const key = String(name ?? '').trim().toLowerCase();
    if (!/^[a-z][a-z0-9-]*$/.test(key)) {
      throw new TypeError('Tooltip DSL element names must be lowercase identifiers');
    }
    if (this.#elements.has(key)) {
      throw new Error(`Tooltip DSL element "${key}" is already registered`);
    }
    const allowed = values == null ? null : new Set(
      Array.from(values, value => String(value).trim().toLowerCase())
    );
    this.#elements.set(key, allowed);
    return () => this.unregisterElement(key);
  }

  static unregisterElement(name) {
    const key = String(name ?? '').trim().toLowerCase();
    if (Object.hasOwn(BUILTIN_ELEMENTS, key)) return false;
    return this.#elements.delete(key);
  }

  static get elements() {
    return Object.freeze(Object.fromEntries(
      [...this.#elements].map(([name, values]) => [name, values ? Object.freeze([...values]) : null])
    ));
  }

  static parse(tokens = [], source = '', context = {}) {
    const result = super.parse(tokens, source, context);
    const diagnostics = [...result.diagnostics];

    const parseInlineDSL = (text, absoluteStart) => {
      const nodes = [];
      let cursor = 0;

      const appendText = (start, end) => {
        if (end > start) nodes.push(textNode(
          absoluteStart + start,
          absoluteStart + end,
          text.slice(start, end)
        ));
      };

      const parseSequence = (from, expectedName = null) => {
        const children = [];
        let i = from;
        let plainStart = from;

        const flush = end => {
          if (end > plainStart) children.push(textNode(
            absoluteStart + plainStart,
            absoluteStart + end,
            text.slice(plainStart, end)
          ));
        };

        while (i < text.length) {
          const rest = text.slice(i);
          const close = rest.match(/^\{\/(?:([a-z][a-z0-9-]*)\s*)?\}/i);
          if (close) {
            const closeName = (close[1] || '').toLowerCase();
            if (expectedName && (!closeName || closeName === expectedName)) {
              flush(i);
              return { children, end: i + close[0].length, closed: true };
            }
            if (!expectedName) {
              diagnostics.push(this.createDiagnostic(
                `Unexpected Tooltip DSL closing tag ${close[0]}`,
                absoluteStart + i,
                absoluteStart + i + close[0].length,
                { code: 'tooltip-unexpected-close', severity: 'error' }
              ));
            } else {
              diagnostics.push(this.createDiagnostic(
                `Mismatched Tooltip DSL closing tag: expected ${expectedName}`,
                absoluteStart + i,
                absoluteStart + i + close[0].length,
                { code: 'tooltip-mismatched-close', severity: 'error' }
              ));
            }
            i += close[0].length;
            continue;
          }

          const open = rest.match(/^\{([a-z][a-z0-9-]*):([a-z][a-z0-9-]*)\}/i);
          if (open) {
            const name = open[1].toLowerCase();
            const value = open[2].toLowerCase();
            const allowed = this.#elements.get(name);
            if (!this.#elements.has(name)) {
              i += open[0].length;
              continue;
            }
            if (allowed && !allowed.has(value)) {
              diagnostics.push(this.createDiagnostic(
                `Unsupported value "${value}" for Tooltip DSL element "${name}"`,
                absoluteStart + i,
                absoluteStart + i + open[0].length,
                { code: 'tooltip-invalid-value', severity: 'error' }
              ));
              i += open[0].length;
              continue;
            }

            flush(i);
            const contentStart = i + open[0].length;
            const nested = parseSequence(contentStart, name);
            const nodeEnd = nested.closed
              ? nested.end
              : text.length;
            if (!nested.closed) {
              diagnostics.push(this.createDiagnostic(
                `Unclosed Tooltip DSL element "${name}"`,
                absoluteStart + i,
                absoluteStart + i + open[0].length,
                { code: 'tooltip-unclosed-element', severity: 'error' }
              ));
            }
            children.push({
              type: 'InlineElement',
              name,
              value,
              start: absoluteStart + i,
              end: absoluteStart + nodeEnd,
              children: nested.children
            });
            i = nodeEnd;
            plainStart = i;
            continue;
          }
          i++;
        }

        flush(text.length);
        return { children, end: text.length, closed: false };
      };

      const parsed = parseSequence(0);
      return parsed.children.length ? parsed.children : [textNode(
        absoluteStart, absoluteStart + text.length, text
      )];
    };

    const transform = node => {
      const copy = { ...node };
      if (Array.isArray(node.children)) {
        copy.children = node.children.flatMap(child => {
          if (child.type === 'Text') return parseInlineDSL(child.value, child.start);
          return [transform(child)];
        });
      }
      return copy;
    };

    const ast = freezeTree(transform(result.ast));
    return this.createResult(ast, diagnostics);
  }
}

export default TooltipParser;
