# Microsoft アカウントでのログインの設定（Microsoft Entra）

Yahibo Studio のサイト（Yahibo Studio・Scenario Writer）に「ログイン」を出すための設定です。学校用・職場用（どの組織でも）と、個人の Microsoft アカウントの両方で使えるようにします。秘密の値（クライアント シークレット）は作りません。

## 1. アプリを登録する

1. <https://entra.microsoft.com/> を開き、「アプリの登録」→「新規登録」
2. 次のように入れて「登録」
   | 項目 | 値 |
   | --- | --- |
   | 名前 | `Yahibo Studio`（何でもよい。ログインの画面に出ます） |
   | サポートされているアカウントの種類 | **任意の組織ディレクトリ内のアカウント (任意の Microsoft Entra ID テナント - マルチテナント) と個人の Microsoft アカウント (Skype、Xbox など)** |
   | リダイレクト URI | プラットフォーム **シングルページ アプリケーション (SPA)**、URI `https://yahibostudio.com/auth/`（登録のあと「認証」で `https://yahibostudio.com/scenario/` も足す。前の住所 `https://yahibostudio.pages.dev/auth/`・`/scenario/` も、前の版のアプリのために残す） |
3. 「概要」に出る **アプリケーション (クライアント) ID** を控える（秘密の値ではありません）

ログインから戻る先は **`/auth/`**（小さなページ。`site/auth/index.html`）です。前の版のアプリのために `/scenario/` も登録しておきます（`public/team.js` の `REDIR`）。ドメインを取ったら、「認証」→「シングルページ アプリケーション」に `https://（ドメイン）/scenario/` を足します。

## 2. クライアント ID を入れる

どちらか 1 つ：

- Cloudflare Pages の「設定」→「変数とシークレット」に、`MS_CLIENT_ID` = クライアント ID を足して、デプロイし直す
- `functions/_config.js` の `CLIENT_ID` に入れて push する

入れると、トップ・Yahibo Studio・Scenario Writer に「ログイン」が出ます。

## 学校・職場のアカウントで「管理者の承認が必要」と出るとき

その組織が、ユーザーが自分でアプリを承認することを許していません。組織の管理者に、このアプリ（クライアント ID）を承認してもらいます（Entra の「エンタープライズ アプリケーション」→ そのアプリ →「アクセス許可」→「管理者の同意を与えます」）。

## 仕組み

- 画面は PKCE（コードの交換）で ID トークンを受け取り、`/api/login` に送ります
- サーバーは Microsoft の公開鍵で署名を確かめ、宛先（クライアント ID）・発行元・期限・nonce を確かめます
- 人は、組織（tid）と、その中の人（oid）から決まる `ms_…` の ID で見分けます。どの端末でログインしても同じ人になります
- ログインする前にこの端末で入っていたプロジェクトは、ログインした ID に移ります
- 使うのは名前とメールアドレス（`openid profile email`）だけです
