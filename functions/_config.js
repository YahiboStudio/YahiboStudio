// 公開の設定（秘密の値ではない）
// Microsoft Entra の「アプリの登録」で出る「アプリケーション (クライアント) ID」を入れる。
// Pages の環境変数 MS_CLIENT_ID があれば、そちらを使う。空のときは、ログインのボタンを出さない
export const CLIENT_ID = 'd39c6fc5-046e-495c-82ee-925331746176';

// Google Cloud の「OAuth クライアント ID」（ウェブ アプリケーション。….apps.googleusercontent.com）。
// Pages の環境変数 GOOGLE_CLIENT_ID があれば、そちらを使う。空のときは、Google でログインのボタンを出さない
export const GOOGLE_CLIENT_ID = '1067697618668-m5304cdan5eeevjrsc15rm96e3kn7ahe.apps.googleusercontent.com';

// サイトの住所（Media Browser が規約のページを取りに行くときの名乗りに使う）。scripts/site.mjs と同じ値にする
export const SITE = 'https://yahibostudio.pages.dev';
