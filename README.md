# Editor2

ブラウザ上で動作する、Web Components ベースのコードエディタです。
`<com-editor>` としてページに配置でき、言語ごとの Lexer・Parser・編集設定を組み合わせて動作します。

## Features

- **Syntax Highlighting** — 言語ごとの Lexer と AST 情報を使った構文ハイライト
- **Incremental Processing** — 編集内容に応じた Lexer / Parser の差分処理とキャッシュ
- **Diagnostics** — Parser・Analyzer が生成した診断情報と、変更差分の管理
- **Code Completion** — AST・スコープ情報を利用した入力補完
- **Extensions** — Editor Core に依存しない追加機能。Emmet / TabStops などを必要に応じて読み込み
- **Auto-closing** — 括弧や引用符、HTML タグなどの自動補完ルール
- **Smart Indentation** — 言語定義に基づく Enter / Tab のインデント制御
- **Canvas Rendering** — Canvas による構文・診断・拡張装飾の描画
- **IME Support** — TextArea を入力層として利用し、日本語 IME に対応
- **Web Components** — `<com-editor>` として既存の HTML に組み込み可能

## Quick start

`codes/index.html` がデモページです。

```html
<script type="module" src="https://cdn.jsdelivr.net/gh/YSAS4331/Editor2@main/components/editor.js"></script>

<com-editor lang="javascript"></com-editor>
<com-editor lang="css"></com-editor>
```

`type` 属性または JavaScript プロパティで、言語固有の解析モードを指定できます。JavaScript では `script` / `module` を指定します。

```html
<com-editor lang="javascript" type="module"></com-editor>
```

JavaScript からも設定できます。

```js
const editor = document.querySelector('com-editor');
editor.type = 'module'; // JavaScript: 'script' | 'module'
```

`type` は言語共通の指定方法で、値の意味は各言語の Lexer / Parser が解釈します。JavaScript では `module` にすると ES module の strict mode、`import` / `export` 宣言、top-level `await` などの解析ルールを適用します。JavaScript の既定値は `script` です。変更時は Lexer / Parser のキャッシュを破棄して再解析します。HTML 内の `<script type="module">` は自動的に `module` として解析し、通常の `<script>` は `script` として解析します。旧 `sourceType` プロパティも JavaScript 向けの互換 alias として利用できます。

## External Completion Contexts

外部から解析情報を登録し、各言語の既存 Completion Provider に渡せます。Editor2 はプロジェクトやファイル構成を管理せず、登録された情報を言語別 Provider に供給します。

```js
const editor = document.querySelector('com-editor');

editor.completion.addContext('web-playground', {
  javascript: {
    symbols,
    scopes,
    memberIndex
  },
  html: {
    // HTML-specific completion data
  },
  css: {
    // CSS-specific completion data
  }
});

// 同じ ID で再登録すると内容を更新
editor.completion.addContext('web-playground', nextContext);

// 登録解除
editor.completion.removeContext('web-playground');
```

言語 ID ごとのデータ形式と解釈は各言語の Completion Provider が担当します。現時点の JavaScript Provider は外部 `symbols` と `memberIndex`（または `analysis.memberIndex`）を補完・メンバー解決に利用します。外部 `scopes` も言語別コンテキストとして Provider に渡されますが、現在の JavaScript 実装ではスコープを現在のファイルへ結合しません。外部シンボルは現在のファイルのローカル宣言にシャドーイングされます。

## Refresh API

外部からテーマ・レイアウト・言語解析の更新を要求できます。

```js
const editor = document.querySelector('com-editor');

editor.refresh();                       // 描画のみ（既定）
editor.refresh({ mode: 'render' });     // 描画のみ
editor.refresh({ mode: 'layout' });     // レイアウトを再計算して描画
editor.refresh({ mode: 'analysis' });   // Lexer / Parser / Analyzer を再実行
editor.refresh({ mode: 'all' });        // 解析・レイアウト・描画をすべて更新

const result = editor.refresh({ mode: 'all' });
if (!result.success) console.error(result.errors);
```

戻り値は `{ success, mode, errors }` の結果オブジェクトです。`success` は処理全体の成否、`mode` は指定されたモード、`errors` は発生した例外の配列です。不正な `mode` は `TypeError` を投げます。テーマ変更には `render`、Lexer / Parser の設定変更には `analysis`、表示領域やレイアウト条件の変更には `layout`、すべてを更新する場合は `all` を指定します。

主な属性:

