/** Optional editor extension lifecycle and integration host. */
import { DisposableStore } from '../core/disposable-store.js';

const loaders = new Map([
  ['Emmet', () => import('./emmet/index.js')],
  ['TabStops', () => import('./tab-stops/index.js')]
]);

export class Extensions {
  static register(id, loader) {
    if (!id || (typeof loader !== 'function' && (!loader || typeof loader !== 'object'))) {
      throw new TypeError('An extension id and loader or definition are required');
    }
    if (typeof loader !== 'function') {
      const definition = loader;
      loader = async () => ({ default: definition });
    }
    if (loaders.has(String(id))) {
      throw new Error(`Extension "${id}" is already registered`);
    }
    loaders.set(String(id), loader);
  }

  static unregister(id) {
    return loaders.delete(String(id));
  }

  #editor;
  #active = new Map();
  #loading = new Map();
  #configuration = Promise.resolve();

  constructor(editor) {
    this.#editor = editor;
  }

  register(id, loaderOrDefinition) {
    return Extensions.register(id, loaderOrDefinition);
  }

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

  has(id) {
    return this.#active.has(String(id));
  }

  get(id) {
    return this.#active.get(String(id))?.api ?? null;
  }

  list() {
    return [...this.#active.keys()];
  }

  async enable(id, options = {}) {
    const name = String(id);

    if (this.#active.has(name)) {
      const entry = this.#active.get(name);
      entry.options = options;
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

        this.#active.set(name, {
          definition,
          api,
          options,
          context: contextState.context,
          setOptions: contextState.setOptions,
          subscriptions
        });
        return api;
      } catch (error) {
        try {
          subscriptions.dispose();
        } catch (disposeError) {
          throw new AggregateError(
            [error, disposeError],
            `Extension "${name}" failed to activate and clean up`
          );
        }
        throw error;
      }
    })();

    this.#loading.set(name, task);
    try {
      return await task;
    } finally {
      this.#loading.delete(name);
    }
  }

  async disable(id) {
    const name = String(id);
    const entry = this.#active.get(name);
    if (!entry) return false;

    const errors = [];
    try {
      await entry.definition.deactivate?.(entry.context, entry.api);
    } catch (error) {
      errors.push(error);
    }

    try {
      entry.subscriptions.dispose();
    } catch (error) {
      errors.push(error);
    }

    this.#active.delete(name);

    if (errors.length === 1) throw errors[0];
    if (errors.length > 1) {
      throw new AggregateError(errors, `Extension "${name}" failed to deactivate cleanly`);
    }
    return true;
  }

  configure(config = {}) {
    const apply = () => this.#applyConfiguration(config);
    const task = this.#configuration.then(apply, apply);
    this.#configuration = task.catch(() => {});
    return task;
  }

  async #applyConfiguration(config) {
    const wanted = new Map(
      Object.entries(config).filter(([, value]) => value?.enabled === true)
    );

    for (const id of [...this.#active.keys()]) {
      if (wanted.has(id)) continue;
      try {
        await this.disable(id);
      } catch (error) {
        this.#reportError(id, error);
      }
    }

    for (const [id, value] of wanted) {
      try {
        await this.enable(id, value);
      } catch (error) {
        this.#reportError(id, error);
      }
    }

    return this;
  }

  #reportError(id, error) {
    this.#editor?.dispatchEvent?.(new CustomEvent('extensionerror', {
      bubbles: true,
      composed: true,
      detail: { id, error }
    }));
  }

  getCompletionRules(context) {
    return [...this.#active.values()].flatMap(({ api }) =>
      api.getCompletionRules?.({ ...context, extensions: this }) ?? []
    );
  }

  async resolveCompletion(item, context) {
    return this.get(item.extension)?.resolveCompletion?.(item, context) ?? null;
  }

  async processInsertion(result, context) {
    let value = result;
    for (const { api } of this.#active.values()) {
      value = await api.processInsertion?.(value, context) ?? value;
    }
    return value;
  }

  beginInsertion(context) {
    let selection = null;
    for (const { api } of this.#active.values()) {
      const result = api.beginInsertion?.(context);
      if (result) selection = result;
    }
    return selection;
  }

  handleInput(context) {
    for (const { api } of this.#active.values()) {
      api.handleInput?.(context);
    }
  }

  handleKeydown(context) {
    for (const { api } of this.#active.values()) {
      if (api.handleKeydown?.(context)) return true;
    }
    return false;
  }

  #createContext(name, options, subscriptions) {
    const editor = this.#editor;
    const core = editor?.core ?? null;
    const commands = core?.commands ?? null;
    const keybindings = core?.keybindings ?? null;
    const decorations = core?.decorations ?? null;
    const contextState = { options };

    const context = {
      name,
      get options() { return contextState.options; },
      editor,
      core,
      commands,
      keybindings,
      decorations,
      subscriptions,

      has: id => this.has(id),
      get: id => this.get(id),

      on: (target, type, listener) => {
        if (!target || typeof target.on !== 'function') {
          throw new TypeError('Event target must provide on(type, listener)');
        }
        return subscriptions.add(target.on(type, listener));
      },

      listen: (target, type, listener, listenerOptions) => {
        if (!target || typeof target.addEventListener !== 'function') {
          throw new TypeError('Event target must provide addEventListener()');
        }
        target.addEventListener(type, listener, listenerOptions);
        return subscriptions.add(() =>
          target.removeEventListener(type, listener, listenerOptions)
        );
      },

      registerCommand: (id, handler, commandOptions) => {
        if (!commands) throw new Error('Editor Core commands are unavailable');
        return subscriptions.add(commands.register(id, handler, commandOptions));
      },

      registerKeybinding: (key, command, bindingOptions = {}) => {
        if (!keybindings) throw new Error('Editor Core keybindings are unavailable');
        return subscriptions.add(keybindings.register(key, command, {
          ...bindingOptions,
          source: bindingOptions.source ?? name
        }));
      },

      addDecoration: decoration => {
        if (!decorations) throw new Error('Editor Core decorations are unavailable');
        const key = `${name}:${decoration?.key ?? ++contextDecorationSequence}`;
        const value = { ...decoration, key };
        decorations.add(value);
        subscriptions.add(() => decorations.remove(key));
        return value;
      }
    };

    let contextDecorationSequence = 0;
    return {
      context: Object.freeze(context),
      setOptions: value => { contextState.options = value; }
    };
  }
}

export default Extensions;
