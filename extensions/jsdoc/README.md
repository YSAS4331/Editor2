# JSDoc Extension

Optional JSDoc parsing and analysis for Editor2 JavaScript documents.

## Enable

The extension is registered as `JSDoc`:

```js
const api = await editor.Extensions.enable('JSDoc');
const result = await api.analyze();

console.log(result.docs);
console.log(result.associations);
console.log(result.typedefs);
```

## Supported tags

The first implementation recognizes `@param`, `@arg`, `@argument`, `@returns`, `@return`, `@type`, `@typedef`, `@property`, `@prop`, `@callback`, `@template`, `@deprecated`, `@example`, `@see`, `@throws`, `@extends`, `@implements`, and visibility/modifier tags.

## Type expressions

The type parser supports named types, generic arguments, unions, nullable/non-nullable/rest prefixes, arrays, and record-style object types. Unsupported syntax produces a warning rather than throwing.

## Type checking

Type diagnostics are opt-in, matching TypeScript's JavaScript checking directives:

- `// @ts-check` enables diagnostics for the file.
- `// @ts-nocheck` disables them, even if `@ts-check` is also present.
- Without either directive, JSDoc annotations remain documentation and do not produce type errors.

The checker validates inferred initializer values and subsequent direct assignments against variable-level `@type` annotations. It evaluates primitive and built-in types, unions, nullable/non-nullable types, generic arrays, function types, record properties, and locally declared `@typedef` shapes. Unresolved external names remain unknown rather than being guessed. Diagnostics are submitted through the JSDoc extension context and use Editor2's standard diagnostic presentation.

## Analysis model

`api.parse(source)` returns JSDoc blocks and parse diagnostics. `api.analyze()` additionally associates each documentation block with the next AST declaration when only whitespace separates them, and collects `@typedef` declarations and their `@property` tags.

The extension contributes JSDoc tag completion inside documentation comments and documentation tooltips when hovering over a documented declaration, its parameters, or one of its references. Parameter bindings are resolved against their AST nodes, including destructured/default parameters. Hover information includes declared `@param`, `@returns`, and `@type` annotations. It uses the Editor's shared hover pipeline, so no text selection is required. It does not modify the JavaScript parser or execute annotations.

## Current limitations

This is an incremental checker, not a replacement for TypeScript. It does not yet perform full control-flow narrowing, generic inference, member/property validation, overload resolution, or complete Closure/TypeScript compatibility. Unsupported or unresolved types are intentionally treated as unknown to avoid misleading diagnostics.
