// Matsuko Editor の同時編集の部屋（ファイルごとに 1 つ。部屋の名前は edit/<プロジェクト>/<保存先>/<ファイル>）
// Scenario Writer の部屋（index.js の Room）とは、名前も保存する表も別
// - 文字のメッセージ（JSON）：参加・つながっている人・同期の合図
// - バイト列のメッセージ：先頭の 1 バイトが 0 なら Yjs の更新、1 なら素材のファイルの一部
// - 素材のファイルは、持っている人から、頼んだ人へ渡すだけ（保存しない。[1][相手の番号 4 バイト][頼みの番号 4 バイト][中身]）
// - 1 人だけのあいだは、中身を受け取らない。2 人目が来たら、先にいる人が中身を入れる（seed）
// - 全員が抜けて 1 分たったら、中身を消す（作品の保存先は、あくまでクラウドのファイル）
import * as Y from 'yjs';

const MAX_MSG = 8 * 1024 * 1024;
const MAX_DOC = 24 * 1024 * 1024;
const MAX_STATE = 1200; // 人ごとの状態（名前・再生ヘッド・選択）。WebSocket に付けて持つので小さくする
const PART = 1024 * 1024; // SQLite の 1 行に入る大きさ（2MB）より小さく分ける
const COMPACT_AT = 300;
const MAX_NOTE = 60000; // 人から人への伝言（素材の問い合わせ。サムネイルを含む）
const EMPTY_AFTER = 60000;
const HOLD = 5000; // 変更を保存する間隔。まとめて 1 回で書き、書き込みの回数を減らす
const HOLD_MAX = 512 * 1024; // これより多くたまったら、すぐ書く

