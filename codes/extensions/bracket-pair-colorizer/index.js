import { loadLanguage } from '../../languages/index.js';

const PALETTE = Object.freeze([
  'rgba(66, 153, 225, 0.28)',
  'rgba(72, 187, 120, 0.28)',
  'rgba(237, 137, 54, 0.28)',
  'rgba(159, 122, 234, 0.28)',
  'rgba(236, 72, 153, 0.28)',
  'rgba(20, 184, 166, 0.28)'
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

  async activate(context) {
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
          const lexer = language.lexer;
          if (!lexer || typeof lexer.tokenize !== 'function') {
            context.decorations.clear();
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
            const color = PALETTE[(stack.length) % PALETTE.length];
            matches.push({ from: opening.start, to: opening.start + 1, color });
            matches.push({ from: bracket.start, to: bracket.start + 1, color });
          }

          context.decorations.clear();
          for (const match of matches) {
            context.decorations.add({
              from: match.from,
              to: match.to,
              kind: 'highlight',
              options: { background: match.color }
            });
          }
        } while (pending && !disposed);
      } finally {
        updating = false;
      }
    };

    const unsubscribe = context.on('change', () => { void update(); });
    await update();

    return {
      refresh: update,
      dispose() {
        disposed = true;
        unsubscribe?.();
        context.decorations.clear();
      }
    };
  },

  deactivate(context, api) {
    api?.dispose?.();
  }
});

export default BracketPairColorizer;
