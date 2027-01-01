// チームで使うための共有の保存先（Cloudflare Pages Functions ＋ D1）
// - 画面（team.js、デスクトップ版の Scenario Writer・Yahibo Studio）が、claude.ai の db・user・room と同じ形で使う
// - 保存するもの：docs（path → JSON）。変わるたびに通し番号 ver を進め、画面は ver より新しいものだけを取りに来る
// - 人の見分け：端末ごとの pid と合い言葉 tok。最初に来たときに tok を覚え、次からは同じ tok でなければ断る
// - プロジェクト（MatsukoEditor の docs/suite-plan.md の段階 S4）：
//   - 中身は p/{プロジェクト}/… に置く（meta/project・members/{pid}・sections/{部分}・log/{id}）
//   - 一覧は projects の表。作る・参加する（招待コード）・名前を変える・削除するの API がある
//   - 前からのデータは、プロジェクト main に移す。main だけは、まだだれもいなければ最初に開いた人が管理者になる（今までのブラウザ版と同じ）
// - 権限：そのプロジェクトのメンバー（members/{pid}）だけが読み書きできる。メンバーでない人は、招待コードを付けて自分を「閲覧者」で登録することだけできる
//   役割ごとの書ける範囲は、画面の canSec と同じにしている
// - デスクトップ版（Tauri）の画面から使えるように、CORS で tauri://localhost などを許す
// - Microsoft アカウントでのログイン（学校用・職場用・個人）：ID トークンを確かめて、どの端末でも同じ pid（ms_…）にする
//   その端末の合い言葉は sessions の表に置く（ログインした pid は、合い言葉を最初に来た人が決めることはできない）
// - ゲスト：管理者が閲覧のリンク（meta/project の view）を作ると、そのキー（x-view）を持つ人は閲覧だけできる
// - 共同作成：/api/p/{id}/ticket で 1 分だけのチケットを出し、/api/p/{id}/ws で Durable Object（ROOM）に渡す
//   Durable Object がまだ空なら、D1 の sections から最初の中身を入れる
import { CLIENT_ID, GOOGLE_CLIENT_ID, SITE } from '../_config.js';

const SCHEMA = [
  'CREATE TABLE IF NOT EXISTS docs (path TEXT PRIMARY KEY, col TEXT NOT NULL, data TEXT, ver INTEGER NOT NULL)',
  'CREATE INDEX IF NOT EXISTS docs_ver ON docs (ver)',
  'CREATE INDEX IF NOT EXISTS docs_col ON docs (col)',
  'CREATE TABLE IF NOT EXISTS users (pid TEXT PRIMARY KEY, tok TEXT NOT NULL, created INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS presence2 (pj TEXT NOT NULL, pid TEXT NOT NULL, p TEXT, ts INTEGER NOT NULL, PRIMARY KEY (pj, pid))',
  'CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, created INTEGER NOT NULL, by TEXT)',
  'CREATE TABLE IF NOT EXISTS counter (k TEXT PRIMARY KEY, v INTEGER NOT NULL)',
  "INSERT OR IGNORE INTO counter (k, v) VALUES ('ver', 0)",
  "INSERT OR IGNORE INTO counter (k, v) VALUES ('schema', 1)",
  'CREATE TABLE IF NOT EXISTS sessions (h TEXT PRIMARY KEY, pid TEXT NOT NULL, created INTEGER NOT NULL)',
  'CREATE INDEX IF NOT EXISTS sessions_pid ON sessions (pid)',
  'CREATE TABLE IF NOT EXISTS tickets (t TEXT PRIMARY KEY, pj TEXT NOT NULL, w TEXT NOT NULL, exp INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS thumbs (id TEXT PRIMARY KEY, img TEXT NOT NULL, at INTEGER NOT NULL)',
  // 絵コンテのカードの画像（小さくした JPEG の data URL）。メンバーだけが見られる。カードの中身は sections/cards（画像は入らない）
  'CREATE TABLE IF NOT EXISTS cimgs (pj TEXT NOT NULL, id TEXT NOT NULL, img TEXT NOT NULL, at INTEGER NOT NULL, by TEXT NOT NULL, PRIMARY KEY (pj, id))',
  'CREATE INDEX IF NOT EXISTS cimgs_at ON cimgs (pj, at)',
  // 絵コンテの線のデータ（ほかのメンバーが続きを描くため）。カードごとに最新のものだけ。data は gzip した JSON の base64、n はその文字数、dw は線の番号（カードの dw と同じ）
  'CREATE TABLE IF NOT EXISTS cdraws (pj TEXT NOT NULL, id TEXT NOT NULL, dw TEXT NOT NULL, data TEXT NOT NULL, n INTEGER NOT NULL, at INTEGER NOT NULL, by TEXT NOT NULL, PRIMARY KEY (pj, id))',
  'CREATE INDEX IF NOT EXISTS cdraws_dw ON cdraws (pj, dw)',
  'CREATE INDEX IF NOT EXISTS cdraws_n ON cdraws (pj, n)',
  // ボードの一覧（中身は、ボードごとの部屋 board/<プロジェクト>/<ボード>。collab/worker/src/board.js）
  'CREATE TABLE IF NOT EXISTS boards (pj TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL, thumb TEXT, n INTEGER NOT NULL, at INTEGER NOT NULL, by TEXT NOT NULL, PRIMARY KEY (pj, id))',
  // ボードの画像（縮めたもの）。b はボード、f は画像の名前（中身から決まるので、同じ名前なら同じ画像）
  'CREATE TABLE IF NOT EXISTS bimgs (pj TEXT NOT NULL, b TEXT NOT NULL, f TEXT NOT NULL, img TEXT NOT NULL, at INTEGER NOT NULL, by TEXT NOT NULL, PRIMARY KEY (pj, b, f))',
  // チームの共有フォルダー（OneDrive・Google ドライブ・Dropbox など）へのリンク。中身は置かない（docs/cloud-storage-plan.md の段階 3）
  'CREATE TABLE IF NOT EXISTS links (pj TEXT PRIMARY KEY, url TEXT NOT NULL, by TEXT, at INTEGER NOT NULL)',
  // Yahibo アカウント（MatsukoEditor の docs/account-plan.md）。pid は今の人の ID と同じ（今のユーザーは ms_…、新しいアカウントは ya_…）
  'CREATE TABLE IF NOT EXISTS accounts (pid TEXT PRIMARY KEY, name TEXT, email TEXT, created INTEGER NOT NULL, cloud TEXT)',
  // ログインの方法（prov：ms・google）。1 つのアカウントに、いくつでも付けられる
  'CREATE TABLE IF NOT EXISTS idents (prov TEXT NOT NULL, sub TEXT NOT NULL, pid TEXT NOT NULL, email TEXT, created INTEGER NOT NULL, PRIMARY KEY (prov, sub))',
  'CREATE INDEX IF NOT EXISTS idents_pid ON idents (pid)',
  // Scenario Writer の保存先のクラウド（MatsukoEditor の docs/account-plan.md の段階 5）。中身は置かない。
  // prov：od（OneDrive）・gd（Google ドライブ）。fid：クラウドのファイルの ID。owner：保存する人（設定した管理者）
  // デスクトップ版の Portal へのログインの受け渡し（ブラウザーでログイン → デスクトップ版が受け取る）。h：受け渡しのコードの sha。10 分で使えなくなる
  'CREATE TABLE IF NOT EXISTS desks (h TEXT PRIMARY KEY, pid TEXT NOT NULL, prov TEXT, exp INTEGER NOT NULL)',
  // Yahibo Media Browser：自分の素材サイトの一覧（MatsukoEditor の docs/media-browser-plan.md）。data：サイトの情報の JSON（小さい）
  'CREATE TABLE IF NOT EXISTS media_sites (pid TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (pid, id))',
  // Media Browser の規約の写し（scope は u/<アカウント> か p/<プロジェクト>。文は同じなら保存しない）
  'CREATE TABLE IF NOT EXISTS media_terms (scope TEXT NOT NULL, site TEXT NOT NULL, id TEXT NOT NULL, at INTEGER NOT NULL, url TEXT NOT NULL, hash TEXT NOT NULL, len INTEGER NOT NULL, text TEXT NOT NULL, by TEXT, PRIMARY KEY (scope, site, id))',
  'CREATE INDEX IF NOT EXISTS media_terms_at ON media_terms (scope, site, at)',
  // 規約の写しに付けた画像・PDF の一覧。本体はサーバーに置かない（pv：tm チームの保存場所・od・gd 自分のクラウド、fid：そのファイルの ID）。ed：切り抜き・黒塗り・枠線
  'CREATE TABLE IF NOT EXISTS media_shots (scope TEXT NOT NULL, site TEXT NOT NULL, copy TEXT NOT NULL, id TEXT NOT NULL, pv TEXT NOT NULL, fid TEXT NOT NULL, name TEXT NOT NULL, type TEXT NOT NULL, ed TEXT, ord INTEGER NOT NULL, by TEXT, at INTEGER NOT NULL, PRIMARY KEY (scope, site, copy, id))',
  // 規約の写しのメモ（1 項目 1 行）：q.<項目>＝確認メモ、memo＝メモ、p.<ID>＝規約の追加のページ、chk＝変更がないことを確かめた日
  //   追加のページの写しは、media_terms に「<サイト>__<ページの ID>」を site として入れる
  'CREATE TABLE IF NOT EXISTS media_tnote (scope TEXT NOT NULL, site TEXT NOT NULL, k TEXT NOT NULL, v TEXT NOT NULL, by TEXT, at INTEGER NOT NULL, PRIMARY KEY (scope, site, k))',
  // 規約の写しの「必要な部分」：残す行の範囲（[[始め, 終わり], …]。0 から、終わりを含む）。全文は media_terms にそのまま残す
  'CREATE TABLE IF NOT EXISTS media_tsel (scope TEXT NOT NULL, site TEXT NOT NULL, id TEXT NOT NULL, sel TEXT NOT NULL, by TEXT, at INTEGER NOT NULL, PRIMARY KEY (scope, site, id))',
  // デスクトップ版へのクラウドのログインの受け渡し（MatsukoEditor の docs/cloud-sync-plan.md の段階 3）。
  // data はブラウザーが暗号にしたもの（鍵はアドレスの # にだけあり、サーバーには届かない）。h：コードの sha。10 分で消す・1 回読んだら消す
  'CREATE TABLE IF NOT EXISTS handoffs (h TEXT PRIMARY KEY, data TEXT NOT NULL, exp INTEGER NOT NULL)',
  // Matsuko Editor のプロジェクトをチームで共有する（MatsukoEditor の docs/cloud-sync-plan.md の段階 4）。中身はクラウドにだけ置く。
  // fid：持ち主のクラウドのファイルの ID。drive：OneDrive のドライブの ID。editor・beat：編集中の人と、最後に知らせた時刻（ミリ秒）。ver・saved・sby：保存の回数・時刻・人
  'CREATE TABLE IF NOT EXISTS edshares (pj TEXT NOT NULL, prov TEXT NOT NULL, fid TEXT NOT NULL, name TEXT NOT NULL, owner TEXT NOT NULL, drive TEXT, editor TEXT, beat INTEGER, ver INTEGER NOT NULL DEFAULT 0, saved INTEGER, sby TEXT, at INTEGER NOT NULL, PRIMARY KEY (pj, prov, fid))',
  'CREATE INDEX IF NOT EXISTS edshares_pj ON edshares (pj)',
  // Matsuko Editor のコメント（共有したファイルごと）。別の索引を作らず、1 件の書き込みが 1 行で済むようにする
  'CREATE TABLE IF NOT EXISTS edcomments (pj TEXT NOT NULL, prov TEXT NOT NULL, fid TEXT NOT NULL, id TEXT NOT NULL, root TEXT, t REAL, body TEXT NOT NULL, pid TEXT NOT NULL, at INTEGER NOT NULL, up INTEGER NOT NULL, done INTEGER, dby TEXT, PRIMARY KEY (pj, prov, fid, id)) WITHOUT ROWID',
  // Matsuko Editor のファイルごとの権限（lv：edit・view）。行がないメンバーは、チームの役割に従う
  'CREATE TABLE IF NOT EXISTS edperms (pj TEXT NOT NULL, prov TEXT NOT NULL, fid TEXT NOT NULL, pid TEXT NOT NULL, lv TEXT NOT NULL, by TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (pj, prov, fid, pid)) WITHOUT ROWID',
  // Matsuko Editor のクラウドのプロジェクトのサムネイル（Portal の一覧。鍵は gd:ファイル ID・od:ファイル ID）
  'CREATE TABLE IF NOT EXISTS edthumbs (k TEXT PRIMARY KEY, owner TEXT NOT NULL, img TEXT NOT NULL, at INTEGER NOT NULL)',
  // Scenario Writer の部分（sections）の前の版（履歴からの復元）。変わる前の中身を、30 分に 1 回まで（大きく減るときは毎回）残す。部分ごとに新しい 100 版まで
  'CREATE TABLE IF NOT EXISTS hist (pj TEXT NOT NULL, sec TEXT NOT NULL, at INTEGER NOT NULL, by TEXT, n INTEGER, j TEXT NOT NULL, PRIMARY KEY (pj, sec, at))',
  // チーム（内部の docs/team-member-plan.md）：1 つのチームに、複数のプロジェクトを入れられる。チームの ID は、もとになるプロジェクトの ID。
  // teams：チームに付けた名前（行がなければ、もとになるプロジェクトの名前）。teampj：あとから足したプロジェクト → チーム（行がなければ、そのプロジェクトがチーム）
  'CREATE TABLE IF NOT EXISTS teams (id TEXT PRIMARY KEY, name TEXT NOT NULL, created INTEGER NOT NULL, by TEXT)',
  'CREATE TABLE IF NOT EXISTS teampj (pj TEXT PRIMARY KEY, team TEXT NOT NULL, at INTEGER NOT NULL)',
  'CREATE INDEX IF NOT EXISTS teampj_team ON teampj (team)',
  // ユーザー ID（YS-XXXX-XXXX。MatsukoEditor の docs/team-member-plan.md の TM2）。ログインしたアカウントだけに付ける。秘密の値ではない。pid は変えない
  'CREATE TABLE IF NOT EXISTS uids (uid TEXT PRIMARY KEY, pid TEXT NOT NULL UNIQUE, created INTEGER NOT NULL)',
  // ユーザー ID を調べた回数（1 人 1 日 UID_MAX 回まで。総当たりで名前を集められないように）
  'CREATE TABLE IF NOT EXISTS uidtry (pid TEXT PRIMARY KEY, day INTEGER NOT NULL, n INTEGER NOT NULL)',
  // チームへの招待（TM3）。本人が「参加する」を押すまで、メンバーではない。参加・辞退・取り消しで行を消す
  'CREATE TABLE IF NOT EXISTS invites (pid TEXT NOT NULL, team TEXT NOT NULL, roles TEXT NOT NULL, by TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (pid, team))',
  'CREATE INDEX IF NOT EXISTS invites_team ON invites (team)',
  // チームの保存先（docs/team-drive-plan.md）：管理者の Google ドライブを、サーバーが仲立ちして使う。rt：暗号にした更新の鍵（TOKEN_KEY）
  'CREATE TABLE IF NOT EXISTS tstore (pj TEXT PRIMARY KEY, prov TEXT NOT NULL, owner TEXT NOT NULL, email TEXT, rt TEXT NOT NULL, at INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS stores (pj TEXT PRIMARY KEY, prov TEXT NOT NULL, fid TEXT, name TEXT, owner TEXT NOT NULL, email TEXT, saved INTEGER, at INTEGER NOT NULL)',
];
let ready = false;
const PEER_MS = 75000; // 画面（team.js）は 30 秒ごとに知らせる
const MAX_DOC = 1800000; // D1 の 1 行の上限（約 2MB）より少し小さく
const MAIN = 'main';
const MAX_TEAM_PJ = 50; // 1 つのチームのプロジェクトの数
const MAX_CDRAW = 900000, MAX_CDRAWS = 30000000; // 絵コンテの線のデータ 1 コマと、1 つのプロジェクトの合計（圧縮したあとの文字数）の上限
const MAX_CIMG = 90000, MAX_CIMGS = 300; // 絵コンテの画像 1 枚（data URL の文字数）と、1 つのプロジェクトの枚数の上限
const MAX_BOARDS = 30, MAX_BIMG = 400000, MAX_BIMGS = 150, MAX_BDOC = 5 * 1024 * 1024; // ボード：1 つのプロジェクトの枚数、画像 1 枚（data URL の文字数）と枚数、中身の文字数の上限
const MAX_THUMB = 80000; // サムネイル（JPEG の data URL）の上限

const ADMIN = '管理者';
const VIEWER = '閲覧者';
// 画面の canSec と同じ：その部分を書ける役割（管理者はすべて）
const SEC_ROLES = {
  plan: ['企画担当'],
  rows: ['台本担当'],
  scenes: ['企画担当', '台本担当', '講師・ディレクター', '確認担当'],
  cards: ['台本担当'],
  cast: ['企画担当', '台本担当'],
};

// デスクトップ版の画面の出どころ（Windows は http(s)://tauri.localhost、Mac・Linux は tauri://localhost）
const DESKTOP = ['tauri://localhost', 'http://tauri.localhost', 'https://tauri.localhost'];

function cors(req) {
  const o = req.headers.get('origin');
  if (!o || !DESKTOP.includes(o)) return {};
  return {
    'access-control-allow-origin': o,
    'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'access-control-allow-headers': 'content-type, x-pid, x-tok, x-view, content-range, range, x-upload-content-type, x-upload-content-length',
    'access-control-expose-headers': 'content-range, range, content-length, x-gdr-location',
    'access-control-max-age': '86400',
    vary: 'origin',
  };
}

let CORS = {};
let ENV = {};
const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...CORS } });

async function sha(s) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

function rnd(n, abc = '0123456789ABCDEFGHJKMNPQRSTVWXYZ') {
  const a = new Uint8Array(n);
  crypto.getRandomValues(a);
  return [...a].map((x) => abc[x % abc.length]).join('');
}
// 画面の genCode・newUid と同じ形
const genCode = () => rnd(6, 'ABCDEFGHJKMNPQRSTVWXYZ23456789');
const newUid = () => 'U-' + rnd(8);

async function setup(db) {
  if (ready) return;
  await db.batch(SCHEMA.map((q) => db.prepare(q)));
  const sv = await db.prepare("SELECT v FROM counter WHERE k = 'schema'").first();
  if (sv.v < 2) await migrate2(db);
  // 列を足す（あれば何もしない）。stores.sby：最後に保存した人
  try { await db.prepare('ALTER TABLE stores ADD COLUMN sby TEXT').run(); } catch { /* もうある */ }
  // edcomments.sq：コメントのシーケンス（なければ、はじめのもの）
  try { await db.prepare('ALTER TABLE edcomments ADD COLUMN sq TEXT').run(); } catch { /* もうある */ }
  ready = true;
}

// 段階 S4 の前のデータ（1 つのプロジェクト）を、プロジェクト main に移す
async function migrate2(db) {
  const st = [
    db.prepare("UPDATE docs SET path = 'p/main/' || path, col = 'p/main/' || col WHERE path NOT LIKE 'p/%'"),
    db.prepare('DROP TABLE IF EXISTS presence'),
  ];
  await db.batch(st);
  const meta = await getDoc(db, 'p/main/meta/project');
  if (meta) {
    const plan = await getDoc(db, 'p/main/sections/plan');
    let name = 'プロジェクト';
    try { name = (plan && JSON.parse(plan.j).title) || name; } catch { /* そのまま */ }
    await db.prepare('INSERT OR IGNORE INTO projects (id, name, created, by) VALUES (?, ?, ?, ?)').bind(MAIN, name, meta.created || Date.now(), null).run();
  }
  await db.prepare("UPDATE counter SET v = 2 WHERE k = 'schema'").run();
}

const getDoc = async (db, path) => {
  const r = await db.prepare('SELECT data FROM docs WHERE path = ?').bind(path).first();
  return r && r.data != null ? JSON.parse(r.data) : null;
};

async function nextVer(db) {
  const r = await db.prepare("UPDATE counter SET v = v + 1 WHERE k = 'ver' RETURNING v").first();
  return r.v;
}

async function put(db, path, data) {
  const col = path.split('/').slice(0, -1).join('/');
  const v = await nextVer(db);
  await db.prepare('INSERT INTO docs (path, col, data, ver) VALUES (?, ?, ?, ?) ON CONFLICT(path) DO UPDATE SET data = excluded.data, ver = excluded.ver')
    .bind(path, col, data == null ? null : JSON.stringify(data), v).run();
  return v;
}

// ---------- チーム ----------
// メンバーと招待コードは、チームのどのプロジェクトにも同じものを置く（1 つを変えると、ここで全部に書く）。
// 前の版のアプリは、今までどおりプロジェクトごとの members/{pid} を読むだけでよい
const teamOf = async (db, pj) => ((await db.prepare('SELECT team FROM teampj WHERE pj = ?').bind(pj).first()) || {}).team || pj;
async function teamPjs(db, pj) {
  const t = await teamOf(db, pj);
  return [t, ...(await db.prepare('SELECT pj FROM teampj WHERE team = ? ORDER BY at').bind(t).all()).results.map((r) => r.pj)];
}
// プロジェクトの中の場所 path に、チームの全部のプロジェクトで data を書く（1 回でまとめて書くので、一部だけ変わることはない）
async function putTeam(db, pj, path, data) {
  const v = await nextVer(db), L = await teamPjs(db, pj), d = data == null ? null : JSON.stringify(data);
  await db.batch(L.map((x) => {
    const full = 'p/' + x + '/' + path;
    return db.prepare('INSERT INTO docs (path, col, data, ver) VALUES (?, ?, ?, ?) ON CONFLICT(path) DO UPDATE SET data = excluded.data, ver = excluded.ver')
      .bind(full, full.split('/').slice(0, -1).join('/'), d, v);
  }));
  return v;
}

