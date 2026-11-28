# Editor2

ブラウザ上で動作する、Web Components ベースのコードエディタです。

## Features

- **Web Components** — `<com-editor>` として既存のページに組み込めます。
- **Syntax Highlighting** — Lexer を登録することで、言語ごとの構文解析・ハイライトに対応します。
- **Line Numbers** — 行番号と現在行を表示します。
- **Editing Support** — Tab インデント、自動インデント、選択範囲の操作に対応します。
- **Lightweight** — HTML・CSS・JavaScript を中心としたブラウザ向けの構成です。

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
