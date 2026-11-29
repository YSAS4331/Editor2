# Editor2

ブラウザ上で動作する、Web Components ベースのコードエディタです。

## Features

- **Web Components** — `<com-editor>` として既存のページに組み込めます。
- **Syntax Highlighting** — Lexer を登録することで、言語ごとの構文解析・ハイライトに対応します。
- **Canvas Rendering** — Canvas でコード、選択範囲、カーソルを描画します。
- **Line Numbers** — 行番号と現在行を表示します。
- **Editing Support** — Tab インデント、自動インデント、選択範囲の操作に対応します。
- **Lightweight** — HTML・CSS・JavaScript を中心としたブラウザ向けの構成です。

## Design policy

Editor2 は、単に構文を色分けするだけのエディタではなく、将来的に VS Code のような言語別の編集体験を提供できるエディタを目指します。

そのため、エディタ本体と各言語の仕様・編集ルールを分離します。

### Rendering と Input の役割

- **CanvasRenderer** はコード・選択範囲・カーソルの描画を担当します。通常の描画経路では DOMRenderer を使用せず、Canvas を標準にします。
- **TextAreaInput** はブラウザの文字入力・日本語 IME との接続を担当します。入力要素は描画面ではなく、入力イベントと変換状態を受け渡すアダプターとして扱います。
- **TextAreaState** は入力要素の値と選択範囲をスナップショットとして保持し、DocumentModel との差分を検出します。
- **DocumentModel** は全文の唯一の正本です。Renderer や入力要素を文書データの所有者にしません。

### Editor と Lexer の役割

- **Editor** は、テキスト入力、選択範囲、カーソル、スクロール、行番号、編集操作など、言語に依存しない共通機能を担当します。
- **Lexer** は、言語の識別、トークン化、構文ハイライト、および言語固有の編集ルールを提供します。
- 言語ごとの差は、原則として Lexer 側の定義によって表現します。言語を追加するたびに Editor 本体へ個別の条件分岐を増やす設計にはしません。

### 拡張可能なルール定義

編集補助の条件を固定的な文字列判定だけに限定しません。単純な宣言形式から複雑な判定関数まで、用途に応じて追加できる仕組みを目指します。

ルールの判定方式として、次のような種類を想定しています。

- **string** — 特定の文字列や文字を判定する。
- **regex** — 正規表現でパターンを判定する。必要に応じてカーソル位置などの特殊な位置情報も扱えるようにする。
- **token** — トークンの種類や値を使って判定する。文字列リテラルやコメント内の記号を誤判定しにくくする。
- **function** — カーソル位置、カーソル前後の文字列、現在行、文書全体などを受け取り、独自の条件を判定する。

これらは設計上の方針・候補であり、具体的な API や構文は実装時に整理します。複雑な言語仕様を無理に単純な設定へ押し込まず、必要な場合は関数で表現できることを重視します。

### 言語別の編集機能

Lexer 側で定義できるようにしたい機能の例です。

- **Indentation** — 自動インデント、インデントの増加・減少・維持・リセットなど。
- **Auto-closing** — 括弧や引用符の自動補完。HTML/XML のタグのように、入力内容から閉じ側を動的に生成するケースにも対応する。
- **Completion** — 入力候補の提示。候補の表示名、挿入テキスト、説明、種類、優先順位などを扱えるようにする。
- **Snippets** — 定型コードの展開。
- **Comments** — 言語ごとのコメント記号に応じたコメントアウト・解除。
- **Formatting** — 言語ごとのコード整形。
- **Diagnostics** — 構文や入力内容に関する警告・エラーの表示。
- **Bracket matching / Folding** — 括弧の対応表示やコードの折りたたみ。

たとえば自動補完では、固定の対応表だけでなく関数による判定・生成も可能にし、HTML/XML のタグ補完のような動的な処理を表現できる設計を目指します。

### パフォーマンス

入力中の応答性を重視します。特に構文ハイライトは、入力のたびに文書全体を無条件で再解析・再描画する方式に依存しないようにします。将来的には変更範囲を中心に解析・更新する差分処理を目指します。

大きな文書や解析負荷が高い場合にも、編集操作そのものが重くならない構成を優先します。

### Diagnostics の共通契約

- **Parser / Analyzer** は言語固有の解析結果から診断情報を生成します。診断情報は `message`・`start`・`end`・`severity`・`code`・`source` を共通形式として扱います。
- **DiagnosticManager** は言語に依存しない診断情報のスナップショットを管理し、更新ごとに `added`・`removed`・`updated`・`unchanged` の差分を提供します。
- **Editor** は Parser / Analyzer の診断情報を統合して DiagnosticManager に渡します。Renderer は診断情報を表示する責務を持ち、診断の生成・管理は行いません。
- 診断情報の位置は文書オフセットで表します。編集で位置が移動した同一診断は、差分上 `updated` として扱います。
- CanvasRenderer は診断表示を専用 Canvas レイヤーに分離します。編集時は変更された行と診断差分が影響する行だけを消去・再描画し、行数が変わる編集やスクロール・リサイズ時は全体を再描画します。

## Project structure

```text
Editor2/
├── .github/
│   └── workflows/
│       └── deploy.yml       # ビルド・GitHub Pages へのデプロイ
├── README.md
└── codes/                   # 公開するサイト本体
    ├── index.html
    ├── components/          # Web Components
    └── lexers/              # 言語別 Lexer
```

## Development

開発用ブランチは `dev` です。`codes/` 以下を編集して `dev` に push すると、GitHub Actions が HTML・CSS・JavaScript を minify し、GitHub Pages にデプロイします。

GitHub Actions の `workflow_dispatch` から手動実行することもできます。

## Deployment

GitHub Pages の公開元は **GitHub Actions** に設定してください。デプロイ用ワークフローは `.github/workflows/deploy.yml` にあります。
