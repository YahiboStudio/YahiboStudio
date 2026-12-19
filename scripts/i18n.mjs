// サイトに出る文（site/i18n/ja.json）を読む。文を直すときは ja.json だけを直す
//   t('top.heading')、t('downloads.version', { ver, date }) のように、キーで文を取り出す（{ } の部分に値が入る）
//   fill(文字列)：ブラウザーで動くファイル（team.js・migrate.js など）の印の部分に、ja.json の文を入れる
//     /*i18n:migrate*/ … /*/i18n*/   → その節（migrate など）をまとめて JSON で入れる
//     <p data-i18n="auth.title">…</p>   → その要素の中身を、その 1 つの文にする（中身は文だけの要素に使う）
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
export const T = JSON.parse(readFileSync(join(root, 'site', 'i18n', 'ja.json'), 'utf8'));

export function get(key) {
  const v = key.split('.').reduce((o, k) => (o == null ? o : o[k]), T);
  if (v === undefined) throw new Error('i18n：ja.json に「' + key + '」がありません');
  return v;
}
export function t(key, vars) {
  const s = get(key);
  if (typeof s !== 'string') throw new Error('i18n：「' + key + '」は文ではありません');
  return vars ? s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : s;
}
export function fill(src) {
  return src
    .replace(/\/\*i18n:([\w.]+)\*\/[\s\S]*?\/\*\/i18n\*\//g, (m, k) => '/*i18n:' + k + '*/' + JSON.stringify(get(k)) + '/*/i18n*/')
    .replace(/(<(\w+)\b[^>]*\sdata-i18n="([\w.]+)"[^>]*>)[^<]*(<\/\2>)/g, (m, open, tag, k, close) => open + t(k) + close);
}