// メンバーの行は LIKE の後ろに ID を付けずに探す（D1 は長い LIKE の形を受け付けない：LIKE or GLOB pattern too complex）
// 人を確かめる。初めての pid なら tok を覚える。ログインした pid（ms_…）は sessions で確かめる
async function who(req, db) {
  const pid = req.headers.get('x-pid') || '';
  const tok = req.headers.get('x-tok') || '';
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(pid) || tok.length < 16) return null;
  const h = await sha(tok);
  if (acctPid(pid)) {
    const s = await db.prepare('SELECT 1 FROM sessions WHERE h = ? AND pid = ?').bind(h, pid).first();
    return s ? pid : null;
  }
  const u = await db.prepare('SELECT tok FROM users WHERE pid = ?').bind(pid).first();
  if (!u) await db.prepare('INSERT INTO users (pid, tok, created) VALUES (?, ?, ?)').bind(pid, h, Date.now()).run();
  else if (u.tok !== h) return null;
  return pid;
}

const roles = (m) => (m && Array.isArray(m.roles) ? m.roles : []);
const has = (m, r) => roles(m).includes(r);
const isRel = (p) => typeof p === 'string' && /^[A-Za-z0-9_-]+(\/[A-Za-z0-9_-]+)+$/.test(p) && p.length < 200;
const isId = (s) => typeof s === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(s);
const cleanName = (s, d) => (typeof s === 'string' && s.trim() ? s.trim().slice(0, 80) : d);

// 書いてよいか（path はプロジェクトの中の場所）
function canWrite(me, pid, path, op, data, old) {
  const [c, id] = path.split('/');
  const admin = has(me, ADMIN);
  if (c === 'meta') return admin;
  if (c === 'members') {
    if (admin) return true;
    if (id !== pid) return false;
    // 自分の名前は変えてよい。役割は変えられない
    if (op === 'delete') return false;
    const next = op === 'update' ? Object.assign({}, old, data) : data;
    return JSON.stringify(roles(next)) === JSON.stringify(roles(old));
  }
  if (c === 'sections') {
    if (admin) return true;
    const need = SEC_ROLES[id];
    if (need) return need.some((r) => has(me, r));
    return roles(me).some((r) => r !== VIEWER);
  }
  if (c === 'log') return op === 'add';
  // Media Browser のプロジェクトの素材サイト（media/sites/<id>）：管理者・企画担当
  if (c === 'media') return admin || has(me, '企画担当');
  return admin;
}

// ---------- プロジェクトの一覧・作成・参加・名前・削除 ----------

// h：チームのもとになるプロジェクト。m：チームに付けた名前。s：チームの保存先（Google ドライブ）
const PJ_SQL = `SELECT p.name, p.created, t.img, t.at, h.id AS team, COALESCE(m.name, h.name) AS tname, s.prov AS store
  FROM projects p LEFT JOIN thumbs t ON t.id = p.id LEFT JOIN teampj g ON g.pj = p.id JOIN projects h ON h.id = COALESCE(g.team, p.id)
  LEFT JOIN teams m ON m.id = h.id LEFT JOIN tstore s ON s.pj = h.id WHERE p.id = ?`;
async function listProjects(db, pid) {
  const rows = (await db.prepare("SELECT path, data FROM docs WHERE path LIKE 'p/%' AND substr(path, -length('/members/' || ?)) = '/members/' || ? AND data IS NOT NULL").bind(pid, pid).all()).results;
  const out = [];
  for (const r of rows) {
    const id = r.path.split('/')[1];
    const pj = await db.prepare(PJ_SQL).bind(id).first();
    if (!pj) continue;
    const n = await db.prepare("SELECT COUNT(*) AS n FROM docs WHERE col = ? AND data IS NOT NULL").bind('p/' + id + '/members').first();
    const me = JSON.parse(r.data);
    const o = { id, name: pj.name, created: pj.created, roles: roles(me), members: n.n, team: pj.team, teamName: pj.tname };
    if (pj.img) { o.thumb = pj.img; o.edited = pj.at; }
    const lk = await db.prepare('SELECT url FROM links WHERE pj = ?').bind(id).first();
    if (lk) o.folder = lk.url;
    /* チームの保存先（Google ドライブ）がつながっているか */
    if (pj.store) o.store = pj.store;
    out.push(o);
  }
  out.sort((a, b) => b.created - a.created);
  return out;
}

// 台本の最初の中身（YahiboStudioApp の core/swDoc.ts の blankSecs と同じ）。書いておかないと、Scenario Writer を開いたときに、その端末に残っている別の台本が入ることがある
async function initSecs(db, id, title, by) {
  const nid = (p) => p + '_' + rnd(8, '0123456789ABCDEFGHJKMNPQRSTVWXYZ'), v = await nextVer(db), now = Date.now();
  const o = { plan: { theme: '', title, len: '', target: '', over: '', intent: '', pid: nid('prj') }, scenes: [{ id: nid('scn'), t: 'シーン 1', m: '0:00', n: '', w: '', s: 0 }], rows: [], cards: [], memos: [], cast: [] };
  const col = 'p/' + id + '/sections';
  await db.batch(Object.keys(o).map((k) => db.prepare('INSERT INTO docs (path, col, data, ver) VALUES (?, ?, ?, ?) ON CONFLICT(path) DO NOTHING').bind(col + '/' + k, col, JSON.stringify({ j: JSON.stringify(o[k]), by, ts: now }), v)));
}
// b.init：台本の最初の中身も書く。b.team：そのチームの中に作る（管理者・企画担当）。b.teamName：新しいチームの名前（なければ、プロジェクトの名前）
async function createProject(db, pid, b) {
  const name = cleanName(b.name, '新しいプロジェクト');
  let team = '';
  if (b.team != null) {
    if (!isId(b.team)) return { error: 'チームがありません', status: 404 };
    team = await teamOf(db, b.team);
    const me = await getDoc(db, 'p/' + team + '/members/' + pid);
    if (!me) return { error: 'メンバーではありません', status: 403 };
    if (!has(me, ADMIN) && !has(me, '企画担当')) return { error: 'プロジェクトを作成できるのは、管理者と企画担当です', status: 403 };
    if ((await teamPjs(db, team)).length >= MAX_TEAM_PJ) return { error: '1 つのチームに作成できるプロジェクトは ' + MAX_TEAM_PJ + ' 個までです', status: 409 };
  }
  let id;
  do { id = 'pj' + rnd(10).toLowerCase(); } while (await db.prepare('SELECT 1 FROM projects WHERE id = ?').bind(id).first());
  const now = Date.now();
  await db.prepare('INSERT INTO projects (id, name, created, by) VALUES (?, ?, ?, ?)').bind(id, name, now, pid).run();
  if (team) {
    // 先にチームに入れてから、メンバーを写す（写している間に参加した人は、putTeam が両方に書く）
    await db.batch([
      db.prepare('INSERT INTO teampj (pj, team, at) VALUES (?, ?, ?)').bind(id, team, now),
      // もとになるプロジェクトの番組名を変えても、チームの名前が変わらないようにする
      db.prepare('INSERT OR IGNORE INTO teams (id, name, created, by) SELECT id, name, ?, ? FROM projects WHERE id = ?').bind(now, pid, team),
    ]);
    const code = ((await getDoc(db, 'p/' + team + '/meta/project')) || {}).code || genCode(), v = await nextVer(db), col = 'p/' + id + '/members';
    await db.batch([
      db.prepare('INSERT INTO docs (path, col, data, ver) VALUES (?, ?, ?, ?)').bind('p/' + id + '/meta/project', 'p/' + id + '/meta', JSON.stringify({ code, created: now }), v),
      db.prepare("INSERT INTO docs (path, col, data, ver) SELECT ? || substr(path, ?), ?, data, ? FROM docs WHERE col = ? AND data IS NOT NULL ON CONFLICT(path) DO NOTHING")
        .bind(col, ('p/' + team + '/members').length + 1, col, v, 'p/' + team + '/members'),
    ]);
    if (b.init) await initSecs(db, id, name, ((await getDoc(db, col + '/' + pid)) || {}).uid || '');
    return { id, name, team };
  }
  if (typeof b.teamName === 'string' && b.teamName.trim()) await db.prepare('INSERT INTO teams (id, name, created, by) VALUES (?, ?, ?, ?)').bind(id, cleanName(b.teamName, name), now, pid).run();
  await put(db, 'p/' + id + '/meta/project', { code: genCode(), created: now });
  await put(db, 'p/' + id + '/members/' + pid, { uid: newUid(), name: cleanName(b.me, '管理者'), roles: [ADMIN], joined: now });
  if (b.init) await initSecs(db, id, name, '');
  // 作成と同時に招待する
  if (Array.isArray(b.invites) && b.invites.length && acctPid(pid)) return { id, name, team: id, invited: await invite(db, pid, id, b.invites) };
  return { id, name, team: id };
}

// 入力された招待コードをそろえる：全角・小文字・空白・ハイフン・見えない文字。招待文を丸ごと貼り付けたときは、その中のコードを使う
function readCode(v) {
  const s = String(v || '').slice(0, 2000).normalize('NFKC').toUpperCase();
  const m = /招待コード\s*:\s*([A-Z0-9]{6})(?![A-Z0-9])/.exec(s);
  return m ? m[1] : s.replace(/[\s\p{Cf}\p{Pd}\u2212\u30fc_]/gu, '');
}

async function joinProject(db, pid, b) {
  const code = readCode(b.code);
  // 招待コードに使わない文字（genCode）が入っていれば、見間違いだと分かるように知らせる
  if (/^[A-Z0-9]{6}$/.test(code) && /[01ILOU]/.test(code)) return json({ error: '招待コードが違います。0・1・I・L・O・U の文字は使われていません' }, 403);
  if (!/^[A-Z0-9]{6}$/.test(code)) return json({ error: '招待コードが違います' }, 403);
  const r = await db.prepare("SELECT path FROM docs WHERE path IN (SELECT 'p/' || id || '/meta/project' FROM projects UNION SELECT 'p/" + MAIN + "/meta/project') AND json_extract(data, '$.code') = ?").bind(code).first();
  if (!r) return json({ error: '招待コードが違います' }, 403);
  // どのプロジェクトのコードでも、チームの全部のプロジェクトに参加する
  const id = await teamOf(db, r.path.split('/')[1]);
  const pj = await db.prepare('SELECT name FROM projects WHERE id = ?').bind(id).first();
  if (!pj && id !== MAIN) return json({ error: '招待コードが違います' }, 403);
  // 招待が届いている人は、招待のときに決めたロールになる
  const iv = acctPid(pid) ? await db.prepare('SELECT roles FROM invites WHERE pid = ? AND team = ?').bind(pid, id).first() : null;
  if (!(await getDoc(db, 'p/' + id + '/members/' + pid))) {
    if (iv) await addMember(db, pid, id, cleanName(b.name, '参加者'), JSON.parse(iv.roles));
    else await putTeam(db, id, 'members/' + pid, { uid: newUid(), name: cleanName(b.name, '参加者'), roles: [VIEWER], joined: Date.now() });
  }
  return json({ ok: true, id, name: pj ? pj.name : 'プロジェクト' });
}

// 共有フォルダーのリンク：空なら ''（やめる）、https の URL ならそのまま、ほかは null（受け付けない）
function folderUrl(v) {
  const s = String(v == null ? '' : v).trim();
  if (!s) return '';
  if (s.length > 600) return null;
  try {
    const u = new URL(s);
    return u.protocol === 'https:' && u.hostname.includes('.') && !u.username && !u.password ? u.href : null;
  } catch { return null; }
}

async function copyProject(db, pid, src, me, b) {
  const pj = await db.prepare('SELECT name FROM projects WHERE id = ?').bind(src).first();
  const r = await createProject(db, pid, { name: cleanName(b.name, ((pj && pj.name) || 'プロジェクト') + ' のコピー'), me: me.name });
  const pre = 'p/' + src + '/';
  const rows = (await db.prepare("SELECT path, col, data FROM docs WHERE path LIKE ? ESCAPE '\\'").bind(pre.replace(/[\\%_]/g, '\\$&') + '%').all()).results;
  const skip = (path) => path.startsWith(pre + 'members/') || path === pre + 'meta/project';
  const L = rows.filter((x) => !skip(x.path) && x.data != null);
  if (L.length) {
    const v = await nextVer(db);
    const np = 'p/' + r.id + '/';
    for (let i = 0; i < L.length; i += 50) {
      await db.batch(L.slice(i, i + 50).map((x) => db.prepare('INSERT INTO docs (path, col, data, ver) VALUES (?, ?, ?, ?) ON CONFLICT(path) DO NOTHING')
        .bind(np + x.path.slice(pre.length), (np + x.path.slice(pre.length)).split('/').slice(0, -1).join('/'), x.data, v)));
    }
  }
  await db.prepare('INSERT OR IGNORE INTO cimgs (pj, id, img, at, by) SELECT ?, id, img, at, by FROM cimgs WHERE pj = ?').bind(r.id, src).run();
  await db.prepare('INSERT OR IGNORE INTO cdraws (pj, id, dw, data, n, at, by) SELECT ?, id, dw, data, n, at, by FROM cdraws WHERE pj = ?').bind(r.id, src).run();
  await copyBoards(db, pid, src, r.id);
  const t = await db.prepare('SELECT img FROM thumbs WHERE id = ?').bind(src).first();
  if (t) await db.prepare('INSERT INTO thumbs (id, img, at) VALUES (?, ?, ?) ON CONFLICT(id) DO NOTHING').bind(r.id, t.img, Date.now()).run();
  return r;
}

// ---------- ユーザー ID を指定した招待（TM3） ----------
const INV_ROLES = [ADMIN, '講師・ディレクター', '企画担当', '台本担当', '素材担当', '編集担当', '音声担当', '確認担当', VIEWER];
const MAX_INV = 50; // 1 チームの、返事を待っている招待
function invRoles(v) {
  const x = INV_ROLES.filter((r) => Array.isArray(v) && v.includes(r)), y = x.filter((r) => r !== VIEWER);
  return y.length ? y : [VIEWER];
}
/** list：[{ uid, roles }]。返事は 1 人ごとの結果。pid は返さない */
async function invite(db, pid, team, list) {
  const out = [], L = (Array.isArray(list) ? list : []).slice(0, 20);
  for (const x of L) {
    const uid = cleanUid(x && x.uid), no = (error) => out.push({ uid: uid || String((x && x.uid) || '').slice(0, 20), error });
    if (!uid) { no('ユーザー ID の形式が正しくありません'); continue; }
    if (!(await uidTry(db, pid))) { no(UID_OVER); continue; }
    const u = await db.prepare('SELECT u.pid, a.name FROM uids u JOIN accounts a ON a.pid = u.pid WHERE u.uid = ?').bind(uid).first();
    if (!u) { no('このユーザー ID は見つかりません'); continue; }
    if (await getDoc(db, 'p/' + team + '/members/' + u.pid)) { no('すでにこのチームのメンバーです'); continue; }
    const n = await db.prepare('SELECT COUNT(*) AS n FROM invites WHERE team = ? AND pid <> ?').bind(team, u.pid).first();
    if (n.n >= MAX_INV) { no('招待できるのは、1 つのチームにつき同時に ' + MAX_INV + ' 人までです'); continue; }
    await db.prepare('INSERT INTO invites (pid, team, roles, by, at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(pid, team) DO UPDATE SET roles = excluded.roles, by = excluded.by, at = excluded.at')
      .bind(u.pid, team, JSON.stringify(invRoles(x.roles)), pid, Date.now()).run();
    out.push({ uid, name: u.name || '', ok: true });
  }
  return out;
}
/** 自分に届いている招待（もうメンバーになっているチームは出さない） */
async function myInvites(db, pid) {
  if (!acctPid(pid)) return [];
  const r = (await db.prepare(`SELECT i.team, i.roles, i.at, COALESCE(t.name, p.name) AS name, json_extract(d.data, '$.name') AS byname
    FROM invites i JOIN projects p ON p.id = i.team LEFT JOIN teams t ON t.id = i.team LEFT JOIN docs d ON d.path = 'p/' || i.team || '/members/' || i.by
    WHERE i.pid = ? AND NOT EXISTS (SELECT 1 FROM docs m WHERE m.path = 'p/' || i.team || '/members/' || i.pid AND m.data IS NOT NULL) ORDER BY i.at DESC`).bind(pid).all()).results;
  return r.map((x) => ({ team: x.team, name: x.name, by: x.byname || '', roles: JSON.parse(x.roles), at: x.at }));
}
async function teamInvites(db, team) {
  const r = (await db.prepare('SELECT u.uid, a.name, i.roles, i.at FROM invites i JOIN uids u ON u.pid = i.pid LEFT JOIN accounts a ON a.pid = i.pid WHERE i.team = ? ORDER BY i.at').bind(team).all()).results;
  return r.map((x) => ({ uid: x.uid, name: x.name || '', roles: JSON.parse(x.roles), at: x.at }));
}
/** 招待への返事：{ team, ok }。参加すると、招待のときに決めたロールになる */
async function answerInvite(db, pid, b) {
  const team = isId(b.team) ? b.team : '';
  const v = acctPid(pid) && team ? await db.prepare('SELECT roles FROM invites WHERE pid = ? AND team = ?').bind(pid, team).first() : null;
  const pj = v ? await db.prepare('SELECT name FROM projects WHERE id = ?').bind(team).first() : null;
  if (!pj) return json({ error: 'この招待は取り消されました' }, 404);
  if (b.ok === true && !(await getDoc(db, 'p/' + team + '/members/' + pid))) await addMember(db, pid, team, cleanName(b.name, ((await accountOf(db, pid)) || {}).name || '参加者'), JSON.parse(v.roles));
  else await db.prepare('DELETE FROM invites WHERE pid = ? AND team = ?').bind(pid, team).run();
  return json({ ok: true, id: team, team, name: pj.name });
}
async function addMember(db, pid, team, name, rl) {
  await putTeam(db, team, 'members/' + pid, { uid: newUid(), name, roles: rl, joined: Date.now() });
  await db.prepare('DELETE FROM invites WHERE pid = ? AND team = ?').bind(pid, team).run();
}
/** 同じチームのメンバー（招待する相手の候補）：ユーザー ID と、チームでの表示名 */
async function mates(db, pid) {
  if (!acctPid(pid)) return json({ error: 'ログインしていません' }, 401);
  const rows = (await db.prepare(`SELECT DISTINCT o.path, o.data FROM docs m JOIN docs o ON o.col = m.col AND o.data IS NOT NULL
    WHERE m.path LIKE 'p/%' AND substr(m.path, -length('/members/' || ?)) = '/members/' || ? AND m.data IS NOT NULL`).bind(pid, pid).all()).results;
  const L = new Map();
  for (const r of rows) { const k = r.path.split('/')[3]; if (k !== pid && acctPid(k) && !L.has(k)) L.set(k, JSON.parse(r.data).name || ''); }
  const out = [];
  for (const [k, name] of [...L].slice(0, 100)) if (await accountOf(db, k)) out.push({ uid: await uidOf(db, k), name });
  return json({ mates: out });
}

async function deleteProject(db, id) {
  await dropBoards(db, id);
  await db.batch([
    db.prepare("DELETE FROM docs WHERE path LIKE ? ESCAPE '\\'").bind('p/' + id.replace(/[\\%_]/g, '\\$&') + '/%'),
    db.prepare('DELETE FROM projects WHERE id = ?').bind(id),
    db.prepare('DELETE FROM presence2 WHERE pj = ?').bind(id),
    db.prepare('DELETE FROM thumbs WHERE id = ?').bind(id),
    db.prepare('DELETE FROM cimgs WHERE pj = ?').bind(id),
    db.prepare('DELETE FROM cdraws WHERE pj = ?').bind(id),
    db.prepare('DELETE FROM boards WHERE pj = ?').bind(id),
    db.prepare('DELETE FROM bimgs WHERE pj = ?').bind(id),
    db.prepare('DELETE FROM links WHERE pj = ?').bind(id),
    db.prepare('DELETE FROM stores WHERE pj = ?').bind(id),
    db.prepare('DELETE FROM edcomments WHERE pj = ?').bind(id),
    db.prepare('DELETE FROM edperms WHERE pj = ?').bind(id),
    db.prepare('DELETE FROM teampj WHERE pj = ?').bind(id),
    db.prepare('DELETE FROM teams WHERE id = ?').bind(id),
    db.prepare('DELETE FROM invites WHERE team = ?').bind(id),
    // チームの保存先の鍵（Google ドライブのファイルは削除しない）
    db.prepare('DELETE FROM tstore WHERE pj = ?').bind(id),
  ]);
  AT.delete(id);
  // 消したことを、開いている画面に届ける（通し番号だけ進める）
  await nextVer(db);
}

// ---------- 絵コンテの画像 ----------
// GET ?since=：それより後に変わった画像を、古い順に 40 枚まで（続きがあれば more）。img が空なら、画像を削除した印
// POST { list:[{id,img}], del:[id] }：1 回に 10 枚まで。絵コンテを編集できるロールだけ
async function cardImgs(req, db, pid, id, me) {
  if (!me) return json({ error: 'メンバーではありません' }, 403);
  if (req.method === 'GET') {
    const since = Math.max(0, +new URL(req.url).searchParams.get('since') || 0);
    const L = (await db.prepare('SELECT id, img, at, by FROM cimgs WHERE pj = ? AND at > ? ORDER BY at LIMIT 41').bind(id, since).all()).results;
    return json({ list: L.slice(0, 40).map((x) => ({ id: x.id, img: x.img, at: x.at, mine: x.by === pid })), more: L.length > 40 });
  }
  if (req.method !== 'POST') return json({ error: 'ありません' }, 404);
  const b = await req.json().catch(() => ({}));
  // ID が lp_ で始まるものは、ロケハンの写真（企画書を編集できるロール）
  const ids = [...(Array.isArray(b.list) ? b.list : []).map((x) => x && x.id), ...(Array.isArray(b.del) ? b.del : [])], photo = (x) => /^lp_/.test(String(x));
  if ((!ids.length || ids.some((x) => !photo(x))) && !canWrite(me, pid, 'sections/cards', 'set', null, null)) return json({ error: '絵コンテを編集する権限がありません' }, 403);
  if (ids.some(photo) && !canWrite(me, pid, 'sections/plan', 'set', null, null)) return json({ error: 'ロケハンの写真を編集する権限がありません' }, 403);
  const cid = (x) => typeof x === 'string' && /^[\w-]{1,64}$/.test(x);
  const L = (Array.isArray(b.list) ? b.list : []).slice(0, 10), D = (Array.isArray(b.del) ? b.del : []).filter(cid).slice(0, 50);
  for (const x of L) if (!x || !cid(x.id) || typeof x.img !== 'string' || x.img.length > MAX_CIMG || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(x.img)) return json({ error: '画像の形式が正しくないか、サイズが大きすぎます' }, 400);
  if (!L.length && !D.length) return json({ error: '形式が正しくありません' }, 400);
  const c = await db.prepare("SELECT COUNT(*) AS n, COALESCE(MAX(at), 0) AS m FROM cimgs WHERE pj = ?").bind(id).first();
  if (L.length && c.n + L.length > MAX_CIMGS) return json({ error: '1 つのプロジェクトで共有できる絵コンテの画像と写真は、合わせて ' + MAX_CIMGS + ' 枚までです' }, 409);
  // 時刻は 1 枚ずつ必ず増やす（since で受け取り漏れが出ないように）
  let at = Math.max(Date.now(), c.m);
  const out = {};
  await db.batch([
    ...L.map((x) => db.prepare('INSERT INTO cimgs (pj, id, img, at, by) VALUES (?, ?, ?, ?, ?) ON CONFLICT(pj, id) DO UPDATE SET img = excluded.img, at = excluded.at, by = excluded.by').bind(id, x.id, x.img, (out[x.id] = ++at), pid)),
    ...D.map((x) => db.prepare("UPDATE cimgs SET img = '', at = ?, by = ? WHERE pj = ? AND id = ?").bind((out[x] = ++at), pid, id, x)),
  ]);
  return json({ ok: true, at: out });
}

