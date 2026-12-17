# Editor2 Extensions

Editor2 extensions add optional behavior to `<com-editor>` without modifying the editor itself. The extension host supports built-in and third-party extensions, asynchronous loading, lifecycle cleanup, completion providers, insertion processing, editor events, commands, keybindings, decorations, and markers.

> **API status:** The extension API is currently evolving. This guide documents the implementation on the `dev` branch; names and hook contracts may change before a stable release.

## Quick start

Get the editor element, register an extension loader, then enable it:

```js
const editor = document.querySelector('com-editor');

editor.Extensions.register('HelloExtension', () =>
  import('./hello-extension.js')
);

const api = await editor.Extensions.enable('HelloExtension');
```

The imported module should have a default export containing the extension definition:

```js
// hello-extension.js
export default {
  name: 'HelloExtension',

  activate(context, options) {
    console.log('Hello from', context.name, options);

    return {
      // Public API returned by editor.Extensions.get('HelloExtension')
    };
  },

  deactivate(context, api) {
    // Release resources not registered through context.
  }
};
```

A loader may also return the definition directly:

```js
editor.Extensions.register('HelloExtension', async () => ({
  name: 'HelloExtension',
  activate(context) {
    return { sayHello: () => console.log('Hello!') };
  }
}));
```

You can also pass a definition object directly to `register`:

```js
editor.Extensions.register('HelloExtension', {
  name: 'HelloExtension',
  activate(context) {
    return { sayHello: () => console.log('Hello!') };
  }
});
```

## Registering and managing extensions

The extension manager is available as `editor.Extensions`.

| API | Description |
| --- | --- |
| `register(id, loaderOrDefinition)` | Register an extension. IDs must be unique. |
| `unregister(id)` | Remove a registered extension. An active or loading extension cannot be unregistered. |
| `enable(id, options?)` | Load and activate an extension. Returns its public API. |
| `disable(id)` | Deactivate an extension and dispose its subscriptions. |
| `get(id)` | Get the active extension's public API, or `null`. |
| `has(id)` | Check whether an extension is active. |
| `list()` | Get the IDs of active extensions. |
| `configure(config)` | Enable and configure entries marked with `enabled: true`; disable other active extensions. |

The manager also exposes:

- `editor.Extensions.RegisteredExtensions`: a frozen array of registered IDs.
- `editor.Extensions.EnabledExtensions`: a read-only iterable view with `has(id)`, `list()`, and iteration.
- `editor.EnabledExtensions`: the same enabled-extension view.

Example:

```js
await editor.Extensions.enable('BracketPairColorizer', {
  colors: ['#e06c75', '#61afef', '#98c379']
});

const colorizer = editor.Extensions.get('BracketPairColorizer');
await colorizer.setColors(['tomato', 'royalblue', 'seagreen']);

await editor.Extensions.disable('BracketPairColorizer');
```

Calling `enable` for an already active extension updates its options and calls the API's optional `configure(options, context)` method. Concurrent calls while an extension is loading share the same activation.

## Extension definition and lifecycle

An extension definition can provide these methods:

| Method | Purpose |
| --- | --- |
| `activate(context, options)` | Called when enabled. May be asynchronous. Its return value becomes the extension's public API. |
| `deactivate(context, api)` | Called when disabled. Use it for extension-specific cleanup. |
| `getCompletionRules(context)` | Return completion rules to contribute to the editor. |
| `resolveCompletion(item, context)` | Resolve a completion item into an insertion result. |
| `processInsertion(result, context)` | Transform an insertion result before it is inserted. |
| `beginInsertion(context)` | Observe a new insertion and optionally return a selection range. |
| `handleInput(context)` | Observe editor input. |
| `handleKeydown(context)` | Handle a keyboard event. Return `true` when handled. |

All hooks are optional. An extension can implement only the capabilities it needs.

The value returned by `activate` is the public API available through `editor.Extensions.get(id)`. Keep extension-private state inside the activation closure.

## Extension context

The `context` passed to lifecycle and extension hooks provides the following APIs.

### Identity and options

