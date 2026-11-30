/**
 * Parser — shared contract for language parsers.
 *
 * Parsers consume Lexer tokens and return { ast, diagnostics }.
 */
export class Parser {
  static langMap = [];

  static parse() {
    throw new TypeError(`${this.name} must implement static parse(tokens, source, context)`);
  }

  // Optional language-owned hook for parsing embedded language regions.
  // The editor invokes this contract without knowing the parent language.
  static parseEmbedded(parsed) {
    return parsed;
  }

  static createNode(type, start, end, properties = {}) {
    return Object.freeze({
      type: String(type),
      start,
      end,
      ...properties
    });
  }

  static createDiagnostic(message, start, end, options = {}) {
    return Object.freeze({
      message: String(message),
      start,
      end,
      severity: options.severity ?? 'error',
      code: options.code ?? 'parse-error',
      source: options.source ?? this.name
    });
  }

  static createResult(ast, diagnostics = []) {
    return Object.freeze({
      ast: ast ?? null,
      diagnostics: Object.freeze([...diagnostics])
    });
  }
}

export default Parser;