| 属性 | 用途 |
| --- | --- |
| `lang` | 言語 ID または alias |
| `type` | 言語固有の解析モード・種類 |
| `value` | 初期テキスト |
| `placeholder` | プレースホルダー |
| `tab` | Tab キーで挿入するスペース数 |
| `readonly` | 読み取り専用 |
| `disabled` | 編集無効 |
| `renderer` | 描画方式（`canvas`） |

## Runtime editor settings

`editor.editorSettings` で、言語定義の編集設定を実行時に上書きできます。指定した項目だけが反映されます。

```js
const editor = document.querySelector('com-editor');

// External code injects colors through CSS custom properties.
editor.style.setProperty('--one-bg', '#171923');
editor.style.setProperty('--one-fg', '#e6e6e6');
editor.style.setProperty('--one-keyword', '#c792ea');
editor.style.setProperty('--one-string', '#c3e88d');

editor.editorSettings = {
  indent: { tabSize: 4, insertSpaces: true },
  showSyntaxError: true
};
```

Editor2 自体はテーマを管理しません。既定配色は CSS 変数で定義され、利用側が `editor.style.setProperty('--one-bg', color)` のように `--one-*` を注入して変更します。

## CSS Nesting

The CSS language supports nested qualified rules and nested group at-rules. The parser preserves their source order and represents declaration runs that follow nested rules, or appear inside a nested group at-rule, as `NestedDeclarations` nodes.

```css
.card {
  color: #222;

  &:hover {
    color: #555;
  }

  .title {
    font-size: 1.25rem;
  }

  @media (width <= 48rem) {
    padding: 1rem;
    & > .description {
      display: none;
    }
  }

  background: white;
}
```

The nesting selector `&` can be used for explicit parent-selector references. Relative nested selectors without `&` are also supported. The implementation is focused on stylesheet tokenization and AST structure; it does not evaluate CSS or compute selector specificity.


CSS のネスト階層は、CSS language module が公開する `getCSSNestingContext(ast, offset)` で取得できます。最上位から現在位置までの `Rule` をたどり、途中に `@media` などの at-rule があっても階層を維持します。

```js
import { getCSSNestingContext } from './languages/css/index.js';

const context = getCSSNestingContext(ast, cursorOffset);
// {
//   selector: '.title',
//   parentSelector: '&:hover',
//   rootSelector: '.card',
//   depth: 3,
//   selectors: ['.card', '&:hover', '.title'],
//   path: [...],
//   rule: ...
// }
```

## Architecture

Editor2 は、エディタ共通機能と言語固有の処理を分離しています。

### Editor

`codes/components/editor.js` が Web Component としての入口です。入力イベント、カーソル・選択範囲、補完 UI、言語サービスの切り替えなどを統合します。言語の文法そのものは Editor に持たせません。

### Language definitions

言語ごとの設定は `codes/languages/<language>/index.js` に定義します。定義には主に次の情報をまとめます。

- `id` / `aliases` — 言語 ID と別名
- `extends` — 1つの親言語から設定を継承
- `embeddedLanguages` — HTML 内の `<script>` / `<style>` などで利用する言語の宣言
- `lexer` — トークン化
- `parser` — 構文解析（対応する言語のみ）
- `styles` — トークンの表示スタイル
- `editor` — インデント、自動補完などの編集ルール

追加機能は `extensions` に定義します。各拡張機能は `enabled` と、その機能に固有の設定を持ちます。たとえば HTML では Emmet のタグ仕様や `doc` / `!` / `document` テンプレートを `extensions.Emmet.options` に置きます。テンプレートが返す選択位置は共通の `selections` API で表現し、`TabStops` 拡張が Tab / Shift+Tab による移動を担当します。言語固有の定義は言語ファイルに残し、拡張機能の実装とは分離します。

`codes/extensions/index.js` の `Extensions` が読み込み・有効化・無効化・各機能のフックを管理します。Editor Core は個々の拡張機能を直接 import しません。拡張機能は `codes/extensions/<name>/` に配置し、共通の Extension API を通じて補完候補、挿入処理、入力イベント、キー操作に参加します。

実行時には `editor.Extensions.enable('Emmet')` / `editor.Extensions.disable('Emmet')` で切り替えられます。現在有効な機能は `editor.EnabledExtensions.has('Emmet')` / `editor.EnabledExtensions.has('TabStops')` で確認できます。

#### JavaScript からの拡張機能登録

拡張機能は `activate(context, options)` を持つオブジェクト、またはそれを返す動的 import ローダーとして登録できます。

```js
const editor = document.querySelector('com-editor');

editor.Extensions.register('MyExtension', () =>
  import('./extensions/my-extension.js')
);

await editor.Extensions.enable('MyExtension', { enabled: true });
```