- `context.name`: this extension's registered ID.
- `context.options`: the current options object. It is updated when the extension is enabled again with new options.
- `context.has(id)`: check whether another extension is active.
- `context.get(id)`: get another active extension's public API, or `null`.

Extensions are independent by default. Use `context.has` and `context.get` only for optional integrations; do not assume another extension is installed.

### Editor

`context.editor` is a read-only facade for common editor operations:

- Properties: `value`, `language`, `selectionStart`, `selectionEnd`, `lineCount`.
- Methods: `getText(range?)`, `getLine(line)`, `getPositionAt(offset)`, `getOffsetAt(position)`, `parse()`, `analyze()`, `getTokens()`, `focus(...args)`, `select()`, `setSelectionRange(start, end)`, `insertText(text)`, and `refresh()`.

The `value` property can be read and assigned. Prefer the provided editor methods over reaching into editor internals.

### Parsing and tokens

The editor facade exposes the same language-analysis pipeline as the editor element:

```js
const parsed = await context.editor.parse();
console.log(parsed?.ast, parsed?.diagnostics);

const analysis = await context.editor.analyze();
console.log(analysis?.ast, analysis?.symbols, analysis?.scopes);

const tokens = await context.editor.getTokens();
console.log(tokens);
```

- `parse()` returns the parser result, `{ ast, diagnostics }`, or `null` when the active language has no parser.
- `analyze()` returns the parser result with semantic analysis data, including `symbols`, `scopes`, and `analysis`, or `null` when no AST is available.
- `getTokens()` returns a frozen array of tokens for the current source, or `null` if the language changes while its services are loading. It does not require a Parser.

These methods are asynchronous and use Editor2's existing language loading and caches. Call them when needed rather than on every animation frame or keystroke unless the extension specifically needs live analysis.

### Document

`context.document` provides document information without exposing the internal document model:

- Properties: `version`, `length`, `lineCount`.
- Methods: `getText(range?)`, `getLine(line)`, `getPositionAt(offset)`, and `getOffsetAt(position)`.

### Decorations

Use `context.decorations.add(decoration)` to add a decoration. The returned handle has a `key` and a `dispose()` method.

```js
const decoration = context.decorations.add({
  from: 0,
  to: 5,
  kind: 'highlight',
  options: { color: 'tomato' }
});

// Later, if you need to remove it early:
decoration.dispose();
```

Other methods:

- `context.decorations.remove(target)`
- `context.decorations.clear()` — clears decorations owned by this extension.
- `context.decorations.find(...args)`
- Read-only `value` and `size` properties.

Decorations created through this context are automatically disposed when the extension is disabled.

### Markers

Use `context.markers.add(marker)` to add a marker. The returned handle has a `key` and a `dispose()` method.

Other methods are `remove(target)`, `clear()`, and `find(...args)`, with read-only `value` and `size` properties. Markers created through this context are automatically removed when the extension is disabled. The marker object follows the editor's marker data shape.

### Events and commands

Subscriptions created through the context are automatically cleaned up when the extension is disabled.

```js
context.on('change', event => {
  console.log('Document changed', event);
});

context.listen('keydown', event => {
  // Observe a DOM event from the editor element.
});

const command = context.registerCommand(
  'hello-extension.sayHello',
  () => console.log('Hello!')
);

context.executeCommand('hello-extension.sayHello');
```

- `context.on(type, listener)`: subscribe to an editor-core event.
- `context.listen(type, listener, options?)`: listen to a DOM event on the editor element.
- `context.registerCommand(id, handler, options?)`: register an editor command.
- `context.executeCommand(id, commandContext, ...args)`: execute a registered command.
- `context.registerKeybinding(key, command, options?)`: register a keybinding. The extension ID is used as the default keybinding source.

The exact event names and command/keybinding contracts are defined by the corresponding Editor2 core APIs.

## Completion

An extension can contribute completion rules through `getCompletionRules()`.

A completion rule has an ID, an optional priority, a `match` function, and an `items` function:

