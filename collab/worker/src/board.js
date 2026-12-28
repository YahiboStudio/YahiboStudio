// Scenario Writer のボードの部屋（ボードごとに 1 つ。部屋の名前は board/<プロジェクト>/<ボード>）
// 台本の部屋（index.js の Room）・Matsuko Editor の部屋（edit.js）とは、名前も保存する表も別
// - 中身は「ID → もの（JSON）」の表。1 つずつ、あとから届いた方を残す。別のものを同時に動かしても、両方が残る
// - 変更には通し番号（v）を付ける。つなぎ直した人には、その人が知らない番号のものだけを送る
// - 変更は、ほかの人へすぐ配り、保存は少し待ってまとめる（書き込みの回数を減らす）。送った人への返事（ok）は、保存したあとに送る。
//   返事の前に部屋が止まったときは、つなぎ直した人がもう一度送る
// - 1 人のあいだは、カーソルは届かない（画面が送らない）
const MAX_ITEMS = 7000; // カードなど 3,000 個と、変換の印。余裕を持たせる
const MAX_DOC = 5 * 1024 * 1024; // 文字数
const MAX_MSG = 900 * 1024;
const MAX_ITEM = 400 * 1024;
const PART = 400 * 1024; // 1 行に入れる文字数（日本語でも、SQLite の 1 行の上限 2 MB より小さい）
const HOLD = 3000;
const COMPACT_AT = 150;
const MAX_STATE = 600;
const GAP = 1000;
const KEY = /^(t:)?[a-z0-9]{4,40}$/;

const okVal = (k, i) => {
  if (i === null) return true;
  if (!i || typeof i !== 'object' || Array.isArray(i)) return false;
  return k.startsWith('t:') || (typeof i.k === 'string' && [i.x, i.y, i.w, i.h, i.z].every((n) => typeof n === 'number' && Number.isFinite(n)));
};

export class BoardRoom {
  constructor(ctx) {
    this.ctx = ctx;
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS bd_log (id INTEGER NOT NULL, part INTEGER NOT NULL, j TEXT NOT NULL, PRIMARY KEY (id, part))');
    this.load();
  }

  load() {
    this.m = new Map(); // ID → { v, j（JSON の文字列。削除は null） }
    this.size = 0;
    this.n = 0;
    this.v = 0;
    this.ep = '';
    this.rows = 0;
    this.next = 1;
    this.pend = {};
    this.acks = [];
    this.timer = 0;
    let id = -1, s = '';
    const put = () => {
      if (!s) return;
      const o = JSON.parse(s);
      if (o.ep) { this.ep = o.ep; for (const [k, [v, i]] of Object.entries(o.all)) this.set(k, v, i === null ? null : JSON.stringify(i)); }
      else for (const [k, i] of Object.entries(o.ch)) this.set(k, o.v, i === null ? null : JSON.stringify(i));
      this.v = Math.max(this.v, o.v);
      this.rows++;
      s = '';
    };
    for (const r of this.sql.exec('SELECT id, j FROM bd_log ORDER BY id, part')) {
      if (r.id !== id) { put(); id = r.id; }
      s += r.j;
    }
    put();
    this.next = id < 0 ? 1 : id + 1;
    // 保存する前に止まった分の番号を、もう一度使わないように飛ばす。飛ばした番号を持っている人には、全部を送り直す
    this.pv = this.v;
    this.v += GAP;
  }

  set(k, v, j) {
    const o = this.m.get(k);
    if (o && o.j !== null) { this.size -= o.j.length; this.n--; }
    this.m.set(k, { v, j });
    if (j !== null) { this.size += j.length; this.n++; }
  }

  row(o) {
    const s = JSON.stringify(o), id = this.next++;
    for (let i = 0, p = 0; i < s.length; i += PART, p++) this.sql.exec('INSERT INTO bd_log (id, part, j) VALUES (?, ?, ?)', id, p, s.slice(i, i + PART));
    this.rows++;
  }

