/** Editor2 opt-in runtime diagnostics. Toggle with window.IDE.debug.on = true/false. */
const root = globalThis;
const ide = root.IDE && typeof root.IDE === 'object' ? root.IDE : {};
let enabled = Boolean(ide.debug && ide.debug.on);
const debug = {
  get on() { return enabled; },
  set on(value) {
    enabled = Boolean(value);
    if (enabled) console.info('[Editor2:Debug] Enabled');
  },
  log(scope, event, details) {
    if (!enabled) return;
    if (details === undefined) console.log('[Editor2:' + scope + ']', event);
    else console.log('[Editor2:' + scope + ']', event, details);
  },
  warn(scope, event, details) {
    if (!enabled) return;
    if (details === undefined) console.warn('[Editor2:' + scope + ']', event);
    else console.warn('[Editor2:' + scope + ']', event, details);
  },
  error(scope, event, error) {
    if (!enabled) return;
    if (error === undefined) console.error('[Editor2:' + scope + ']', event);
    else console.error('[Editor2:' + scope + ']', event, error);
  }
};
Object.defineProperty(ide, 'debug', { configurable: true, enumerable: true, value: debug, writable: false });
root.IDE = ide;
export { debug };
export default debug;
