/**
 * JSONC — JSON with comments and trailing commas.
 * Inherits the JSON language definition and overrides only its language identity.
 */
export const JSONCLanguage = Object.freeze({
  id: 'jsonc',
  extends: 'json',
  aliases: Object.freeze([]),
  editor: Object.freeze({ comments: Object.freeze({ line: '//', block: Object.freeze(['/*', '*/']) }) }),
  styles: Object.freeze({
    comment: 'var(--one-comment)'
  })
});

export default JSONCLanguage;
