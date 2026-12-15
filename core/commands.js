/**
 * Command registry and dispatcher for Editor2.
 *
 * Commands are identified by stable string IDs. A handler receives a context
 * object followed by the arguments supplied to execute().
 */
export class Commands {
  #commands = new Map();
  #disposed = false;

  get size() {
    return this.#commands.size;
  }

  register(id, handler, options = {}) {
    this.#assertActive();
    this.#assertId(id);

    if (typeof handler !== 'function') {
      throw new TypeError('Command handler must be a function');
    }
    if (this.#commands.has(id)) {
      throw new Error(`Command "${id}" is already registered`);
    }

    const command = Object.freeze({
      id,
      handler,
      title: options.title == null ? id : String(options.title),
      description: options.description == null
        ? ''
        : String(options.description),
      category: options.category == null
        ? ''
        : String(options.category),
      metadata: options.metadata == null
        ? Object.freeze({})
        : Object.freeze({ ...options.metadata })
    });

    this.#commands.set(id, command);

    let active = true;
    return () => {
      if (!active) return false;
      active = false;
      return this.unregister(id);
    };
  }

  unregister(id) {
    this.#assertActive();
    return this.#commands.delete(id);
  }

  has(id) {
    return this.#commands.has(id);
  }

  get(id) {
    return this.#commands.get(id) ?? null;
  }

  list({ category } = {}) {
    const commands = [...this.#commands.values()];
    return category == null
      ? commands
      : commands.filter(command => command.category === category);
  }

  execute(id, context = {}, ...args) {
    this.#assertActive();
    const command = this.#commands.get(id);

    if (!command) {
      throw new Error(`Unknown command: ${id}`);
    }

    return command.handler(context, ...args);
  }

  clear() {
    this.#commands.clear();
  }

  dispose() {
    if (this.#disposed) return;
    this.clear();
    this.#disposed = true;
  }

  #assertId(id) {
    if (typeof id !== 'string' || id.trim() === '') {
      throw new TypeError('Command ID must be a non-empty string');
    }
  }

  #assertActive() {
    if (this.#disposed) {
      throw new Error('Commands has been disposed');
    }
  }
}

export default Commands;
