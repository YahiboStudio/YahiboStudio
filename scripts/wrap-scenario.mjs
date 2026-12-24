// YahiboStudioApp の src/yahibo-scenario-writer.html に、チームで使うための /team.js と、同時編集の /collab.js を足して public/scenario/index.html にする
// 使い方：node scripts/wrap-scenario.mjs 元のファイル 出すファイル
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
const [src, out] = process.argv.slice(2);
let s = readFileSync(src, 'utf8');
const mark = '<script>\n(function(){if(window.claude)return;';
if (!s.includes(mark)) throw new Error('テストモードの script が見つかりません');
s = s.replace(mark, '<script src="/team.js"></script>\n<script src="/team-ui.js"></script>\n<script src="/collab.js"></script>\n<script src="/sw-cloud.js"></script>\n' + mark);
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, s);