const b64 = (u) => { let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s); };
const yjs = (u) => { const b = new Uint8Array(u.length + 1); b.set(u, 1); return b; };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export class EditRoom {
  constructor(ctx) {
    this.ctx = ctx;
    this.sql = ctx.storage.sql;
    this.pend = []; // まだ保存していない変更
    this.pendSize = 0;
    this.timer = 0;
    this.sql.exec('CREATE TABLE IF NOT EXISTS ed_upd (id INTEGER NOT NULL, part INTEGER NOT NULL, u BLOB NOT NULL, PRIMARY KEY (id, part))');
    this.sql.exec('CREATE TABLE IF NOT EXISTS ed_meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)');
    this.load();
  }

  load() {
    this.doc = new Y.Doc();
    this.size = 0;
    this.count = 0;
    this.next = 1;
    const m = this.sql.exec("SELECT v FROM ed_meta WHERE k = 'ep'").toArray()[0];
    this.ep = m ? m.v : '';
    let id = -1, parts = [];
    const put = () => {
      if (!parts.length) return;
      const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
      let o = 0;
      for (const p of parts) { all.set(p, o); o += p.length; }
      Y.applyUpdate(this.doc, all);
      this.size += all.length;
      this.count++;
      parts = [];
    };
    for (const r of this.sql.exec('SELECT id, u FROM ed_upd ORDER BY id, part')) {
      if (r.id !== id) { put(); id = r.id; }
      parts.push(new Uint8Array(r.u));
    }
    put();
    this.next = id < 0 ? 1 : id + 1;
  }

  insert(u) {
    const id = this.next++;
    for (let i = 0, n = 0; i < u.length; i += PART, n++) this.sql.exec('INSERT INTO ed_upd (id, part, u) VALUES (?, ?, ?)', id, n, u.slice(i, i + PART));
    this.count++;
    this.size += u.length;
  }

  store(u) {
    this.ctx.storage.transactionSync(() => {
      if (this.count < COMPACT_AT) { this.insert(u); return; }
      this.sql.exec('DELETE FROM ed_upd');
      this.count = 0;
      this.size = 0;
      this.insert(Y.encodeStateAsUpdate(this.doc));
    });
  }

  // ほかの人へはすぐ配り、保存は少し待ってまとめる。待っているあいだに部屋が止まっても、つなぎ直した人が足りない変更を送り返す（sync）
  hold(u) {
    this.pend.push(u);
    this.pendSize += u.length;
    if (this.pendSize > HOLD_MAX) this.flush();
    else if (!this.timer) this.timer = setTimeout(() => this.flush(), HOLD);
  }

  flush() {
    clearTimeout(this.timer);
    this.timer = 0;
    if (!this.pend.length) return;
    const u = this.pend.length > 1 ? Y.mergeUpdates(this.pend) : this.pend[0];
    this.pend = [];
    this.pendSize = 0;
    this.store(u);
  }

  setEp(v) {
    this.ep = v;
    if (v) this.sql.exec("INSERT INTO ed_meta (k, v) VALUES ('ep', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v", v);
    else this.sql.exec("DELETE FROM ed_meta WHERE k = 'ep'");
  }

  others(ws) { return this.ctx.getWebSockets().filter((w) => w !== ws && w.readyState === 1); }
  send(ws, o) { try { ws.send(o instanceof Uint8Array ? o : JSON.stringify(o)); } catch { /* 閉じている */ } }
  tell(o, except) { for (const w of this.others(except)) this.send(w, o); }
  byId(id) { return this.others(null).find((w) => (w.deserializeAttachment() || {}).id === id); }
  peer(a) { return { id: a.id, w: a.w, s: a.s || null }; }

  join(req) {
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    const seen = this.others(server).map((w) => w.deserializeAttachment()).filter(Boolean);
    // 番号は入った順。いちばん小さい、書ける人が、まとめ役（中身を入れる・ファイルのロックを持つ）
    const last = this.sql.exec("SELECT v FROM ed_meta WHERE k = 'n'").toArray()[0];
    const id = (last ? +last.v : 0) + 1;
    this.sql.exec("INSERT INTO ed_meta (k, v) VALUES ('n', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v", String(id));
    const att = { ed: 1, id, w: req.headers.get('x-write') === 'edit', s: null, seed: false, u: req.headers.get('x-pid') || '' };
    server.serializeAttachment(att);
    this.send(server, { k: 'hello', id, w: att.w, ep: this.ep, peers: seen.map((a) => this.peer(a)) });
    this.tell({ k: 'aw', ...this.peer(att) }, server);
    return new Response(null, { status: 101, webSocket: client });
  }

  message(ws, data) {
    const att = ws.deserializeAttachment();
    if (typeof data !== 'string') {
      const b = new Uint8Array(data);
      if (b[0] === 0) this.update(ws, att, b.slice(1));
      else if (b[0] === 1 && b.length > 9 && att.w) {
        const v = new DataView(b.buffer, b.byteOffset), to = this.byId(v.getUint32(1));
        if (to) { v.setUint32(1, att.id); this.send(to, b); }
      }
      return;
    }
    if (data.length > 200000) return;
    let m;
    try { m = JSON.parse(data); } catch { return; }
    if (!m || typeof m !== 'object') return;
    if (m.k === 'aw') {
      const s = JSON.stringify(m.s ?? null);
      if (new TextEncoder().encode(s).length > MAX_STATE) return;
      att.s = m.s ?? null;
      ws.serializeAttachment(att);
      this.tell({ k: 'aw', ...this.peer(att) }, ws);
      return;
    }
    if (m.k === 'cm') {
      // コメントを書いた・直した・消した：つながっている人に伝える（閲覧者も書ける。保存は D1）
      if (data.length <= 8000 && m.c && typeof m.c === 'object') this.tell({ k: 'cm', c: m.c }, ws);
      return;
    }
    if (m.k === 'to') {
      const to = data.length <= MAX_NOTE && this.byId(m.id);
      if (to) this.send(to, { k: 'from', id: att.id, m: m.m });
      return;
    }
    if (m.k === 'sync') {
      // 相手にないものを送り、こちらの状態を知らせる（相手は、こちらにないものを送り返す）
      if (!this.ep) return;
      let u;
      try { u = Y.encodeStateAsUpdate(this.doc, m.sv ? unb64(m.sv) : undefined); } catch { return; }
      this.send(ws, yjs(u));
      this.send(ws, { k: 'synced', ep: this.ep, sv: b64(Y.encodeStateVector(this.doc)) });
      return;
    }
    if (m.k === 'seed') {
      // 中身を入れる役は 1 人だけ
      const busy = this.others(ws).some((w) => (w.deserializeAttachment() || {}).seed);
      if (!att.w || this.ep || busy) return;
      att.seed = true;
      ws.serializeAttachment(att);
      this.send(ws, { k: 'seed' });
    }
  }

  update(ws, att, u) {
    if (!att.w) { this.send(ws, { k: 'deny', r: 'perm' }); return; }
    if (u.length > MAX_MSG || this.size + this.pendSize + u.length > MAX_DOC) {
      if (att.seed) { att.seed = false; ws.serializeAttachment(att); }
      this.send(ws, { k: 'deny', r: 'big' });
      return;
    }
    if (!this.ep && !att.seed) return;
    try { Y.applyUpdate(this.doc, u); } catch { this.send(ws, { k: 'deny', r: 'bad' }); return; }
    if (!att.seed) this.hold(u);
    else {
      this.store(u);
      att.seed = false;
      ws.serializeAttachment(att);
      this.setEp(crypto.randomUUID());
      for (const w of [ws, ...this.others(ws)]) this.send(w, { k: 'open', ep: this.ep });
      return;
    }
    this.tell(yjs(u), ws);
  }

  // 権限が変わった人の接続を切る。画面がつなぎ直して、新しい権限になる
  kick(pid) {
    if (!pid) return;
    for (const ws of this.others(null)) {
      if ((ws.deserializeAttachment() || {}).u !== pid) continue;
      try { ws.close(4003, 'perm'); } catch { /* 閉じている */ }
      this.gone(ws);
    }
  }

  gone(ws) {
    const att = ws.deserializeAttachment();
    const rest = this.others(ws);
    if (att) for (const w of rest) this.send(w, { k: 'gone', id: att.id });
    if (!rest.length) this.flush();
    if (!rest.length) return this.ctx.storage.setAlarm(Date.now() + EMPTY_AFTER);
  }

  alarm() {
    if (this.others(null).length) return;
    clearTimeout(this.timer);
    this.timer = 0;
    this.pend = [];
    this.pendSize = 0;
    this.sql.exec('DELETE FROM ed_upd');
    this.setEp('');
    this.load();
  }
}
