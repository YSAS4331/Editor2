import { loadLanguage } from '../../languages/index.js';

const PALETTE = Object.freeze([
  '#D19A00',
  '#A45AC7',
  '#1682C4',
  '#278A46',
  '#D05A22',
  '#C43D72'
]);

const OPEN = Object.freeze({ '(': ')', '[': ']', '{': '}' });
const CLOSE = Object.freeze({ ')': '(', ']': '[', '}': '{' });

function getBracket(token) {
  if (token.type === 'template-expression-start') {
    return { value: '{', start: token.start + 1 };
  }
  if (token.type === 'template-expression-end') {
    return { value: '}', start: token.start };
  }
  if (token.type !== 'punctuation' || token.value.length !== 1) return null;
  return OPEN[token.value] || CLOSE[token.value]
    ? { value: token.value, start: token.start }
    : null;
}

export const BracketPairColorizer = Object.freeze({
  name: 'BracketPairColorizer',

  async activate(context, options = {}) {
    let palette = [...PALETTE];
    const normalizeColors = colors => {
      if (!Array.isArray(colors) || colors.length === 0 || colors.some(color => typeof color !== 'string' || !color.trim())) {
        throw new TypeError('colors must be a non-empty array of CSS color strings');
      }
      return colors.map(color => color.trim());
    };
    if (options.colors !== undefined) palette = normalizeColors(options.colors);

    let disposed = false;
    let updating = false;
    let pending = false;

    const update = async () => {
      if (disposed) return;
      if (updating) {
        pending = true;
        return;
      }
      updating = true;
      try {
        do {
          pending = false;
          const source = context.document.getText();
          const language = await loadLanguage(context.editor.language);
          if (disposed) break;
          const lexer = language.lexer;
          if (!lexer || typeof lexer.tokenize !== 'function') {
            context.decorations.replaceAll([]);
            continue;
          }

          const tokens = lexer.tokenize(source);
          const stack = [];
          const matches = [];
          for (const token of tokens) {
            const bracket = getBracket(token);
            if (!bracket) continue;
            if (OPEN[bracket.value]) {
              stack.push({ ...bracket, close: OPEN[bracket.value] });
              continue;
            }
            if (!CLOSE[bracket.value]) continue;

            const opening = stack.at(-1);
            if (!opening || opening.close !== bracket.value) continue;
            stack.pop();
            const color = palette[stack.length % palette.length];
            matches.push({ from: opening.start, to: opening.start + 1, color });
            matches.push({ from: bracket.start, to: bracket.start + 1, color });
          }

          context.decorations.replaceAll([]);
          for (const match of matches) {
            context.decorations.add({
              from: match.from,
              to: match.to,
              kind: 'highlight',
              options: { color: match.color }
            });
          }
        } while (pending && !disposed);
      } finally {
        updating = false;
      }
    };

    context.on('change', () => { void update(); });
    await update();

    return {
      refresh: update,
      get colors() { return Object.freeze([...palette]); },
      setColors(colors) {
        palette = normalizeColors(colors);
        return update();
      },
      configure(nextOptions = {}) {
        if (nextOptions.colors !== undefined) {
          palette = normalizeColors(nextOptions.colors);
          return update();
        }
      },
      dispose() {
        disposed = true;
        context.decorations.replaceAll([]);
      }
    };
  },

  deactivate(context, api) {
    api?.dispose?.();
  }
});

export default BracketPairColorizer;
