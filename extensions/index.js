/** Optional editor extension lifecycle and integration host. */
import { DisposableStore } from '../core/disposable-store.js';

const loaders = new Map([
  ['Emmet', () => import('./emmet/index.js')],
  ['TabStops', () => import('./tab-stops/index.js')],
  ['BracketPairColorizer', () => import('./bracket-pair-colorizer/index.js')],
  ['JSDoc', () => import('./jsdoc/index.js')],
  ['UserSnippets', () => import('./user-snippets/index.js')]
]);

export class Extensions {
  static register(id, loader) {
    if (!id || (typeof loader !== 'function' && (!loader || typeof loader !== 'object'))) throw new TypeError('An extension id and loader or definition are required');
    if (typeof loader !== 'function') {
      const definition = loader;
      loader = async () => ({ default: definition });
    }
    if (loaders.has(String(id))) throw new Error(`Extension "${id}" is already registered`);
    loaders.set(String(id), loader);
  }
  static unregister(id) { return loaders.delete(String(id)); }

  #editor;
  #active = new Map();
  #completionProviders = new Map();
  #completionSequence = 0;
  #completionApi;
  #hoverProviders = new Map();
  #hoverSequence = 0;
  #hoverApi;

  #loading = new Map();
  #configuration = Promise.resolve();

