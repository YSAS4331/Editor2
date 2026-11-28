import { DOMRenderer } from './dom-renderer.js';
import { rendererRegistry } from './registry.js';

rendererRegistry.register(DOMRenderer);

export { Renderer } from './renderer.js';
export { RendererRegistry, rendererRegistry } from './registry.js';
export { DOMRenderer } from './dom-renderer.js';
