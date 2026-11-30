import { languageRegistry } from './registry.js';
import { PlainLanguage } from './plain/index.js';
import { JavaScriptLanguage } from './javascript/index.js';
import { JSONLanguage } from './json/index.js';
import { HTMLLanguage } from './html/index.js';

export { LanguageRegistry, languageRegistry } from './registry.js';
export { PlainLanguage } from './plain/index.js';
export { JavaScriptLanguage } from './javascript/index.js';
export { JSONLanguage } from './json/index.js';
export { HTMLLanguage } from './html/index.js';

export const languages = [PlainLanguage, JavaScriptLanguage, JSONLanguage, HTMLLanguage];
for (const language of languages) {
  if (!languageRegistry.has(language.id)) languageRegistry.register(language);
}
export default languages;