  constructor(editor) {
    this.#editor = editor;
    this.#completionApi = Object.freeze({
      add: provider => this.addCompletionProvider(provider),
      remove: id => this.removeCompletionProvider(id),
      list: () => this.listCompletionProviders()
    });
    this.#hoverApi = Object.freeze({
      add: provider => this.addHoverProvider(provider),
      remove: id => this.removeHoverProvider(id),
      list: () => this.listHoverProviders()
    });
  }
  get completions() { return this.#completionApi; }
  get hover() { return this.#hoverApi; }

  addHoverProvider(provider) {
    if (!provider || typeof provider !== 'object' ||
        typeof provider.id !== 'string' || !provider.id.trim() ||
        typeof provider.provide !== 'function') {
      throw new TypeError('A hover provider requires a non-empty id and provide(context) function');
    }
    const id = provider.id.trim();
    if (this.#hoverProviders.has(id)) throw new Error(`Hover provider "${id}" is already registered`);
    this.#hoverProviders.set(id, Object.freeze({
      id,
      priority: Number.isFinite(provider.priority) ? provider.priority : 0,
      provide: provider.provide,
      sequence: this.#hoverSequence++
    }));
    let active = true;
    return () => {
      if (!active) return false;
      active = false;
      return this.removeHoverProvider(id);
    };
  }

  removeHoverProvider(id) { return this.#hoverProviders.delete(String(id)); }
  hasHoverProviders() { return this.#hoverProviders.size > 0; }
  listHoverProviders() {
    return [...this.#hoverProviders.values()]
      .sort((a, b) => b.priority - a.priority || a.sequence - b.sequence)
      .map(({ id, priority }) => Object.freeze({ id, priority }));
  }

  async provideHover(context) {
    const providers = [...this.#hoverProviders.values()]
      .sort((a, b) => b.priority - a.priority || a.sequence - b.sequence);
    for (const provider of providers) {
      try {
        const result = await provider.provide(context);
        if (result != null) return result;
      } catch (error) {
        this.#editor?.dispatchEvent?.(new CustomEvent('hoverprovidererror', {
          bubbles: true, composed: true, detail: { id: provider.id, error }
        }));
      }
    }
    return null;
  }

  addCompletionProvider(provider) {
    if (!provider || typeof provider !== 'object' ||
        typeof provider.id !== 'string' || !provider.id.trim() ||
        typeof provider.provide !== 'function') {
      throw new TypeError('A completion provider requires a non-empty id and provide(context) function');
    }
    const id = provider.id.trim();
    if (this.#completionProviders.has(id)) {
      throw new Error(`Completion provider "${id}" is already registered`);
    }
    const entry = Object.freeze({
      id,
      priority: Number.isFinite(provider.priority) ? provider.priority : 0,
      provide: provider.provide,
      sequence: this.#completionSequence++
    });
    this.#completionProviders.set(id, entry);
    let active = true;
    return () => {
      if (!active) return false;
      active = false;
      return this.removeCompletionProvider(id);
    };
  }

  removeCompletionProvider(id) {
    return this.#completionProviders.delete(String(id));
  }

  listCompletionProviders() {
    return [...this.#completionProviders.values()]
      .sort((a, b) => b.priority - a.priority || a.sequence - b.sequence)
      .map(({ id, priority }) => Object.freeze({ id, priority }));
  }

  async provideCompletions(context, baseResult) {
    const providers = [...this.#completionProviders.values()]
      .sort((a, b) => b.priority - a.priority || a.sequence - b.sequence);
    const items = [...(baseResult?.items ?? [])];
    let metadata = null;
    for (const provider of providers) {
      try {
        const result = await provider.provide(context);
        if (Array.isArray(result)) {
          items.push(...result);
        } else if (result && typeof result === 'object') {
          if (Array.isArray(result.items)) items.push(...result.items);
          if (!metadata && ['prefix', 'from', 'to', 'shouldShow'].some(key => result[key] !== undefined)) {
            metadata = result;
          }
        }
      } catch (error) {
        this.#editor?.dispatchEvent?.(new CustomEvent('completionprovidererror', {
          bubbles: true, composed: true, detail: { id: provider.id, error }
        }));
      }
    }
    const limit = Number.isInteger(context.limit) ? Math.max(1, context.limit) : 30;
    return Object.freeze({
      ...baseResult,
      ...(metadata ?? {}),
      items: Object.freeze(items.slice(0, limit).map(item =>
        Object.isFrozen(item) ? item : Object.freeze({ ...item })
      )),
      shouldShow: Boolean((metadata?.shouldShow ?? baseResult?.shouldShow) && items.length)
    });
  }
  register(id, loaderOrDefinition) { return Extensions.register(id, loaderOrDefinition); }
  unregister(id) {
    const name = String(id);
    if (this.#active.has(name) || this.#loading.has(name)) throw new Error(`Cannot unregister active extension "${name}"`);
    return Extensions.unregister(name);
  }
  get RegisteredExtensions() { return Object.freeze([...loaders.keys()]); }
  get EnabledExtensions() {
    const manager = this;
    return Object.freeze({
      has: id => manager.has(id),
      list: () => manager.list(),
      values: () => manager.#active.keys(),
      [Symbol.iterator]: () => manager.#active.keys()
    });
  }
  has(id) { return this.#active.has(String(id)); }
  get(id) { return this.#active.get(String(id))?.api ?? null; }
  list() { return [...this.#active.keys()]; }

  async enable(id, options = {}) {
    const name = String(id);
    if (this.#active.has(name)) {
      const entry = this.#active.get(name);
      entry.setOptions(options);
      await entry.api?.configure?.(options, entry.context);
      return entry.api;
    }
    if (this.#loading.has(name)) return this.#loading.get(name);
    const loader = loaders.get(name);
    if (!loader) throw new Error(`Unknown extension: ${name}`);

    const task = (async () => {
      const subscriptions = new DisposableStore();
      const contextState = this.#createContext(name, options, subscriptions);
      try {
        const module = await loader();
        const definition = module.default ?? module;
        const api = await definition.activate?.(contextState.context, options) ?? definition;
        this.#active.set(name, { definition, api, context: contextState.context, subscriptions, setOptions: contextState.setOptions });
        return api;
      } catch (error) {
        try { subscriptions.dispose(); }
        catch (disposeError) {
          throw new AggregateError([error, disposeError], `Extension "${name}" failed to activate and clean up`);
        }
        throw error;
      }
    })();
    this.#loading.set(name, task);
    try { return await task; }
    finally { this.#loading.delete(name); }
  }

  async disable(id) {
    const name = String(id);
    const entry = this.#active.get(name);
    if (!entry) return false;
    const errors = [];
    try { await entry.definition.deactivate?.(entry.context, entry.api); }
    catch (error) { errors.push(error); }
    try { entry.subscriptions.dispose(); }
    catch (error) { errors.push(error); }
    this.#active.delete(name);
    if (errors.length === 1) throw errors[0];
    if (errors.length > 1) throw new AggregateError(errors, `Extension "${name}" failed to deactivate cleanly`);
    return true;
  }

  configure(config = {}) {
    const apply = () => this.#applyConfiguration(config);
    const task = this.#configuration.then(apply, apply);
    this.#configuration = task.catch(() => {});
    return task;
  }
  async #applyConfiguration(config) {
    const wanted = new Map(Object.entries(config).filter(([, value]) => value?.enabled === true));
    for (const id of [...this.#active.keys()]) {
      if (wanted.has(id)) continue;
      try { await this.disable(id); } catch (error) { this.#reportError(id, error); }
    }
    for (const [id, value] of wanted) {
      try { await this.enable(id, value); } catch (error) { this.#reportError(id, error); }
    }
    return this;
  }
  #reportError(id, error) {
    this.#editor?.dispatchEvent?.(new CustomEvent('extensionerror', {
      bubbles: true, composed: true, detail: { id, error }
    }));
  }

  getCompletionRules(context) {
    return [...this.#active.values()].flatMap(({ api }) => api.getCompletionRules?.({ ...context, extensions: this }) ?? []);
  }
  async resolveCompletion(item, context) {
    return this.get(item.extension)?.resolveCompletion?.(item, context) ?? null;
  }
  async processInsertion(result, context) {
    let value = result;
    for (const { api } of this.#active.values()) value = await api.processInsertion?.(value, context) ?? value;
    return value;
  }
  beginInsertion({ input, ...context }) {
    let selection = null;
    for (const entry of this.#active.values()) {
      const result = entry.api.beginInsertion?.({ ...context, editor: entry.context.editor });
      if (result) selection = result;
    }
    return selection;
  }
  handleInput(context) {
    for (const entry of this.#active.values()) entry.api.handleInput?.({ ...context, editor: entry.context.editor });
  }
  handleKeydown({ syncSelection, ...context }) {
    for (const entry of this.#active.values()) {
      if (entry.api.handleKeydown?.({ ...context, editor: entry.context.editor })) return true;
    }
    return false;
  }

  #createContext(name, options, subscriptions) {
    const host = this.#editor;
    const core = host?.core ?? null;
    const document = core?.document ?? null;
    const decorations = core?.decorations ?? null;
    const markers = core?.markers ?? null;
    const state = { options };
    let decorationSequence = 0;
    let markerSequence = 0;
    const ownedDecorations = new Map();
    const ownedMarkers = new Map();

    const editor = Object.freeze({
      get value() { return host?.value ?? ''; },
      set value(value) { if (host) host.value = value; },
      get language() { return host?.lang ?? 'plain'; },
      get selectionStart() { return host?.selectionStart ?? 0; },
      get selectionEnd() { return host?.selectionEnd ?? 0; },
      get lineCount() { return document?.lineCount ?? 1; },
      getText: range => document?.getText(range) ?? '',
      getLine: line => document?.getLine(line) ?? '',
      getPositionAt: offset => document?.getPositionAt(offset) ?? null,
      getOffsetAt: position => document?.getOffsetAt(position) ?? null,
      parse: () => host?.parse?.() ?? Promise.resolve(null),
      analyze: () => host?.analyze?.() ?? Promise.resolve(null),
      getTokens: () => host?.getTokens?.() ?? Promise.resolve(null),
      focus: (...args) => host?.focus(...args),
      select: () => host?.select(),
      setSelectionRange: (...args) => host?.setSelectionRange(...args),
      insertText: value => host?.insertText(value),
      setStyleProperty: (property, value) => {
        if (typeof property !== 'string' || !/^--[a-z0-9_-]+$/i.test(property)) {
          throw new TypeError('Style property must be a CSS custom property name');
        }
        if (!host?.style) return '';
        const previous = host.style.getPropertyValue(property);
        if (value == null || value === '') host.style.removeProperty(property);
        else host.style.setProperty(property, String(value));
        host.refresh?.();
        return previous;
      },
      refresh: () => host?.refresh(),
      get tooltip() { return host?.tooltip ?? null; }
    });

    const tooltipApi = Object.freeze({
      show: options => {
        if (!host?.tooltip) throw new Error('Editor tooltip is unavailable');
        return host.tooltip.show(options);
      },
      hide: () => host?.tooltip?.hide() ?? false
    });
    subscriptions.add(() => tooltipApi.hide());

    const documentApi = Object.freeze({
      get version() { return document?.version ?? 0; },
      get length() { return document?.length ?? 0; },
      get lineCount() { return document?.lineCount ?? 1; },
      getText: range => document?.getText(range) ?? '',
      getLine: line => document?.getLine(line) ?? '',
      getPositionAt: offset => document?.getPositionAt(offset) ?? null,
      getOffsetAt: position => document?.getOffsetAt(position) ?? null
    });

    const decorationApi = Object.freeze({
      get value() { return decorations?.value ?? null; },
      get size() { return decorations?.size ?? 0; },
      add: decoration => {
        if (!decorations) throw new Error('Decorations are unavailable');
        const key = `${name}:${++decorationSequence}`;
        decorations.add({ ...decoration, key });
        const dispose = () => {
          if (!ownedDecorations.delete(key)) return;
          subscriptions.delete(dispose);
          decorations.remove(key);
        };
        ownedDecorations.set(key, dispose);
        subscriptions.add(dispose);
        return Object.freeze({ key, dispose });
      },
      remove: target => {
        if (!decorations) return false;
        if (typeof target === 'string') {
          const dispose = ownedDecorations.get(target);
          if (!dispose) return false;
          dispose();
          return true;
        }
        const key = target?.key;
        if (key && ownedDecorations.has(key)) {
          ownedDecorations.get(key)();
          return true;
        }
        return decorations.remove(target);
      },
      replaceAll: nextDecorations => {
        if (!decorations) throw new Error('Decorations are unavailable');
        if (!Array.isArray(nextDecorations)) {
          throw new TypeError('decorations must be an array');
        }

        const previousKeys = new Set(ownedDecorations.keys());
        for (const dispose of ownedDecorations.values()) {
          subscriptions.delete(dispose);
        }
        ownedDecorations.clear();

        const next = nextDecorations.map(decoration => {
          const key = `${name}:${++decorationSequence}`;
          const dispose = () => {
            if (!ownedDecorations.delete(key)) return;
            subscriptions.delete(dispose);
            decorations.remove(key);
          };
          ownedDecorations.set(key, dispose);
          subscriptions.add(dispose);
          return { ...decoration, key };
        });

        const retained = decorations.value.decorations.filter(
          decoration => !previousKeys.has(decoration.key)
        );
        decorations.set([...retained, ...next], 'extension-replace');
        return next.length;
      },
      clear: () => {
        const hadOwned = ownedDecorations.size > 0;
        if (hadOwned) decorationApi.replaceAll([]);
        return hadOwned;
      },
      find: (...args) => decorations?.find(...args) ?? []
    });

    const diagnosticsApi = Object.freeze({
      replaceAll: items => {
        if (!Array.isArray(items)) throw new TypeError('diagnostics must be an array');
        return host?.setExtensionDiagnostics?.(name, items) ?? false;
      },
      clear: () => host?.setExtensionDiagnostics?.(name, []) ?? false
    });
    subscriptions.add(() => diagnosticsApi.clear());

    const markerApi = Object.freeze({
      get value() { return markers?.value ?? null; },
      get size() { return markers?.size ?? 0; },
      add: marker => {
        if (!markers) throw new Error('Markers are unavailable');
        const key = `${name}:${++markerSequence}`;
        markers.add({
          ...marker,
          metadata: { ...(marker?.metadata ?? {}), extension: name, extensionKey: key }
        });
        const dispose = () => {
          if (!ownedMarkers.delete(key)) return;
          subscriptions.delete(dispose);
          const next = markers.value.filter(item => item.metadata.extensionKey !== key);
          markers.set(next, 'extension-remove');
        };
        ownedMarkers.set(key, dispose);
        subscriptions.add(dispose);
        return Object.freeze({ key, dispose });
      },
      remove: target => {
        if (!markers) return false;
        if (typeof target === 'string') {
          const dispose = ownedMarkers.get(target);
          if (!dispose) return false;
          dispose();
          return true;
        }
        const key = target?.metadata?.extensionKey;
        if (key && ownedMarkers.has(key)) {
          ownedMarkers.get(key)();
          return true;
        }
        return markers.remove(target);
      },
      clear: () => {
        const owned = [...ownedMarkers.values()];
        for (const dispose of owned) dispose();
        return owned.length > 0;
      },
      find: (...args) => markers?.find(...args) ?? []
    });

    const context = {
      name,
      get options() { return state.options; },
      editor,
      document: documentApi,
      tooltip: tooltipApi,
      hover: this.#hoverApi,
      decorations: decorationApi,
      diagnostics: diagnosticsApi,
      markers: markerApi,
      has: id => this.has(id),
      get: id => this.get(id),
      on: (type, listener) => {
        if (!core) throw new Error('Editor events are unavailable');
        return subscriptions.add(core.on(type, listener));
      },
      listen: (type, listener, listenerOptions) => {
        if (!host?.addEventListener) throw new Error('Editor DOM events are unavailable');
        host.addEventListener(type, listener, listenerOptions);
        return subscriptions.add(() => host.removeEventListener(type, listener, listenerOptions));
      },
      registerCommand: (id, handler, commandOptions) => {
        if (!core?.commands) throw new Error('Editor commands are unavailable');
        return subscriptions.add(core.commands.register(id, handler, commandOptions));
      },
      executeCommand: (id, commandContext, ...args) => {
        if (!core?.commands) throw new Error('Editor commands are unavailable');
        return core.commands.execute(id, commandContext, ...args);
      },
      registerKeybinding: (key, command, bindingOptions = {}) => {
        if (!core?.keybindings) throw new Error('Editor keybindings are unavailable');
        return subscriptions.add(core.keybindings.register(key, command, { ...bindingOptions, source: bindingOptions.source ?? name }));
      }
    };
    return { context: Object.freeze(context), setOptions: value => { state.options = value; } };
  }
}

export default Extensions;
