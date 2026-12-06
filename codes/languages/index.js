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
  ['jsonc', () => import('./jsonc/index.js')],
  ['markup', () => import('./markup/index.js')],
  ['css', () => import('./css/index.js')],
  ['html', () => import('./html/index.js')],
  ['markdown', () => import('./markdown/index.js')],
  ['tooltip', () => import('./tooltip/index.js')]
]);

const aliases = new Map([
  ['plain', 'plain'], ['text', 'plain'], ['txt', 'plain'],
  ['javascript', 'javascript'], ['js', 'javascript'], ['mjs', 'javascript'], ['cjs', 'javascript'],
  ['json', 'json'], ['jsonc', 'jsonc'],
  ['markup', 'markup'],
  ['css', 'css'], ['css3', 'css'],
  ['markdown', 'markdown'], ['md', 'markdown'],
  ['tooltip', 'tooltip'],
  ['html', 'html'], ['htm', 'html'], ['xhtml', 'html']
]);

const modulePromises = new Map();

function canonicalize(id) {
  const requested = String(id ?? '').trim().toLowerCase();
  return aliases.get(requested) ?? requested;
}

function mergeDefinitions(parent, child) {
  const mergeValue = (base, override) => {
    if (override === undefined) return base;
    const isPlainObject = value => {
      if (!value || typeof value !== 'object') return false;
      const prototype = Object.getPrototypeOf(value);
      return prototype === Object.prototype || prototype === null;
    };
    // RegExp, Date, class instances, and other non-plain objects are values,
    // not mergeable configuration maps. Preserve them as-is.
    if (!isPlainObject(base) || !isPlainObject(override)) return override;
    const result = { ...base };
    for (const [key, value] of Object.entries(override)) {
      result[key] = key in base ? mergeValue(base[key], value) : value;
    }
    return result;
  };

  return {
    ...parent,
    ...child,
    id: child.id,
    // Aliases identify the concrete language, not its base definition.
    aliases: child.aliases ?? [],
    styles: mergeValue(parent.styles ?? {}, child.styles ?? {}),
    editor: mergeValue(parent.editor ?? {}, child.editor ?? {}),
    completion: mergeValue(parent.completion ?? {}, child.completion ?? {}),
    embeddedLanguages: mergeValue(
      parent.embeddedLanguages ?? {}, child.embeddedLanguages ?? {}
    )
  };
}

async function loadDefinitionModule(canonical) {
  if (!modulePromises.has(canonical)) {
    const loader = loaders.get(canonical);
    if (!loader) throw new Error(`No language loader registered for "${canonical}"`);
    const promise = loader()
      .then(module => {
        const definition = module.default ?? Object.values(module)
          .find(value => value && typeof value === 'object' && value.id === canonical);
        if (!definition) {
          throw new TypeError(`Language module "${canonical}" has no language definition`);
        }
        return definition;
      })
      .catch(error => {
        modulePromises.delete(canonical);
        throw error;
      });
    modulePromises.set(canonical, promise);
  }
  return modulePromises.get(canonical);
}

async function loadLanguageInternal(canonical, ancestry) {
  if (ancestry.includes(canonical)) {
    throw new Error(`Circular language inheritance: ${[...ancestry, canonical].join(' -> ')}`);
  }

  const registered = languageRegistry.get(canonical);
  if (registered) return registered;

  const definition = await loadDefinitionModule(canonical);
  let resolved = definition;
  if (definition.extends) {
    const parentId = canonicalize(definition.extends);
    if (!parentId) throw new TypeError(`Language "${canonical}" has an invalid extends value`);
    const parent = await loadLanguageInternal(parentId, [...ancestry, canonical]);
    resolved = mergeDefinitions(parent, definition);
  }

  // Concurrent requests may resolve the same manifest independently.
  const existing = languageRegistry.get(canonical);
  if (existing) return existing;

  languageRegistry.register(resolved);
  if (resolved.lexer && !lexerRegistry.has(canonical)) {
    lexerRegistry.register(resolved.lexer, [
      canonical, ...(resolved.aliases ?? [])
    ]);
  }
  if (resolved.parser && !parserRegistry.has(canonical)) {
    parserRegistry.register(resolved.parser, [
      canonical, ...(resolved.aliases ?? [])
    ]);
  }
  return resolved;
}

export function hasLanguageLoader(id) {
  return loaders.has(canonicalize(id));
}

export async function loadLanguage(id) {
  const canonical = canonicalize(id);
  return loadLanguageInternal(canonical, []);
}

export { LanguageRegistry, languageRegistry } from './registry.js';
export default loadLanguage;