拡張機能のモジュールは `default` export で定義を公開します。`activate` に渡される context から `editor` / `core` / `commands` / `keybindings` / `decorations` にアクセスできます。イベントやコマンドなどの解除処理は `subscriptions.add(disposer)` に登録すると、無効化時にまとめて破棄されます。

装飾は `context.addDecoration({ from, to, kind, options })` で追加できます。Canvas Renderer は現在、`options.background` / `options.underlineColor` / `options.borderColor` を描画します。装飾の範囲は UTF-16 オフセットです。

折りたたみプレースホルダー `[…]` の背景色は `--one-fold-placeholder-bg` で指定できます。拡張機能からは `context.editor.setStyleProperty()` を利用できます。CSS カスタムプロパティ名と値を渡し、戻り値として変更前のインライン値を受け取ります。

```js
export default {
  activate(context) {
    const previous = context.editor.setStyleProperty(
      '--one-fold-placeholder-bg', 'rgba(80, 160, 110, .22)'
    );
    return { previous };
  },
  deactivate(context, api) {
    context.editor.setStyleProperty(
      '--one-fold-placeholder-bg', api.previous || null
    );
  }
};
```
Emmet と TabStops は互いの実装を直接 import しません。Emmet は挿入テキストと選択位置を返し、TabStops は共通 API から選択位置を受け取って移動します。TabStops が無効でも、Emmet の展開自体は通常のテキスト挿入として動作します。

`codes/languages/index.js` は言語 ID と動的 import 関数の対応だけを保持します。言語を選択した時点で対象の定義を `import()` し、`extends` があれば親定義を先に解決してから `LanguageRegistry`・`LexerRegistry`・`ParserRegistry` に登録します。

### Processing pipeline

言語の切り替え時、Editor と Viewer は共通の `Editor.loadLanguage()` を通じて対象言語だけを読み込みます。初回ロード後は ES Modules と Registry のキャッシュを利用し、同じ言語の再選択でモジュールを再取得しません。`extends` はスタイル・編集設定・補完設定をオブジェクト単位でマージし、配列は子定義で置き換えます。`embeddedLanguages` は継承とは独立して埋め込み言語を宣言し、HTML では JavaScript・JSON・CSS のトークン化に利用します。CSS は独立した組み込み言語として CSS Lexer / Parser を持ち、HTML の `<style>` 要素でも再利用されます。CSS Nesting の `&` セレクター、ネストした qualified rules、ネストした group at-rules、およびルール間に現れる宣言の順序を解析します。

- **Lexer** — ソースコードをトークン列に変換
- **Parser** — トークン列を AST などの構文情報に変換
- **Analyzer** — AST を解析し、スコープ・シンボル・診断情報などを生成
- **CompletionProvider** — 言語情報と解析結果から補完候補を生成
- **DiagnosticManager** — 診断情報のスナップショットと差分を管理
- **Renderer** — トークン、カーソル、選択範囲、診断表示を描画

### Document and input

- **DocumentModel** は編集文書の正本です。
- **TextAreaInput** はブラウザ入力と IME を受け持ちます。
- **EditorView** は入力層と Renderer を接続します。
- **CanvasRenderer** は表示を担当し、文書データや言語解析の所有者にはなりません。

## Project structure

```text
Editor2/
├── .github/
│   └── workflows/
│       └── deploy.yml
├── README.md
└── codes/
    ├── index.html
    ├── components/       # Editor と View
    ├── core/             # DocumentModel などの共通基盤
    ├── languages/        # 言語定義と LanguageRegistry
    ├── lexers/           # Lexer 実装と LexerRegistry
    ├── parsers/          # Parser 実装と ParserRegistry
    ├── analyzers/        # AST / Scope 解析
    ├── completion/       # 入力補完
    ├── extensions/       # 任意機能の管理と Emmet / TabStops などの拡張機能
    ├── diagnostics/      # 診断情報の管理
    ├── highlighting/     # AST に基づくハイライト処理
    └── renderers/        # Canvas Renderer
```

## Development

開発用ブランチは `dev` です。主な開発対象は `codes/` 以下です。

`dev` への push を契機に GitHub Actions が esbuild でバンドル・minify し、生成物を `main` に公開します。`main` は jsDelivr (`@main`) から配信するビルド成果物専用ブランチです。ソースは `dev` の `codes/` 以下で管理します。

## Deployment

Cloudflare Pages の公開元は `main` ブランチです。ビルドと `main` への反映は `.github/workflows/deploy.yml` で管理します。