// ---------- 絵コンテの線のデータ ----------
// GET：{ list:[{id,dw}] }（中身なし）／ GET ?dw=：その番号の線のデータ（なければ data は空）
// POST { id, dw, data }：カードの線を、新しいものに置き換える。絵コンテを編集できるロールだけ
async function cardDraws(req, db, pid, id, me) {
  if (!me) return json({ error: 'メンバーではありません' }, 403);
  const nm = (x) => typeof x === 'string' && /^[\w-]{1,64}$/.test(x);
  if (req.method === 'GET') {
    const dw = new URL(req.url).searchParams.get('dw');
    if (dw === null) return json({ list: (await db.prepare('SELECT id, dw FROM cdraws WHERE pj = ?').bind(id).all()).results });
    const r = nm(dw) ? await db.prepare('SELECT data FROM cdraws WHERE pj = ? AND dw = ? LIMIT 1').bind(id, dw).first() : null;
    return json({ data: r ? r.data : '' });
  }
  if (req.method !== 'POST') return json({ error: 'ありません' }, 404);
  if (!canWrite(me, pid, 'sections/cards', 'set', null, null)) return json({ error: '絵コンテを編集する権限がありません' }, 403);
  const b = await req.json().catch(() => ({}));
  if (!nm(b.id) || !nm(b.dw) || typeof b.data !== 'string' || !/^H4sI[A-Za-z0-9+/]+={0,2}$/.test(b.data)) return json({ error: '形式が正しくありません' }, 400);
  if (b.data.length > MAX_CDRAW) return json({ error: '線のデータが大きすぎるため、共有できません' }, 413);
  const c = await db.prepare('SELECT COALESCE(SUM(n), 0) AS n FROM cdraws WHERE pj = ? AND id <> ?').bind(id, b.id).first();
  if (c.n + b.data.length > MAX_CDRAWS) return json({ error: 'このプロジェクトで共有できる線のデータの上限に達しました' }, 409);
  await db.prepare('INSERT INTO cdraws (pj, id, dw, data, n, at, by) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(pj, id) DO UPDATE SET dw = excluded.dw, data = excluded.data, n = excluded.n, at = excluded.at, by = excluded.by').bind(id, b.id, b.dw, b.data, b.data.length, Date.now(), pid).run();
  return json({ ok: true });
}

// ---------- ボード ----------
// GET：{ list:[{id,name,thumb,n,at}], write, ws } ／ GET ?doc=ID：中身 ／ GET ?b=ID&f=名前：画像
// POST { op:'new', id, name, thumb, doc }・{ op:'copy', from, id, name }・{ op:'set', id, name?, thumb?, n? }・{ op:'img', b, f, img }・{ op:'del', id }・{ op:'ticket', id }
// 閲覧者以外のメンバーが編集できる。閲覧者は見るだけ
const bdKey = (pj, b) => 'board/' + pj + '/' + b;
const bdCall = (pj, b, path, body) => room(bdKey(pj, b)).fetch('https://room/' + path, body === undefined ? undefined : { method: 'POST', body: JSON.stringify(body) });
const BD_ID = /^[a-z0-9]{4,40}$/, BD_F = /^g[a-z0-9]{8,40}\.(jpg|png|webp)$/;
async function boards(req, db, pid, id, me) {
  if (!me) return json({ error: 'メンバーではありません' }, 403);
  if (!ROOM_NS) return json({ ws: false, write: false, list: [] });
  const write = roles(me).some((r) => r !== VIEWER), has1 = (b) => db.prepare('SELECT * FROM boards WHERE pj = ? AND id = ?').bind(id, b).first();
  if (req.method === 'GET') {
    const q = new URL(req.url).searchParams, d = q.get('doc'), f = q.get('f');
    if (f !== null) { const r = await db.prepare('SELECT img FROM bimgs WHERE pj = ? AND b = ? AND f = ?').bind(id, q.get('b') || '', f).first(); return json({ img: r ? r.img : '' }); }
    if (d !== null) { if (!BD_ID.test(d) || !await has1(d)) return json({ error: 'ありません' }, 404); const r = await bdCall(id, d, 'bddoc'); return r.ok ? json({ doc: await r.json() }) : json({ error: 'ありません' }, 404); }
    return json({ ws: true, write, list: (await db.prepare('SELECT id, name, thumb, n, at FROM boards WHERE pj = ? ORDER BY at DESC').bind(id).all()).results });
  }
  if (req.method !== 'POST') return json({ error: 'ありません' }, 404);
  const b = await req.json().catch(() => ({})), bid = b.op === 'img' ? b.b : b.id;
  if (!BD_ID.test(bid || '')) return json({ error: '形式が正しくありません' }, 400);
  if (b.op === 'ticket') {
    if (!await has1(bid)) return json({ error: 'このボードは削除されています', gone: true }, 404);
    const t = rnd(32), now = Date.now();
    await db.batch([
      db.prepare('DELETE FROM tickets WHERE exp < ?').bind(now),
      db.prepare('INSERT INTO tickets (t, pj, w, exp) VALUES (?, ?, ?, ?)').bind(await sha(t), bdKey(id, bid), (write ? 'edit' : '') + '|' + pid + '|' + encodeURIComponent(String(me.name || '').slice(0, 40)), now + 60000),
    ]);
    return json({ t, write });
  }
  if (!write) return json({ error: 'ボードを編集する権限がありません' }, 403);
  const thumb = typeof b.thumb === 'string' && b.thumb.length <= MAX_THUMB && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(b.thumb) ? b.thumb : '', name = typeof b.name === 'string' ? b.name.trim().slice(0, 60) : '';
  if (b.op === 'new' || b.op === 'copy') {
    if (!name) return json({ error: '形式が正しくありません' }, 400);
    if (await has1(bid)) return json({ error: '同じボードがあります' }, 409);
    if ((await db.prepare('SELECT COUNT(*) AS n FROM boards WHERE pj = ?').bind(id).first()).n >= MAX_BOARDS) return json({ error: 'ボードは、1 つのプロジェクトに ' + MAX_BOARDS + ' 枚まで作れます', max: true }, 409);
    let doc = b.doc, src = null;
    if (b.op === 'copy') { src = BD_ID.test(b.from || '') && await has1(b.from); const r = src && await bdCall(id, b.from, 'bddoc'); if (!r || !r.ok) return json({ error: 'このボードは削除されています', gone: true }, 404); doc = await r.json(); }
    const r = await (await bdCall(id, bid, 'bdseed', doc && typeof doc === 'object' ? doc : {})).json();
    if (!r.ok) return json({ error: r.r === 'big' ? 'ボードが大きすぎるため、共有できません' : '同じボードがあります' }, r.r === 'big' ? 413 : 409);
    if (src) await db.prepare('INSERT OR IGNORE INTO bimgs (pj, b, f, img, at, by) SELECT pj, ?, f, img, at, by FROM bimgs WHERE pj = ? AND b = ?').bind(bid, id, b.from).run();
    await db.prepare('INSERT INTO boards (pj, id, name, thumb, n, at, by) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(id, bid, name, src ? src.thumb : thumb, r.n, Date.now(), pid).run();
    return json({ ok: true });
  }
  if (!await has1(bid)) return json({ error: 'このボードは削除されています', gone: true }, 404);
  if (b.op === 'set') {
    const n = Number.isInteger(b.n) && b.n >= 0 ? b.n : null, th = typeof b.thumb === 'string';
    await db.prepare('UPDATE boards SET name = CASE WHEN ?1 = \'\' THEN name ELSE ?1 END, thumb = CASE WHEN ?2 THEN ?3 ELSE thumb END, n = COALESCE(?4, n), at = CASE WHEN ?2 OR ?4 IS NOT NULL THEN ?5 ELSE at END WHERE pj = ?6 AND id = ?7').bind(name, th ? 1 : 0, thumb, n, Date.now(), id, bid).run();
    return json({ ok: true });
  }
  if (b.op === 'img') {
    if (!BD_F.test(b.f || '') || typeof b.img !== 'string' || b.img.length > MAX_BIMG || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(b.img)) return json({ error: '画像の形式が正しくないか、サイズが大きすぎます' }, 400);
    if (await db.prepare('SELECT 1 FROM bimgs WHERE pj = ? AND b = ? AND f = ?').bind(id, bid, b.f).first()) return json({ ok: true });
    if ((await db.prepare('SELECT COUNT(*) AS n FROM bimgs WHERE pj = ?').bind(id).first()).n >= MAX_BIMGS) return json({ error: '1 つのプロジェクトで共有できるボードの画像は ' + MAX_BIMGS + ' 枚までです', max: true }, 409);
    await db.prepare('INSERT OR IGNORE INTO bimgs (pj, b, f, img, at, by) VALUES (?, ?, ?, ?, ?, ?)').bind(id, bid, b.f, b.img, Date.now(), pid).run();
    return json({ ok: true });
  }
  if (b.op === 'del') {
    await db.batch([db.prepare('DELETE FROM boards WHERE pj = ? AND id = ?').bind(id, bid), db.prepare('DELETE FROM bimgs WHERE pj = ? AND b = ?').bind(id, bid)]);
    await bdCall(id, bid, 'bdwipe', {}).catch(() => {});
    return json({ ok: true });
  }
  return json({ error: '形式が正しくありません' }, 400);
}
const bdIds = async (db, pj) => (ROOM_NS ? (await db.prepare('SELECT id FROM boards WHERE pj = ?').bind(pj).all()).results.map((x) => x.id) : []);
/** プロジェクトを削除したとき：ボードの中身も削除する */
async function dropBoards(db, pj) { await Promise.all((await bdIds(db, pj)).map((b) => bdCall(pj, b, 'bdwipe', {}).catch(() => {}))); }
/** プロジェクトを複製したとき：ボードも写す */
async function copyBoards(db, pid, from, to) {
  for (const b of await bdIds(db, from)) {
    try {
      const r = await bdCall(from, b, 'bddoc');
      if (!r.ok || !(await (await bdCall(to, b, 'bdseed', await r.json())).json()).ok) continue;
      await db.prepare('INSERT OR IGNORE INTO boards (pj, id, name, thumb, n, at, by) SELECT ?, id, name, thumb, n, at, by FROM boards WHERE pj = ? AND id = ?').bind(to, from, b).run();
      await db.prepare('INSERT OR IGNORE INTO bimgs (pj, b, f, img, at, by) SELECT ?, b, f, img, at, by FROM bimgs WHERE pj = ? AND b = ?').bind(to, from, b).run();
    } catch { /* 写せないボードがあっても、複製は続ける */ }
  }
}
async function toBoardRoom(req, db, id) {
  if (!ROOM_NS) return json({ error: '共同編集サーバーに接続できません' }, 503);
  if (req.headers.get('upgrade') !== 'websocket') return json({ error: 'WebSocket 接続のみ対応しています' }, 426);
  const q = new URL(req.url).searchParams, b = q.get('b') || '';
  const r = BD_ID.test(b) && await db.prepare('DELETE FROM tickets WHERE t = ? AND pj = ? AND exp > ? RETURNING w').bind(await sha(q.get('t') || ''), bdKey(id, b), Date.now()).first();
  if (!r) return json({ error: '認証チケットが正しくありません' }, 403);
  const [w, p, n] = r.w.split('|');
  return room(bdKey(id, b)).fetch(new Request('https://room/bdws', { headers: { upgrade: 'websocket', 'x-write': w, 'x-pid': p || '', 'x-name': n || '' } }));
}

// ---------- 1 つのプロジェクトの中（今までの API） ----------

// Matsuko Editor の共有（段階 4）
const ED_STALE = 120000; // 編集中の知らせがこれより古ければ、編集している人はいない
const edJson = (r, pid, names) => ({
  pj: r.pj, prov: r.prov, fid: r.fid, name: r.name, owner: r.owner, ownerName: names[r.owner] || '', mine: r.owner === pid, drive: r.drive || '',
  editor: r.editor && Date.now() - (r.beat || 0) < ED_STALE ? r.editor : '', editorName: r.editor && Date.now() - (r.beat || 0) < ED_STALE ? names[r.editor] || '' : '',
  ver: r.ver || 0, saved: r.saved || 0, sby: r.sby || '', sbyName: r.sby ? names[r.sby] || '' : '', at: r.at,
});
async function memberNames(db, pj) {
  const rows = (await db.prepare('SELECT path, data FROM docs WHERE col = ? AND data IS NOT NULL').bind('p/' + pj + '/members').all()).results;
  const o = {};
  for (const r of rows) { try { o[r.path.split('/').pop()] = JSON.parse(r.data).name || ''; } catch { /* そのまま */ } }
  return o;
}
// 自分が入っているプロジェクトの共有（Portal の一覧）
async function edSharesAll(db, pid) {
  const rows = (await db.prepare("SELECT path, data FROM docs WHERE path LIKE 'p/%' AND substr(path, -length('/members/' || ?)) = '/members/' || ? AND data IS NOT NULL").bind(pid, pid).all()).results;
  const out = [];
  for (const m of rows) {
    const pj = m.path.split('/')[1];
    const L = (await db.prepare('SELECT e.*, p.name AS pname FROM edshares e JOIN projects p ON p.id = e.pj WHERE e.pj = ? ORDER BY e.at DESC').bind(pj).all()).results;
    if (!L.length) continue;
    const names = await memberNames(db, pj);
    let rl = [];
    try { rl = roles(JSON.parse(m.data)); } catch { /* そのまま */ }
    const pm = await edPermsOf(db, pj, pid);
    for (const r of L) out.push(Object.assign(edJson(r, pid, names), { pjName: r.pname, write: r.owner === pid || edCan(rl, pm[r.prov + '/' + r.fid]) }));
  }
  out.sort((a, b) => (b.saved || b.at) - (a.saved || a.at));
  return out;
}
// サムネイルの鍵のプロジェクト：共有されていれば、そのチームのプロジェクトで自分の役割（なければ null）
const ED_KEY = /^(?:(gd|od):[A-Za-z0-9!._-]{1,200}|tm:[a-z0-9]{1,40}\.[A-Za-z0-9_-]{1,200})$/;
async function edKeyRoles(db, pid, k) {
  // チームの保存先のファイル（tm:<チームのプロジェクト>.<ファイル>）：そのプロジェクトのメンバー
  if (k.startsWith('tm:')) { const m = await getDoc(db, 'p/' + k.slice(3, k.indexOf('.')) + '/members/' + pid); return m ? roles(m) : null; }
  const [prov, fid] = [k.slice(0, 2), k.slice(3)];
  const L = (await db.prepare('SELECT pj FROM edshares WHERE prov = ? AND fid = ?').bind(prov, fid).all()).results;
  let out = null;
  for (const r of L) {
    const m = await getDoc(db, 'p/' + r.pj + '/members/' + pid);
    if (m) out = (out || []).concat(roles(m));
  }
  return out;
}
async function edThumbs(req, db, pid, route) {
  if (!acctPid(pid)) return json({ error: 'ログインしていません' }, 401);
  const b = await req.json().catch(() => ({}));
  if (route === 'edthumb') {
    const k = String(b.k || ''), img = typeof b.img === 'string' ? b.img : '';
    if (!ED_KEY.test(k)) return json({ error: '認証キー（トークン）が正しくありません' }, 400);
    if (!/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(img) || img.length > MAX_THUMB) return json({ error: '形式が正しくありません' }, 400);
    const cur = await db.prepare('SELECT owner FROM edthumbs WHERE k = ?').bind(k).first();
    if (cur && cur.owner !== pid) {
      // ほかの人のファイル：チームで共有されていて、書ける役割のメンバーだけ
      const rl = await edKeyRoles(db, pid, k);
      const tm = k.startsWith('tm:'), lv = rl && (await db.prepare('SELECT lv FROM edperms WHERE prov = ? AND fid = ? AND pid = ?' + (tm ? ' AND pj = ?' : '')).bind(k.slice(0, 2), tm ? k.slice(k.indexOf('.') + 1) : k.slice(3), pid, ...(tm ? [k.slice(3, k.indexOf('.'))] : [])).all()).results.map((x) => x.lv);
      if (!rl || !(edCan(rl, '') && !lv.includes('view') || lv.includes('edit') || rl.includes(ADMIN))) return json({ error: 'この操作の権限がありません' }, 403);
    }
    await db.prepare('INSERT INTO edthumbs (k, owner, img, at) VALUES (?, ?, ?, ?) ON CONFLICT(k) DO UPDATE SET img = excluded.img, at = excluded.at').bind(k, pid, img, Date.now()).run();
    return json({ ok: true });
  }
  const keys = (Array.isArray(b.keys) ? b.keys : []).map(String).filter((k) => ED_KEY.test(k)).slice(0, 100);
  const out = {};
  if (!keys.length) return json({ thumbs: out });
  const rows = (await db.prepare('SELECT k, owner, img FROM edthumbs WHERE k IN (' + keys.map(() => '?').join(',') + ')').bind(...keys).all()).results;
  for (const r of rows) {
    if (r.owner === pid || await edKeyRoles(db, pid, r.k)) out[r.k] = r.img;
  }
  return json({ thumbs: out });
}
async function edShare(req, db, pid, id, me, project) {
  if (!me) return json({ error: 'メンバーではありません' }, 403);
  const write = roles(me).some((x) => x !== VIEWER);
  const u = new URL(req.url);
  const names = await memberNames(db, id);
  if (req.method === 'GET') {
    // ?mails=od|gd：共有する人のクラウドのメールアドレス（ファイルの持ち主になれる、書ける人だけ）
    const mp = u.searchParams.get('mails');
    if (mp) {
      if (!write || !['od', 'gd'].includes(mp)) return json({ error: 'この操作の権限がありません' }, 403);
      const key = mp === 'gd' ? 'gdrive' : 'onedrive';
      const out = [];
      for (const k of Object.keys(names)) {
        if (k === pid) continue;
        const a = acctPid(k) ? await accountOf(db, k) : null;
        const c = cloudOf(a)[key];
        out.push({ pid: k, name: names[k], email: c && c.email ? c.email : '' });
      }
      return json({ members: out });
    }
    const L = (await db.prepare('SELECT * FROM edshares WHERE pj = ? ORDER BY at DESC').bind(id).all()).results;
    const pn = await db.prepare('SELECT name FROM projects WHERE id = ?').bind(id).first();
    return json({ shares: L.map((r) => Object.assign(edJson(r, pid, names), { pjName: pn ? pn.name : '' })) });
  }
  const b = await req.json().catch(() => ({}));
  if (!['od', 'gd'].includes(b.prov) || typeof b.fid !== 'string' || !/^[A-Za-z0-9!_.-]{1,200}$/.test(b.fid)) return json({ error: '形式が正しくありません' }, 400);
  const cur = await db.prepare('SELECT * FROM edshares WHERE pj = ? AND prov = ? AND fid = ?').bind(id, b.prov, b.fid).first();
  const now = Date.now();
  if (b.op === 'add') {
    // 共有する（書けるメンバーが、自分のクラウドのファイルを）
    if (!write || !project) return json({ error: 'この操作の権限がありません' }, 403);
    if (cur && cur.owner !== pid) return json({ error: 'ほかのメンバーのファイルです' }, 403);
    const name = cleanName(b.name, 'project.matsuko').slice(0, 200);
    const drive = typeof b.drive === 'string' && /^[A-Za-z0-9!_.-]{1,200}$/.test(b.drive) ? b.drive : null;
    await db.prepare('INSERT INTO edshares (pj, prov, fid, name, owner, drive, editor, beat, ver, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?) ON CONFLICT(pj, prov, fid) DO UPDATE SET name = excluded.name, drive = COALESCE(excluded.drive, drive)')
      .bind(id, b.prov, b.fid, name, pid, drive, pid, now, now).run();
    return json({ ok: true });
  }
  if (!cur) return json({ error: '共有されていません' }, 404);
  if (b.op === 'move') {
    // チームの保存先に写したあと：コメントとメンバーごとのロールを写し、前の共有をやめる（持ち主か管理者）。
    // 前のコメント・ロールの行と、クラウドのファイルは残す。写し先にもうある行は変えない
    if (cur.owner !== pid && !has(me, ADMIN)) return json({ error: 'この操作の権限がありません' }, 403);
    if (!edRoomKey(id, 'tm', b.to) || !await edShared(db, id, 'tm', b.to)) return json({ error: 'チームの保存先がありません' }, 404);
    await db.batch([
      db.prepare("INSERT OR IGNORE INTO edcomments (pj, prov, fid, id, root, t, body, pid, at, up, done, dby, sq) SELECT pj, 'tm', ?, id, root, t, body, pid, at, up, done, dby, sq FROM edcomments WHERE pj = ? AND prov = ? AND fid = ?").bind(b.to, id, b.prov, b.fid),
      db.prepare("INSERT OR IGNORE INTO edperms (pj, prov, fid, pid, lv, by, at) SELECT pj, 'tm', ?, pid, lv, by, at FROM edperms WHERE pj = ? AND prov = ? AND fid = ?").bind(b.to, id, b.prov, b.fid),
      db.prepare('DELETE FROM edshares WHERE pj = ? AND prov = ? AND fid = ?').bind(id, b.prov, b.fid),
    ]);
    return json({ ok: true });
  }
  if (b.op === 'del') {
    // 共有をやめる（持ち主か管理者。クラウドのファイルは消さない）
    if (cur.owner !== pid && !has(me, ADMIN)) return json({ error: 'この操作の権限がありません' }, 403);
    await db.prepare('DELETE FROM edshares WHERE pj = ? AND prov = ? AND fid = ?').bind(id, b.prov, b.fid).run();
    return json({ ok: true });
  }
  const busy = cur.editor && cur.editor !== pid && now - (cur.beat || 0) < ED_STALE;
  if (b.op === 'take') {
    // 編集を始める・引き継ぐ（force：ほかの人が編集中でも引き継ぐ）
    if (!await edMay(db, id, b.prov, b.fid, pid, me)) return json({ error: '閲覧者は編集できません' }, 403);
    if (busy && !b.force) return json({ busy: true, share: edJson(cur, pid, names) }, 409);
    await db.prepare('UPDATE edshares SET editor = ?, beat = ? WHERE pj = ? AND prov = ? AND fid = ?').bind(pid, now, id, b.prov, b.fid).run();
    return json({ ok: true, share: edJson(Object.assign({}, cur, { editor: pid, beat: now }), pid, names) });
  }
  if ((b.op === 'beat' || b.op === 'saved') && !await edMay(db, id, b.prov, b.fid, pid, me)) return json({ lost: true, viewer: true, share: edJson(cur, pid, names) }, 409);
  if (b.op === 'beat' || b.op === 'saved') {
    // 編集中を知らせる・保存したことを知らせる（編集している人だけ）
    if (cur.editor !== pid) return json({ lost: true, share: edJson(cur, pid, names) }, 409);
    if (b.op === 'saved') await db.prepare('UPDATE edshares SET beat = ?, ver = ver + 1, saved = ?, sby = ? WHERE pj = ? AND prov = ? AND fid = ?').bind(now, now, pid, id, b.prov, b.fid).run();
    else await db.prepare('UPDATE edshares SET beat = ? WHERE pj = ? AND prov = ? AND fid = ?').bind(now, id, b.prov, b.fid).run();
    const r = await db.prepare('SELECT * FROM edshares WHERE pj = ? AND prov = ? AND fid = ?').bind(id, b.prov, b.fid).first();
    return json({ ok: true, share: edJson(r, pid, names) });
  }
  if (b.op === 'release') {
    if (cur.editor === pid) await db.prepare('UPDATE edshares SET editor = NULL, beat = NULL WHERE pj = ? AND prov = ? AND fid = ?').bind(id, b.prov, b.fid).run();
    return json({ ok: true });
  }
  return json({ error: '形式が正しくありません' }, 400);
}

async function inProject(req, db, pid, id, route) {
  const pre = 'p/' + id + '/';
  const known = await db.prepare('SELECT 1 FROM projects WHERE id = ?').bind(id).first();
  const project = await getDoc(db, pre + 'meta/project');
  if (!known && !(id === MAIN)) return json({ error: 'プロジェクトがありません' }, 404);
  const me = await getDoc(db, pre + 'members/' + pid);
  // main で、まだプロジェクトがない（最初の 1 人）か、メンバーなら、全部読み書きできる
  const open = id === MAIN && !project;
  const member = open || !!me;
  const guest = !member && !!project && !!project.view && req.headers.get('x-view') === project.view;

  if (route === 'sync' && req.method === 'GET') {
    const since = Math.max(0, +new URL(req.url).searchParams.get('since') || 0);
    const rows = (await db.prepare("SELECT path, data, ver FROM docs WHERE ver > ? AND path LIKE ? ESCAPE '\\' ORDER BY ver").bind(since, pre.replace(/[\\%_]/g, '\\$&') + '%').all()).results;
    const top = await db.prepare("SELECT v FROM counter WHERE k = 'ver'").first();
    let docs = rows.map((r) => ({ path: r.path.slice(pre.length), data: r.data == null ? null : JSON.parse(r.data) }));
    if (guest) {
      // ゲスト：中身とメンバーの名前は見せる。招待コード・閲覧のキー・履歴は見せない
      docs = docs.filter((d) => !d.path.startsWith('log/'))
        .map((d) => (d.path === 'meta/project' && d.data ? { path: d.path, data: { created: d.data.created } } : d));
    } else if (!member) {
      // メンバーでない人には、参加するのに要るものだけ（招待コードは見せない）
      docs = docs.filter((d) => d.path === 'meta/project' || d.path.startsWith('members/'))
        .map((d) => (d.path === 'meta/project' && d.data ? { path: d.path, data: { created: d.data.created } } : d));
    }
    const now = Date.now();
    const pr = member ? (await db.prepare('SELECT pid, p FROM presence2 WHERE pj = ? AND ts > ?').bind(id, now - PEER_MS).all()).results : [];
    return json({ ver: top.v, member, guest, gone: !known && !open && id !== MAIN, docs, peers: pr.map((r) => ({ isMe: r.pid === pid, presence: JSON.parse(r.p || 'null') })) });
  }

  if (route === 'presence' && req.method === 'POST') {
    if (!member) return json({ ok: true });
    const b = await req.json().catch(() => ({}));
    await db.prepare('INSERT INTO presence2 (pj, pid, p, ts) VALUES (?, ?, ?, ?) ON CONFLICT(pj, pid) DO UPDATE SET p = excluded.p, ts = excluded.ts')
      .bind(id, pid, JSON.stringify(b.p ?? null).slice(0, 4000), Date.now()).run();
    return json({ ok: true });
  }

  if (route === 'ticket' && req.method === 'POST') {
    if (!member && !guest) return json({ error: 'メンバーではありません' }, 403);
    if (!ROOM_NS) return json({ ws: false });
    const write = guest ? [] : open ? SECS : SECS.filter((k) => canWrite(me, pid, 'sections/' + k, 'set', null, null));
    await seedRoom(db, id);
    const t = rnd(32);
    const now = Date.now();
    await db.batch([
      db.prepare('DELETE FROM tickets WHERE exp < ?').bind(now),
      db.prepare('INSERT INTO tickets (t, pj, w, exp) VALUES (?, ?, ?, ?)').bind(await sha(t), id, write.join(','), now + 60000),
    ]);
    return json({ ws: true, t, write });
  }

  if (route === 'thumb' && req.method === 'POST') {
    // プロジェクトの一覧のサムネイル（Scenario Writer が作って送る）。閲覧者だけの人・ゲストは送れない
    if (!member || (!open && !roles(me).some((r) => r !== VIEWER))) return json({ error: 'この操作の権限がありません' }, 403);
    const b = await req.json().catch(() => ({}));
    const img = typeof b.img === 'string' ? b.img : '';
    if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(img) || img.length > MAX_THUMB) return json({ error: '形式が正しくありません' }, 400);
    await db.prepare('INSERT INTO thumbs (id, img, at) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET img = excluded.img, at = excluded.at').bind(id, img, Date.now()).run();
    return json({ ok: true });
  }

  if (route === 'cimg') return cardImgs(req, db, pid, id, open ? { roles: [ADMIN] } : me);
  if (route === 'cdraw') return cardDraws(req, db, pid, id, open ? { roles: [ADMIN] } : me);
  if (route === 'bd') return boards(req, db, pid, id, open ? { roles: [ADMIN], name: '' } : me);
  if (route === 'tstore') return teamStore(req, db, pid, id, open ? { roles: [ADMIN] } : me);
  if (route === 'tmedia' && req.method === 'GET') return me || open ? json({ items: await teamMedia(db, id) }) : json({ error: 'メンバーではありません' }, 403);
  if (route === 'tuse' && req.method === 'POST') return useMedia(req, db, id, open ? { roles: [ADMIN] } : me);
  if (route === 'tplay' && req.method === 'POST') return playTicket(req, db, id, open ? { roles: [ADMIN] } : me);
  if (route === 'gdr') return gdRelay(req, db, pid, id, open ? { roles: [ADMIN] } : me);
  if (route === 'hist' && req.method === 'GET') {
    // 前の版の一覧・中身（管理者と講師・ディレクター）
    if (!open && !(me && (roles(me).includes(ADMIN) || roles(me).includes('講師・ディレクター')))) return json({ error: '履歴は、管理者と講師・ディレクターが見られます' }, 403);
    const q = new URL(req.url).searchParams, sec = q.get('sec') || '', at = +q.get('at') || 0;
    if (!/^[a-z]+$/.test(sec)) return json({ error: '形式が正しくありません' }, 400);
    if (at) {
      const r = await db.prepare('SELECT at, by, n, j FROM hist WHERE pj = ? AND sec = ? AND at = ?').bind(id, sec, at).first();
      return r ? json({ ver: r }) : json({ error: 'ありません' }, 404);
    }
    const rows = (await db.prepare('SELECT at, by, n FROM hist WHERE pj = ? AND sec = ? ORDER BY at DESC LIMIT 100').bind(id, sec).all()).results;
    return json({ list: rows });
  }
  if (route === 'edticket' && req.method === 'POST') return edTicket(req, db, pid, id, member ? me || { roles: [ADMIN] } : null);
  if (route === 'edperm') return edPerm(req, db, pid, id, member ? me || { roles: [ADMIN] } : null);
  if (route === 'edcm') return edComment(req, db, pid, id, member ? me || { roles: [ADMIN] } : null);
  if (route === 'edshare') return edShare(req, db, pid, id, member ? me || { roles: [ADMIN] } : null, project);
  if (route === 'store' && req.method === 'GET') {
    // 保存先のクラウド（メンバー・ゲストが見る。ファイルの ID は、保存する人にだけ返す）
    if (!member && !guest) return json({ error: 'メンバーではありません' }, 403);
    const r = await db.prepare('SELECT * FROM stores WHERE pj = ?').bind(id).first();
    if (!r) return json({ store: null });
    const mine = r.owner === pid;
    // ファイルの ID は、メンバーには返す（Google ドライブで、共有されたファイルを選ぶのに使う。読み書きできるかは Google ドライブが決める）
    return json({ store: { prov: r.prov, name: r.name || '', owner: r.owner, mine, email: mine ? r.email || '' : '', fid: member ? r.fid || '' : '', saved: r.saved || 0, sby: r.sby || r.owner, at: r.at } });
  }
  if (route === 'store' && req.method === 'POST') {
    // 保存先を決める・このサーバーに戻す（管理者だけ）。保存したことを知らせる（保存する人だけ）
    const b = await req.json().catch(() => ({}));
    const cur = await db.prepare('SELECT owner, prov FROM stores WHERE pj = ?').bind(id).first();
    if (b.saved) {
      // 保存したことを知らせる：保存先を決めた人と、Google ドライブなら編集できるメンバー（閲覧者だけの人は除く）
      if (!cur) return json({ error: 'この操作の権限がありません' }, 403);
      const mine = cur.owner === pid;
      if (!mine && !(cur.prov === 'gd' && member && (open || roles(me).some((x) => x !== VIEWER)))) return json({ error: 'この操作の権限がありません' }, 403);
      const fid = mine && typeof b.fid === 'string' && b.fid.length < 300 ? b.fid : null;
      await db.prepare('UPDATE stores SET saved = ?, sby = ?, fid = COALESCE(?, fid) WHERE pj = ?').bind(Date.now(), pid, fid, id).run();
      return json({ ok: true });
    }
    if (!has(me, ADMIN) || !project) return json({ error: 'この操作の権限がありません' }, 403);
    if (!b.prov) { await db.prepare('DELETE FROM stores WHERE pj = ?').bind(id).run(); return json({ ok: true, store: null }); }
    if (!['od', 'gd'].includes(b.prov)) return json({ error: '形式が正しくありません' }, 400);
    const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
    await db.prepare('INSERT INTO stores (pj, prov, fid, name, owner, email, saved, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(pj) DO UPDATE SET prov = excluded.prov, fid = excluded.fid, name = excluded.name, owner = excluded.owner, email = excluded.email, saved = excluded.saved, at = excluded.at')
      .bind(id, b.prov, str(b.fid, 300), str(b.name, 200), pid, str(b.email, 200), Date.now(), Date.now()).run();
    return json({ ok: true });
  }

  if (route === 'share' && req.method === 'POST') {
    // ゲストの閲覧リンクを作る・やめる（管理者だけ）
    if (!has(me, ADMIN) || !project) return json({ error: 'この操作の権限がありません' }, 403);
    const b = await req.json().catch(() => ({}));
    const next = Object.assign({}, project);
    if (b.on) next.view = project.view && !b.renew ? project.view : rnd(24, 'abcdefghijkmnpqrstuvwxyz23456789');
    else delete next.view;
    await put(db, pre + 'meta/project', next);
    return json({ ok: true, view: next.view || null });
  }

  if (route === 'write' && req.method === 'POST') {
    const b = await req.json().catch(() => null);
    if (!b || !['set', 'update', 'delete', 'add'].includes(b.op)) return json({ error: '形式が正しくありません' }, 400);
    let path = b.path;
    if (b.op === 'add') {
      if (typeof path !== 'string' || !/^[A-Za-z0-9_-]+$/.test(path)) return json({ error: '形式が正しくありません' }, 400);
      path = path + '/' + Date.now().toString(36) + crypto.randomUUID().slice(0, 6);
    }
    if (!isRel(path)) return json({ error: '形式が正しくありません' }, 400);
    const size = b.data === undefined ? 0 : JSON.stringify(b.data).length;
    if (size > MAX_DOC) return json({ error: '大きすぎて保存できません' }, 413);
    const old = await getDoc(db, pre + path);

    if (!member) {
      // main を作った最初の 1 人：まだだれもメンバーでなければ、自分を管理者で登録できる
      const first = id === MAIN && b.op === 'set' && path === 'members/' + pid &&
        !(await db.prepare("SELECT 1 FROM docs WHERE col = ? AND data IS NOT NULL LIMIT 1").bind(pre + 'members').first());
      // 招待コードで参加：自分を「閲覧者」で登録するだけ
      const ok = first || (b.op === 'set' && path === 'members/' + pid && b.invite && project && String(b.invite).toUpperCase() === project.code &&
        JSON.stringify(roles(b.data)) === JSON.stringify([VIEWER]));
      if (!ok) return json({ error: b.invite ? '招待コードが違います' : 'メンバーではありません' }, 403);
    } else if (!open && !canWrite(me, pid, path, b.op, b.data, old)) return json({ error: 'この操作の権限がありません' }, 403);
    if (open && path !== 'meta/project' && path !== 'members/' + pid) {
      // 最初の 1 人がプロジェクトを作る前は、ほかのものを書かない
      return json({ error: 'プロジェクトがまだありません' }, 409);
    }

    if (b.op === 'update' && !old) return json({ error: 'missing' }, 404);
    const data = b.op === 'delete' ? null : b.op === 'update' ? Object.assign({}, old, b.data) : b.data;
    if (/^sections\/[a-z]+$/.test(path)) await keepHist(db, id, path.slice(9), old, data);
    let ver;
    if (/^members\/[^/]+$/.test(path)) ver = await putTeam(db, id, path, data);
    else ver = await put(db, pre + path, data);
    // 招待コードは、チームで 1 つ（閲覧のリンクなど、ほかの項目はプロジェクトごと）
    if (path === 'meta/project' && data && data.code && (!old || old.code !== data.code)) {
      for (const x of await teamPjs(db, id)) {
        if (x === id) continue;
        const o = await getDoc(db, 'p/' + x + '/meta/project');
        if (o) await put(db, 'p/' + x + '/meta/project', Object.assign({}, o, { code: data.code }));
      }
    }
    // main の最初の 1 人が meta/project を作ったら、一覧にも載せる
    if (open && path === 'meta/project' && data) await db.prepare('INSERT OR IGNORE INTO projects (id, name, created, by) VALUES (?, ?, ?, ?)').bind(MAIN, 'プロジェクト', data.created || Date.now(), pid).run();
    // 企画書の番組名が変わったら、一覧の名前も合わせる
    if (path === 'sections/plan' && data && data.j) {
      try { const t = JSON.parse(data.j).title; if (t) await db.prepare('UPDATE projects SET name = ? WHERE id = ?').bind(cleanName(t, 'プロジェクト'), id).run(); } catch { /* そのまま */ }
    }
    return json({ ok: true, path, ver, data });
  }

  return json({ error: 'ありません' }, 404);
}

