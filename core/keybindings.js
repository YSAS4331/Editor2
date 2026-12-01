import { Events } from './events.js';

/**
 * Platform-neutral keybinding registry.
 * A UI adapter supplies normalized key strings and the command context.
 */
export class Keybindings {
  #bindings = [];
  #events = new Events();
  #sequence = 0;

  get size() { return this.#bindings.length; }
  on(type, listener) { return this.#events.on(type, listener); }

  register(key, command, options = {}) {
    if (typeof key !== 'string' || !key.trim()) {
      throw new TypeError('key must be a non-empty string');
    }
    if (typeof command !== 'string' || !command.trim()) {
      throw new TypeError('command must be a non-empty string');
    }
    if (options.when != null &&
        typeof options.when !== 'string' && typeof options.when !== 'function') {
      throw new TypeError('when must be a string or function');
    }

    const binding = Object.freeze({
      id: options.id ?? `keybinding-${++this.#sequence}`,
      key: Keybindings.normalize(key),
      command,
      when: options.when ?? null,
      priority: Number.isFinite(options.priority) ? options.priority : 0,
      source: options.source ?? 'extension'
    });
    this.#bindings.push(binding);
    this.#bindings.sort((a, b) => b.priority - a.priority);
    this.#events.emit('change', { type: 'register', binding });

    let active = true;
    return () => {
      if (!active) return false;
      active = false;
      return this.unregister(binding.id);
    };
  }

  unregister(id) {
    const index = this.#bindings.findIndex(binding => binding.id === id);
    if (index < 0) return false;
    const [binding] = this.#bindings.splice(index, 1);
    this.#events.emit('change', { type: 'unregister', binding });
    return true;
  }

  resolve(key, context = {}) {
    const normalized = Keybindings.normalize(key);
    return this.#bindings.find(binding =>
      binding.key === normalized && Keybindings.matches(binding.when, context)
    ) ?? null;
  }

  dispatch(key, commands, context = {}, ...args) {
    const binding = this.resolve(key, context);
    if (!binding) return { handled: false, binding: null, result: undefined };
    if (!commands || typeof commands.execute !== 'function') {
      throw new TypeError('dispatch requires a Commands registry');
    }
    const result = commands.execute(binding.command, context, ...args);
    return { handled: true, binding, result };
  }

  list() { return [...this.#bindings]; }
  clear() {
    if (!this.#bindings.length) return;
    this.#bindings.length = 0;
    this.#events.emit('change', { type: 'clear' });
  }
  dispose() { this.clear(); this.#events.dispose(); }

  static normalize(key) {
    return String(key).trim().toLowerCase().replace(/\s*\+\s*/g, '+');
  }

  static matches(when, context) {
    if (when == null || when === '') return true;
    if (typeof when === 'function') return Boolean(when(context));
    return String(when).split(/\s*&&\s*/).every(expression => {
      const negate = expression.startsWith('!');
      const key = negate ? expression.slice(1).trim() : expression.trim();
      const value = Boolean(context?.[key]);
      return negate ? !value : value;
    });
  }
}

export default Keybindings;
