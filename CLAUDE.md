# Yahibo Studio：作業の決まり

- ユーザーとは日本語で話す。ドキュメント・コメント・コミットのメッセージも日本語。「外す」という言葉は使わない（「削除」か「解除」）。
- アプリの元のコードは MatsukoEditor（YahiboStudio/MatsukoEditor の main）にある。`public/app/`・`public/scenario/`・`public/editor/`・`public/index.html`・`public/downloads/` は sync で作るので、直接編集しない。決まりは MatsukoEditor の `CLAUDE.md` も読む。

## 今あるプロジェクトを壊さない（Scenario Writer の共同作業）

サーバーには、もう使われているプロジェクトとメンバーのデータがある。変更は、**今のデータがそのまま読めて、消えない・変わらない**ことをいちばんに考えて、慎重に進める。

- データの場所：
  - D1（`functions/api/[[path]].js`）：`docs`（`sections/<項目>` などの JSON）・`projects`・`members` のほか、`users`・`sessions`・`tickets`・`thumbs`・`counter`・`presence2`・`links`・`accounts`・`idents`（Yahibo アカウント。人の ID の `ms_…`（前からの Microsoft のユーザー）と `ya_…` は変えない）
  - 同時編集：`collab/worker/` の Durable Object（Yjs の文書）
- 守ること：
  - 表は `CREATE TABLE IF NOT EXISTS`、列は `ALTER TABLE … ADD COLUMN` で足すだけにする。表や列の削除・名前の変更、中身をまとめて書き換える・消す処理はしない。
  - API の道（`/api/...`）と、返す JSON の項目の名前は変えない・削除しない。足すのは、古いアプリが知らなくても困らない項目だけにする。
  - 古い版のアプリ（ブラウザに残っている前の版）と新しいサーバーの組み合わせでも、データが壊れないようにする。
  - Yjs の文書の形（マップ・配列の名前）は変えない。
  - プロジェクトの削除は、画面で確かめてからの操作だけにする。自動で消す処理を足さない。
  - 形を変えるしかないときは、先にユーザーに相談する。
- 変えたあとに確かめること：
  - 変える前に作ったプロジェクト（中身を入れたもの）を、新しい版で開いて中身が同じことを確かめる。
  - 共同作業の処理を変えたときは、2 つのブラウザで同じプロジェクトを開いて確かめる。
- 報告では、データ（D1・Yjs・API の形）に触ったか・触っていないかを、はっきり書く。

## 使い方のページ（/guide/）と画像

- 文：`scripts/guide-content.mjs`（アプリごとの詳しいページ）と `scripts/build-site.mjs` の `guide()`（/guide/ のまとめ）。文は「〜します」「〜できます」でそろえる。
- 画像：`site/guide/img/*.webp`。実際のアプリの画面を `scripts/guide-shots.mjs` で撮ったもの。手で作った画像は置かない。
- アプリが変わると、同期（sync.yml）が画像を自動で撮り直して push する（`site/guide/img/.apps` の値で、変わったかを調べる）。
- 撮れなかったときは、前の画像のまま公開し、Actions の実行に警告が出る。そのときは、画面の作りに合わせて `guide-shots.mjs` の手順（押すボタン・見出しの名前など）を直す。
- 手元で撮るとき（`public/` にアプリが入っている状態で）：
  ```
  npm i --no-save playwright && npx playwright install --with-deps chromium
  node scripts/guide-shots.mjs --force        # すべて
  node scripts/guide-shots.mjs --force sw-    # 名前の一部で絞る
  ```
- 機能が増えた・名前が変わったときは、`guide-content.mjs` の文も直す。新しい画像は `guide-shots.mjs` の手順に足し、`guide-content.mjs` から名前で使う。
