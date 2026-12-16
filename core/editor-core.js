import { CancellationTokenSource } from './cancellation-token.js';
import { Commands } from './commands.js';
import { Configuration } from './configuration.js';
import { DecorationManager } from './decoration-manager.js';
import { Document } from './document.js';
import { Events } from './events.js';
import { EditorState } from './editor-state.js';
import { History } from './history.js';
import { Keybindings } from './keybindings.js';
import { MarkerManager } from './marker-manager.js';
import { PositionMap } from './position-map.js';
import { Scheduler } from './scheduler.js';
import { Transaction } from './transaction.js';
import { SelectionManager } from './selection-manager.js';

/**
 * Language- and UI-independent coordinator for Editor2's Core services.
 * Rendering and DOM interaction belong to adapters outside this class.
 */
export class EditorCore {
  #events = new Events();
  #unsubscribers = [];
  #disposed = false;
  #document;
  #history;
  #selections;
  #markers;
  #decorations;
  #commands;
  #keybindings;
  #configuration;
  #ownsConfiguration = false;
  #scheduler;
  #cancellation = new Set();

  constructor({
    value = '',
    document = null,
    historyLimit = 100,
    selections = undefined,
    configuration = undefined
  } = {}) {
    this.#document = document ?? new Document(value);
    if (typeof this.#document.on !== 'function' ||
        typeof this.#document.applyEdits !== 'function') {
      throw new TypeError('EditorCore requires a compatible Document');
    }

    this.#history = new History(this.#document, { limit: historyLimit });
    this.#selections = new SelectionManager(selections, { document: this.#document });
    this.#markers = new MarkerManager();
    this.#decorations = new DecorationManager();
    this.#commands = new Commands();
    this.#keybindings = new Keybindings();
    this.#ownsConfiguration = !(configuration instanceof Configuration);
    this.#configuration = this.#ownsConfiguration
      ? new Configuration(configuration)
      : configuration;
    this.#scheduler = new Scheduler();

    this.#unsubscribers.push(this.#document.on('change', event => {
      const map = PositionMap.fromEvent(event);
      this.#selections.mapOffsets(map);
      if (this.#markers.size) this.#markers.map(map);
      if (this.#decorations.size) this.#decorations.map(map);
      this.#events.emit('change', { ...event, positionMap: map, core: this });
    }));
    this.#unsubscribers.push(this.#selections.on('change', event =>
      this.#events.emit('selection-change', event)
    ));
    this.#unsubscribers.push(this.#markers.on('change', event =>
      this.#events.emit('marker-change', event)
    ));
    this.#unsubscribers.push(this.#decorations.on('change', event =>
      this.#events.emit('decoration-change', event)
    ));
    this.#unsubscribers.push(this.#configuration.on('change', event =>
      this.#events.emit('configuration-change', event)
    ));
  }

  get document() { return this.#document; }
  get history() { return this.#history; }
  get selections() { return this.#selections; }
  get markers() { return this.#markers; }
  get decorations() { return this.#decorations; }
  get commands() { return this.#commands; }
  get keybindings() { return this.#keybindings; }
  get configuration() { return this.#configuration; }
  get scheduler() { return this.#scheduler; }
  get disposed() { return this.#disposed; }

  on(type, listener) {
    this.#assertActive();
    return this.#events.on(type, listener);
  }

  once(type, listener) {
    this.#assertActive();
    return this.#events.once(type, listener);
  }

  edit(callback) {
    this.#assertActive();
    if (typeof callback !== 'function') throw new TypeError('callback must be a function');
    const transaction = new Transaction(this.#document);
    try {
      callback(transaction);
      transaction.commit();
      return transaction;
    } catch (error) {
      if (transaction.isOpen) transaction.rollback();
      throw error;
    }
  }

  createCancellationSource() {
    this.#assertActive();
    const source = new CancellationTokenSource();
    this.#cancellation.add(source);
    return source;
  }

  createState() {
    this.#assertActive();
    return new EditorState({
      document: this.#document,
      version: this.#document.version,
      selections: this.#selections.value,
      markers: this.#markers.value,
      decorations: this.#decorations.value,
      configuration: this.#configuration
    });
  }

  dispose() {
    if (this.#disposed) return;
    this.#disposed = true;
    for (const unsubscribe of this.#unsubscribers.splice(0)) unsubscribe();
    for (const source of this.#cancellation) source.dispose();
    this.#cancellation.clear();
    this.#history.dispose();
    this.#selections.dispose();
    this.#markers.dispose();
    this.#decorations.dispose();
    this.#commands.dispose();
    this.#keybindings.dispose();
    if (this.#ownsConfiguration) this.#configuration.dispose();
    this.#scheduler.dispose();
    this.#events.dispose();
  }

  #assertActive() {
    if (this.#disposed) throw new Error('EditorCore has been disposed');
  }
}

export default EditorCore;
