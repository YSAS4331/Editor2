# Editor2

ブラウザ上で動作する、Web Components ベースのコードエディタです。
`<com-editor>` としてページに配置でき、言語ごとの Lexer・Parser・編集設定を組み合わせて動作します。

## Features

- **Syntax Highlighting** — 言語ごとの Lexer と AST 情報を使った構文ハイライト
- **Incremental Processing** — 編集内容に応じた Lexer / Parser の差分処理とキャッシュ
- **Diagnostics** — Parser・Analyzer が生成した診断情報と、変更差分の管理
- **Code Completion** — AST・スコープ情報を利用した入力補完
- **Emmet** — HTML 言語で有効化できる独立モジュールによる省略記法の展開
- **Auto-closing** — 括弧や引用符、HTML タグなどの自動補完ルール
- **Smart Indentation** — 言語定義に基づく Enter / Tab のインデント制御
- **Canvas / DOM Rendering** — 描画方式を切り替え可能
- **IME Support** — TextArea を入力層として利用し、日本語 IME に対応
- **Web Components** — `<com-editor>` として既存の HTML に組み込み可能

## Quick start

`codes/index.html` がデモページです。

```html
<script type="module" src="./components/editor.js"></script>

<com-editor lang="javascript"></com-editor>
```

主な属性:

| 属性 | 用途 |
| --- | --- |
| `lang` | 言語 ID または alias |
| `value` | 初期テキスト |
| `placeholder` | プレースホルダー |
| `tab` | Tab キーで挿入するスペース数 |
| `readonly` | 読み取り専用 |
| `disabled` | 編集無効 |
| `renderer` | 描画方式（`canvas` / `dom`） |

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

Emmet は通常の補完 UI に候補として統合し、言語定義のトップレベル `emmet` 設定で有効化します。たとえば HTML では `emmet: { apply: true, options: { tags: { void, known }, requireOperator, aliases, classAttrName, selfClosingSlash } }` のように、言語ごとのタグ仕様と展開ルールを渡します。エイリアスは `{ name, type, value }` 形式で、`type` は `tag`・`class`・`id` を指定できます。Emmet モジュール自体は HTML / SVG / XML を判定せず、渡されたオプションだけを使って解析・生成します。

`codes/languages/index.js` は言語 ID と動的 import 関数の対応だけを保持します。言語を選択した時点で対象の定義を `import()` し、`extends` があれば親定義を先に解決してから `LanguageRegistry`・`LexerRegistry`・`ParserRegistry` に登録します。

### Processing pipeline

言語の切り替え時、Editor と Viewer は共通の `Editor.loadLanguage()` を通じて対象言語だけを読み込みます。初回ロード後は ES Modules と Registry のキャッシュを利用し、同じ言語の再選択でモジュールを再取得しません。`extends` はスタイル・編集設定・補完設定をオブジェクト単位でマージし、配列は子定義で置き換えます。`embeddedLanguages` は継承とは独立して埋め込み言語を宣言し、HTML では JavaScript と JSON のトークン化に利用します。CSS は定義上の対応先として予約しており、CSS Lexer の実装後に有効になります。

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
- **CanvasRenderer / DOMRenderer** は表示を担当し、文書データや言語解析の所有者にはなりません。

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
    ├── emmet/            # Emmet 記法の解析と HTML 生成
    ├── diagnostics/      # 診断情報の管理
    ├── highlighting/     # AST に基づくハイライト処理
    └── renderers/        # Canvas / DOM Renderer
```

## Development

開発用ブランチは `dev` です。主な開発対象は `codes/` 以下です。

`dev` への push を契機に GitHub Actions がビルド・デプロイ処理を実行し、生成物を `main` に反映します。依存パッケージのインストールを前提としない、ブラウザ標準の JavaScript / HTML / CSS を中心とした構成です。

## Deployment

GitHub Pages の公開元は **GitHub Actions** に設定してください。デプロイ処理は `.github/workflows/deploy.yml` で管理します。