// ---------- チームの保存先（docs/team-drive-plan.md） ----------
// 管理者がつないだ Google ドライブを、メンバーがサーバーの中継で使う。鍵は TOKEN_KEY で暗号にして D1 に置く
const b64 = (u8) => btoa(String.fromCharCode(...u8));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
async function tkey() {
  const k = ENV.TOKEN_KEY || '';
  if (k.length < 16) return null;
  const raw = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(k));
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
async function seal(text) {
  const key = await tkey(), iv = crypto.getRandomValues(new Uint8Array(12));
  const c = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(text)));
  return b64(iv) + '.' + b64(c);
}
async function unseal(s) {
  const key = await tkey(), [a, b] = String(s).split('.');
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(a) }, key, unb64(b)));
}
const googleIdOf = () => ENV.GOOGLE_CLIENT_ID || GOOGLE_CLIENT_ID || '';
async function gTokenReq(p) {
  p.set('client_id', googleIdOf()); p.set('client_secret', ENV.GOOGLE_CLIENT_SECRET || '');
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: p.toString() });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) { const e = new Error(j.error_description || j.error || 'Google のログインに失敗しました'); e.code = j.error || ''; throw e; }
  return j;
}
const AT = new Map(); // pj → { at, exp }（この Worker の中だけで覚える）
async function teamToken(db, pj0) {
  const pj = await teamOf(db, pj0);
  const c = AT.get(pj);
  if (c && c.exp > Date.now() + 60000) return c.at;
  const r = await db.prepare('SELECT rt FROM tstore WHERE pj = ?').bind(pj).first();
  if (!r) return null;
  const j = await gTokenReq(new URLSearchParams({ grant_type: 'refresh_token', refresh_token: await unseal(r.rt) }));
  AT.set(pj, { at: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 });
  return j.access_token;
}
/** 自分が接続したことのある、今も使っている Google ドライブ（メールアドレス） */
async function myStores(db, pid) {
  return (await db.prepare("SELECT email FROM tstore WHERE owner = ? AND email <> '' GROUP BY email ORDER BY MAX(at) DESC").bind(pid).all()).results.map((r) => r.email);
}
/** 残りの容量。{ limit（無制限なら 0）, used }・{ lost: true }（鍵が使えない）・null（一時的に読めない） */
async function driveQuota(db, id) {
  try {
    const at = await teamToken(db, id); if (!at) return null;
    const r = await fetch('https://www.googleapis.com/drive/v3/about?fields=storageQuota(limit,usage)', { headers: { authorization: 'Bearer ' + at } });
    if (r.status === 401) { AT.delete(id); return { lost: true }; }
    if (!r.ok) return null;
    const q = (await r.json()).storageQuota || {};
    return { limit: +q.limit || 0, used: +q.usage || 0 };
  } catch (e) { return e.code === 'invalid_grant' ? { lost: true } : null; }
}
async function teamStore(req, db, pid, id0, me) {
  const id = await teamOf(db, id0);
  if (!me) return json({ error: 'メンバーではありません' }, 403);
  if (req.method === 'GET') {
    const r = await db.prepare('SELECT prov, owner, email, at FROM tstore WHERE pj = ?').bind(id).first();
    const o = {};
    if (new URL(req.url).searchParams.get('quota') === '1') {
      // 残りの容量（接続が切れていれば lost）。まだ接続していなければ、管理者に、前に自分が接続した Google ドライブの一覧
      if (r) [o.quota, o.recent] = await Promise.all([driveQuota(db, id), recentMedia(db, id)]);
      else if (has(me, ADMIN)) o.stores = await myStores(db, pid);
    }
    return json({ ...o, store: r ? { prov: r.prov, email: r.email || '', mine: r.owner === pid, at: r.at } : null, ready: !!(ENV.TOKEN_KEY && ENV.GOOGLE_CLIENT_SECRET && googleIdOf()) });
  }
  if (!has(me, ADMIN)) return json({ error: 'チームの保存先は、管理者が決めます' }, 403);
  const b = await req.json().catch(() => ({}));
  if (b.op === 'off') {
    // つなぐのをやめる（Google ドライブのファイルは消さない）
    await db.prepare('DELETE FROM tstore WHERE pj = ?').bind(id).run();
    AT.delete(id);
    return json({ ok: true });
  }
  if (b.op === 'use') {
    // 前に自分がほかのチームで接続した Google ドライブを、このチームでも使う（自分が接続したものだけ。鍵は暗号のまま写す）
    const r = await db.prepare(`INSERT INTO tstore (pj, prov, owner, email, rt, at) SELECT ?, prov, owner, email, rt, ? FROM tstore WHERE owner = ? AND email = ? ORDER BY at DESC LIMIT 1
      ON CONFLICT(pj) DO NOTHING RETURNING email`).bind(id, Date.now(), pid, String(b.email || '')).first();
    AT.delete(id);
    if (!r) return json({ error: 'この Google ドライブは使えません。もう一度接続してください' }, 409);
    return json({ ok: true, store: { prov: 'gd', email: r.email, mine: true } });
  }
  if (!(await tkey()) || !ENV.GOOGLE_CLIENT_SECRET) return json({ error: 'サーバーの設定（TOKEN_KEY・GOOGLE_CLIENT_SECRET）がありません' }, 501);
  const str = (v) => typeof v === 'string' && v.length > 0 && v.length < 4096;
  if (!str(b.code) || !str(b.verifier)) return json({ error: '形式が正しくありません' }, 400);
  let j;
  try {
    j = await gTokenReq(new URLSearchParams({ grant_type: 'authorization_code', code: b.code, code_verifier: b.verifier, redirect_uri: new URL(req.url).origin + '/auth/' }));
  } catch (e) { return json({ error: e.message }, 400); }
  if (!j.refresh_token) return json({ error: 'リフレッシュトークンを取得できませんでした。もう一度接続してください' }, 400);
  let email = '';
  try { email = String(b64uJson(String(j.id_token || '').split('.')[1] || '').email || ''); } catch { /* なし */ }
  await db.prepare('INSERT INTO tstore (pj, prov, owner, email, rt, at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(pj) DO UPDATE SET prov = excluded.prov, owner = excluded.owner, email = excluded.email, rt = excluded.rt, at = excluded.at')
    .bind(id, 'gd', pid, email, await seal(j.refresh_token), Date.now()).run();
  AT.set(id, { at: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 });
  return json({ ok: true, store: { prov: 'gd', email, mine: true } });
}
// チームの保存先にある Matsuko Editor のプロジェクト（Portal の「チームで共有」に出す）
async function teamFiles(db, pid) {
  const rows = (await db.prepare(`SELECT d.data, p.id AS pj, p.name AS pname, t.pj AS team FROM tstore t
    JOIN projects p ON p.id = t.pj OR p.id IN (SELECT pj FROM teampj WHERE team = t.pj)
    JOIN docs d ON d.path = 'p/' || p.id || '/members/' || ? WHERE d.data IS NOT NULL`).bind(pid).all().catch(() => ({ results: [] }))).results || [];
  const out = [], teams = {};
  for (const r of rows) (teams[r.team] = teams[r.team] || {})[r.pj] = r;
  const q = (v) => "'" + String(v).replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'";
  // フォルダーはプロジェクトごとに 1 つ。Google への問い合わせは、チームごとに 2 回（プロジェクトが増えても増えない）
  for (const team of Object.keys(teams)) {
    try {
      const T = teams[team], at = await teamToken(db, team);
      if (!at) continue;
      const G = (u) => fetch('https://www.googleapis.com/drive/v3' + u, { headers: { authorization: 'Bearer ' + at } }).then((x) => (x.ok ? x.json() : null));
      const find = (qs, f) => G('/files?q=' + encodeURIComponent('(' + qs + ') and trashed=false') + '&fields=' + encodeURIComponent('files(' + f + ')') + '&pageSize=1000&spaces=drive').then((j) => (j && j.files) || []);
      const dirs = {};
      for (const d of await find('(' + Object.keys(T).map((x) => "appProperties has { key='yteam' and value=" + q(x) + ' }').join(' or ') + ") and mimeType='application/vnd.google-apps.folder'", 'id,appProperties')) {
        const x = (d.appProperties || {}).yteam;
        if (T[x] && !Object.values(dirs).includes(x)) dirs[d.id] = x;
      }
      if (!Object.keys(dirs).length) continue;
      const all = await find('(' + Object.keys(dirs).map((x) => q(x) + ' in parents').join(' or ') + ')', 'id,name,size,modifiedTime,parents');
      const locks = {}, dirOf = (x) => (x.parents || []).find((y) => dirs[y]) || '';
      for (const x of all) if (/\.matsuko-lock$/i.test(x.name)) locks[dirOf(x) + '/' + x.name.slice(0, -5)] = x.id;
      const pms = {};
      for (const x of all) {
        const dir = dirOf(x), r = T[dirs[dir]];
        if (!r || !/\.matsuko$/i.test(x.name)) continue;
        let lock = null, rl = [];
        if (locks[dir + '/' + x.name]) {
          const o = await fetch('https://www.googleapis.com/drive/v3/files/' + locks[dir + '/' + x.name] + '?alt=media', { headers: { authorization: 'Bearer ' + at } }).then((y) => (y.ok ? y.json() : null)).catch(() => null);
          // 15 分より古いロックは、もう使われていない（Matsuko Editor の STALE と同じ）
          if (o && Date.now() / 1000 - Math.max(+o.beat || 0, +o.since || 0) < 15 * 60) lock = { user: String(o.user || ''), host: String(o.host || '') };
        }
        try { rl = roles(JSON.parse(r.data)); } catch { /* そのまま */ }
        const pm = pms[r.pj] = pms[r.pj] || await edPermsOf(db, r.pj, pid);
        out.push({ pj: r.pj, pjName: r.pname, fid: x.id, name: x.name, size: +x.size || 0, mt: Date.parse(x.modifiedTime) || 0, lock, write: edCan(rl, pm['tm/' + x.id]) });
      }
    } catch { /* このチームは出さない */ }
  }
  out.sort((a, b) => b.mt - a.mt);
  return out;
}
// ---------- チームの素材（保存先の「Yahibo Media」。TM5） ----------
// 素材の appProperties：ytm（チームの ID）・yby（追加した人）・ynm（追加したときの表示名）・ykd（v・m・s・i）。D1 には置かない
const gGet = (at, u) => fetch('https://www.googleapis.com/drive/v3' + u, { headers: { authorization: 'Bearer ' + at } });
const gQ = (v) => "'" + String(v).replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'";
async function gFiles(at, q, more = '') {
  const r = await gGet(at, '/files?q=' + encodeURIComponent('(' + q + ') and trashed=false') + '&fields=' + encodeURIComponent('files(id,name,size,mimeType,createdTime,appProperties)') + '&spaces=drive' + more);
  if (!r.ok) { const e = new Error('Google ' + r.status); e.status = r.status; throw e; }
  return (await r.json()).files || [];
}
const FOLDER_Q = " and mimeType='application/vnd.google-apps.folder'";
/** チームの「Yahibo Media」フォルダーの ID（なければ ''） */
async function mediaRoot(at, team) {
  const d = await gFiles(at, "appProperties has { key='yteam' and value=" + gQ(team) + " } and 'root' in parents" + FOLDER_Q); if (!d.length) return '';
  const r = await gFiles(at, "name='Yahibo Media' and " + gQ(d[0].id) + ' in parents' + FOLDER_Q); return r.length ? r[0].id : '';
}
const gPatch = (at, u, body, method = 'PATCH') => fetch('https://www.googleapis.com/drive/v3' + u, { method, headers: { authorization: 'Bearer ' + at, 'content-type': 'application/json' }, body: JSON.stringify(body) });
/** プロジェクトのファイルが参照する素材に、使用中の印（yus）を付ける。写しを作らずに保存するため。使えるものの ID を返す */
async function useMedia(req, db, id, me) {
  if (!me || !roles(me).some((x) => x !== VIEWER)) return json({ error: '閲覧者は保存できません' }, 403);
  const b = await req.json().catch(() => ({})), ids = b.ids;
  // 1 件に 2 回まで問い合わせるので、20 件まで（Workers の 1 回の問い合わせは 50 まで）
  if (!Array.isArray(ids) || !ids.length || ids.length > 20 || ids.some((x) => typeof x !== 'string' || !/^[A-Za-z0-9_-]{1,120}$/.test(x))) return json({ error: '形式が正しくありません' }, 400);
  let at, team;
  try { team = await teamOf(db, id); at = await teamToken(db, team); } catch { at = ''; }
  if (!at) return json({ error: 'チームの保存先に接続できません' }, 502);
  const one = async (fid) => {
    const r = await gGet(at, '/files/' + fid + '?fields=trashed,appProperties'); if (!r.ok) return '';
    const f = await r.json(), a = f.appProperties || {}; if (f.trashed || (a.ytm && a.ytm !== team)) return '';
    if (a.yus) return fid;
    return (await gPatch(at, '/files/' + fid + '?fields=id', { appProperties: { yus: '1' } })).ok ? fid : '';
  };
  return json({ ok: (await Promise.all(ids.map((x) => one(x).catch(() => '')))).filter(Boolean) });
}
/** 使用中の素材の削除：一覧に出ない「.projects」に移す（ファイルは残るので、プロジェクトはそのまま開ける）。使用中でなければ null */
async function keepUsed(at, team, fid) {
  const r = await gGet(at, '/files/' + fid + '?fields=parents,appProperties');
  if (r.status === 404) return null;
  if (!r.ok) throw new Error('Google ' + r.status);
  const f = await r.json(); if (!(f.appProperties || {}).yus) return null;
  const root = await mediaRoot(at, team); if (!root) throw new Error('フォルダーがありません');
  const d = await gFiles(at, "name='.projects' and " + gQ(root) + ' in parents' + FOLDER_Q);
  let to = d.length ? d[0].id : '';
  if (!to) { const c = await gPatch(at, '/files?fields=id', { name: '.projects', mimeType: 'application/vnd.google-apps.folder', parents: [root] }, 'POST'); if (!c.ok) throw new Error('Google ' + c.status); to = (await c.json()).id; }
  const P = f.parents || [], old = P.filter((x) => x !== to);
  return gPatch(at, '/files/' + fid + '?fields=id' + (P.includes(to) ? '' : '&addParents=' + to) + (old.length ? '&removeParents=' + old.join(',') : ''), { appProperties: { ytm: null } });
}
const mediaOut = (x) => { const a = x.appProperties || {}; return { id: x.id, name: x.name, size: +x.size || 0, at: Date.parse(x.createdTime) || 0, by: a.ynm || '', kd: a.ykd || '' }; };
/** 最近の素材（5 件）。読めないときは空 */
async function recentMedia(db, pj) {
  try {
    const team = await teamOf(db, pj), at = await teamToken(db, team); if (!at) return [];
    return (await gFiles(at, "appProperties has { key='ytm' and value=" + gQ(team) + ' }', '&orderBy=createdTime%20desc&pageSize=5')).map(mediaOut);
  } catch { return []; }
}
/** 素材の一覧（名前だけを使う画面用。1 回の問い合わせで返す） */
async function teamMedia(db, pj) {
  try {
    const team = await teamOf(db, pj), at = await teamToken(db, team); if (!at) return [];
    const all = '&pageSize=1000', root = await mediaRoot(at, team); if (!root) return [];
    const out = [];
    let dirs = [root];
    for (let depth = 0; depth < 3 && dirs.length; depth++) {
      const next = [];
      for (let i = 0; i < dirs.length && i < 200; i += 50) for (const x of await gFiles(at, dirs.slice(i, i + 50).map((y) => gQ(y) + ' in parents').join(' or '), all)) {
        if (x.name[0] === '.' || /\.ymeta\.json$/i.test(x.name)) continue;
        if (x.mimeType === 'application/vnd.google-apps.folder') next.push(x.id); else out.push(mediaOut(x));
      }
      dirs = next;
    }
    return out.sort((a, b) => b.at - a.at);
  } catch { return []; }
}
/** ダウンロードする前に再生するための URL（6 時間だけ使える。<video> はヘッダーを付けられないため） */
async function playTicket(req, db, id, me) {
  if (!me) return json({ error: 'メンバーではありません' }, 403);
  const b = await req.json().catch(() => ({}));
  if (typeof b.id !== 'string' || !/^[A-Za-z0-9_-]{1,120}$/.test(b.id)) return json({ error: '形式が正しくありません' }, 400);
  if (!(await tkey())) return json({ error: 'サーバーの設定（TOKEN_KEY）がありません' }, 501);
  return json({ u: '/api/tplay?t=' + encodeURIComponent(await seal(JSON.stringify({ k: 'play', pj: await teamOf(db, id), id: b.id, exp: Date.now() + 6 * 3600 * 1000 }))) });
}
async function playMedia(req, db) {
  let t = null;
  try { t = JSON.parse(await unseal(new URL(req.url).searchParams.get('t') || '')); } catch { /* 下で断る */ }
  if (!t || t.k !== 'play' || !(t.exp > Date.now())) return json({ error: '有効期限が切れました' }, 403);
  let at = null;
  try { at = await teamToken(db, t.pj); } catch { /* 下で断る */ }
  if (!at) return json({ error: 'チームの保存先がありません' }, 404);
  const rg = req.headers.get('range'), r = await fetch('https://www.googleapis.com/drive/v3/files/' + t.id + '?alt=media', { headers: rg ? { authorization: 'Bearer ' + at, range: rg } : { authorization: 'Bearer ' + at } });
  if (r.status === 401) AT.delete(t.pj);
  if (!r.ok && r.status !== 416) return json({ error: '再生できませんでした' }, r.status === 404 ? 404 : 502);
  // サイトのページとして開かれないように、動画・音声・画像だけをその形で返す
  const ty = (r.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  const h = new Headers({ 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox", 'accept-ranges': 'bytes', ...CORS, 'content-type': /^(video|audio)\/[a-z0-9.+-]+$|^image\/(png|jpeg|gif|webp|avif|bmp)$/.test(ty) ? ty : 'application/octet-stream' });
  for (const k of ['content-length', 'content-range']) { const v = r.headers.get(k); if (v) h.set(k, v); }
  return new Response(r.body, { status: r.status, headers: h });
}
/** 素材を追加した人（appProperties の yby）。変わらないので、この Worker の中で覚える */
const BY = new Map();
async function mediaBy(at, fid) {
  if (BY.has(fid)) return BY.get(fid);
  const r = await gGet(at, '/files/' + fid + '?fields=appProperties');
  if (r.status === 404) return '';
  if (!r.ok) throw new Error('Google ' + r.status);
  const a = (await r.json()).appProperties || {}, by = a.ytm ? a.yby || '' : '';
  // 印のないファイルは、あとで素材になることがあるので覚えない
  if (by) { if (BY.size > 2000) BY.clear(); BY.set(fid, by); }
  return by;
}
// Google ドライブの API の中継。u は /drive/v3/files… か /upload/drive/v3/files…（アップロードの続きの URL も、この形で送る）
const GDR_OK = /^\/(upload\/)?drive\/v3\/files(\/[A-Za-z0-9_-]+)?(\?[^#]*)?$/;
async function gdRelay(req, db, pid, id, me) {
  if (!me) return json({ error: 'メンバーではありません' }, 403);
  const u = new URL(req.url).searchParams.get('u') || '';
  if (!GDR_OK.test(u)) return json({ error: '形式が正しくありません' }, 400);
  const m = req.method;
  // 書き込みは、ファイルごとの権限も確かめる。閲覧者でも、編集を許可されたファイルがあれば、そのファイルと、ロック・変更履歴だけを書ける
  const wid = m === 'GET' ? '' : (/\/files\/([A-Za-z0-9_-]+)/.exec(u) || [])[1] || '';
  let only = false;
  if (m !== 'GET' && !has(me, ADMIN)) {
    const pm = {};
    // チームのほかのプロジェクトを通しても、ファイルごとの権限が変わらないようにする
    for (const x of await teamPjs(db, id)) { const o = await edPermsOf(db, x, pid); for (const k of Object.keys(o)) if (pm[k] !== 'view') pm[k] = o[k]; }
    const lv = wid ? pm['tm/' + wid] : '';
    const deny = json({ error: '閲覧者は保存できません' }, 403);
    if (lv === 'view') return deny;
    if (lv !== 'edit' && !roles(me).some((x) => x !== VIEWER)) {
      if (!Object.keys(pm).some((k) => k.startsWith('tm/') && pm[k] === 'edit')) return deny;
      only = !!wid;
    }
  }
  let at;
  try { at = await teamToken(db, id); } catch (e) { return json({ error: 'チームの保存先に接続できません：' + e.message, relogin: true }, 502); }
  if (!at) return json({ error: 'チームの保存先がありません' }, 404);
  if (only) {
    const f = await fetch('https://www.googleapis.com/drive/v3/files/' + wid + '?fields=name,appProperties', { headers: { authorization: 'Bearer ' + at } }).then((x) => (x.ok ? x.json() : null)).catch(() => null);
    if (!f || !(/\.matsuko-lock$/i.test(f.name || '') || (f.appProperties || {}).mhfid)) return json({ error: '閲覧者は保存できません' }, 403);
  }
  // チームの素材を変える・ごみ箱に入れるのは、追加した人と管理者だけ
  if (wid && !has(me, ADMIN)) {
    let by;
    try { by = await mediaBy(at, wid); } catch { return json({ error: 'チームの保存先に接続できません' }, 502); }
    if (by && by !== pid) return json({ error: 'この素材を変更・削除できるのは、追加したメンバーと管理者だけです' }, 403);
  }
  let body = m === 'GET' || m === 'HEAD' ? undefined : req.body;
  // ごみ箱に入れるとき、プロジェクトで使用中の素材なら、ファイルを残して一覧から消す
  if (m === 'PATCH' && wid && u.startsWith('/drive/')) {
    body = await req.text();
    let tr = false; try { tr = JSON.parse(body).trashed === true; } catch { /* JSON でないものは、そのまま送る */ }
    if (tr) {
      let k; try { k = await keepUsed(at, await teamOf(db, id), wid); } catch { return json({ error: 'チームの保存先に接続できません' }, 502); }
      if (k) return k.ok ? json({ id: wid, kept: true }) : json({ error: '素材を削除できませんでした' }, 502);
    }
  }
  const h = new Headers({ authorization: 'Bearer ' + at });
  for (const k of ['content-type', 'content-range', 'range', 'x-upload-content-type', 'x-upload-content-length']) { const v = req.headers.get(k); if (v) h.set(k, v); }
  const r = await fetch('https://www.googleapis.com' + u, { method: m, headers: h, body, redirect: 'manual' });
  if (r.status === 401) AT.delete(await teamOf(db, id));
  const oh = new Headers({ 'cache-control': 'no-store', ...CORS });
  for (const k of ['content-type', 'content-length', 'content-range', 'range']) { const v = r.headers.get(k); if (v) oh.set(k, v); }
  // アップロードの続きの URL は、中継の形（/upload/drive/v3/files?…upload_id=…）にして返す
  const loc = r.headers.get('location');
  if (loc && loc.startsWith('https://www.googleapis.com/')) oh.set('x-gdr-location', loc.slice('https://www.googleapis.com'.length));
  return new Response(r.body, { status: r.status, headers: oh });
}

// ---------- 部分の履歴 ----------
const HIST_GAP = 30 * 60 * 1000, HIST_KEEP = 100;
const histN = (j) => { try { const v = JSON.parse(j); return Array.isArray(v) ? v.length : v && typeof v === 'object' ? Object.keys(v).length : 0; } catch { return 0; } };
async function keepHist(db, pj, sec, old, data) {
  const oj = old && typeof old.j === 'string' ? old.j : null;
  if (!oj || oj === '[]' || oj === '{}') return;
  const nj = data && typeof data.j === 'string' ? data.j : '';
  if (nj === oj) return;
  const on = histN(oj), nn = histN(nj);
  // 大きく減る（項目が減る・文が 3 割以上へる）ときは、毎回残す
  const drop = nn < on || nj.length < oj.length * 0.7;
  const last = await db.prepare('SELECT MAX(at) AS at FROM hist WHERE pj = ? AND sec = ?').bind(pj, sec).first();
  const now = Date.now();
  if (!drop && last && last.at && now - last.at < HIST_GAP) return;
  await db.prepare('INSERT OR IGNORE INTO hist (pj, sec, at, by, n, j) VALUES (?, ?, ?, ?, ?, ?)').bind(pj, sec, now, old.by || null, on, oj).run();
  // 古い版は、部分ごとに新しい 100 版だけを残す
  await db.prepare('DELETE FROM hist WHERE pj = ? AND sec = ? AND at < (SELECT at FROM hist WHERE pj = ? AND sec = ? ORDER BY at DESC LIMIT 1 OFFSET ?)').bind(pj, sec, pj, sec, HIST_KEEP - 1).run();
}

// ---------- 共同作成（Durable Object） ----------

const SECS = ['plan', 'scenes', 'rows', 'cards', 'memos', 'cast'];
let ROOM_NS = null;
const room = (id) => ROOM_NS.get(ROOM_NS.idFromName(id));

// Durable Object が空なら、D1 の sections を最初の中身にする
async function seedRoom(db, id) {
  const st = room(id);
  const e = await (await st.fetch('https://room/empty')).json();
  if (!e.empty) return;
  const o = {};
  for (const k of SECS) {
    const d = await getDoc(db, 'p/' + id + '/sections/' + k);
    if (!d || typeof d.j !== 'string') continue;
    try { o[k] = JSON.parse(d.j); } catch { /* そのまま */ }
  }
  if (Object.keys(o).length) await st.fetch('https://room/seed', { method: 'POST', body: JSON.stringify(o) });
}

async function toRoom(req, db, id) {
  if (!ROOM_NS) return json({ error: '共同編集サーバーに接続できません' }, 503);
  if (req.headers.get('upgrade') !== 'websocket') return json({ error: 'WebSocket 接続のみ対応しています' }, 426);
  const t = new URL(req.url).searchParams.get('t') || '';
  const h = await sha(t);
  const r = await db.prepare('DELETE FROM tickets WHERE t = ? AND pj = ? AND exp > ? RETURNING w').bind(h, id, Date.now()).first();
  if (!r) return json({ error: '認証チケットが正しくありません' }, 403);
  const hd = new Headers();
  hd.set('upgrade', 'websocket');
  hd.set('x-write', r.w);
  return room(id).fetch(new Request('https://room/ws', { headers: hd }));
}

// ---------- Matsuko Editor の同時編集（collab/worker/src/edit.js） ----------
// POST /api/p/{id}/edticket { prov, fid } → { ws, t, write, cm, names }（1 分だけのチケット。コメントも一緒に返して、読みに行く回数を減らす）
// GET  /api/p/{id}/edws?prov=…&fid=…&t=…（WebSocket）
// 部屋は、チームに共有したファイル（od・gd）か、チームの保存先のファイル（tm）ごとに 1 つ。中身は保存しない（全員が抜けたら消える）
const edRoomKey = (id, prov, fid) => (['od', 'gd', 'tm'].includes(prov) && typeof fid === 'string' && /^[A-Za-z0-9!_.-]{1,200}$/.test(fid) ? 'edit/' + id + '/' + prov + '/' + fid : '');
async function edTicket(req, db, pid, id, me) {
  if (!me) return json({ error: 'メンバーではありません' }, 403);
  const b = await req.json().catch(() => ({}));
  const key = edRoomKey(id, b.prov, b.fid);
  if (!key) return json({ error: '形式が正しくありません' }, 400);
  if (!await edShared(db, id, b.prov, b.fid)) return json({ error: '共有されていません' }, 404);
  const cm = await edComments(db, id, b.prov, b.fid);
  const write = await edMay(db, id, b.prov, b.fid, pid, me);
  if (!ROOM_NS) return json({ ws: false, write, adm: has(me, ADMIN), ...cm });
  const t = rnd(32), now = Date.now();
  await db.batch([
    db.prepare('DELETE FROM tickets WHERE exp < ?').bind(now),
    db.prepare('INSERT INTO tickets (t, pj, w, exp) VALUES (?, ?, ?, ?)').bind(await sha(t), key, (write ? 'edit' : '') + '|' + pid, now + 60000),
  ]);
  return json({ ws: true, t, write, adm: has(me, ADMIN), ...cm });
}
const edShared = (db, id, prov, fid) => (prov === 'tm' ? db.prepare('SELECT 1 FROM tstore WHERE pj = COALESCE((SELECT team FROM teampj WHERE pj = ?), ?)').bind(id, id)
  : db.prepare('SELECT 1 FROM edshares WHERE pj = ? AND prov = ? AND fid = ?').bind(id, prov, fid)).first();

// ---------- Matsuko Editor のファイルごとの権限 ----------
// GET  /api/p/{id}/edperm?prov=&fid= → { members: [{ pid, name, roles, lv, write, fixed }], admin }
// POST /api/p/{id}/edperm { prov, fid, pid, lv }（管理者だけ。lv：edit・view・''＝チームの役割に従う）
// 管理者と、共有したファイルの持ち主は、いつでも編集できる
const edCan = (rl, lv) => rl.includes(ADMIN) || (lv ? lv === 'edit' : rl.some((x) => x !== VIEWER));
async function edPermsOf(db, id, pid) {
  const o = {};
  for (const r of (await db.prepare('SELECT prov, fid, lv FROM edperms WHERE pj = ? AND pid = ?').bind(id, pid).all()).results) o[r.prov + '/' + r.fid] = r.lv;
  return o;
}
const edOwner = async (db, id, prov, fid) => (prov === 'tm' ? '' : ((await db.prepare('SELECT owner FROM edshares WHERE pj = ? AND prov = ? AND fid = ?').bind(id, prov, fid).first()) || {}).owner || '');
async function edMay(db, id, prov, fid, pid, me) {
  if (has(me, ADMIN)) return true;
  const r = await db.prepare('SELECT lv FROM edperms WHERE pj = ? AND prov = ? AND fid = ? AND pid = ?').bind(id, prov, fid, pid).first();
  return edCan(roles(me), r ? r.lv : '') || await edOwner(db, id, prov, fid) === pid;
}
async function edPerm(req, db, pid, id, me) {
  if (!me) return json({ error: 'メンバーではありません' }, 403);
  const get = req.method === 'GET', q = new URL(req.url).searchParams;
  const b = get ? { prov: q.get('prov'), fid: q.get('fid') } : await req.json().catch(() => ({}));
  const key = edRoomKey(id, b.prov, b.fid);
  if (!key) return json({ error: '形式が正しくありません' }, 400);
  if (!await edShared(db, id, b.prov, b.fid)) return json({ error: '共有されていません' }, 404);
  const owner = await edOwner(db, id, b.prov, b.fid);
  if (!get) {
    if (!has(me, ADMIN)) return json({ error: 'ロールは、管理者が変更できます' }, 403);
    if (!['edit', 'view', ''].includes(b.lv) || typeof b.pid !== 'string') return json({ error: '形式が正しくありません' }, 400);
    const m = await getDoc(db, 'p/' + id + '/members/' + b.pid);
    if (!m) return json({ error: 'メンバーではありません' }, 404);
    if (has(m, ADMIN) || b.pid === owner) return json({ error: '管理者と持ち主のロールは変更できません' }, 400);
    const W = ' WHERE pj = ? AND prov = ? AND fid = ? AND pid = ?';
    const old = await db.prepare('SELECT lv FROM edperms' + W).bind(id, b.prov, b.fid, b.pid).first();
    if ((old ? old.lv : '') !== b.lv) {
      if (b.lv) await db.prepare('INSERT INTO edperms (pj, prov, fid, pid, lv, by, at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(pj, prov, fid, pid) DO UPDATE SET lv = excluded.lv, by = excluded.by, at = excluded.at').bind(id, b.prov, b.fid, b.pid, b.lv, pid, Date.now()).run();
      else await db.prepare('DELETE FROM edperms' + W).bind(id, b.prov, b.fid, b.pid).run();
      // 編集できるかが変わったら、その人の同時編集をつなぎ直させる（新しい権限になる）
      if (ROOM_NS && edCan(roles(m), old ? old.lv : '') !== edCan(roles(m), b.lv)) await room(key).fetch('https://room/edkick', { method: 'POST', body: JSON.stringify({ pid: b.pid }) }).catch(() => {});
    }
  }
  const pm = {};
  for (const r of (await db.prepare('SELECT pid, lv FROM edperms WHERE pj = ? AND prov = ? AND fid = ?').bind(id, b.prov, b.fid).all()).results) pm[r.pid] = r.lv;
  const rows = (await db.prepare('SELECT path, data FROM docs WHERE col = ? AND data IS NOT NULL').bind('p/' + id + '/members').all()).results;
  const members = [];
  for (const r of rows) {
    let m;
    try { m = JSON.parse(r.data); } catch { continue; }
    const k = r.path.split('/').pop(), rl = roles(m);
    members.push({ pid: k, name: m.name || '', roles: rl, lv: pm[k] || '', base: edCan(rl, ''), write: k === owner || edCan(rl, pm[k]), fixed: rl.includes(ADMIN) ? 'admin' : k === owner ? 'owner' : '' });
  }
  return json({ members, admin: has(me, ADMIN) });
}

// ---------- Matsuko Editor のコメント ----------
// GET /api/p/{id}/edcm?prov=&fid= → { cm, names }
// POST /api/p/{id}/edcm { op, prov, fid, ... } → { c }（書いたあとの 1 件）
//   add { t, body, root? }・edit { id, body }（書いた人だけ）・done { id, on }（メンバー）・del { id }（書いた人か管理者。返信も消える）
// 閲覧者も書ける。書いたことは、画面が同時編集の部屋を通してほかの人に伝える（サーバーへ定期的に聞きに来ない）
const CM_MAX = 500; // ファイルごとの件数
const CM_LEN = 1000; // 1 件の文字数
const cmJson = (r, names) => ({ id: r.id, root: r.root || '', t: r.t || 0, sq: r.sq || undefined, body: r.body, pid: r.pid, name: names[r.pid] || '', at: r.at, up: r.up, done: r.done || 0, dname: r.dby ? names[r.dby] || '' : '' });
async function edComments(db, id, prov, fid) {
  const names = await memberNames(db, id);
  const rows = (await db.prepare('SELECT * FROM edcomments WHERE pj = ? AND prov = ? AND fid = ?').bind(id, prov, fid).all()).results;
  return { cm: rows.map((r) => cmJson(r, names)), names: Object.values(names).filter(Boolean) };
}
async function edComment(req, db, pid, id, me) {
  if (!me) return json({ error: 'メンバーではありません' }, 403);
  const q = new URL(req.url).searchParams, get = req.method === 'GET';
  const b = get ? { prov: q.get('prov'), fid: q.get('fid') } : await req.json().catch(() => ({}));
  if (!edRoomKey(id, b.prov, b.fid)) return json({ error: '形式が正しくありません' }, 400);
  if (!await edShared(db, id, b.prov, b.fid)) return json({ error: '共有されていません' }, 404);
  if (get) return json(await edComments(db, id, b.prov, b.fid));
  const now = Date.now(), W = ' WHERE pj = ? AND prov = ? AND fid = ? AND id = ?';
  const one = (x) => db.prepare('SELECT * FROM edcomments' + W).bind(id, b.prov, b.fid, String(x || '')).first();
  const out = async (x) => json({ c: cmJson(await one(x), await memberNames(db, id)) });
  const body = typeof b.body === 'string' ? b.body.trim() : '';
  if ((b.op === 'add' || b.op === 'edit') && (!body || body.length > CM_LEN)) return json({ error: body ? 'コメントは ' + CM_LEN + ' 文字までです' : 'コメントを入力してください' }, 400);
  if (b.op === 'add') {
    const root = b.root ? await one(b.root) : null;
    if (b.root && (!root || root.root)) return json({ error: '返信するコメントがありません' }, 404);
    const n = await db.prepare('SELECT COUNT(*) AS n FROM edcomments WHERE pj = ? AND prov = ? AND fid = ?').bind(id, b.prov, b.fid).first();
    if (n.n >= CM_MAX) return json({ error: 'コメントは 1 つのプロジェクトに ' + CM_MAX + ' 件までです。不要なコメントを削除してください' }, 409);
    const cid = 'c' + now.toString(36) + rnd(5, 'abcdefghijkmnpqrstuvwxyz23456789');
    const t = root ? root.t : Math.min(360000, Math.max(0, +b.t || 0));
    const sq = root ? root.sq || null : typeof b.sq === 'string' && /^[A-Za-z0-9]{1,40}$/.test(b.sq) ? b.sq : null;
    await db.prepare('INSERT INTO edcomments (pj, prov, fid, id, root, t, body, pid, at, up, sq) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').bind(id, b.prov, b.fid, cid, root ? root.id : null, t, body, pid, now, now, sq).run();
    return out(cid);
  }
  const cur = await one(b.id);
  if (!cur) return json({ error: 'コメントがありません' }, 404);
  if (b.op === 'edit') {
    if (cur.pid !== pid) return json({ error: 'ほかのメンバーのコメントは編集できません' }, 403);
    if (cur.body !== body) await db.prepare('UPDATE edcomments SET body = ?, up = ?' + W).bind(body, now, id, b.prov, b.fid, cur.id).run();
    return out(cur.id);
  }
  if (b.op === 'done') {
    if (cur.root) return json({ error: '形式が正しくありません' }, 400);
    if (!!cur.done !== !!b.on) await db.prepare('UPDATE edcomments SET done = ?, dby = ?, up = ?' + W).bind(b.on ? now : null, b.on ? pid : null, now, id, b.prov, b.fid, cur.id).run();
    return out(cur.id);
  }
  if (b.op === 'del') {
    if (cur.pid !== pid && !has(me, ADMIN)) return json({ error: 'この操作の権限がありません' }, 403);
    await db.prepare('DELETE FROM edcomments WHERE pj = ? AND prov = ? AND fid = ? AND (id = ? OR root = ?)').bind(id, b.prov, b.fid, cur.id, cur.id).run();
    return json({ c: { id: cur.id, del: 1 } });
  }
  return json({ error: '形式が正しくありません' }, 400);
}
async function toEditRoom(req, db, id) {
  if (!ROOM_NS) return json({ error: '共同編集サーバーに接続できません' }, 503);
  if (req.headers.get('upgrade') !== 'websocket') return json({ error: 'WebSocket 接続のみ対応しています' }, 426);
  const q = new URL(req.url).searchParams, key = edRoomKey(id, q.get('prov'), q.get('fid'));
  const r = key && await db.prepare('DELETE FROM tickets WHERE t = ? AND pj = ? AND exp > ? RETURNING w').bind(await sha(q.get('t') || ''), key, Date.now()).first();
  if (!r) return json({ error: '認証チケットが正しくありません' }, 403);
  return room(key).fetch(new Request('https://room/edit', { headers: { upgrade: 'websocket', 'x-write': r.w.split('|')[0], 'x-pid': r.w.split('|')[1] || '' } }));
}

// ---------- Microsoft・Google でのログインと Yahibo アカウント ----------

const b64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const b64uJson = (s) => JSON.parse(new TextDecoder().decode(b64u(s)));
// ログインした人の ID（sessions で確かめる。端末の合い言葉では名乗れない）
// ---------- Media Browser：自分の素材サイト ----------
// GET /api/media/sites → { sites: [{ id, data, at }] }
// POST /api/media/sites { id, data } → 足す・書き換える
// POST /api/media/sites/delete { id } → 削除（画面で確かめてからの操作だけ）
const MEDIA_MAX = 500, MEDIA_DOC = 6000;
async function mediaSites(req, db, pid, act) {
  if (!acctPid(pid)) return json({ error: 'ログインしてください' }, 401);
  if (req.method === 'GET' && !act) {
    const rows = (await db.prepare('SELECT id, data, at FROM media_sites WHERE pid = ? ORDER BY at').bind(pid).all()).results;
    return json({ sites: rows.map((r) => ({ id: r.id, at: r.at, data: JSON.parse(r.data) })) });
  }
  if (req.method !== 'POST') return json({ error: 'ありません' }, 404);
  const b = await req.json().catch(() => null);
  if (!b || !isId(b.id)) return json({ error: '形式が正しくありません' }, 400);
  if (act === 'delete') {
    await db.prepare('DELETE FROM media_sites WHERE pid = ? AND id = ?').bind(pid, b.id).run();
    return json({ ok: true });
  }
  if (act) return json({ error: 'ありません' }, 404);
  const data = JSON.stringify(b.data);
  if (!b.data || typeof b.data !== 'object' || data.length > MEDIA_DOC) return json({ error: '形式が正しくありません' }, 400);
  const old = await db.prepare('SELECT 1 FROM media_sites WHERE pid = ? AND id = ?').bind(pid, b.id).first();
  if (!old) {
    const n = await db.prepare('SELECT COUNT(*) AS n FROM media_sites WHERE pid = ?').bind(pid).first();
    if (n.n >= MEDIA_MAX) return json({ error: '素材サイトが多すぎます' }, 409);
  }
  const at = Date.now();
  await db.prepare('INSERT INTO media_sites (pid, id, data, at) VALUES (?, ?, ?, ?) ON CONFLICT(pid, id) DO UPDATE SET data = excluded.data, at = excluded.at').bind(pid, b.id, data, at).run();
  return json({ ok: true, at });
}

// ---- 規約の写し ----
const TERMS_MAX_BYTES = 2 * 1024 * 1024, TERMS_MAX_TEXT = 200000, TERMS_PER_SITE = 100;
/** 写しの持ち主：自分（me）か、メンバーであるプロジェクト。書けるのは、自分と、プロジェクトの管理者・企画担当 */
async function termsScope(db, pid, sc, write) {
  if (sc === 'me') return { scope: 'u/' + pid };
  if (!isId(sc)) return { err: json({ error: '形式が正しくありません' }, 400) };
  const me = await getDoc(db, 'p/' + sc + '/members/' + pid);
  if (!me) return { err: json({ error: 'このプロジェクトのメンバーではありません' }, 403) };
  if (write && !has(me, ADMIN) && !has(me, '企画担当')) return { err: json({ error: 'この操作の権限がありません' }, 403) };
  return { scope: 'p/' + sc };
}
/** 取りに行ってよいアドレスか（https・ふつうのホスト名だけ。IP アドレス・手元の名前は断る） */
function publicHttps(u) {
  let x;
  try { x = new URL(u); } catch { return null; }
  if (x.protocol !== 'https:' || x.username || x.password || (x.port && x.port !== '443')) return null;
  const h = x.hostname.toLowerCase();
  if (!h.includes('.') || /^[\d.]+$/.test(h) || h.includes(':') || h.startsWith('[') || /(^|\.)(localhost|local|internal|lan|home|arpa|test|invalid|example)$/.test(h)) return null;
  x.hash = '';
  return x.href;
}
/** HTML から読める文を取り出す（行ごと。空の行と同じ行の続きはまとめる） */
function termsText(html) {
  const ent = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', copy: '©', reg: '®', yen: '¥', hellip: '…', mdash: '—', ndash: '–', laquo: '«', raquo: '»', middot: '·' };
  let t = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|template|iframe|head|nav|footer|form|button|select)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?(p|div|section|article|main|header|h[1-6]|li|ul|ol|dl|dt|dd|tr|table|blockquote|pre|hr|aside|figure|figcaption)\b[^>]*>/gi, '\n')
    .replace(/<(td|th)\b[^>]*>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
      if (e[0] === '#') { const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ''; }
      return ent[e.toLowerCase()] ?? m;
    });
  const out = [];
  for (let l of t.split(/\r?\n/)) {
    l = l.replace(/[\s\u3000]+/g, ' ').trim();
    if (l && l !== out[out.length - 1]) out.push(l);
  }
  return out.join('\n').slice(0, TERMS_MAX_TEXT);
}
/** 規約のページを取ってくる（転送は 3 回まで、2 MB まで、15 秒まで） */
async function fetchTerms(u) {
  let cur = publicHttps(u);
  if (!cur) throw new Error('https:// で始まる公開 URL を入力してください');
  for (let hop = 0; hop < 4; hop++) {
    const r = await fetch(cur, { redirect: 'manual', headers: { 'user-agent': 'YahiboStudio-MediaBrowser/1 (+' + SITE + '/media/)', accept: 'text/html,text/plain;q=0.9' }, signal: AbortSignal.timeout(15000) });
    if (r.status >= 300 && r.status < 400 && r.headers.get('location')) {
      cur = publicHttps(new URL(r.headers.get('location'), cur).href);
      if (!cur) throw new Error('転送先の URL を取得できません');
      continue;
    }
    if (!r.ok) throw new Error('ページを取得できませんでした（' + r.status + '）');
    const ct = (r.headers.get('content-type') || '').toLowerCase();
    if (ct && !/text\/(html|plain)|application\/xhtml/.test(ct)) throw new Error('テキストのページではありません');
    const reader = r.body.getReader(), parts = [];
    let n = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      n += value.length;
      if (n > TERMS_MAX_BYTES) { reader.cancel(); throw new Error('ページが大きすぎます'); }
      parts.push(value);
    }
    const buf = new Uint8Array(n);
    let o = 0;
    for (const p of parts) { buf.set(p, o); o += p.length; }
    const head = new TextDecoder('latin1').decode(buf.slice(0, 4096));
    const cs = (/charset=["']?([\w-]+)/i.exec(ct) || /<meta[^>]+charset=["']?([\w-]+)/i.exec(head) || [])[1] || 'utf-8';
    let html;
    try { html = new TextDecoder(cs.toLowerCase()).decode(buf); } catch { html = new TextDecoder('utf-8').decode(buf); }
    const title = ((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html) || [])[1] || '').replace(/\s+/g, ' ').trim().slice(0, 200);
    const text = ct.includes('text/plain') ? termsText(html.replace(/</g, '&lt;')) : termsText(html);
    if (!text) throw new Error('ページからテキストを抽出できませんでした');
    return { url: cur, title, text };
  }
  throw new Error('転送が多すぎます');
}
/** 残す行の範囲の形を確かめる。n：行の数。全部の行・空なら ''、形が違えば null */
function termsSel(v, n) {
  if (v == null) return '';
  if (!Array.isArray(v) || v.length > 2000) return null;
  let last = -1, c = 0;
  for (const r of v) {
    if (!Array.isArray(r) || r.length !== 2 || !r.every(Number.isInteger) || r[0] <= last || r[1] < r[0] || r[1] >= n) return null;
    last = r[1]; c += r[1] - r[0] + 1;
  }
  return !c || c === n ? '' : JSON.stringify(v);
}
/** 画像の編集の形：{ c: 切り抜き [x, y, 幅, 高さ], b: 黒塗り [[…], …], r: 枠線 [[…], …] }（0〜1 の割合） */
function shotEd(v) {
  if (v == null) return '';
  const box = (q) => Array.isArray(q) && q.length === 4 && q.every((n) => typeof n === 'number' && n >= 0 && n <= 1) && q[2] > 0 && q[3] > 0;
  if (typeof v !== 'object' || (v.c != null && !box(v.c))) return null;
  const o = {};
  if (v.c) o.c = v.c;
  for (const k of ['b', 'r']) { if (v[k] == null) continue; if (!Array.isArray(v[k]) || v[k].length > 60 || !v[k].every(box)) return null; if (v[k].length) o[k] = v[k]; }
  return Object.keys(o).length ? JSON.stringify(o) : '';
}
const SHOTS_PER = 40;
// POST /api/media/terms/shot {scope, site, id, op}：add {shot}・ed {sid, ed}・order {ids}・del {sid}（一覧から消すだけ。本体は画面がごみ箱へ入れる）
async function termsShot(db, pid, b) {
  if (!b || !isId(b.site) || !isId(b.id)) return json({ error: '形式が正しくありません' }, 400);
  const sc = await termsScope(db, pid, b.scope || '', true);
  if (sc.err) return sc.err;
  const K = [sc.scope, b.site, b.id], W = 'scope = ? AND site = ? AND copy = ?';
  if (b.op === 'add') {
    const x = b.shot || {}, str = (v, n) => typeof v === 'string' && v.length > 0 && v.length <= n;
    if (!isId(x.id) || !(sc.scope.startsWith('p/') ? x.pv === 'tm' : ['od', 'gd'].includes(x.pv)) || !str(x.fid, 200) || !/^[A-Za-z0-9!_.-]+$/.test(x.fid) || !str(x.name, 200) || !/^(image\/(png|jpeg|webp|gif)|application\/pdf)$/.test(x.type || '')) return json({ error: '形式が正しくありません' }, 400);
    const e = shotEd(x.ed);
    if (e == null) return json({ error: '形式が正しくありません' }, 400);
    if (!(await db.prepare('SELECT 1 FROM media_terms WHERE scope = ? AND site = ? AND id = ?').bind(...K).first())) return json({ error: '規約の写しがありません' }, 404);
    const n = await db.prepare('SELECT COUNT(*) AS n, COALESCE(MAX(ord), 0) AS m FROM media_shots WHERE ' + W).bind(...K).first();
    if (n.n >= SHOTS_PER) return json({ error: '画像が多すぎます（1 つの写しに ' + SHOTS_PER + ' 件まで）' }, 409);
    await db.prepare('INSERT INTO media_shots (scope, site, copy, id, pv, fid, name, type, ed, ord, by, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING').bind(...K, x.id, x.pv, x.fid, x.name, x.type, e || null, n.m + 1, pid, Date.now()).run();
    return json({ ok: true });
  }
  if (b.op === 'order') {
    if (!Array.isArray(b.ids) || !b.ids.length || b.ids.length > SHOTS_PER || !b.ids.every(isId)) return json({ error: '形式が正しくありません' }, 400);
    await db.batch(b.ids.map((x, i) => db.prepare('UPDATE media_shots SET ord = ? WHERE ' + W + ' AND id = ?').bind(i + 1, ...K, x)));
    return json({ ok: true });
  }
  if (!isId(b.sid)) return json({ error: '形式が正しくありません' }, 400);
  if (b.op === 'ed') {
    const e = shotEd(b.ed);
    if (e == null) return json({ error: '形式が正しくありません' }, 400);
    await db.prepare('UPDATE media_shots SET ed = ? WHERE ' + W + ' AND id = ?').bind(e || null, ...K, b.sid).run();
    return json({ ok: true });
  }
  if (b.op === 'del') { await db.prepare('DELETE FROM media_shots WHERE ' + W + ' AND id = ?').bind(...K, b.sid).run(); return json({ ok: true }); }
  return json({ error: 'ありません' }, 404);
}
const TPAGES = 60;
/** メモの中身を確かめて、保存する文字列にする。形が違えば null */
function termsNoteVal(k, v) {
  const s = (x, n) => (x == null ? '' : typeof x === 'string' && x.length <= n ? x : null);
  if (k === 'memo') { const m = s(v, 2000); return m == null ? null : JSON.stringify(m); }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  if (k[0] === 'p') {
    const u = typeof v.url === 'string' && v.url.length <= 2000 ? publicHttps(v.url) : '', l = s(v.label, 80);
    return u && l && l.trim() ? JSON.stringify(Object.assign({ label: l.trim(), url: u }, v.m ? { m: 1 } : {})) : null;
  }
  const t = s(v.t, 400);
  if (!['', 'y', 'c', 'n', 'u'].includes(v.v) || t == null || (v.c && !isId(v.c)) || (v.s && !isId(v.s))) return null;
  return JSON.stringify(Object.assign({ v: v.v }, t ? { t, c: v.c || '', s: v.s || '' } : {}));
}
async function putNote(db, scope, site, k, v, pid) {
  const at = Date.now();
  await db.prepare('INSERT INTO media_tnote (scope, site, k, v, by, at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(scope, site, k) DO UPDATE SET v = excluded.v, by = excluded.by, at = excluded.at').bind(scope, site, k, v, pid, at).run();
  return at;
}
// POST /api/media/terms/note {scope, site, k, v}：メモを 1 項目だけ変える。v が null なら消す
async function termsNote(db, pid, b) {
  if (!b || !isId(b.site) || typeof b.k !== 'string' || !/^(q\.(biz|credit|edit|contest)|memo|p\.[a-z0-9]{1,12})$/.test(b.k)) return json({ error: '形式が正しくありません' }, 400);
  const sc = await termsScope(db, pid, b.scope || '', true);
  if (sc.err) return sc.err;
  if (b.v == null) { await db.prepare('DELETE FROM media_tnote WHERE scope = ? AND site = ? AND k = ?').bind(sc.scope, b.site, b.k).run(); return json({ ok: true }); }
  const v = termsNoteVal(b.k, b.v);
  if (v == null) return json({ error: b.k[0] === 'p' ? 'https:// で始まる公開 URL と、名前を入力してください' : '形式が正しくありません' }, 400);
  if (b.k[0] === 'p') {
    const n = await db.prepare("SELECT COUNT(*) AS n FROM media_tnote WHERE scope = ? AND site = ? AND k LIKE 'p.%' AND k <> ?").bind(sc.scope, b.site, b.k).first();
    if (n.n >= TPAGES) return json({ error: 'ページが多すぎます（1 つのサイトに ' + TPAGES + ' 件まで）' }, 409);
  }
  return json({ ok: true, v: JSON.parse(v), at: await putNote(db, sc.scope, b.site, b.k, v, pid) });
}
async function putSel(db, scope, site, id, sel, pid) {
  if (sel) await db.prepare('INSERT INTO media_tsel (scope, site, id, sel, by, at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(scope, site, id) DO UPDATE SET sel = excluded.sel, by = excluded.by, at = excluded.at').bind(scope, site, id, sel, pid, Date.now()).run();
  else await db.prepare('DELETE FROM media_tsel WHERE scope = ? AND site = ? AND id = ?').bind(scope, site, id).run();
}
/** 選んだ部分が、新しい文にもそのまま（順番どおりに）あるか */
function selKept(old, sel, now) {
  const L = old.split('\n'), t = '\n' + now + '\n';
  let p = 0;
  for (const [a, b] of sel) {
    const q = '\n' + L.slice(a, b + 1).join('\n') + '\n', i = t.indexOf(q, p);
    if (i < 0) return false;
    p = i + q.length - 1;
  }
  return true;
}
/** 写しを保存・選択したメンバーの名前（チームの写しだけ） */
async function termsNames(db, scope, ids) {
  const o = {};
  if (!scope.startsWith('p/')) return o;
  for (const x of [...new Set(ids.filter(Boolean))].slice(0, 20)) { const m = await getDoc(db, scope + '/members/' + x); if (m && m.name) o[x] = String(m.name).slice(0, 60); }
  return o;
}
async function mediaTerms(req, db, pid, act, url) {
  if (!acctPid(pid)) return json({ error: 'ログインしてください' }, 401);
  const q = url.searchParams;
  if (req.method === 'GET') {
    const sc = await termsScope(db, pid, q.get('scope') || '', false);
    if (sc.err) return sc.err;
    // GET /api/media/terms?scope=：サイトごとの最新（一覧の表示）
    if (!act && !q.get('site')) {
      const rows = (await db.prepare('SELECT site, MAX(at) AS at, COUNT(*) AS n FROM media_terms WHERE scope = ? GROUP BY site').bind(sc.scope).all()).results;
      const out = [];
      for (const r of rows) {
        const l = await db.prepare('SELECT id, hash FROM media_terms WHERE scope = ? AND site = ? AND at = ?').bind(sc.scope, r.site, r.at).first();
        out.push({ site: r.site, at: r.at, n: r.n, id: l && l.id, hash: l && l.hash });
      }
      const N = (await db.prepare('SELECT site, k, v, by, at FROM media_tnote WHERE scope = ?').bind(sc.scope).all()).results;
      const nm = await termsNames(db, sc.scope, N.map((r) => r.by));
      return json({ latest: out, notes: N.map((r) => ({ site: r.site, k: r.k, v: JSON.parse(r.v), byName: nm[r.by] || '', at: r.at })) });
    }
    const site = q.get('site');
    if (!isId(site)) return json({ error: '形式が正しくありません' }, 400);
    // GET /api/media/terms?scope=&site=：そのサイトの写しの一覧（文なし）
    if (!act) {
      const rows = (await db.prepare('SELECT t.id, t.at, t.url, t.hash, t.len, t.by, s.sel, s.by AS sby, s.at AS sat, (SELECT COUNT(*) FROM media_shots h WHERE h.scope = t.scope AND h.site = t.site AND h.copy = t.id) AS shots FROM media_terms t LEFT JOIN media_tsel s ON s.scope = t.scope AND s.site = t.site AND s.id = t.id WHERE t.scope = ? AND t.site = ? ORDER BY t.at DESC').bind(sc.scope, site).all()).results;
      const nm = await termsNames(db, sc.scope, rows.flatMap((r) => [r.by, r.sby]));
      return json({ copies: rows.map((r) => ({ id: r.id, at: r.at, url: r.url, hash: r.hash, len: r.len, by: r.by, byName: nm[r.by] || '', sel: r.sel ? JSON.parse(r.sel) : null, selName: nm[r.sby] || '', selAt: r.sat || 0, shots: r.shots || 0 })) });
    }
    // GET /api/media/terms/<写しの ID>?scope=&site=：文つき
    if (!isId(act)) return json({ error: '形式が正しくありません' }, 400);
    const r = await db.prepare('SELECT t.id, t.at, t.url, t.hash, t.len, t.by, t.text, s.sel FROM media_terms t LEFT JOIN media_tsel s ON s.scope = t.scope AND s.site = t.site AND s.id = t.id WHERE t.scope = ? AND t.site = ? AND t.id = ?').bind(sc.scope, site, act).first();
    if (r) {
      r.sel = r.sel ? JSON.parse(r.sel) : null;
      const S = (await db.prepare('SELECT id, pv, fid, name, type, ed, by, at FROM media_shots WHERE scope = ? AND site = ? AND copy = ? ORDER BY ord, at').bind(sc.scope, site, act).all()).results;
      const nm = await termsNames(db, sc.scope, S.map((x) => x.by));
      r.shots = S.map((x) => ({ id: x.id, pv: x.pv, fid: x.fid, name: x.name, type: x.type, ed: x.ed ? JSON.parse(x.ed) : null, byName: nm[x.by] || '', at: x.at }));
    }
    return r ? json({ copy: r }) : json({ error: 'ありません' }, 404);
  }
  // POST /api/media/terms/fetch {scope, site, url, save}：取ってきて、前の写しと比べる。save のときだけ保存する
  // POST /api/media/terms/save {scope, site, url, html}：デスクトップ版がアプリの中で開いたページの HTML を送る（MB3）。文の取り出しは fetch と同じ
  //   どちらも text: true で取り出した文も返す（保存の前に部分を選ぶ画面）。sel は残す行の範囲、want は選んだときの文の hash
  // POST /api/media/terms/sel {scope, site, id, sel}：保存した写しの、残す行を変える（null は全文）
  // POST /api/media/terms/share {site, id, to, tosite}：自分の写しを、チームの写しとして写す（元は残す）
  if (req.method !== 'POST' || !['fetch', 'save', 'sel', 'share', 'text', 'shot', 'note'].includes(act)) return json({ error: 'ありません' }, 404);
  const b = await req.json().catch(() => null);
  if (act === 'shot') return termsShot(db, pid, b);
  if (act === 'note') return termsNote(db, pid, b);
  if (act === 'sel') {
    if (!b || !isId(b.site) || !isId(b.id)) return json({ error: '形式が正しくありません' }, 400);
    const sc = await termsScope(db, pid, b.scope || '', true);
    if (sc.err) return sc.err;
    const r = await db.prepare('SELECT text FROM media_terms WHERE scope = ? AND site = ? AND id = ?').bind(sc.scope, b.site, b.id).first();
    if (!r) return json({ error: 'ありません' }, 404);
    const sel = termsSel(b.sel, r.text.split('\n').length);
    if (sel == null) return json({ error: '形式が正しくありません' }, 400);
    await putSel(db, sc.scope, b.site, b.id, sel, pid);
    return json({ ok: true });
  }
  if (act === 'share') {
    if (!b || !isId(b.site) || !isId(b.id) || !isId(b.to) || b.to === 'me' || !isId(b.tosite)) return json({ error: '形式が正しくありません' }, 400);
    const sc = await termsScope(db, pid, b.to, true);
    if (sc.err) return sc.err;
    const from = 'u/' + pid;
    const r = await db.prepare('SELECT t.at, t.hash, s.sel FROM media_terms t LEFT JOIN media_tsel s ON s.scope = t.scope AND s.site = t.site AND s.id = t.id WHERE t.scope = ? AND t.site = ? AND t.id = ?').bind(from, b.site, b.id).first();
    if (!r) return json({ error: 'ありません' }, 404);
    // 同じ文の写しがチームにあれば、それを使う（選んだ部分は、チームの分を変えない）
    const had = await db.prepare('SELECT id, at FROM media_terms WHERE scope = ? AND site = ? AND hash = ? ORDER BY at DESC LIMIT 1').bind(sc.scope, b.tosite, r.hash).first();
    if (had) return json({ ok: true, had: true, id: had.id, at: had.at });
    const n = await db.prepare('SELECT COUNT(*) AS n FROM media_terms WHERE scope = ? AND site = ?').bind(sc.scope, b.tosite).first();
    if (n.n >= TERMS_PER_SITE) return json({ error: '写しが多すぎます' }, 409);
    await db.prepare('INSERT OR IGNORE INTO media_terms (scope, site, id, at, url, hash, len, text, by) SELECT ?, ?, id, at, url, hash, len, text, by FROM media_terms WHERE scope = ? AND site = ? AND id = ?').bind(sc.scope, b.tosite, from, b.site, b.id).run();
    if (r.sel) await putSel(db, sc.scope, b.tosite, b.id, r.sel, pid);
    return json({ ok: true, id: b.id, at: r.at });
  }
  if (!b || !isId(b.site) || typeof b.url !== 'string' || b.url.length > 2000) return json({ error: '形式が正しくありません' }, 400);
  // POST /api/media/terms/text {scope, site, url, plain}：手で貼り付けた文・画像だけの写し。ID は m で始まる（ページから取った写しは t）
  if (act === 'text') { b.save = true; if (typeof b.plain !== 'string' || !b.plain.trim() || b.plain.length > TERMS_MAX_TEXT) return json({ error: '形式が正しくありません' }, 400); }
  if (act === 'save') { if (b.save !== false) b.save = true; if (typeof b.html !== 'string' || !b.html || b.html.length > 2000000) return json({ error: '形式が正しくありません' }, 400); }
  const sc = await termsScope(db, pid, b.scope || '', !!b.save || !!b.chk);
  if (sc.err) return sc.err;
  let got;
  if (act === 'text') {
    const u = publicHttps(b.url);
    if (!u) return json({ error: 'https:// で始まる公開 URL を入力してください' }, 400);
    got = { url: u, title: '', text: termsText(b.plain.replace(/&/g, '&amp;').replace(/</g, '&lt;')) };
  } else if (act === 'save') {
    const u = publicHttps(b.url);
    if (!u) return json({ error: 'https:// で始まる公開 URL のページのみ保存できます' }, 400);
    const text = termsText(b.html);
    if (!text) return json({ error: 'ページからテキストを抽出できませんでした' }, 422);
    const title = ((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(b.html) || [])[1] || '').replace(/\s+/g, ' ').trim().slice(0, 200);
    got = { url: u, title, text };
  } else {
    try { got = await fetchTerms(b.url); } catch (e) { return json({ error: (e && e.name === 'TimeoutError') ? 'ページの応答がありませんでした' : (e && e.message) || 'ページを取得できませんでした' }, 502); }
  }
  const hash = await sha(got.text);
  const last = await db.prepare('SELECT id, at, hash FROM media_terms WHERE scope = ? AND site = ? ORDER BY at DESC LIMIT 1').bind(sc.scope, b.site).first();
  const changed = !!last && last.hash !== hash;
  const base = { same: !!last && !changed, changed, hash, title: got.title, len: got.text.length, last: last || null };
  if (b.text) base.text = got.text;
  // 前の写しと同じことを確かめた日（chk を付けて頼まれたときだけ）
  if (b.chk && base.same && act !== 'text') base.chk = await putNote(db, sc.scope, b.site, 'chk', '1', pid);
  if (!b.save || (last && last.hash === hash)) {
    // 選んだ部分が変わっていないなら、そのことも返す
    if (changed && !b.text) {
      const o = await db.prepare('SELECT s.sel, t.text FROM media_tsel s JOIN media_terms t ON t.scope = s.scope AND t.site = s.site AND t.id = s.id WHERE s.scope = ? AND s.site = ? AND s.id = ?').bind(sc.scope, b.site, last.id).first();
      if (o && selKept(o.text, JSON.parse(o.sel), got.text)) base.minor = true;
    }
    return json({ saved: false, ...base });
  }
  // 選んでいるあいだにページが変わったときは、保存せずに新しい文を返す
  if (b.want && b.want !== hash) return json({ saved: false, moved: true, ...base, text: got.text });
  const sel = termsSel(b.sel, got.text.split('\n').length);
  if (sel == null) return json({ error: '形式が正しくありません' }, 400);
  const n = await db.prepare('SELECT COUNT(*) AS n FROM media_terms WHERE scope = ? AND site = ?').bind(sc.scope, b.site).first();
  if (n.n >= TERMS_PER_SITE) return json({ error: '写しが多すぎます' }, 409);
  const id = (act === 'text' ? 'm' : 't') + rnd(11, 'abcdefghijkmnpqrstuvwxyz23456789'), at = Date.now();
  await db.prepare('INSERT INTO media_terms (scope, site, id, at, url, hash, len, text, by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').bind(sc.scope, b.site, id, at, got.url, hash, got.text.length, got.text, pid).run();
  if (sel) await putSel(db, sc.scope, b.site, id, sel, pid);
  return json({ saved: true, changed, copy: { id, at, url: got.url, hash, len: got.text.length, by: pid }, title: got.title, last: last || null });
}

function acctPid(pid) { return pid.startsWith('ms_') || pid.startsWith('ya_'); }

// ID トークンの鍵（Microsoft・Google）
const KEYS = { ms: 'https://login.microsoftonline.com/common/discovery/v2.0/keys', google: 'https://www.googleapis.com/oauth2/v3/certs' };
const JWKS = {}, JWKS_AT = {};
async function jwk(prov, kid) {
  for (let i = 0; i < 2; i++) {
    if (!JWKS[prov] || Date.now() - JWKS_AT[prov] > 3600000 || i === 1) {
      const r = await fetch(KEYS[prov]);
      JWKS[prov] = (await r.json()).keys || [];
      JWKS_AT[prov] = Date.now();
    }
    const k = JWKS[prov].find((x) => x.kid === kid);
    if (k) return k;
  }
  return null;
}

// ID トークン（RS256）を確かめて、中身を返す。違えば null
async function verifyIdToken(idt, clientId, nonce, prov = 'ms') {
  const part = String(idt || '').split('.');
  if (part.length !== 3) return null;
  let hd, pl;
  try { hd = b64uJson(part[0]); pl = b64uJson(part[1]); } catch { return null; }
  if (hd.alg !== 'RS256' || !hd.kid) return null;
  const k = await jwk(prov, hd.kid);
  if (!k) return null;
  const key = await crypto.subtle.importKey('jwk', { kty: 'RSA', n: k.n, e: k.e, alg: 'RS256', ext: true }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64u(part[2]), new TextEncoder().encode(part[0] + '.' + part[1]));
  if (!ok) return null;
  const now = Date.now() / 1000;
  if (pl.aud !== clientId || !(pl.exp > now - 300) || (pl.nbf && pl.nbf > now + 300)) return null;
  if (prov === 'google') {
    if (!pl.sub || (pl.iss !== 'https://accounts.google.com' && pl.iss !== 'accounts.google.com')) return null;
  } else if (!pl.tid || !pl.oid || pl.iss !== 'https://login.microsoftonline.com/' + pl.tid + '/v2.0') return null;
  if (!nonce || pl.nonce !== nonce) return null;
  return pl;
}

function accountOf(db, pid) { return db.prepare('SELECT pid, name, email, created, cloud FROM accounts WHERE pid = ?').bind(pid).first(); }

// 前からの Microsoft のユーザー（アカウントの表ができる前）に、今の ID のままアカウントを作る
async function ensureAccount(db, pid, name = '', email = '') {
  const a = await accountOf(db, pid);
  if (a || !pid.startsWith('ms_')) return a;
  const now = Date.now();
  await db.batch([
    db.prepare('INSERT OR IGNORE INTO accounts (pid, name, email, created, cloud) VALUES (?, ?, ?, ?, NULL)').bind(pid, name, email, now),
    db.prepare('INSERT OR IGNORE INTO idents (prov, sub, pid, email, created) VALUES (?, ?, ?, ?, ?)').bind('ms', pid.slice(3), pid, email, now),
  ]);
  return accountOf(db, pid);
}

// 前に Microsoft でログインしたことがあるか（ログインしたままの端末があるか、プロジェクトのメンバーになっているか）
async function legacyMs(db, pid) {
  if (await db.prepare('SELECT 1 FROM sessions WHERE pid = ? LIMIT 1').bind(pid).first()) return true;
  return !!(await db.prepare("SELECT 1 FROM docs WHERE path LIKE 'p/%' AND substr(path, -length('/members/' || ?)) = '/members/' || ? AND data IS NOT NULL LIMIT 1").bind(pid, pid).first());
}

function cloudOf(a) {
  try { return JSON.parse((a && a.cloud) || '{}') || {}; } catch { return {}; }
}
async function accountJson(db, a) {
  const ids = await identsOf(db, a.pid);
  return { uid: await uidOf(db, a.pid), pid: a.pid, name: a.name || '', email: a.email || '', created: a.created, idents: ids.map((i) => ({ prov: i.prov, email: i.email || '' })), cloud: cloudOf(a) };
}
/** ユーザー ID。なければ作る（前からのアカウントにも、アカウントの情報を読んだときに付く） */
async function uidOf(db, pid) {
  for (let i = 0; i < 5; i++) {
    const r = await db.prepare('SELECT uid FROM uids WHERE pid = ?').bind(pid).first();
    if (r) return r.uid;
    const x = rnd(8, 'ABCDEFGHJKMNPQRSTVWXYZ23456789');
    // 重なったとき・同時に作ったときは何も入らない → 読み直す
    await db.prepare('INSERT OR IGNORE INTO uids (uid, pid, created) VALUES (?, ?, ?)').bind('YS-' + x.slice(0, 4) + '-' + x.slice(4), pid, Date.now()).run();
  }
  return '';
}
const UID_MAX = 100;
/** 入力されたユーザー ID を決まった形に（全角・小文字・空白・ハイフンの違いを許す）。違う形なら '' */
function cleanUid(v) {
  const x = String(v || '').normalize('NFKC').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^YS(?=.{8}$)/, '');
  return /^[A-HJKMNP-TV-Z2-9]{8}$/.test(x) ? 'YS-' + x.slice(0, 4) + '-' + x.slice(4) : '';
}
const UID_OVER = '今日はこれ以上検索できません。明日、もう一度お試しください';
/** 調べた回数を 1 増やす。1 日の上限を超えたら false */
async function uidTry(db, pid) {
  const day = Math.floor(Date.now() / 86400000);
  const t = await db.prepare('INSERT INTO uidtry (pid, day, n) VALUES (?, ?, 1) ON CONFLICT(pid) DO UPDATE SET n = CASE WHEN day = excluded.day THEN n + 1 ELSE 1 END, day = excluded.day RETURNING n').bind(pid, day).first();
  return !t || t.n <= UID_MAX;
}
/** ユーザー ID → 表示名だけ（メールアドレス・pid は返さない）。完全に一致したときだけ */
async function uidApi(req, db, pid) {
  if (!acctPid(pid)) return json({ error: 'ログインしていません' }, 401);
  const b = await req.json().catch(() => ({})), uid = cleanUid(b.uid);
  if (!uid) return json({ error: 'ユーザー ID の形式が正しくありません' }, 400);
  if (!(await uidTry(db, pid))) return json({ error: UID_OVER }, 429);
  const r = await db.prepare('SELECT a.name, u.pid FROM uids u JOIN accounts a ON a.pid = u.pid WHERE u.uid = ?').bind(uid).first();
  if (!r) return json({ error: 'このユーザー ID は見つかりません' }, 404);
  return json({ uid, name: r.name || '', me: r.pid === pid });
}
async function identsOf(db, pid) { return (await db.prepare('SELECT prov, email FROM idents WHERE pid = ? ORDER BY created').bind(pid).all()).results; }

// Microsoft・Google でログインする。
// - そのログインの方法が付いたアカウントがあれば、ログインする
// - link：ログインしたままなら、今のアカウントにログインの方法を足す
// - なければ、前からの Microsoft のユーザーは今の ID のままアカウントを作る。ほかは create（表示名）があれば作り、なければ signup を返す（Portal で作成の画面を出す）
async function login(req, db, ids) {
  const b = await req.json().catch(() => ({}));
  const prov = b.prov === 'google' ? 'google' : 'ms';
  const clientId = ids[prov];
  if (!clientId) return json({ error: 'ログインの設定がありません' }, 503);
  const pl = await verifyIdToken(b.id_token, clientId, b.nonce, prov);
  if (!pl) return json({ error: 'ログインを確かめられませんでした' }, 401);
  if (prov === 'google' && pl.email_verified === false) return json({ error: 'Google アカウントのメールアドレスが確かめられていません' }, 401);
  const sub = prov === 'ms' ? (await sha(pl.tid + ':' + pl.oid)).slice(0, 40) : String(pl.sub).slice(0, 80);
  const email = String(pl.preferred_username || pl.email || '').slice(0, 200);
  const name = cleanName(pl.name, '');
  const now = Date.now();
  const old = await who(req, db).catch(() => null);
  const id = await db.prepare('SELECT pid FROM idents WHERE prov = ? AND sub = ?').bind(prov, sub).first();
  let pid = id && id.pid;
  if (b.link) {
    if (!old || !acctPid(old)) return json({ error: 'ログインしてから追加してください' }, 401);
    if (pid && pid !== old) return json({ error: 'このアカウントは、別の Yahibo アカウントで使われています' }, 409);
    if (!(await ensureAccount(db, old))) return json({ error: 'アカウントがありません' }, 404);
    if (!pid) await db.prepare('INSERT INTO idents (prov, sub, pid, email, created) VALUES (?, ?, ?, ?, ?)').bind(prov, sub, old, email, now).run();
    return json({ linked: true, account: await accountJson(db, await accountOf(db, old)) });
  }
  if (!pid && prov === 'ms') {
    const legacy = 'ms_' + sub;
    if (!(await accountOf(db, legacy)) && (await legacyMs(db, legacy))) { await ensureAccount(db, legacy, name, email); pid = legacy; }
  }
  if (!pid) {
    if (!b.create) return json({ signup: true, prov, name, email });
    pid = 'ya_' + rnd(24, 'abcdefghijkmnpqrstuvwxyz23456789');
    await db.batch([
      db.prepare('INSERT INTO accounts (pid, name, email, created, cloud) VALUES (?, ?, ?, ?, NULL)').bind(pid, cleanName(b.create.name, name || 'ユーザー'), email, now),
      db.prepare('INSERT INTO idents (prov, sub, pid, email, created) VALUES (?, ?, ?, ?, ?)').bind(prov, sub, pid, email, now),
    ]);
  }
  const tok = rnd(40, 'abcdefghijkmnpqrstuvwxyz23456789');
  await db.prepare('INSERT INTO sessions (h, pid, created) VALUES (?, ?, ?)').bind(await sha(tok), pid, now).run();
  // ログインする前の pid（この端末）で入っていたプロジェクトを、ログインした pid に移す
  if (old && old !== pid && !acctPid(old)) {
    const rows = (await db.prepare("SELECT path, data FROM docs WHERE path LIKE 'p/%' AND substr(path, -length('/members/' || ?)) = '/members/' || ? AND data IS NOT NULL").bind(old, old).all()).results;
    for (const r of rows) {
      const np = r.path.slice(0, -old.length) + pid;
      if (!(await getDoc(db, np))) await put(db, np, JSON.parse(r.data));
      await put(db, r.path, null);
    }
  }
  const a = await accountOf(db, pid);
  return json({ pid, tok, name: (a && a.name) || name, email, prov, account: a ? await accountJson(db, a) : null });
}

// クラウドの紐づけ：名前（メールアドレス）だけを置く。ログインの鍵は置かない
const CLOUDS = ['onedrive', 'gdrive', 'dropbox'];
function cleanCloud(old, v) {
  const o = { ...old };
  if (!v || typeof v !== 'object') return o;
  for (const k of CLOUDS) {
    if (!(k in v)) continue;
    const x = v[k];
    if (x == null) delete o[k];
    else if (typeof x === 'object') o[k] = { email: String(x.email || '').slice(0, 200), at: Date.now() };
  }
  return o;
}

async function accountApi(req, db, pid, sub) {
  if (!acctPid(pid)) return json({ error: 'ログインしていません' }, 401);
  const a = await ensureAccount(db, pid);
  if (!a) return json({ error: 'アカウントがありません' }, 404);
  if (!sub && req.method === 'GET') return json({ account: await accountJson(db, a) });
  if (!sub && req.method === 'POST') {
    const b = await req.json().catch(() => ({}));
    const name = typeof b.name === 'string' ? cleanName(b.name, a.name || '') : a.name;
    const cloud = b.cloud ? cleanCloud(cloudOf(a), b.cloud) : cloudOf(a);
    await db.prepare('UPDATE accounts SET name = ?, cloud = ? WHERE pid = ?').bind(name, JSON.stringify(cloud), pid).run();
    return json({ account: await accountJson(db, await accountOf(db, pid)) });
  }
  if (sub === 'unlink' && req.method === 'POST') {
    const b = await req.json().catch(() => ({}));
    const prov = b.prov === 'google' ? 'google' : 'ms';
    const list = await identsOf(db, pid);
    if (!list.some((i) => i.prov !== prov)) return json({ error: '最後のログインの方法は解除できません' }, 400);
    await db.prepare('DELETE FROM idents WHERE pid = ? AND prov = ?').bind(pid, prov).run();
    return json({ account: await accountJson(db, a) });
  }
  return json({ error: 'ありません' }, 404);
}

/** Google のトークンの受け渡し（クライアント シークレットを足して Google に送るだけ。D1 には何も書かない） */
async function gtoken(req, env, gid) {
  const sec = env.GOOGLE_CLIENT_SECRET || '';
  if (!sec || !gid) return json({ error: 'nosecret' }, 501);
  const b = await req.json().catch(() => ({}));
  const p = new URLSearchParams({ client_id: gid, client_secret: sec });
  const str = (v) => typeof v === 'string' && v.length > 0 && v.length < 4096;
  if (str(b.code) && str(b.verifier)) {
    p.set('grant_type', 'authorization_code'); p.set('code', b.code); p.set('code_verifier', b.verifier);
    p.set('redirect_uri', new URL(req.url).origin + '/auth/');
  } else if (str(b.refresh_token)) {
    p.set('grant_type', 'refresh_token'); p.set('refresh_token', b.refresh_token);
  } else return json({ error: 'bad' }, 400);
  let r, j;
  try {
    r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: p.toString() });
    j = await r.json().catch(() => ({}));
  } catch (e) { return json({ error: 'network' }, 502); }
  if (!r.ok || !j.access_token) return json({ error: j.error || 'token', desc: j.error_description || '' }, r.status >= 400 && r.status < 500 ? 400 : 502);
  return json({ access_token: j.access_token, expires_in: j.expires_in || 3600, refresh_token: j.refresh_token || '', scope: j.scope || '', id_token: j.id_token || '' });
}