  // 全部を 1 つにまとめる。削除の印は、新しい方から 2,000 個だけ残す（それより前の人には、全部を送り直す必要はなく、印がないだけ残る）
  whole() {
    const all = {};
    for (const [k, x] of this.m) if (x.j !== null) all[k] = [x.v, JSON.parse(x.j)];
    const gone = [...this.m].filter((e) => e[1].j === null).sort((a, b) => b[1].v - a[1].v);
    for (const [k, x] of gone.slice(0, 2000)) all[k] = [x.v, null];
    if (gone.length > 2000) { for (const [k] of gone.slice(2000)) this.m.delete(k); this.ep = crypto.randomUUID(); } // 印を捨てたので、次につなぐ人には全部を送る
    return { ep: this.ep, v: this.v, all };
  }

  flush() {
    clearTimeout(this.timer);
    this.timer = 0;
    if (Object.keys(this.pend).length) {
      const ch = this.pend;
      this.pend = {};
      this.ctx.storage.transactionSync(() => {
        if (this.rows < COMPACT_AT) { this.row({ v: this.v, ch }); return; }
        const o = this.whole();
        this.sql.exec('DELETE FROM bd_log');
        this.rows = 0;
        this.row(o);
      });
    }
    const A = this.acks;
    this.acks = [];
    for (const [ws, n] of A) this.send(ws, { k: 'ok', n, v: this.v });
  }

  others(ws) { return this.ctx.getWebSockets().filter((w) => w !== ws && w.readyState === 1 && (w.deserializeAttachment() || {}).bd); }
  send(ws, o) { try { ws.send(JSON.stringify(o)); } catch { /* 閉じている */ } }
  tell(o, except) { const s = JSON.stringify(o); for (const w of this.others(except)) { try { w.send(s); } catch { /* 閉じている */ } } }
  peer(a) { return { id: a.id, n: a.n, u: a.u, s: a.s || null }; }

  doc() {
    const items = {}, to = {};
    for (const [k, x] of this.m) if (x.j !== null) { if (k.startsWith('t:')) to[k.slice(2)] = JSON.parse(x.j); else items[k] = JSON.parse(x.j); }
    return { v: 1, items, to };
  }

  async fetch(req, url) {
    if (url.pathname === '/bdws') {
      if (req.headers.get('upgrade') !== 'websocket') return new Response('websocket only', { status: 426 });
      if (!this.ep) return new Response('not found', { status: 404 });
      return this.join(req);
    }
    if (url.pathname === '/bddoc') return this.ep ? Response.json(this.doc()) : new Response('null', { status: 404 });
    if (url.pathname === '/bdseed' && req.method === 'POST') {
      // 最初の中身を入れる（1 回だけ）
      if (this.ep) return Response.json({ ok: false, r: 'have' });
      const d = await req.json(), all = {};
      for (const [k, i] of Object.entries(d.items || {})) if (KEY.test(k) && i !== null && okVal(k, i)) all[k] = [1, i];
      for (const [k, i] of Object.entries(d.to || {})) if (KEY.test('t:' + k) && i !== null && okVal('t:' + k, i)) all['t:' + k] = [1, i];
      const s = JSON.stringify(all);
      if (s.length > MAX_DOC || Object.keys(all).length > MAX_ITEMS) return Response.json({ ok: false, r: 'big' });
      this.ctx.storage.transactionSync(() => { this.sql.exec('DELETE FROM bd_log'); this.row({ ep: crypto.randomUUID(), v: 1, all }); });
      this.load();
      return Response.json({ ok: true, n: Object.keys(all).filter((k) => !k.startsWith('t:')).length });
    }
    if (url.pathname === '/bdwipe' && req.method === 'POST') {
      // ボードを削除した（メンバーの操作だけ。API が確かめてから呼ぶ）
      this.tell({ k: 'del' });
      for (const w of this.others(null)) { try { w.close(4004, 'del'); } catch { /* 閉じている */ } }
      clearTimeout(this.timer);
      this.sql.exec('DELETE FROM bd_log');
      this.load();
      return Response.json({ ok: true });
    }
    return new Response('not found', { status: 404 });
  }

