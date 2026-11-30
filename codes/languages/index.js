/**
 * Language loader.
 *
 * Language manifests are loaded on demand. Keep this module lightweight:
 * importing it must not import any concrete language, Lexer, or Parser.
 */
import { languageRegistry } from './registry.js';
import { lexerRegistry } from '../lexers/registry.js';
import { parserRegistry } from '../parsers/registry.js';

const loaders = new Map([
  ['plain', () => import('./plain/index.js')],
  ['javascript', () => import('./javascript/index.js')],
  ['json', () => import('./json/index.js')],
  ['html', () => import('./html/index.js')]
]);

const aliases = new Map([
  ['plain', 'plain'], ['text', 'plain'], ['txt', 'plain'],
  ['javascript', 'javascript'], ['js', 'javascript'], ['mjs', 'javascript'], ['cjs', 'javascript'],
  ['json', 'json'], ['jsonc', 'json'],
  ['html', 'html'], ['htm', 'html'], ['xhtml', 'html']
]);

const pending = new Map();

export async function loadLanguage(id) {
  const requested = String(id ?? '').trim().toLowerCase();
  const canonical = aliases.get(requested) ?? requested;
  const loader = loaders.get(canonical);
  if (!loader) throw new Error(`No language loader registered for "${requested}"`);

  const registered = languageRegistry.get(canonical);
  if (registered) return registered;

  if (!pending.has(canonical)) {
    const promise = loader()
      .then(module => {
        const definition = module.default ?? Object.values(module)
          .find(value => value && typeof value === 'object' && value.id === canonical);
        if (!definition) {
          throw new TypeError(`Language module "${canonical}" has no language definition`);
        }

        languageRegistry.register(definition);
        if (definition.lexer && !lexerRegistry.has(canonical)) {
          lexerRegistry.register(definition.lexer, [
            canonical, ...(definition.aliases ?? [])
          ]);
        }
        if (definition.parser && !parserRegistry.has(canonical)) {
          parserRegistry.register(definition.parser, [
            canonical, ...(definition.aliases ?? [])
          ]);
        }
        return definition;
      })
      .catch(error => {
        pending.delete(canonical);
        throw error;
      });
    pending.set(canonical, promise);
  }

  return pending.get(canonical);
}

export { LanguageRegistry, languageRegistry } from './registry.js';
export default loadLanguage;
