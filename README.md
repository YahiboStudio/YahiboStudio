# Yahibo Studio

[Yahibo Studio](https://yahibostudio.com/) のサイトと、そのサーバーのリポジトリです。Cloudflare Pages で公開しています。サイトの URL は `scripts/site.mjs` で設定します（ドメインの設定：`docs/domain.md`）。

- アプリのソースコード・ダウンロード・不具合報告：[YahiboStudio/YahiboStudioApp](https://github.com/YahiboStudio/YahiboStudioApp)
- 使い方：<https://yahibostudio.com/guide/>
- セキュリティの問題：[SECURITY.md](SECURITY.md)
- ライセンス：ソースコードは [Apache License 2.0](LICENSE)。名称とロゴの取り扱いは [YahiboStudioApp の TRADEMARKS.md](https://github.com/YahiboStudio/YahiboStudioApp/blob/main/TRADEMARKS.md)

## サイトの構成

| パス | 内容 | ビルド元 |
| --- | --- | --- |
| `/` | トップページ | `scripts/build-site.mjs`・`site/` |
| `/downloads/` | ダウンロード（最新リリースから生成。利用中の OS 版を大きく表示） | `scripts/build-site.mjs`・`site/` |
| `/app/` | Yahibo Studio（PWA：ホーム画面・アプリとしてインストール可能） | YahiboStudioApp の `src/yahibo-portal.html`（manifest とアイコンは `apps/editor/public-portal/`） |
| `/scenario/` | Scenario Writer（`?p=プロジェクト`・`?v=ゲストキー`） | YahiboStudioApp の `src/yahibo-scenario-writer.html`（`scripts/wrap-scenario.mjs`） |
| `/editor/` | Matsuko Editor | YahiboStudioApp の `src/matsuko-editor.html`（`scripts/wrap-editor.mjs`） |
| `/media/` | Yahibo Media Browser | YahiboStudioApp の `src/yahibo-media.html` |
| `/shigoro/` | Shigoro | [YahiboStudio_Shigoro](https://github.com/YahiboStudio/YahiboStudio_Shigoro) をビルドしたもの |
| `/guide/` | 使い方 | `scripts/guide-content.mjs`・`site/guide/` |
| `/api/` | ログイン・プロジェクト・共同編集 | `functions/api/[[path]].js` |

## ファイル構成

- `public/`：公開ディレクトリ。**`app/`・`scenario/`・`editor/`・`media/`・`shigoro/`・`index.html`・`downloads/` は自動生成されるため、直接編集しないこと**
  - `public/team.js`：チーム共有とログイン（`/api/` に接続）
  - `public/collab.js`：同時編集（`collab` で `npm run build` して生成）
  - `public/_headers`：キャッシュ検証を行い、更新がすぐ反映されるように設定
- `.github/workflows/sync.yml`：6 時間ごとに YahiboStudioApp の main と Shigoro からアプリを取得し、最新リリースからダウンロードページを生成して差分があれば push します。即時反映したい場合は、Actions →「Sync from MatsukoEditor」→「Run workflow」を実行します。
- `site/`：トップページ・ダウンロードページのスタイル（`site.css`）とスクリプト（`site.js`）
- `site/logo/`：ロゴ群。`yahibo-mark.svg`（Y マーク単体・テキスト色）、`yahibo-icon-dark.svg`・`yahibo-icon-light.svg`（アプリアイコン：ダーク・ライト）とその 1024px PNG、`yahibo-tile.svg`（見出しマーク。色は `site.css`）、`favicon.svg`（ライトでは黒背景、ダークでは白背景）、`apple-touch-icon.png`
- `scripts/`：ページ生成スクリプト
- `functions/`：サーバー（Cloudflare Pages Functions ＋ D1）。`functions/_config.js` に Microsoft ログインのクライアント ID を記載
- `collab/`：同時編集のクライアントコード（`client/`）とサーバー（`worker/`：Cloudflare Worker ＋ Durable Object）
- `docs/`：設定手順（`entra.md`：ログイン、`collab.md`：同時編集）

## Cloudflare Pages の設定

「Workers & Pages」→「作成」→「Pages」→「Git に接続」で、このリポジトリを選択します。

| 項目 | 値 |
| --- | --- |
| プロジェクト名 | `yahibostudio`（URL が `yahibostudio.pages.dev` になる） |
| Production branch | `main` |
| Framework preset | None |
| Build command | （空欄） |
| Build output directory | `public` |

作成後、「設定」→「バインディング」で以下を追加し、再デプロイします：

| 種類 | 変数名 | 値 |
| --- | --- | --- |
| D1 データベース | `DB` | 既存の Scenario Writer と同じデータベース（同じものを選択すると、既存のプロジェクト・メンバーをそのまま引き継げます） |
| Durable Object | `ROOM` | Worker `yahibo-collab` の `Room`（`docs/collab.md`） |

ログイン機能を使用する場合は、「変数とシークレット」に `MS_CLIENT_ID` を設定します（`docs/entra.md`）。

## ローカルでの起動方法

```bash
cd collab && npm ci && npx wrangler dev -c worker/wrangler.toml --port 8790
```

（別のターミナルで、リポジトリ直下から）

```bash
npx wrangler pages dev public --d1 DB=local-db --do ROOM=Room@yahibo-collab
```

トップ・ダウンロードページのみを再生成する場合（`release.json` は GitHub API の `repos/YahiboStudio/YahiboStudioApp/releases/latest` のレスポンス。省略時は GitHub Releases ページへのリンクのみになります）：

```bash
node scripts/build-site.mjs release.json
```
