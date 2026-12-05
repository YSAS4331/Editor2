import { CanvasRenderer } from './canvas-renderer.js';
import { rendererRegistry } from './registry.js';

rendererRegistry.register(CanvasRenderer);

export { Renderer } from './renderer.js';
export { RendererRegistry, rendererRegistry } from './registry.js';
export { CanvasRenderer } from './canvas-renderer.js';
