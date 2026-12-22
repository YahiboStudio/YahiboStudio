// プライバシーポリシー・利用規約・管理者の方へ（scripts/build-site.mjs の legal() で /privacy/・/terms/・/admin/ にする）
// 文は site/i18n/ja.json の legal にある。中身を変えたら、legal.date（最終更新日）も直す。大きく変えたときは、サイトのお知らせでも知らせる。
// 段落の中では <a> を使ってよい（ja.json に書いた文だけ。利用者の入力は入れない）
// 文の中の {issues}・{msId}・{googleId}・{msConsent} には、下の値が入る
import { SITE } from './site.mjs';
import { get } from './i18n.mjs';

const ISSUES = 'https://github.com/YahiboStudio/YahiboStudioApp/issues';

// 学校・職場の管理者向け：Yahibo Studio を組織で使えるようにする承認の手順（/admin/）
const MS_ID = 'd39c6fc5-046e-495c-82ee-925331746176';
const G_ID = '1067697618668-m5304cdan5eeevjrsc15rm96e3kn7ahe.apps.googleusercontent.com';
const MS_SCOPES = ['openid', 'profile', 'offline_access', 'User.Read', 'Files.ReadWrite', 'Files.ReadWrite.All'];
const MS_CONSENT = 'https://login.microsoftonline.com/organizations/v2.0/adminconsent?client_id=' + MS_ID
  + '&scope=' + encodeURIComponent(MS_SCOPES.map((s) => (/^[A-Z]/.test(s) ? 'https://graph.microsoft.com/' + s : s)).join(' '))
  + '&redirect_uri=' + encodeURIComponent(SITE + '/auth/') + '&state=admin';

const VARS = { issues: ISSUES, msId: MS_ID, googleId: G_ID, msConsent: MS_CONSENT };
const fillVars = (v) => (typeof v === 'string' ? v.replace(/\{(\w+)\}/g, (m, k) => (k in VARS ? VARS[k] : m))
  : Array.isArray(v) ? v.map(fillVars) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fillVars(x)])) : v);
/* ja.json の形（{ title, desc, lead, sections: [{ title, text, items: [{ name, text }], list, after }] }）を、legal() が使う形にする */
const doc = (slug) => {
  const d = fillVars(get('legal.' + slug));
  return {
    slug, title: d.title, desc: d.desc, lead: d.lead,
    secs: d.sections.map((x) => {
      const r = { t: x.title };
      if (x.text) r.p = x.text;
      if (x.items) r.items = x.items.map((i) => [i.name, i.text]);
      if (x.list) r.list = x.list;
      if (x.after) r.after = x.after;
      return r;
    }),
    date: d.date, // そのページだけの最終更新日（なければ legal.date）
  };
};

export const DATE = get('legal.date');
export const PRIVACY = doc('privacy');
export const TERMS = doc('terms');
export const ADMIN = doc('admin');
