# ドメイン yahibostudio.com への切り替え（W2）

サイトの URL を `yahibostudio.pages.dev` から **`yahibostudio.com`** に切り替える手順です（Web 版統合計画の W2・W6・W7）。

## 重要な前提

- **`yahibostudio.pages.dev` は停止しない。** 以前のバージョンのデスクトップ版には、この URL がアプリ内にハードコードされたまま動作し続けます。後からリダイレクトを設定する際も、`/api/` はリダイレクトせずそのまま応答するようにします。
- 変更するのはドメインのみです。D1・Yjs・API の仕様は変更しません。ログインしたユーザーは、どちらの URL でも同一ユーザーとして扱われます（サーバー側で識別するため）。
- ブラウザ内のローカルデータ（Matsuko Editor の Web 版プロジェクト、未ログインユーザーの `ysw.team` のキーなど）は、オリジン（URL）が変わると参照できなくなります。データ引き継ぎは W6 で対応します。

## 手順

### 1. ドメインを取得して接続する（Cloudflare の管理画面）

1. Cloudflare Registrar で `yahibostudio.com` を取得します（Cloudflare で取得すると DNS 設定が自動で行われます）。
2. Pages のプロジェクト `yahibostudio` →「カスタムドメイン」で `yahibostudio.com` と `www.yahibostudio.com` を追加します。
3. `https://yahibostudio.com/api/ping` が応答することを確認します。

### 2. ログインのリダイレクト URI を追加する（ドメイン切り替え前に）

**既存の URI は残したまま、新しい URI を追加します**（旧 URL で開いているユーザーや以前のバージョンのデスクトップ版がログインできるようにするため）。

- Microsoft Entra（`docs/entra.md`）：リダイレクト URI に `https://yahibostudio.com/auth/` などを、既存の `yahibostudio.pages.dev` と同じ形式で追加します。
- Google Cloud の OAuth クライアント：「承認済みの JavaScript 生成元」と「承認済みのリダイレクト URI」に、新しい URL を追加します。

### 3. サイト（このリポジトリ）の URL を更新する

- `scripts/site.mjs` の `SITE`（ページ生成・スクリーンショット撮影・管理者承認リンク）
- `functions/_config.js` の `SITE`
- `public/robots.txt` の `Sitemap:`
- `README.md`・`docs/entra.md` の記載

`scripts/guide-shots.mjs` は、アプリ内に記載された URL へのリクエストを `public/` のファイルで差し替えて応答します。**アプリ（YahiboStudioApp）の URL を変更するのと同じタイミングで更新してください。** ずれると使い方ページのスクリーンショットが撮影できません（失敗しても前の画像のまま公開されます）。

### 4. アプリ（YahiboStudioApp）の URL を更新する

URL は次の 3 か所で定義しています（2026-12-16 に集約済み）：

- Web・Portal・Media Browser：`apps/editor/src/core/site.ts` の `SITE`
- デスクトップ版（Rust）：`apps/editor/src-tauri/src/lib.rs` の `site!()`
- Scenario Writer のデスクトップ版読み込み用スクリプト：`apps/editor/src/scenario/desktop.js` の `SITE`

変更後、`npm run build:web` で `src/matsuko-editor.html`・`src/yahibo-media.html` を再ビルドします。テスト（`core/gauth.test.ts`、`apps.rs`・`swsite.rs` 内のテスト）には現在の URL が直接記述されているため、あわせて修正します。

デスクトップ版は、URL が正しいことを検証してから画面を開きます。**新しいバージョンでは、新しい URL と旧 URL の両方を受け付ける**ようにします（旧 URL のページから移行してきたユーザーにも対応するため）。

### 5. 引き継ぎ（W6）とリダイレクト（W7）

- W6：旧 URL のブラウザ内データを新しい URL へ引き継ぐ仕組み
- W7：`yahibostudio.pages.dev` のページを `yahibostudio.com` へリダイレクトする（`/api/` と、以前のバージョンのデスクトップ版が開くパスは除外）。アプリ内の「使い方」「バージョン情報」のリンクも新しい URL に更新する

## 切り替え後の確認項目

- 切り替え前に作成したプロジェクト（データ入りのもの）を新しい URL で開き、内容が一致していること
- Microsoft・Google でログインできること（新旧両方の URL）
- 以前のバージョンのデスクトップ版で、Portal・Scenario Writer が従来どおり開くこと
- 2 つのブラウザで同じプロジェクトを開き、同時編集ができること
