# 共同編集（同時編集）の設定

同じ項目を複数人で同時に編集できるようにする設定です。設定しない場合も、従来どおり数秒ごとの同期で動作します。

## 構成

- `collab/worker/`：Cloudflare Worker `yahibo-collab`。プロジェクトごとに 1 つの Durable Object（`Room`）が Yjs のドキュメントを保持・永続化し、全クライアントに配信します。ロールにより編集権限のない箇所を変更する更新は拒否されます。
- `functions/api/[[path]].js`：`/api/p/{id}/ticket` で 1 分間有効なチケットを発行し、`/api/p/{id}/ws` で Durable Object に WebSocket 接続を中継します。Durable Object がまだ空の場合は、D1 のデータを初期状態として読み込みます。
- `collab/client/collab.js` → `public/collab.js`：UI と Yjs を接続し、他のユーザーのカーソルを表示します（`collab` フォルダーで `npm run build` を実行すると `public/collab.js` が生成されます。生成物もリポジトリにコミットします）。
- `collab/` に分離しているのは、Pages（ルートディレクトリ）が依存パッケージを含めて公開しないようにするためです。
- D1 の `sections/*` には、数秒ごとにスナップショットを保存します（Portal・バックアップ用）。

## 1. Worker をデプロイする（Workers Builds）

1. Cloudflare の「Workers & Pages」→「作成」→「Worker」→「Git リポジトリをインポート」で、このリポジトリを選択します。
2. 設定
   | 項目 | 値 |
   | --- | --- |
   | プロジェクト名 | `yahibo-collab` |
   | ビルドコマンド | `npm ci` |
   | デプロイコマンド | `npx wrangler deploy -c worker/wrangler.toml` |
   | ルートディレクトリ | `collab` |
3. デプロイすると、Durable Object の `Room` が作成されます。外部向けの URL は発行されません（`workers_dev = false`）。

## 2. Pages にバインディングする

1. Pages のプロジェクト（yahibostudio）→「設定」→「バインディング」→「追加」→「Durable Object」
   - 変数名：`ROOM`
   - Worker：`yahibo-collab`
   - Durable Object クラス：`Room`
2. 最新のデプロイを「再試行」します。

`/api/ping` が `"ws":true` を返せば、接続は完了しています。

## ローカルでの起動方法

```bash
cd collab
npm ci
npx wrangler dev -c worker/wrangler.toml --port 8790
```

（別のターミナルで、リポジトリ直下から）

```bash
npx wrangler pages dev public --d1 DB=local-db --do ROOM=Room@yahibo-collab
```
