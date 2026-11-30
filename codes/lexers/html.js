import { MarkupLexer } from './markup.js';

/**
 * HTMLLexer — HTML-specific raw-text handling layered over the shared Markup lexer.
 */
export class HTMLLexer extends MarkupLexer {
  static langMap = ['html', 'htm', 'xhtml'];
  static rawTextElements = new Set(['script', 'style']);

  static getEmbeddedLanguage(tagName, opening) {
    if (tagName === 'style') return 'css';
    if (tagName !== 'script') return null;

    const typeMatch = opening.match(/\btype\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const type = (typeMatch?.[1] ?? typeMatch?.[2] ?? typeMatch?.[3] ?? '')
      .split(';', 1)[0].trim().toLowerCase();
    if (['application/json', 'application/ld+json', 'importmap', 'speculationrules'].includes(type)) {
      return 'json';
    }
    if (!type || type === 'module' ||
        /^(text|application)\/(javascript|ecmascript)$/.test(type)) {
      return 'javascript';
    }
    return null;
  }

  static getEmbeddedRegionAt(source, position) {
    if (typeof source !== 'string' || !Number.isInteger(position)) return null;

    const pattern = /<(script|style)\\b([^>]*)>([\\s\\S]*?)(<\\/\\s*\\1\\s*>|$)/gi;
    let match;
    while ((match = pattern.exec(source))) {
      const bodyStart = match.index + match[0].indexOf('>') + 1;
      const bodyEnd = bodyStart + match[3].length;
      if (position < bodyStart || position > bodyEnd) continue;

      const tagName = match[1].toLowerCase();
      const opening = source.slice(match.index, bodyStart);
      const language = this.getEmbeddedLanguage(tagName, opening);
      return language
        ? Object.freeze({ language, start: bodyStart, end: bodyEnd })
        : null;
    }
    return null;
  }

  static getEmbeddedLanguageAt(source, position) {
    return this.getEmbeddedRegionAt(source, position)?.language ?? null;
  }
}

export default HTMLLexer;
