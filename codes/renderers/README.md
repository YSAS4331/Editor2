# Canvas rendering

Editor2 currently uses `CanvasRenderer` as its only rendering backend.
There is no DOMRenderer implementation or alternate DOM-based text renderer.

## Responsibilities

`CanvasRenderer` draws the visible editor content, including syntax highlighting,
diagnostics, decorations, selection, and cursor visuals. It does not own the
document, selection state, history, or keyboard / IME input.

The surrounding responsibilities are separated as follows:

- `DocumentModel` stores the source document.
- `EditorCore` manages editor state and editing operations.
- `TextAreaInput` receives browser text input and handles IME.
- `EditorView` connects the input layer to the rendering layer.
- `CanvasRenderer` paints the view model onto Canvas elements.

## Rendering lifecycle

`EditorView` creates and manages the renderer through the renderer registry.
The renderer receives the current view model and viewport / selection updates
from `EditorView`. Renderer methods are internal implementation details; the
public editor API does not expose an `editor.render()` method.

Use the editor's documented public API, such as `editor.refresh()`, when an
explicit refresh is needed.

## Renderer implementation

The shared `Renderer` base class defines the internal lifecycle used by
`CanvasRenderer`, including mounting, drawing, resizing, viewport updates,
selection updates, clearing, and disposal.

The built-in implementation is located at:

- `codes/renderers/renderer.js`
- `codes/renderers/canvas-renderer.js`
- `codes/renderers/registry.js`
- `codes/renderers/index.js`
