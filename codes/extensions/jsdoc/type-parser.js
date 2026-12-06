/** Small, dependency-free parser for the useful JSDoc type-expression subset. */
const IDENTIFIER = /^[A-Za-z_$][\w$.-]*/;

export class JSDocTypeParser {
  constructor(source = '') {
    this.source = String(source);
    this.index = 0;
  }

  static parse(source) {
    const parser = new JSDocTypeParser(source);
    const type = parser.union();
    parser.space();
    return type && parser.index === parser.source.length
      ? Object.freeze({ type, diagnostics: Object.freeze([]) })
      : Object.freeze({
          type: type ?? null,
          diagnostics: Object.freeze([Object.freeze({
            message: 'Invalid or unsupported JSDoc type expression.',
            offset: parser.index
          })])
        });
  }

  peek(value) { this.space(); return this.source.startsWith(value, this.index); }
  take(value) { if (!this.peek(value)) return false; this.index += value.length; return true; }
  space() { while (/\s/.test(this.source[this.index] ?? '') && this.index < this.source.length) this.index++; }

  union() {
    let left = this.primary();
    if (!left) return null;
    const types = [left];
    while (this.take('|')) {
      const right = this.primary();
      if (!right) return null;
      types.push(right);
    }
    return types.length === 1 ? left : { kind: 'union', types };
  }

  functionType() {
    const start = this.index;
    if (!this.take('(')) return null;
    const parameters = [];
    this.space();
    while (!this.peek(')') && this.index < this.source.length) {
      let rest = this.take('...');
      const nameMatch = /^[A-Za-z_$][\\w$]*/.exec(this.source.slice(this.index));
      if (!nameMatch) { this.index = start; return null; }
      this.index += nameMatch[0].length;
      const name = nameMatch[0];
      const optional = this.take('?');
      if (!this.take(':')) { this.index = start; return null; }
      const type = this.union();
      if (!type) { this.index = start; return null; }
      parameters.push({ name, optional, rest, type });
      if (!this.take(',')) break;
    }
    if (!this.take(')') || !this.take('=>')) {
      this.index = start;
      return null;
    }
    const returns = this.union();
    if (!returns) { this.index = start; return null; }
    return { kind: 'function', parameters, returns };
  }

  primary() {
    this.space();
    let prefix = null;
    if (this.take('?')) prefix = 'nullable';
    else if (this.take('!')) prefix = 'nonNullable';
    else if (this.take('...')) prefix = 'rest';
    let value;
    if (this.peek('(')) {
      value = this.functionType();
      if (!value) {
        if (!this.take('(')) return null;
        value = this.union();
        if (!value || !this.take(')')) return null;
      }
    } else if (this.take('{')) {
      const properties = [];
      while (!this.peek('}') && this.index < this.source.length) {
        this.space();
        const match = /^[A-Za-z_$][\w$-]*/.exec(this.source.slice(this.index));
        if (!match) return null;
        this.index += match[0].length;
        const name = match[0];
        const optional = this.take('?');
        if (!this.take(':')) return null;
        const type = this.union();
        if (!type) return null;
        properties.push({ name, optional, type });
        if (!this.take(',')) break;
      }
      if (!this.take('}')) return null;
      value = { kind: 'object', properties };
    } else {
      const match = IDENTIFIER.exec(this.source.slice(this.index));
      if (!match) return null;
      this.index += match[0].length;
      const name = match[0];
      const args = [];
      if (this.take('<')) {
        do {
          const arg = this.union();
          if (!arg) return null;
          args.push(arg);
        } while (this.take(','));
        if (!this.take('>')) return null;
      }
      value = { kind: 'name', name, ...(args.length ? { arguments: args } : {}) };
    }
    if (prefix) value = { kind: prefix, type: value };
    while (this.take('[]')) value = { kind: 'array', element: value };
    return value;
  }
}

export default JSDocTypeParser;
