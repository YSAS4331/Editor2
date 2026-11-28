# Renderer system

Renderer is the presentation backend for Editor2. It is deliberately separate
from EditorCore and from the input controller.

## Responsibilities

A renderer receives a view model and paints it into a host element. It does
not own or mutate the Document, Selection, History, or keyboard/IME input.

The same EditorCore and input layer can therefore be paired with different
rendering backends, including DOM and Canvas.

## Built-in renderers

- `dom`: renders token spans into a `<pre>` overlay.
- `canvas`: draws tokenized source into a `<canvas>` overlay.

Both use the same textarea for input, selection, and IME. The renderer only
changes how text is displayed.

Select a renderer on an editor:

```html
<com-editor lang="javascript" renderer="dom"></com-editor>
<com-editor lang="javascript" renderer="canvas"></com-editor>
```

The renderer can also be changed at runtime:

```js
editor.renderer = 'canvas';
editor.setAttribute('renderer', 'dom');
```

## Base contract

- `static id`: unique lowercase renderer identifier.
- `new Renderer({ host })`: receives the element it owns.
- `mount()`: prepares the rendering surface.
- `render(model)`: draws the supplied view model.
- `resize(width, height)`: responds to viewport size changes.
- `setViewport({ scrollTop, scrollLeft })`: synchronizes scrolling.
- `clear()`: clears rendered content.
- `dispose()`: releases resources.

## Registry

Use `rendererRegistry.register(RendererClass)` to register a backend and
`rendererRegistry.get('dom')` to retrieve one. Built-in renderers are
registered by `renderers/index.js`.
