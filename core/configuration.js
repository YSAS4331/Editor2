import { Events } from './events.js';

/**
 * Extensible key/value configuration with defaults, validation and change events.
 * Values are shallowly stored; callers should use immutable option objects.
 */
export class Configuration {
  #defaults;
  #values;
  #validators;
  #events = new Events();

  constructor({ defaults = {}, values = {}, validators = {} } = {}) {
    this.#defaults = new Map(Object.entries(defaults));
    this.#values = new Map(Object.entries(values));
    this.#validators = new Map(Object.entries(validators));
    for (const [key, value] of this.#values) this.#validate(key, value);
  }

  get size() { return new Set([...this.#defaults.keys(), ...this.#values.keys()]).size; }
  on(type, listener) { return this.#events.on(type, listener); }

  has(key) { return this.#values.has(key) || this.#defaults.has(key); }
  get(key, fallback) {
    if (this.#values.has(key)) return this.#values.get(key);
    return this.#defaults.has(key) ? this.#defaults.get(key) : fallback;
  }

  set(key, value, { source = 'user' } = {}) {
    this.#assertKey(key);
    this.#validate(key, value);
    const previous = this.get(key);
    if (Object.is(previous, value) && this.#values.has(key)) return false;
    this.#values.set(key, value);
    this.#events.emit('change', { key, value, previous, source });
    return true;
  }

  setMany(values, options) {
    if (!values || typeof values !== 'object' || Array.isArray(values)) {
      throw new TypeError('values must be an object');
    }
    const entries = Object.entries(values);
    for (const [key, value] of entries) {
      this.#assertKey(key);
      this.#validate(key, value);
    }
    let changed = false;
    for (const [key, value] of entries) changed = this.set(key, value, options) || changed;
    return changed;
  }

  define(key, defaultValue, validator = undefined) {
    this.#assertKey(key);
    if (this.#defaults.has(key) || this.#values.has(key)) {
      throw new Error(`Configuration "${key}" is already defined`);
    }
    if (validator !== undefined && typeof validator !== 'function') {
      throw new TypeError('validator must be a function');
    }
    if (validator) this.#validators.set(key, validator);
    this.#validate(key, defaultValue);
    this.#defaults.set(key, defaultValue);
    this.#events.emit('define', { key, defaultValue });
    return () => {
      this.#defaults.delete(key);
      this.#values.delete(key);
      this.#validators.delete(key);
    };
  }

  reset(key) {
    if (key === undefined) {
      const keys = [...this.#values.keys()];
      for (const name of keys) this.reset(name);
      return;
    }
    if (!this.#values.has(key)) return false;
    const previous = this.#values.get(key);
    this.#values.delete(key);
    this.#events.emit('change', {
      key, value: this.get(key), previous, source: 'reset'
    });
    return true;
  }

  entries() {
    const keys = new Set([...this.#defaults.keys(), ...this.#values.keys()]);
    return [...keys].map(key => [key, this.get(key)]);
  }

  toJSON() { return Object.fromEntries(this.entries()); }
  dispose() { this.#events.dispose(); }

  #validate(key, value) {
    const validator = this.#validators.get(key);
    if (validator && validator(value, key) === false) {
      throw new TypeError(`Invalid configuration value: ${key}`);
    }
  }

  #assertKey(key) {
    if (typeof key !== 'string' || !key.trim()) {
      throw new TypeError('Configuration key must be a non-empty string');
    }
  }
}

export default Configuration;
