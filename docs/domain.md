# ドメイン yahibostudio.com への切り替え（W2）

サイトの住所を `yahibostudio.pages.dev` から **`yahibostudio.com`** にするときの手順です（計画：MatsukoEditor の `docs/web-suite-plan.md` の W2・W6・W7）。

## 大事なこと

- **`yahibostudio.pages.dev` は止めない。** 前の版のデスクトップ版は、この住所がアプリの中に書かれたまま動き続けます。あとで転送にするときも、`/api/` は転送せずにそのまま応えるようにします。
- 変えるのは住所だけです。D1・Yjs・API の形は変えません。ログインした人は、どの住所でも同じ人です（サーバーで見分けるため）。
- ブラウザーの中の保存（Matsuko Editor の Web 版のプロジェクト、ログインしていない人の `ysw.team` の鍵）は、住所が変わると見えなくなります。引き継ぎは W6 で行います。

## 手順

### 1. ドメインを取って、つなぐ（Cloudflare の画面）

1. Cloudflare Registrar で `yahibostudio.com` を取る（Cloudflare で取ると、DNS の設定がいりません）
2. Pages のプロジェクト `yahibostudio` →「カスタムドメイン」で `yahibostudio.com` と `www.yahibostudio.com` を足す
3. `https://yahibostudio.com/api/ping` が返事をすることを確かめる

### 2. ログインの戻り先を足す（住所を変える前に）

**今の分は残したまま、新しい分を足します**（前の住所で開いている人・前の版のデスクトップ版がログインできるように）。

- Microsoft Entra（`docs/entra.md`）：リダイレクト URI に `https://yahibostudio.com/auth/` などを、今の `yahibostudio.pages.dev` の分と同じ形で足す
- Google Cloud の OAuth クライアント：「承認済みの JavaScript 生成元」と「承認済みのリダイレクト URI」に、新しい住所の分を足す

### 3. サイト（このリポジトリ）の住所を変える

- `scripts/site.mjs` の `SITE`（ページ作り・画像の撮影・管理者の承認のリンク）
- `functions/_config.js` の `SITE`
- `public/robots.txt` の `Sitemap:`
- `README.md`・`docs/entra.md` の説明

`scripts/guide-shots.mjs` は、アプリの中に書かれた住所への読み込みを `public/` のファイルで返します。**アプリ（MatsukoEditor）の住所を変えるのと同じときに変えます。** ずれると、使い方の画像が撮れません（撮れなくても前の画像のまま公開されます）。

### 4. アプリ（MatsukoEditor）の住所を変える

住所は、次の 3 か所で決めています（2026-12-16 にまとめた）：

- Web・Portal・Media Browser：`apps/editor/src/core/site.ts` の `SITE`
- デスクトップ版（Rust）：`apps/editor/src-tauri/src/lib.rs` の `site!()`
- Scenario Writer のデスクトップ版の読み込み用スクリプト：`apps/editor/src/scenario/desktop.js` の `SITE`

変えたら `npm run build:web` で `src/matsuko-editor.html`・`src/yahibo-media.html` を作り直します。テスト（`core/gauth.test.ts`、`apps.rs`・`swsite.rs` の中のテスト）には今の住所がそのまま書いてあるので、一緒に直します。

デスクトップ版は、住所が合っているかを確かめてから画面を開きます。**新しい版では、新しい住所と前の住所の両方を受け付ける**ようにします（前の住所のページから移ってきた人も困らないように）。

### 5. 引き継ぎ（W6）と転送（W7）

- W6：前の住所のブラウザーの中のデータを、新しい住所へ渡す仕組み
- W7：`yahibostudio.pages.dev` のページを `yahibostudio.com` へ転送する（`/api/` と、前の版のデスクトップ版が開く道は除く）。アプリの中の「使い方」「バージョン情報」のリンクも新しい住所にする

## 変えたあとに確かめること

- 変える前に作ったプロジェクト（中身を入れたもの）を、新しい住所で開いて、中身が同じこと
- Microsoft・Google でログインできること（新しい住所・前の住所の両方）
- 前の版のデスクトップ版で、Portal・Scenario Writer が今までどおり開くこと
- 2 つのブラウザーで同じプロジェクトを開いて、同時編集ができること
