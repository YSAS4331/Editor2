# Renderer system

Renderer is the presentation backend for Editor2. It is deliberately separate
from EditorCore and from the input controller.

## Responsibilities

A renderer receives a view model and paints it into a host element. It does
not own or mutate the Document, Selection, History, or keyboard/IME input.

The same EditorCore and input layer can therefore be paired with different
rendering backends, such as DOM and Canvas.

## Base contract

- `static id`: unique lowercase renderer identifier.
- `new Renderer({ host })`: receives the element it owns.
- `mount()`: prepares the rendering surface.
- `render(model)`: draws the supplied view model.
- `resize(width, height)`: responds to viewport size changes.
- `clear()`: clears rendered content.
- `dispose()`: releases resources and clears the host.

The base class intentionally leaves `render()` abstract. Concrete renderers
must define a consistent model contract before they are registered.

## Registry

Use `rendererRegistry.register(RendererClass)` to register a backend and
`rendererRegistry.get('dom')` to retrieve one.

DOMRenderer and CanvasRenderer are the next implementation steps. This
foundation does not yet replace the current EditorView.
