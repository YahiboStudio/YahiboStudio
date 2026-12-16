// YahiboStudioApp の src/matsuko-editor.html（<title> から始まる断片）を、ふつうの Web ページ（public/editor/index.html）にする。
// 中身は YahiboStudioApp の apps/editor/scripts/build-web.mjs の dist-pages と同じ形。ホーム画面のアイコンと PWA の設定は、同じフォルダーに置く
// 使い方：node scripts/wrap-editor.mjs 元のファイル 出すファイル
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
const [src, out] = process.argv.slice(2);
const s = readFileSync(src, 'utf8');
const a = s.indexOf('<style>'), b = s.indexOf('</style>', a);
if (!s.startsWith('<title>') || a < 0 || b < 0) throw new Error('Matsuko Editor の HTML の形が違います');
const head = s.slice(0, a).replace(/<link rel="apple-touch-icon"[^>]*>\n?/, '').trim();
const css = s.slice(a, b + 8);
const body = s.slice(b + 8).trim();
const pwa = '<link rel="manifest" href="manifest.webmanifest">\n<link rel="apple-touch-icon" sizes="180x180" href="apple-touch-icon.png">';
const page = `<!doctype html>\n<html lang="ja">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width,initial-scale=1">\n${head}\n${pwa}\n${css}\n</head>\n<body>\n${body}\n</body>\n</html>\n`;
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, page);
