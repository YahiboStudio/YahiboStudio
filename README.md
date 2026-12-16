# Yahibo Studio

[Yahibo Studio](https://yahibostudio.pages.dev/)（Matsuko Editor・Scenario Writer・Yahibo Studio Portal）のサイトと、そのサーバーのリポジトリです。Cloudflare Pages で公開しています。今は仮の住所 `yahibostudio.pages.dev` です。ドメイン `yahibostudio.com` を取ったら、つなぎ替えます（手順：`docs/domain.md`。住所は `scripts/site.mjs` で決めます）。

- アプリのソースコード・ダウンロード・不具合の報告：[YahiboStudio/MatsukoEditor](https://github.com/YahiboStudio/MatsukoEditor)
- 使い方：<https://yahibostudio.pages.dev/guide/>
- セキュリティの問題：[SECURITY.md](SECURITY.md)
- ライセンス：ソースコードは [Apache License 2.0](LICENSE)。名前とロゴの扱いは [MatsukoEditor の TRADEMARKS.md](https://github.com/YahiboStudio/MatsukoEditor/blob/main/TRADEMARKS.md)
- 計画：MatsukoEditor の `docs/web-suite-plan.md`・`docs/distribution-plan.md`

## サイトの形

| パス | 中身 | 元 |
| --- | --- | --- |
| `/` | トップ | `scripts/build-site.mjs`・`site/` |
| `/downloads/` | ダウンロード（最新のリリースから作る。使っている OS の版を大きく出す） | `scripts/build-site.mjs`・`site/` |
| `/app/` | Yahibo Studio Portal（PWA：ホーム画面・アプリとしてインストールできる） | MatsukoEditor の `src/yahibo-portal.html`（manifest とアイコンは `apps/editor/public-portal/`） |
| `/scenario/` | Scenario Writer（`?p=プロジェクト`・`?v=ゲストのキー`） | MatsukoEditor の `src/yahibo-scenario-writer.html`（`scripts/wrap-scenario.mjs`） |
| `/editor/` | Matsuko Editor | MatsukoEditor の `src/matsuko-editor.html`（`scripts/wrap-editor.mjs`） |
| `/api/` | ログイン・プロジェクト・共同作成 | `functions/api/[[path]].js` |

## ファイル

- `public/`：公開するもの。**`app/`・`scenario/`・`editor/`・`index.html`・`downloads/` は自動で作るので、直接編集しない**
  - `public/team.js`：チームで使うための共有とログイン（`/api/` につなぐ）
  - `public/collab.js`：同時編集（`collab` で `npm run build` して作る）
  - `public/_headers`：毎回確かめに行くようにして、更新がすぐ届くようにする
- `.github/workflows/sync.yml`：6 時間ごとに MatsukoEditor の main から 3 つのアプリを取ってきて、最新のリリースからダウンロードのページを作り、変わっていれば push する。すぐ反映したいときは、Actions →「Sync from MatsukoEditor」→「Run workflow」
- `site/`：トップ・ダウンロードの見た目（`site.css`）と動き（`site.js`）
- `site/logo/`：ロゴ。`yahibo-mark.svg`（Y の形だけ・文字の色）、`yahibo-icon-dark.svg`・`yahibo-icon-light.svg`（アプリアイコン：ダーク・ライト）と、その 1024px の PNG、`yahibo-tile.svg`（見出しのマーク。色は site.css）、`favicon.svg`（ライトでは黒い背景、ダークでは白い背景）、`apple-touch-icon.png`
- `scripts/`：ページを作るスクリプト
- `functions/`：サーバー（Cloudflare Pages Functions ＋ D1）。`functions/_config.js` は Microsoft のログインのクライアント ID
- `collab/`：同時編集の元のコード（`client/`）と、そのサーバー（`worker/`：Cloudflare Worker ＋ Durable Object）
- `docs/`：設定のしかた（`entra.md`：ログイン、`collab.md`：同時編集）

## Cloudflare Pages の設定

「Workers & Pages」→「作成」→「Pages」→「Git に接続」で、このリポジトリを選ぶ。

| 項目 | 値 |
| --- | --- |
| プロジェクト名 | `yahibostudio`（住所が `yahibostudio.pages.dev` になる） |
| Production branch | `main` |
| Framework preset | None |
| Build command | （空欄） |
| Build output directory | `public` |

作ったら「設定」→「バインディング」で、次を足して、デプロイし直す：

| 種類 | 変数名 | 値 |
| --- | --- | --- |
| D1 データベース | `DB` | 今の Scenario Writer と同じデータベース（同じものを選ぶと、今のプロジェクト・メンバーがそのまま使える） |
| Durable Object | `ROOM` | Worker `yahibo-collab` の `Room`（`docs/collab.md`） |

ログインを使うときは、「変数とシークレット」に `MS_CLIENT_ID`（`docs/entra.md`）。

## 手元で動かす

```bash
cd collab && npm ci && npx wrangler dev -c worker/wrangler.toml --port 8790
```

（もう 1 つの端末で、リポジトリ直下から）

```bash
npx wrangler pages dev public --d1 DB=local-db --do ROOM=Room@yahibo-collab
```

トップ・ダウンロードのページだけを作り直すとき（JSON は GitHub の API の `repos/YahiboStudio/MatsukoEditor/releases/latest` の返事。なければ、ダウンロードは GitHub のリリースのページへのリンクだけになる）：

```bash
node scripts/build-site.mjs release.json
```
