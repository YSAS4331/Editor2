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
  ['markup', () => import('./markup/index.js')],
  ['html', () => import('./html/index.js')]
]);

const aliases = new Map([
  ['plain', 'plain'], ['text', 'plain'], ['txt', 'plain'],
  ['javascript', 'javascript'], ['js', 'javascript'], ['mjs', 'javascript'], ['cjs', 'javascript'],
  ['json', 'json'], ['jsonc', 'json'],
  ['markup', 'markup'],
  ['html', 'html'], ['htm', 'html'], ['xhtml', 'html']
]);

const pending = new Map();

function canonicalize(id) {
  const requested = String(id ?? '').trim().toLowerCase();
  return aliases.get(requested) ?? requested;
}

function mergeDefinitions(parent, child) {
  const mergeValue = (base, override) => {
    if (override === undefined) return base;
    if (!base || !override || typeof base !== 'object' || typeof override !== 'object' ||
        Array.isArray(base) || Array.isArray(override)) return override;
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

async function loadLanguageInternal(canonical, ancestry) {
  if (ancestry.includes(canonical)) {
    throw new Error(`Circular language inheritance: ${[...ancestry, canonical].join(' -> ')}`);
  }

  const registered = languageRegistry.get(canonical);
  if (registered) return registered;

  const loader = loaders.get(canonical);
  if (!loader) throw new Error(`No language loader registered for "${canonical}"`);

  if (!pending.has(canonical)) {
    const promise = (async () => {
      const module = await loader();
      const definition = module.default ?? Object.values(module)
        .find(value => value && typeof value === 'object' && value.id === canonical);
      if (!definition) {
        throw new TypeError(`Language module "${canonical}" has no language definition`);
      }

      let resolved = definition;
      if (definition.extends) {
        const parentId = canonicalize(definition.extends);
        if (!parentId) throw new TypeError(`Language "${canonical}" has an invalid extends value`);
        const parent = await loadLanguageInternal(parentId, [...ancestry, canonical]);
        resolved = mergeDefinitions(parent, definition);
      }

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
    })().catch(error => {
      pending.delete(canonical);
      throw error;
    });
    pending.set(canonical, promise);
  }

  return pending.get(canonical);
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