// 思わぬ失敗のときも、理由を JSON で返す（画面に「HTTP 500」だけが出ないように）
export async function onRequest(ctx) {
  try {
    return await handle(ctx);
  } catch (e) {
    console.error('api', ctx.request.method, new URL(ctx.request.url).pathname, e && e.stack || e);
    return json({ error: 'サーバーで問題が起きました：' + String(e && e.message || e).slice(0, 300) }, 500);
  }
}
async function handle(ctx) {
  const { request: req, env, params } = ctx;
  CORS = cors(req);
  ENV = env;
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  const db = env.DB;
  const seg = params.path || [];
  const route = seg.join('/');
  ROOM_NS = env.ROOM || null;
  const clientId = env.MS_CLIENT_ID || CLIENT_ID;
  const googleId = env.GOOGLE_CLIENT_ID || GOOGLE_CLIENT_ID || '';
  // gkey：Google Picker の API キー（ブラウザで使う公開の値。Cloudflare Pages の環境変数 GOOGLE_API_KEY。なくても動かす）
  // gcode：Google のログインを長く保てるか（クライアント シークレットがあるか。値は出さない）
  if (route === 'ping') return json({ ok: !!db, v: 4, clientId, googleId, gkey: env.GOOGLE_API_KEY || '', ws: !!env.ROOM, gcode: !!(env.GOOGLE_CLIENT_SECRET && googleId) });
  // Google ドライブのログイン：コードと更新の鍵を、Google の鍵（アクセストークン）に換える。受け渡しだけで、何も保存しない
  if (route === 'gtoken' && req.method === 'POST') return gtoken(req, env, googleId);
  if (!db) return json({ error: 'D1 のデータベース（DB）に接続できません' }, 503);
  await setup(db);
  // WebSocket：ブラウザーはヘッダーを付けられないので、チケットで確かめる
  if (seg[0] === 'tplay' && seg.length === 1 && req.method === 'GET') return playMedia(req, db);
  if (seg[0] === 'p' && isId(seg[1]) && seg[2] === 'ws' && seg.length === 3) return toRoom(req, db, seg[1]);
  if (seg[0] === 'p' && isId(seg[1]) && seg[2] === 'bdws' && seg.length === 3) return toBoardRoom(req, db, seg[1]);
  if (seg[0] === 'p' && isId(seg[1]) && seg[2] === 'edws' && seg.length === 3) return toEditRoom(req, db, seg[1]);
  if (route === 'login' && req.method === 'POST') return login(req, db, { ms: clientId, google: googleId });
  if (route === 'logout' && req.method === 'POST') {
    await db.prepare('DELETE FROM sessions WHERE h = ?').bind(await sha(req.headers.get('x-tok') || '')).run();
    return json({ ok: true });
  }
  // デスクトップ版：受け渡しのコードで、ログインを受け取る（まだなら wait）。受け取ると、新しいログイン（セッション）を作り、コードは使えなくする
  if (route === 'handoff') {
    const c = req.method === 'GET' ? new URL(req.url).searchParams.get('c') || '' : '';
    if (req.method === 'POST') {
      let b = null;
      try { b = await req.json(); } catch (e) {}
      if (!b || !/^[A-Za-z0-9]{32,64}$/.test(b.c || '') || typeof b.d !== 'string' || !/^[A-Za-z0-9_-]{16,40000}$/.test(b.d)) return json({ error: 'データの形式が正しくありません' }, 400);
      await db.prepare('DELETE FROM handoffs WHERE exp < ?').bind(Date.now()).run();
      await db.prepare('INSERT INTO handoffs (h, data, exp) VALUES (?, ?, ?) ON CONFLICT(h) DO NOTHING').bind(await sha(b.c), b.d, Date.now() + 600000).run();
      return json({ ok: true });
    }
    if (req.method !== 'GET' || !/^[A-Za-z0-9]{32,64}$/.test(c)) return json({ error: 'コードが正しくありません' }, 400);
    const h = await sha(c);
    const r = await db.prepare('SELECT data, exp FROM handoffs WHERE h = ?').bind(h).first();
    if (!r) return json({ wait: true });
    await db.prepare('DELETE FROM handoffs WHERE h = ?').bind(h).run();
    if (r.exp < Date.now()) return json({ error: '有効期限が切れました。もう一度ログインしてください' }, 410);
    return json({ d: r.data });
  }
  if (route === 'desk' && req.method === 'GET') {
    const c = new URL(req.url).searchParams.get('c') || '';
    if (!/^[A-Za-z0-9]{32,64}$/.test(c)) return json({ error: 'コードが正しくありません' }, 400);
    const h = await sha(c);
    const r = await db.prepare('SELECT pid, prov, exp FROM desks WHERE h = ?').bind(h).first();
    if (!r) return json({ wait: true });
    await db.prepare('DELETE FROM desks WHERE h = ?').bind(h).run();
    if (r.exp < Date.now()) return json({ error: '有効期限が切れました。もう一度ログインしてください' }, 410);
    const tok = rnd(40, 'abcdefghijkmnpqrstuvwxyz23456789');
    await db.prepare('INSERT INTO sessions (h, pid, created) VALUES (?, ?, ?)').bind(await sha(tok), r.pid, Date.now()).run();
    const a = await ensureAccount(db, r.pid);
    return json({ pid: r.pid, tok, name: (a && a.name) || '', email: (a && a.email) || '', prov: r.prov || '' });
  }
  const pid = await who(req, db);
  if (!pid) return json({ error: 'この端末を確かめられませんでした' }, 401);
  // ブラウザー（ログインしている人）：デスクトップ版にログインを渡す
  if (route === 'desk' && req.method === 'POST') {
    if (!acctPid(pid)) return json({ error: 'ログインしていません' }, 401);
    const b = await req.json().catch(() => ({}));
    const c = String(b.code || '');
    if (!/^[A-Za-z0-9]{32,64}$/.test(c)) return json({ error: 'コードが正しくありません' }, 400);
    const prov = b.prov === 'google' ? 'google' : b.prov === 'ms' ? 'ms' : '';
    await db.prepare('DELETE FROM desks WHERE exp < ?').bind(Date.now()).run();
    await db.prepare('INSERT INTO desks (h, pid, prov, exp) VALUES (?, ?, ?, ?) ON CONFLICT(h) DO NOTHING').bind(await sha(c), pid, prov, Date.now() + 600000).run();
    return json({ ok: true });
  }

  // Yahibo アカウント：GET・POST /api/account（表示名・クラウド）、POST /api/account/unlink（ログインの方法の解除）
  if (seg[0] === 'account' && seg.length <= 2) return accountApi(req, db, pid, seg[1] || '');
  // ユーザー ID から表示名を調べる：POST /api/uid { uid }
  if (seg[0] === 'uid' && seg.length === 1 && req.method === 'POST') return uidApi(req, db, pid);
  // Media Browser：自分の素材サイト（Yahibo アカウントだけ）
  if (seg[0] === 'media' && seg[1] === 'sites' && seg.length <= 3) return mediaSites(req, db, pid, seg[2] || '');
  // Media Browser：規約の写し（GET 一覧・GET 1 件・POST 取ってくる）
  if (seg[0] === 'media' && seg[1] === 'terms' && seg.length <= 3) return mediaTerms(req, db, pid, seg[2] || '', new URL(req.url));
  // プロジェクトの一覧・作成・参加
  // Matsuko Editor の共有の一覧（Portal）
  if (route === 'edshares' && req.method === 'GET') return json({ shares: await edSharesAll(db, pid), tfiles: await teamFiles(db, pid) });
  // Matsuko Editor のクラウドのプロジェクトのサムネイル：POST edthumb（置く）・POST edthumbs（鍵ごとに読む）
  if ((route === 'edthumb' || route === 'edthumbs') && req.method === 'POST') return edThumbs(req, db, pid, route);
  if (route === 'projects' && req.method === 'GET') return json({ projects: await listProjects(db, pid), invites: await myInvites(db, pid) });
  if (route === 'projects' && req.method === 'POST') { const r = await createProject(db, pid, await req.json().catch(() => ({}))); return r.error ? json({ error: r.error }, r.status) : json(r); }
  // チームの招待コードとメンバー（メンバーだけ）。台本の中身は読まない
  if (seg[0] === 'teams' && isId(seg[1]) && seg.length === 2 && req.method === 'GET') {
    const team = await teamOf(db, seg[1]), pre = 'p/' + team + '/members/';
    const me = await getDoc(db, pre + pid);
    if (!me) return json({ error: 'このチームのメンバーではありません' }, 403);
    const rows = (await db.prepare('SELECT path, data FROM docs WHERE col = ? AND data IS NOT NULL').bind(pre.slice(0, -1)).all()).results, members = {};
    for (const r of rows) members[r.path.slice(pre.length)] = JSON.parse(r.data);
    return json({ id: team, code: ((await getDoc(db, 'p/' + team + '/meta/project')) || {}).code || '', members, invites: has(me, ADMIN) ? await teamInvites(db, team) : [] });
  }
  // 招待する { list: [{ uid, roles }] }・取り消す { uid }（管理者だけ）
  if (seg[0] === 'teams' && isId(seg[1]) && (seg[2] === 'invite' || seg[2] === 'uninvite') && seg.length === 3 && req.method === 'POST') {
    if (!acctPid(pid)) return json({ error: 'ログインしていません' }, 401);
    const team = await teamOf(db, seg[1]);
    if (!has(await getDoc(db, 'p/' + team + '/members/' + pid), ADMIN)) return json({ error: 'この操作の権限がありません' }, 403);
    const b = await req.json().catch(() => ({}));
    const invited = seg[2] === 'invite' ? await invite(db, pid, team, b.list) : null;
    if (!invited) await db.prepare('DELETE FROM invites WHERE team = ? AND pid = (SELECT pid FROM uids WHERE uid = ?)').bind(team, cleanUid(b.uid)).run();
    return json({ ok: true, invited: invited || [], invites: await teamInvites(db, team) });
  }
  // 招待への返事・招待する相手の候補
  if (route === 'invites' && req.method === 'POST') return answerInvite(db, pid, await req.json().catch(() => ({})));
  if (route === 'mates' && req.method === 'GET') return mates(db, pid);
  // チームの作成の画面：前に接続した Google ドライブ
  if (route === 'stores' && req.method === 'GET') return json({ stores: await myStores(db, pid) });
  // チームの名前を変える（管理者だけ）
  if (seg[0] === 'teams' && isId(seg[1]) && seg.length === 2 && req.method === 'POST') {
    const team = await teamOf(db, seg[1]);
    if (!has(await getDoc(db, 'p/' + team + '/members/' + pid), ADMIN)) return json({ error: 'この操作の権限がありません' }, 403);
    const name = cleanName((await req.json().catch(() => ({}))).name, '');
    if (!name) return json({ error: 'チームの名前を入力してください' }, 400);
    await db.prepare('INSERT INTO teams (id, name, created, by) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name').bind(team, name, Date.now(), pid).run();
    return json({ ok: true, id: team, name });
  }
  if (route === 'join' && req.method === 'POST') return joinProject(db, pid, await req.json().catch(() => ({})));
  // プロジェクトの名前を変える・削除する（管理者だけ）
  // チームの共有フォルダーのリンクを決める・やめる（管理者だけ。空でやめる）
  if (seg[0] === 'projects' && isId(seg[1]) && seg[2] === 'folder' && seg.length === 3 && req.method === 'POST') {
    const me = await getDoc(db, 'p/' + seg[1] + '/members/' + pid);
    if (!has(me, ADMIN)) return json({ error: 'この操作の権限がありません' }, 403);
    const b = await req.json().catch(() => ({}));
    const url = folderUrl(b.url);
    if (url === null) return json({ error: 'https:// で始まるリンクを入力してください' }, 400);
    if (!url) await db.prepare('DELETE FROM links WHERE pj = ?').bind(seg[1]).run();
    else await db.prepare('INSERT INTO links (pj, url, by, at) VALUES (?, ?, ?, ?) ON CONFLICT(pj) DO UPDATE SET url = excluded.url, by = excluded.by, at = excluded.at').bind(seg[1], url, pid, Date.now()).run();
    return json({ ok: true, folder: url || null });
  }
  // プロジェクトを複製する（閲覧者だけの人を除くメンバー）。中身（D1 の写し）とサムネイルを写し、メンバーは自分だけ（管理者）
  if (seg[0] === 'projects' && isId(seg[1]) && seg[2] === 'copy' && seg.length === 3 && req.method === 'POST') {
    const me = await getDoc(db, 'p/' + seg[1] + '/members/' + pid);
    if (!me || !roles(me).some((x) => x !== VIEWER)) return json({ error: 'この操作の権限がありません' }, 403);
    return json(await copyProject(db, pid, seg[1], me, await req.json().catch(() => ({}))));
  }
  if (seg[0] === 'projects' && isId(seg[1]) && (seg[2] === 'rename' || seg[2] === 'delete') && req.method === 'POST') {
    const me = await getDoc(db, 'p/' + seg[1] + '/members/' + pid);
    if (!has(me, ADMIN)) return json({ error: 'この操作の権限がありません' }, 403);
    // もとになるプロジェクトを消すと、チームと保存先もなくなる
    if (seg[2] === 'delete' && (await teamPjs(db, seg[1])).length > 1 && (await teamOf(db, seg[1])) === seg[1]) return json({ error: 'チームのもとになるプロジェクトです。先に、チームのほかのプロジェクトを削除してください' }, 409);
    if (seg[2] === 'delete') { await deleteProject(db, seg[1]); return json({ ok: true }); }
    const b = await req.json().catch(() => ({}));
    await db.prepare('UPDATE projects SET name = ? WHERE id = ?').bind(cleanName(b.name, 'プロジェクト'), seg[1]).run();
    return json({ ok: true });
  }
  // 1 つのプロジェクトの中：p/{id}/sync など。前からの sync・write・presence は main
  if (seg[0] === 'p' && isId(seg[1]) && seg.length === 3) return inProject(req, db, pid, seg[1], seg[2]);
  if (seg.length === 1 && ['sync', 'write', 'presence'].includes(seg[0])) return inProject(req, db, pid, MAIN, seg[0]);
  return json({ error: 'ありません' }, 404);
}