  join(req) {
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    const L = this.others(server).map((w) => w.deserializeAttachment()), id = 1 + Math.max(0, ...L.map((a) => a.id));
    const att = { bd: 1, id, w: req.headers.get('x-write') === 'edit', u: req.headers.get('x-pid') || '', n: decodeURIComponent(req.headers.get('x-name') || '').slice(0, 40), s: null };
    server.serializeAttachment(att);
    this.send(server, { k: 'hello', id, w: att.w, peers: L.map((a) => this.peer(a)) });
    this.tell({ k: 'aw', ...this.peer(att) }, server);
    return new Response(null, { status: 101, webSocket: client });
  }

  message(ws, data) {
    if (typeof data !== 'string' || data.length > MAX_MSG) { this.send(ws, { k: 'deny', r: 'big' }); return; }
    const att = ws.deserializeAttachment();
    let m;
    try { m = JSON.parse(data); } catch { return; }
    if (!m || typeof m !== 'object' || !this.ep) return;
    if (m.k === 'hi') {
      // 知らない番号のものだけを、大きすぎない分に分けて送る
      const full = m.ep !== this.ep || !(m.v > 0) || m.v > this.v || (m.v > this.pv && m.v < this.pv + GAP);
      let ch = [], z = 0;
      const out = (end) => { try { ws.send(`{"k":"doc","ep":${JSON.stringify(this.ep)},"v":${this.v},"full":${full},"end":${end},"ch":{${ch.join(',')}}}`); } catch { /* 閉じている */ } ch = []; z = 0; };
      for (const [k, x] of this.m) {
        if (full ? x.j === null : x.v <= m.v) continue;
        if (z && z + (x.j || '').length > PART) out(false);
        ch.push(JSON.stringify(k) + ':' + x.j);
        z += (x.j || '').length;
      }
      out(true);
      return;
    }
    if (m.k === 'op') {
      if (!att.w) { this.send(ws, { k: 'deny', r: 'perm', n: m.n }); return; }
      const E = m.ch && typeof m.ch === 'object' ? Object.entries(m.ch) : [], ch = {};
      let size = this.size, n = this.n;
      for (const [k, i] of E) {
        if (!KEY.test(k) || !okVal(k, i)) { this.send(ws, { k: 'deny', r: 'bad', n: m.n }); return; }
        const j = i === null ? null : JSON.stringify(i), o = this.m.get(k);
        if (j && j.length > MAX_ITEM) { this.send(ws, { k: 'deny', r: 'big', n: m.n }); return; }
        size += (j || '').length - ((o && o.j) || '').length;
        n += (j ? 1 : 0) - (o && o.j ? 1 : 0);
        ch[k] = i;
      }
      if ((size > MAX_DOC && size > this.size) || (n > MAX_ITEMS && n > this.n)) { this.send(ws, { k: 'deny', r: 'big', n: m.n }); return; }
      this.v++;
      for (const k in ch) { this.set(k, this.v, ch[k] === null ? null : JSON.stringify(ch[k])); this.pend[k] = ch[k]; }
      this.tell({ k: 'op', v: this.v, by: att.id, ch }, ws);
      // 受け取った順がわかるように、すぐに知らせる（got）。保存できたら ok
      this.send(ws, { k: 'got', n: m.n, v: this.v });
      this.acks.push([ws, m.n]);
      if (!this.timer) this.timer = setTimeout(() => this.flush(), HOLD);
      return;
    }
    if (m.k === 'aw') {
      if (JSON.stringify(m.s ?? null).length > MAX_STATE) return;
      att.s = m.s ?? null;
      ws.serializeAttachment(att);
      this.tell({ k: 'aw', ...this.peer(att) }, ws);
      return;
    }
    // 名前を変えた（保存は D1。API が先に済ませている）
    if (m.k === 'nm' && att.w && typeof m.t === 'string') this.tell({ k: 'nm', t: m.t.slice(0, 60) }, ws);
  }

  gone(ws) {
    const att = ws.deserializeAttachment();
    this.flush();
    this.tell({ k: 'gone', id: att.id }, ws);
  }
}
