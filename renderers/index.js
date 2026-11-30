import { DOMRenderer } from './dom-renderer.js';
import { CanvasRenderer } from './canvas-renderer.js';
import { rendererRegistry } from './registry.js';

rendererRegistry.register(DOMRenderer);
rendererRegistry.register(CanvasRenderer);

export { Renderer } from './renderer.js';
export { RendererRegistry, rendererRegistry } from './registry.js';
export { DOMRenderer } from './dom-renderer.js';
export { CanvasRenderer } from './canvas-renderer.js';
