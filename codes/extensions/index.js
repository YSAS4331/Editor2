/** Optional editor extension lifecycle and integration host. */
const loaders = new Map([
  ['Emmet', () => import('./emmet/index.js')],
  ['TabStops', () => import('./tab-stops/index.js')]
]);
export class Extensions {
  static register(id, loader) {
    if (!id || typeof loader !== 'function') throw new TypeError('An extension id and loader are required');
    if (loaders.has(String(id))) throw new Error(`Extension "${id}" is already registered`);
    loaders.set(String(id), loader);
  }
  static unregister(id) { return loaders.delete(String(id)); }

  #editor; #active = new Map(); #loading = new Map(); #configuration = Promise.resolve();
  constructor(editor) { this.#editor = editor; }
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
      const entry = this.#active.get(name); entry.options = options;
      await entry.api?.configure?.(options, this.#context(name, options));
      return entry.api;
    }
    if (this.#loading.has(name)) return this.#loading.get(name);
    const loader = loaders.get(name);
    if (!loader) throw new Error(`Unknown extension: ${name}`);
    const task = (async () => {
      const module = await loader(), definition = module.default ?? module;
      const context = this.#context(name, options);
      const api = await definition.activate?.(context, options) ?? definition;
      this.#active.set(name, { definition, api, options });
      return api;
    })();
    this.#loading.set(name, task);
    try { return await task; } finally { this.#loading.delete(name); }
  }
  async disable(id) {
    const name = String(id), entry = this.#active.get(name);
    if (!entry) return false;
    try { await entry.definition.deactivate?.(this.#context(name, entry.options), entry.api); }
    finally { this.#active.delete(name); }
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
      try { await this.disable(id); }
      catch (error) { this.#reportError(id, error); }
    }
    for (const [id, value] of wanted) {
      try { await this.enable(id, value); }
      catch (error) { this.#reportError(id, error); }
    }
    return this;
  }
  #reportError(id, error) {
    this.#editor?.dispatchEvent?.(new CustomEvent('extensionerror', {
      bubbles: true, composed: true, detail: { id, error }
    }));
  }
  getCompletionRules(context) {
    return [...this.#active.values()].flatMap(({api}) => api.getCompletionRules?.({ ...context, extensions: this }) ?? []);
  }
  async resolveCompletion(item, context) {
    return this.get(item.extension)?.resolveCompletion?.(item, context) ?? null;
  }
  async processInsertion(result, context) {
    let value=result;
    for (const {api} of this.#active.values()) value=await api.processInsertion?.(value,context) ?? value;
    return value;
  }
  beginInsertion(context) {
    let selection = null;
    for (const {api} of this.#active.values()) {
      const result = api.beginInsertion?.(context);
      if (result) selection = result;
    }
    return selection;
  }
  handleInput(context) { for (const {api} of this.#active.values()) api.handleInput?.(context); }
  handleKeydown(context) {
    for (const {api} of this.#active.values()) if (api.handleKeydown?.(context)) return true;
    return false;
  }
  #context(name, options) {
    return Object.freeze({editor:this.#editor, extensions:this, name, options,
      has:id=>this.has(id), get:id=>this.get(id)});
  }
}
export default Extensions;