```js
export default {
  name: 'ExampleCompletion',

  getCompletionRules() {
    return [{
      id: 'example-completion',
      priority: 0,

      match({ source, position, tokens, language, extensions }) {
        return source.slice(0, position).endsWith('hello');
      },

      items({ source, position }) {
        return [{
          label: 'helloWorld',
          insertText: 'helloWorld',
          kind: 'Example',
          extension: 'ExampleCompletion',
          detail: 'Example completion'
        }];
      }
    }];
  },

  resolveCompletion(item) {
    if (item.extension !== 'ExampleCompletion') return null;
    return 'helloWorld';
  }
};
```

The rule's `match` function decides whether it applies. Its `items` function returns completion items. Set the item's `extension` to the registered extension ID so the extension host can route the selected item to that extension's `resolveCompletion` method.

The completion rule receives the current source, caret position, tokens, language, and extension manager. The items callback receives the completion context, including source and position.

## Insertion pipeline

Completion resolution may return a string or an insertion result object. An insertion result can contain:

```js
{
  text: '<button>Click me</button>',
  cursorOffset: 8,
  selections: [
    { start: 8, end: 15 }
  ]
}
```

- `text`: text to insert.
- `cursorOffset`: cursor position within the inserted text.
- `selections`: optional ranges within the inserted text, used by extensions such as TabStops.

Active extensions may transform the result through `processInsertion(result, context)`. The insertion pipeline then notifies extensions through `beginInsertion`. This shared result contract allows an insertion provider and a selection-navigation extension to work together without depending directly on each other.

## Input and keyboard hooks

`handleInput(context)` receives the input context after editor input. `handleKeydown(context)` receives the keyboard context; return `true` when the extension handled the event to stop further extension handlers from handling it.

`beginInsertion(context)` is called for insertion results. An extension may return a selection range to request that the editor select that range.

These hooks are intended for behavior that integrates with the editor's normal input lifecycle. Avoid modifying private editor fields or depending on internal DOM structure.

## Built-in extensions

The current implementation registers these built-in extensions:

| ID | Description |
| --- | --- |
| `Emmet` | Emmet abbreviation completion and expansion. |
| `TabStops` | Tab / Shift+Tab navigation through insertion-provided selection ranges. |
| `BracketPairColorizer` | Colors matching bracket pairs using decorations; accepts a `colors` option and exposes `setColors(colors)`. |
| `JSDoc` | Parses JSDoc blocks, associates documentation with JavaScript AST declarations, collects typedef metadata, and contributes tag completion. |\n| `UserSnippets` | Provides language-scoped user snippets, including JavaScript inside HTML `<script>` elements, and expands tab stops. |

Built-ins use the same extension host and lifecycle as third-party extensions.

## Best practices

1. Use a unique, namespaced extension ID, such as `com.example.my-extension`.
2. Keep the extension self-contained and use the public context APIs.
3. Treat integrations with other extensions as optional.
4. Dispose manually created resources in `deactivate`; context-managed subscriptions, decorations, and markers are cleaned up automatically.
5. Validate options and completion data before using them.
6. Do not assume internal implementation details or undocumented DOM structure are stable.
7. Pin the Editor2 version your extension was developed and tested against.

## Example: a small event extension

```js
export default {
  name: 'com.example.change-counter',

  activate(context) {
    let changes = 0;

    context.on('change', () => {
      changes++;
      console.log(`Changes: ${changes}`);
    });

    return {
      get count() {
        return changes;
      }
    };
  }
};
```

Enable it with:

```js
await editor.Extensions.enable('com.example.change-counter');
console.log(editor.Extensions.get('com.example.change-counter').count);
```


## User snippets

The built-in `UserSnippets` extension reads the `snippets` option as a VS Code-style language map:

```js
await editor.Extensions.enable('UserSnippets', {
  snippets: {
    javascript: {
      'Console log': {
        prefix: ['log', 'clog'],
        body: ['console.log(${1:value});', '$0'],
        description: 'Log output'
      }
    }
  }
});
```

Snippet bodies support numbered tab stops (`$1`, `$2`), default placeholders (`${1:value}`), choice placeholders (`${1|one,two|}`), and the final cursor position (`$0`). Enable `TabStops` alongside `UserSnippets` to navigate the inserted placeholders with Tab and Shift+Tab.
