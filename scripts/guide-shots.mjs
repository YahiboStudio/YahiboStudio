// 使い方（/guide/）の画像を、実際のアプリの画面から撮り直す。出す先：site/guide/img/<名前>.webp
// - アプリは public/app/・public/scenario/・public/editor/（同期で作ったもの）をそのまま開く。サーバーは立てず、
//   サイトの住所（scripts/site.mjs）への読み込みを public/ のファイルで返す（画面に出る URL を本番と同じにするため）
// - API（/api/）は、見本のプロジェクトを返すふりの返事にする。ログインも共同作業もしない
// - 日時と乱数を固定して、同じアプリなら同じ画像になるようにする（変わっていないのに画像が変わらないように）
// - アプリが変わっていないとき（site/guide/img/.apps の値が同じとき）は撮らない。--force で必ず撮る
// - 撮れなかった画像は、前の画像をそのまま残して、最後に名前を出し、終了コード 1 で終わる
//
// 使い方：
//   npm i --no-save playwright && npx playwright install --with-deps chromium   （はじめの 1 回）
//   node scripts/guide-shots.mjs [--force] [名前の一部 …]
//   node scripts/guide-shots.mjs --need   撮り直しが要るかだけを調べる（要る：need=1、要らない：need=0 を出す）
// 画面の作りが変わって撮れなくなったときは、このファイルの SHOTS の手順（押すボタンなど）を直す。
// 新しい画像を足すときは、SHOTS に足し、scripts/guide-content.mjs から名前で使う
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { execSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { SITE } from './site.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pub = join(root, 'public');
const out = join(root, 'site', 'guide', 'img');
// アプリ（YahiboStudioApp）の中に書かれた住所と同じにする。アプリの住所を変えるときに、scripts/site.mjs も一緒に変える
const HOST = SITE;
const NOW = Date.parse('2026-12-09T13:20:00+09:00');
const args = process.argv.slice(2);
const force = args.includes('--force');
const only = args.filter((a) => !a.startsWith('--'));

function loadPlaywright() {
  const req = createRequire(import.meta.url);
  try { return req('playwright'); } catch { /* 全体に入っているものを使う */ }
  return createRequire(join(execSync('npm root -g').toString().trim(), 'x'))('playwright');
}

/* アプリが変わったか：3 つのアプリの HTML と、この手順のファイルから作る値 */
function appsHash() {
  const h = createHash('sha256');
  for (const f of ['app/index.html', 'scenario/index.html', 'editor/index.html', 'media/index.html']) h.update(readFileSync(join(pub, f)));
  h.update(readFileSync(fileURLToPath(import.meta.url)));
  return h.digest('hex').slice(0, 16);
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.json': 'application/json', '.ico': 'image/x-icon', '.webp': 'image/webp' };

/* Portal の見本のプロジェクト */
const PROJECTS = [
  { id: 'a', name: '地元商店街 密着ドキュメント', created: NOW - 3 * 864e5, edited: NOW - 3600e3, roles: ['管理者'], members: 6 },
  { id: 'b', name: '文化祭 オープニング映像', created: NOW - 10 * 864e5, edited: NOW - 2 * 864e5, roles: ['台本担当'], members: 4 },
  { id: 'c', name: '部活動紹介 2026', created: NOW - 20 * 864e5, edited: NOW - 5 * 864e5, roles: ['編集担当'], members: 8 },
  { id: 'd', name: 'ラジオドラマ「夏の駅」', created: NOW - 30 * 864e5, edited: NOW - 12 * 864e5, roles: ['音声担当'], members: 3 },
];

async function newPage(browser, opt, { store = {} } = {}) {
  const ctx = await browser.newContext({ colorScheme: 'dark', acceptDownloads: true, locale: 'ja-JP', timezoneId: 'Asia/Tokyo', ...opt });
  await ctx.clock.setFixedTime(NOW);
  await ctx.addInitScript((store) => {
    // 乱数を固定（ID・招待コードなど）
    let s = 20261209;
    const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
    Math.random = rnd;
    const gv = crypto.getRandomValues.bind(crypto);
    crypto.getRandomValues = (a) => { if (a && a.length !== undefined) { for (let i = 0; i < a.length; i++) a[i] = Math.floor(rnd() * 256); return a; } return gv(a); };
    try { for (const k in store) if (localStorage.getItem(k) === null) localStorage.setItem(k, store[k]); } catch { /* なし */ }
  }, store);
  await ctx.route(HOST + '/**', async (r) => {
    const u = new URL(r.request().url());
    if (u.pathname === '/api/ping') return r.fulfill({ json: { ok: true, clientId: 'guide' } });
    if (u.pathname === '/api/projects') return r.fulfill({ json: { projects: PROJECTS } });
    if (u.pathname.startsWith('/api/media/')) return r.fulfill({ json: mediaApi(u) });
    if (u.pathname.startsWith('/api/')) return r.fulfill({ status: 404, json: { error: 'guide' } });
    // Scenario Writer は、サーバーにつながないテストモードで開く（見本のプロジェクトが入る）
    if (u.pathname === '/team.js' || u.pathname === '/collab.js') return r.fulfill({ body: '', contentType: 'text/javascript' });
    let f = join(pub, decodeURIComponent(u.pathname));
    if (f.endsWith('/')) f += 'index.html';
    if (!existsSync(f)) return r.fulfill({ status: 404, body: '' });
    return r.fulfill({ body: readFileSync(f), contentType: TYPES[extname(f)] || 'application/octet-stream' });
  });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.warn('  ページのエラー：', e.message));
  return page;
}

const wait = (p, ms) => p.waitForTimeout(ms);

/* Media Browser の見本：素材サイトと規約の写し */
const MB_SITES = [
  { id: 'dova', name: 'DOVA-SYNDROME', url: 'https://dova-s.jp/', kinds: ['music'], terms: 'https://dova-s.jp/_contents/license/', credit: 'BGM：DOVA-SYNDROME', memo: 'クレジットは概要欄に書く' },
  { id: 'kouka', name: '効果音ラボ', url: 'https://soundeffect-lab.info/', kinds: ['se'], terms: 'https://soundeffect-lab.info/agreement/', credit: '効果音：効果音ラボ' },
  { id: 'otolo', name: 'OtoLogic', url: 'https://otologic.jp/', kinds: ['se', 'music'], terms: 'https://otologic.jp/free/license.html', credit: 'OtoLogic（CC BY 4.0）' },
  { id: 'irasu', name: 'いらすとや', url: 'https://www.irasutoya.com/', kinds: ['image'], terms: 'https://www.irasutoya.com/p/terms.html' },
  { id: 'pexels', name: 'Pexels', url: 'https://www.pexels.com/ja-jp/', kinds: ['video', 'image'], terms: 'https://www.pexels.com/ja-jp/license/' },
];
const MB_OLD = ['利用規約', '1. 素材は、商用・非商用を問わず無料で使えます。', '2. クレジットの表記は任意です。', '3. 素材そのものの再配布は禁止します。', '4. 公序良俗に反する使い方は禁止します。', '5. この規約は予告なく変わることがあります。'].join('\n');
const MB_NEW = ['利用規約', '1. 素材は、商用・非商用を問わず無料で使えます。', '2. 動画で使うときは、概要欄にクレジットを表記してください。', '3. 素材そのものの再配布は禁止します。', '4. 公序良俗に反する使い方は禁止します。', '5. AI の学習に使うことは禁止します。', '6. この規約は予告なく変わることがあります。'].join('\n');
function mediaApi(u) {
  const p = u.pathname.slice('/api/media/'.length), site = u.searchParams.get('site');
  if (p === 'sites') return { sites: MB_SITES.map((x, i) => ({ id: x.id, data: { ...x, created: NOW - (i + 1) * 864e5 } })) };
  if (p === 'terms' && !site) return { latest: [{ site: 'dova', at: NOW - 2 * 864e5, id: 't2', hash: 'b' }, { site: 'kouka', at: NOW - 9 * 864e5, id: 't3', hash: 'c' }] };
  if (p === 'terms') return { copies: site === 'dova' ? [{ id: 't2', at: NOW - 2 * 864e5, len: MB_NEW.length }, { id: 't1', at: NOW - 40 * 864e5, len: MB_OLD.length }] : site === 'kouka' ? [{ id: 't3', at: NOW - 9 * 864e5, len: 1840 }] : [] };
  if (p.startsWith('terms/fetch')) return { changed: false };
  if (p.startsWith('terms/')) return { copy: { text: p === 'terms/t1' ? MB_OLD : MB_NEW } };
  return {};
}

/* ---------- Portal ---------- */
async function portal(browser, shot) {
  const login = { 'ysp.welcome': 'done', 'ysw.team': JSON.stringify({ pid: 'u1', tok: 't', ms: true, name: '山田 太郎', email: 'taro@example.jp' }) };
  let p = await newPage(browser, { viewport: { width: 1440, height: 900 } }, { store: login });
  await p.goto(HOST + '/app/'); await wait(p, 1200);
  await shot(p, 'po-home');
  await shot(p, 'po-apps', async () => { await p.click('[data-go=apps]'); await wait(p, 300); });
  await shot(p, 'po-projects', async () => { await p.click('[data-go=projects]'); await wait(p, 300); });
  await shot(p, 'po-new', async () => { await p.click('[data-a=new]'); await wait(p, 300); });
  await p.click('[data-a=cancel]').catch(() => null);
  await shot(p, 'po-join', async () => { await p.click('[data-a=join]'); await wait(p, 300); await p.fill('#f1', '9VR2KH'); });
  await p.context().close();
  p = await newPage(browser, { viewport: { width: 1440, height: 900 } }, { store: { 'ysw.team': JSON.stringify({ pid: 'u1', tok: 't' }) } });
  await p.goto(HOST + '/app/'); await wait(p, 1200);
  const next = async () => { await p.click('.wl-f .b:last-child'); await wait(p, 250); };
  await shot(p, 'po-welcome-1');
  await next(); await next();
  await shot(p, 'po-welcome-3');
  await next();
  await shot(p, 'po-welcome-4', async () => {
    // ブラウザがインストールできると知らせたときの形（「インストール」ボタン）
    await p.evaluate(() => { const e = new Event('beforeinstallprompt'); e.prompt = () => Promise.resolve(); e.userChoice = Promise.resolve({ outcome: 'dismissed' }); dispatchEvent(e); });
    await wait(p, 200);
  });
  await p.context().close();
  p = await newPage(browser, { ...devices().iphone }, { store: login });
  await p.goto(HOST + '/app/'); await wait(p, 1200);
  await shot(p, 'po-phone');
  await p.context().close();
}

/* ---------- Scenario Writer ---------- */
async function scenario(browser, shot) {
  const p = await newPage(browser, { viewport: { width: 1440, height: 900 } });
  await p.goto(HOST + '/scenario/'); await wait(p, 1800);
  // テストモードの欄（本番では出ない）を隠し、スクロールを上に戻す
  const tidy = () => p.evaluate(() => {
    for (const e of document.querySelectorAll('div,section')) {
      const h = e.querySelector(':scope > b, :scope > h3, :scope > strong');
      if (h && h.textContent.trim() === 'テストモード') e.style.display = 'none';
    }
    for (const e of document.querySelectorAll('*')) if (e.scrollTop) e.scrollTop = 0;
    scrollTo(0, 0);
  });
  const go = async (v) => { await p.locator('[data-v]', { hasText: v }).first().click(); await wait(p, 500); await tidy(); await wait(p, 150); };
  const scrollTo = (t) => p.evaluate((t) => { const x = [...document.querySelectorAll('h2,h3,b')].find((e) => e.textContent.trim() === t); if (!x) throw new Error('見出しがありません：' + t); x.scrollIntoView(); }, t).then(() => wait(p, 300));
  // 制作メモ
  for (const t of ['S3 のインタビューは 10 時から。機材は 9 時半に集合', '権利情報：店内の掲示物は撮影許可を確認中']) {
    const ta = p.locator('[placeholder="メモを書く"]').first();
    if (await ta.count()) { await ta.fill(t); await p.locator('button', { hasText: '追加' }).last().click(); await wait(p, 300); }
  }
  await go('プロジェクト');
  await shot(p, 'sw-project');
  await shot(p, 'sw-members', () => scrollTo('メンバー'));
  await shot(p, 'sw-progress', () => scrollTo('担当・進捗'));
  await go('構成');
  await shot(p, 'sw-flow');
  await go('キャスト');
  await shot(p, 'sw-cast', async () => {
    const who = ['山田 花子', '佐藤 一郎'], on = [[0, 1, 4], [1, 2]];
    for (let i = 0; i < 2; i++) {
      const a = p.locator(`[data-ca="${i}:actor"]`);
      if (!(await a.count())) throw new Error('キャストの欄がありません');
      await a.fill(who[i]);
      for (const k of on[i]) { const c = p.locator('.cst-sc').nth(i).locator('input').nth(k); if (await c.count()) await c.check(); }
    }
    await wait(p, 700); await tidy();
  });
  await go('絵コンテ');
  await shot(p, 'sw-board', async () => {
    const inp = p.locator('input[type=file]');
    let done = false;
    for (let i = 0; i < await inp.count(); i++) {
      if (/image|png|pdf/.test((await inp.nth(i).getAttribute('accept')) || '')) {
        await inp.nth(i).setInputFiles([1, 2, 3, 4].map((k) => join(root, 'scripts', 'guide-shots', `board${k}.png`)));
        done = true; break;
      }
    }
    if (!done) throw new Error('絵コンテを読み込む欄がありません');
    await wait(p, 2500);
    const sels = p.locator('main select'), want = [1, 2, 3, 5];
    for (let i = 0; i < Math.min(await sels.count(), 4); i++) {
      const t = (await sels.nth(i).locator('option').allTextContents()).find((o) => o.trim().startsWith('S' + want[i]));
      if (t) { await sels.nth(i).selectOption({ label: t }); await wait(p, 200); }
    }
    await tidy();
  });
  await go('台本');
  await shot(p, 'sw-script');
  await go('出力');
  await shot(p, 'sw-output');
  await shot(p, 'sw-output-preview', () => scrollTo('プレビュー'));
  await go('変更履歴');
  await shot(p, 'sw-history');
  await shot(p, 'sw-menu-view', async () => { await p.locator('[data-menu]', { hasText: '表示' }).first().click(); await wait(p, 300); });
  await p.keyboard.press('Escape');
  // Matsuko Editor の台本のページで使う、連携用のファイル（書き出すとトーストが出るので、撮り終えてから）
  await go('出力');
  const dl = p.waitForEvent('download', { timeout: 10000 });
  await p.locator('button', { hasText: '連携用に書き出し' }).first().click();
  const link = join(tmpdir(), 'guide-link.json');
  await (await dl).saveAs(link);
  await p.context().close();
  return link;
}

/* ---------- Matsuko Editor ---------- */
async function editor(browser, shot, link) {
  const noTips = { 'matsuko.tips': '0' }; // 「ヒント」を写さない
  let p = await newPage(browser, { viewport: { width: 1600, height: 960 } }, { store: noTips });
  const act = async (a, v) => {
    await p.evaluate(([a, v]) => { const d = document.createElement('button'); d.dataset.a = a; if (v != null) d.dataset.v = v; document.body.appendChild(d); d.click(); d.remove(); }, [a, v]);
    await wait(p, 400);
  };
  const ok = async () => { const b = p.locator('.ov .b.pri, .modal .b.pri, .dlg .b.pri').first(); if (await b.count() && await b.isVisible()) { await b.click(); await wait(p, 1000); } };
  // 最初に開く「新規プロジェクト」を閉じてから、サンプルを開く（「作成」を押すと、空のプロジェクトになる）
  const sample = async () => { await act('dlgNo'); await act('sample'); await wait(p, 1600); };
  await p.goto(HOST + '/editor/'); await wait(p, 2500);
  await sample();
  if (link && existsSync(link)) {
    await act('go', 'script'); await act('scrPick');
    await p.setInputFiles('#scriptIn', link); await wait(p, 1500); await ok();
  }
  for (const pg of ['media', 'script', 'cut', 'edit', 'fx', 'audio', 'export']) await shot(p, 'me-' + pg, async () => { await act('go', pg); await wait(p, 900); });
  await shot(p, 'me-menu-file', async () => { await act('go', 'edit'); await p.locator('[data-menu]', { hasText: 'ファイル' }).first().click(); await wait(p, 300); });
  await shot(p, 'me-new', async () => { await p.keyboard.press('Escape'); await act('new'); await wait(p, 500); });
  await act('dlgNo');
  await p.context().close();
  p = await newPage(browser, { ...devices().iphone }, { store: noTips });
  await p.goto(HOST + '/editor/'); await wait(p, 2500);
  await sample();
  await shot(p, 'me-phone-edit', async () => { await act('go', 'edit'); await wait(p, 800); });
  await shot(p, 'me-phone-menu', async () => { await act('phMenu'); await wait(p, 400); });
  await p.context().close();
}

/* ---------- Yahibo Media Browser（Web 版） ---------- */
async function media(browser, shot) {
  const login = { 'ymb.seen': '1', 'ymb.chk': JSON.stringify({ 'me|dova': NOW, 'me|kouka': NOW }), 'ysw.team': JSON.stringify({ pid: 'ya_guide', tok: 't', name: '山田 太郎', email: 'taro@example.jp' }) };
  let p = await newPage(browser, { viewport: { width: 1440, height: 900 } }, { store: login });
  await p.goto(HOST + '/media/'); await wait(p, 1500);
  await p.click('[data-a=sel][data-v=dova]'); await wait(p, 800);
  await shot(p, 'mb-home');
  await shot(p, 'mb-diff', async () => { await p.locator('[data-a=cmp]').first().click(); await wait(p, 800); });
  await p.context().close();
  p = await newPage(browser, { viewport: { width: 1440, height: 900 } }, { store: login });
  await p.goto(HOST + '/media/'); await wait(p, 1500);
  await shot(p, 'mb-rec', async () => { await p.click('[data-a=rec]'); await wait(p, 400); });
  await p.context().close();
  p = await newPage(browser, { ...devices().iphone }, { store: login });
  await p.goto(HOST + '/media/'); await wait(p, 1500);
  await shot(p, 'mb-phone');
  await p.context().close();
}

let PW;
const devices = () => ({ iphone: PW.devices['iPhone 13'] });

async function main() {
  for (const f of ['app/index.html', 'scenario/index.html', 'editor/index.html', 'media/index.html']) if (!existsSync(join(pub, f))) throw new Error('public/' + f + ' がありません（先に同期でアプリを取ってくる）');
  mkdirSync(out, { recursive: true });
  const hash = appsHash(), hf = join(out, '.apps');
  if (args.includes('--need')) { console.log('need=' + (existsSync(hf) && readFileSync(hf, 'utf8').trim() === hash ? 0 : 1)); return; }
  if (!force && !only.length && existsSync(hf) && readFileSync(hf, 'utf8').trim() === hash) { console.log('guide-shots: アプリが変わっていないので撮りません'); return; }
  PW = loadPlaywright();
  const browser = await PW.chromium.launch();
  const conv = await (await browser.newContext()).newPage();
  const failed = [], made = [];
  /* 1 枚撮る。prep は撮る前の操作。失敗したら前の画像を残す */
  const shot = async (p, name, prep) => {
    try {
      if (prep) await prep();
      if (only.length && !only.some((o) => name.includes(o))) return;
      const png = await p.screenshot();
      const webp = await conv.evaluate(async (b64) => {
        const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode();
        const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
        c.getContext('2d').drawImage(img, 0, 0);
        return c.toDataURL('image/webp', 0.82).split(',')[1];
      }, png.toString('base64'));
      writeFileSync(join(out, name + '.webp'), Buffer.from(webp, 'base64'));
      made.push(name);
      console.log('  ' + name);
    } catch (e) {
      failed.push(name);
      console.warn('  ' + name + '：撮れませんでした（' + String(e.message || e).split('\n')[0] + '）');
    }
  };
  const step = async (t, fn) => { console.log(t); try { return await fn(); } catch (e) { console.warn('  途中で止まりました：' + String(e.message || e).split('\n')[0]); failed.push(t); } };
  await step('Portal', () => portal(browser, shot));
  const link = await step('Scenario Writer', () => scenario(browser, shot));
  await step('Matsuko Editor', () => editor(browser, shot, link));
  await step('Media Browser', () => media(browser, shot));
  await browser.close();
  console.log(`guide-shots: ${made.length} 枚を撮りました`);
  if (failed.length) {
    console.error('guide-shots: 撮れなかったもの（前の画像のまま）：' + failed.join('・'));
    process.exitCode = 1;
  } else if (!only.length) writeFileSync(hf, hash + '\n');
}

main().catch((e) => { console.error(e); process.exit(1); });
