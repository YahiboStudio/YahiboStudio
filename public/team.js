/* チームで使うための共有（Cloudflare Pages Functions ＋ D1）
   claude.ai の window.claude（db・user・room・downloads）と同じ形を、/api/ につないで作る。
   サーバーがない・D1 がつながっていないときは何もしない（index.html のテストモードで動く）
   - Microsoft アカウントでのログイン（ある場合）：PKCE でコードを受け取り、ID トークンをサーバーで確かめる
   - ゲスト：URL の ?v=キー で、閲覧だけ
   - collab.js（同時編集）に、api・プロジェクト・自分を window.YSW で渡す */
(function () {
  if (window.claude) return;
  var CFG = null;
  function ping() {
    try { var x = new XMLHttpRequest(); x.open('GET', '/api/ping', false); x.send(); if (x.status !== 200) return false; CFG = JSON.parse(x.responseText); return CFG.ok; } catch (e) { return false; }
  }
  if (!ping()) return;
  window.__yswServer = true;

  /* この端末の pid と合い言葉（ブラウザの中に保存。消すと別の人になる） */
  function rnd(n) { var c = 'abcdefghijkmnpqrstuvwxyz23456789', a = new Uint8Array(n), s = ''; crypto.getRandomValues(a); for (var i = 0; i < n; i++) s += c[a[i] % c.length]; return s; }
  var ID;
  try { ID = JSON.parse(localStorage.getItem('ysw.team') || 'null'); } catch (e) {}
  if (!ID || !ID.pid || !ID.tok) { ID = { pid: 'u' + rnd(15), tok: rnd(32), name: '' }; try { localStorage.setItem('ysw.team', JSON.stringify(ID)); } catch (e) {} }

  /* プロジェクト：?p=ID（なければ main）。ゲストのキー：?v= */
  var PJ = 'main', VIEW = '';
  try {
    var qs = new URLSearchParams(location.search), q = qs.get('p'), v = qs.get('v');
    if (q && /^[A-Za-z0-9_-]{1,40}$/.test(q)) PJ = q;
    if (v && /^[a-z0-9]{8,64}$/.test(v)) VIEW = v;
  } catch (e) {}
  function api(path, body) {
    if (/^(sync|write|presence|ticket|share|thumb|store|hist)/.test(path)) path = 'p/' + PJ + '/' + path;
    var o = { method: body ? 'POST' : 'GET', headers: { 'x-pid': ID.pid, 'x-tok': ID.tok }, cache: 'no-store' };
    if (VIEW) o.headers['x-view'] = VIEW;
    if (body) { o.headers['content-type'] = 'application/json'; o.body = JSON.stringify(body); if (o.body.length < 60000) o.keepalive = true; }
    return fetch('/api/' + path, o).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok) throw new Error(j.error || ('HTTP ' + r.status)); return j; });
    });
  }

  /* 手元の写し：path → data */
  var CACHE = {}, VER = 0, MEMBER = null, LISTEN = [], PEERS = [], PEER_CB = [], first = null, timer = null;
  function fire() { LISTEN.slice().forEach(function (f) { try { f(); } catch (e) { console.error(e); } }); }
  function apply(docs) { docs.forEach(function (d) { if (d.data == null) delete CACHE[d.path]; else CACHE[d.path] = d.data; }); }
  function sync() {
    return api('sync?since=' + VER).then(function (j) {
      /* メンバーになったら、全部を取り直す */
      if (MEMBER === false && j.member) { MEMBER = true; VER = 0; return sync(); }
      MEMBER = j.member;
      window.__yswGuest = !!j.guest;
      apply(j.docs); VER = j.ver;
      PEERS = j.peers || [];
      if (j.docs.length) { idle = 0; fire(); }
      PEER_CB.forEach(function (f) { f({ peers: PEERS }); });
    });
  }
  /* 取りに来る間隔（D1 とサーバーの使用枠を減らす。docs/cloud-storage-plan.md の段階 0）：
     - 同時編集（collab.js）がつながっているとき：中身は同時編集で届くので、メンバー・履歴などだけ 30 秒ごと（10 分変わらなければ 60 秒ごと）
     - つながっていないとき：1.5 秒ごと。変わらない時間が続くと、だんだん 6 秒、10 分ほどで 15 秒まで延ばす（自分が操作したら戻す）
     - 見ていないとき（ほかのタブ・最小化）：2 分ごと（見えるようになったら、すぐ取りに行く） */
  var idle = 0;
  function every() {
    if (document.hidden) return 120000;
    if (window.YSWC && YSWC.active && YSWC.active()) return idle > 20 ? 60000 : 30000;
    return Math.min(idle > 150 ? 15000 : 6000, 1500 + Math.floor(idle / 20) * 1500);
  }
  function loop() { clearTimeout(timer); timer = setTimeout(function () { idle++; sync().catch(function () {}).then(loop); }, every()); }
  ['keydown', 'pointerdown'].forEach(function (t) { addEventListener(t, function () { if (idle > 20 && first) { idle = 0; loop(); } idle = 0; }, true); });
  function ready() { if (!first) { first = sync().then(loop); } return first; }
  document.addEventListener('visibilitychange', function () { if (!document.hidden && first) { sync().catch(function () {}); } });

  function snap(path) { var v = CACHE[path]; return { id: path.split('/').pop(), exists: v !== undefined, data: function () { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); } }; }
  function write(b) {
    if (window.__yswInvite) { b.invite = window.__yswInvite; }
    return api('write', b).then(function (j) {
      if (j.data == null) delete CACHE[j.path]; else CACHE[j.path] = j.data;
      idle = 0; fire(); return j;
    });
  }
  function doc(p) {
    return {
      get: function () { return ready().then(function () { return snap(p); }); },
      set: function (o) { return write({ op: 'set', path: p, data: o }).then(function () {}); },
      update: function (o) { return write({ op: 'update', path: p, data: o }).then(function () {}); },
      delete: function () { return write({ op: 'delete', path: p }).then(function () {}); },
      onSnapshot: function (cb) {
        var last;
        function run() { var j = JSON.stringify(CACHE[p] === undefined ? null : CACHE[p]); if (last !== undefined && j === last) return; last = j; cb(snap(p)); }
        LISTEN.push(run); ready().then(run);
        return function () { LISTEN = LISTEN.filter(function (f) { return f !== run; }); };
      }
    };
  }
  function col(c, ord, lim) {
    function list() {
      var pf = c + '/', o = [];
      Object.keys(CACHE).forEach(function (k) { if (k.indexOf(pf) === 0 && k.slice(pf.length).indexOf('/') < 0) o.push(snap(k)); });
      if (ord) o.sort(function (a, b) { var x = a.data()[ord[0]], y = b.data()[ord[0]]; return (x < y ? -1 : x > y ? 1 : 0) * (ord[1] === 'desc' ? -1 : 1); });
      return lim ? o.slice(0, lim) : o;
    }
    return {
      get: function () { return ready().then(function () { return { docs: list() }; }); },
      add: function (o) { return write({ op: 'add', path: c, data: o }).then(function (j) { return { id: j.path.split('/').pop() }; }); },
      orderBy: function (f, d) { return col(c, [f, d], lim); },
      limit: function (n) { return col(c, ord, n); },
      onSnapshot: function (cb) {
        var last;
        function run() { var d = list(), j = JSON.stringify(d.map(function (x) { return [x.id, x.data()]; })); if (last !== undefined && j === last) return; last = j; cb({ docs: d }); }
        LISTEN.push(run); ready().then(run);
        return function () { LISTEN = LISTEN.filter(function (f) { return f !== run; }); };
      }
    };
  }
  var mine = null;
  /* 自分がいることを知らせる（30 秒ごと。見ていないときと、同時編集でつながっているとき（同時編集で知らせる）は送らない） */
  function beat() { if (mine != null && MEMBER && !document.hidden && !(window.YSWC && YSWC.active && YSWC.active())) api('presence', { p: mine }).catch(function () {}); }
  setInterval(beat, 30000);
  var room = {
    presence: function (p) { mine = p; beat(); return Promise.resolve(); },
    onPeers: function (f) { PEER_CB.push(f); setTimeout(function () { f({ peers: PEERS }); }, 0); return function () { PEER_CB = PEER_CB.filter(function (x) { return x !== f; }); }; }
  };
  var downloads = {
    save: function (o) {
      return new Promise(function (res) {
        var d = o.data, b = d instanceof Blob ? d : new Blob([d], { type: o.mimeType || 'application/octet-stream' }), a = document.createElement('a');
        a.href = URL.createObjectURL(b); a.download = o.filename; document.body.appendChild(a); a.click();
        setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500); res();
      });
    }
  };
  var C = {
    db: function () { return { doc: doc, collection: function (c) { return col(c); } }; },
    user: function () { return { id: function () { return Promise.resolve(ID.pid); }, me: function () { return Promise.resolve({ name: ID.name || '' }); } }; },
    room: function () { return room; },
    downloads: function () { return downloads; }
  };
  window.claude = { use: function (n) { return Promise.resolve(C[n] ? C[n]() : null); } };

  /* ---------- Yahibo アカウント：Microsoft・Google でのログイン ---------- */
  var AUTH = 'https://login.microsoftonline.com/common/oauth2/v2.0/';
  var GAUTH = 'https://accounts.google.com/o/oauth2/v2/auth';
  function b64u(buf) { var s = '', a = new Uint8Array(buf); for (var i = 0; i < a.length; i++) s += String.fromCharCode(a[i]); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
  function here() { return location.origin + location.pathname; }
  /* Entra・Google に登録するリダイレクト URI。Microsoft・Google とも /auth/（小さなページ。/scenario/ に値を渡す） */
  var REDIR = location.origin + '/auth/', GREDIR = REDIR;
  function okRet(ret) { return typeof ret === 'string' && /^\/[^\/\\]/.test(ret) ? ret : ''; }
  /* ログインの画面（Portal）を開く。ret：ログインのあとに戻る場所（このサイトの中のパス） */
  function login(ret) {
    if (window.__yswApp === 'desktop') { deskLogin(); return Promise.resolve(); }
    ret = okRet(ret) || (location.pathname + location.search);
    location.assign(location.origin + '/app/?login=1&ret=' + encodeURIComponent(ret));
    return Promise.resolve();
  }
  /* それぞれのサービスのログインに移る。link：ログインしたまま、今のアカウントにログインの方法を足す */
  function start(prov, ret, link) {
    var ver = rnd(64), st = rnd(24), nonce = rnd(24);
    ret = okRet(ret);
    try { sessionStorage.setItem('ysw.auth', JSON.stringify({ prov: prov, ver: ver, st: st, nonce: nonce, back: location.search, ret: ret, link: !!link })); } catch (e) {}
    if (prov === 'google') {
      var g = new URLSearchParams({ client_id: CFG.googleId, response_type: 'id_token', redirect_uri: GREDIR, response_mode: 'fragment', scope: 'openid email profile', state: st, nonce: nonce, prompt: 'select_account' });
      location.assign(GAUTH + '?' + g.toString());
      return;
    }
    crypto.subtle.digest('SHA-256', new TextEncoder().encode(ver)).then(function (h) {
      var p = new URLSearchParams({ client_id: CFG.clientId, response_type: 'code', redirect_uri: REDIR, response_mode: 'query', scope: 'openid profile email', state: st, nonce: nonce, code_challenge: b64u(h), code_challenge_method: 'S256', prompt: 'select_account' });
      location.assign(AUTH + 'authorize?' + p.toString());
    });
  }
  /* デスクトップ版の Scenario Writer の窓：ログインはいつものブラウザーでして、受け渡しのコード（/api/desk）で受け取る。
     Google はアプリの中のログインを断るため。受け取ったログインは、デスクトップ版の Portal とも共有する（/__ysw/acct） */
  /* ログインの画面の文（site/i18n/ja.json の login。scripts/build-site.mjs が入れ直す） */
  var LT = /*i18n:login*/{"title":"ログイン","withProvider":"{name} でログイン","noServer":"サーバーに接続できません","cancel":"キャンセル","inBrowser":"ブラウザでログインしています…","code":"確認コード","reopen":"ブラウザをもう一度開く","expiredRetry":"有効期限が切れました。もう一度ログインしてください","expired":"有効期限が切れました"}/*/i18n*/;
  function deskCode(c) { var x = c.slice(0, 6).toUpperCase(); return x.slice(0, 3) + '-' + x.slice(3); }
  function esc(t) { return String(t).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  function deskLogin() {
    var ps = [];
    if (CFG.clientId) ps.push(['ms', 'Microsoft']);
    if (CFG.googleId) ps.push(['google', 'Google']);
    var old = document.getElementById('ysw-desk'); if (old) old.remove();
    var ov = document.createElement('div'); ov.id = 'ysw-desk';
    ov.style.cssText = 'position:fixed;inset:0;z-index:99998;background:rgba(0,0,0,.45);display:flex;align-items:center;justify-content:center;font:14px system-ui,sans-serif';
    var box = document.createElement('div');
    box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-label', LT.title);
    box.style.cssText = 'background:#fff;color:#1d1d1f;border-radius:12px;padding:22px;width:min(340px,calc(100vw - 32px));box-shadow:0 12px 40px rgba(0,0,0,.3);display:flex;flex-direction:column;gap:10px';
    ov.appendChild(box); document.body.appendChild(ov);
    var B = 'padding:9px 12px;border-radius:8px;border:1px solid #c9c9cf;background:#fff;color:inherit;font:inherit;cursor:pointer';
    var P = B + ';background:#1473e6;border-color:#1473e6;color:#fff';
    var code = '', prov = '', timer = 0;
    function close() { clearTimeout(timer); code = ''; ov.remove(); }
    function pick(err) {
      code = ''; clearTimeout(timer);
      box.innerHTML = '<h2 style="margin:0 0 4px;font-size:17px">' + LT.title + '</h2>' +
        ps.map(function (p) { return '<button type="button" data-p="' + p[0] + '" style="' + P + '">' + LT.withProvider.replace('{name}', p[1]) + '</button>'; }).join('') +
        (ps.length ? '' : '<div>' + LT.noServer + '</div>') +
        '<div role="alert" style="color:#d7373f;min-height:1em">' + esc(err || '') + '</div>' +
        '<button type="button" data-x style="' + B + '">' + LT.cancel + '</button>';
    }
    function openB() { window.open(location.origin + '/app/?desk=' + code + '&prov=' + prov, '_blank'); }
    function wait(p) {
      prov = p; code = rnd(40);
      openB();
      box.innerHTML = '<h2 style="margin:0 0 4px;font-size:17px">' + LT.title + '</h2>' +
        '<div role="status" style="color:#6e6e73">' + LT.inBrowser + '</div>' +
        '<div style="display:flex;flex-direction:column;align-items:center;gap:2px;padding:10px;background:#f2f2f5;border-radius:8px"><span style="font-size:12px;color:#6e6e73">' + LT.code + '</span><b style="font-size:24px;letter-spacing:.12em">' + deskCode(code) + '</b></div>' +
        '<div role="alert" style="color:#d7373f;min-height:1em"></div>' +
        '<button type="button" data-r style="' + B + '">' + LT.reopen + '</button>' +
        '<button type="button" data-x style="' + B + '">' + LT.cancel + '</button>';
      poll(code, Date.now() + 600000);
    }
    function poll(c, end) {
      timer = setTimeout(function () {
        if (code !== c) return;
        if (Date.now() > end) { pick(LT.expiredRetry); return; }
        fetch('/api/desk?c=' + c, { cache: 'no-store' }).then(function (r) {
          return r.json().catch(function () { return {}; }).then(function (j) {
            if (code !== c) return;
            if (r.status === 410) { pick(j.error || LT.expired); return; }
            if (!r.ok || j.wait || !j.pid || !j.tok) { poll(c, end); return; }
            ID = { pid: j.pid, tok: j.tok, name: j.name || '', email: j.email || '', ms: true, prov: j.prov || prov };
            try { localStorage.setItem('ysw.team', JSON.stringify(ID)); localStorage.setItem('ysw.desklast', j.tok); } catch (e) {}
            close();
            /* デスクトップ版の Portal と共有する（Rust がこの移動を止めて受け取る） */
            location.href = location.origin + '/__ysw/acct?d=' + encodeURIComponent(JSON.stringify({ pid: ID.pid, tok: ID.tok, name: ID.name, email: ID.email, prov: ID.prov }));
            setTimeout(function () { location.reload(); }, 300);
          });
        }, function () { if (code === c) poll(c, end); });
      }, 2000);
    }
    box.addEventListener('click', function (e) {
      var t = e.target.closest && e.target.closest('button'); if (!t) return;
      if (t.hasAttribute('data-x')) close();
      else if (t.hasAttribute('data-r')) openB();
      else if (t.getAttribute('data-p')) wait(t.getAttribute('data-p'));
    });
    ov.addEventListener('keydown', function (e) { if (e.key === 'Escape') close(); });
    pick();
    var f = box.querySelector('button'); if (f) f.focus();
  }
  function logout() {
    return api('logout', {}).catch(function () {}).then(function () {
      ID = { pid: 'u' + rnd(15), tok: rnd(32), name: '' };
      try { localStorage.setItem('ysw.team', JSON.stringify(ID)); } catch (e) {}
      location.reload();
    });
  }
  /* ID トークンをサーバーで確かめる。アカウントがなければ、Portal の作成の画面に移る */
  function done(a, idt, back) {
    api('login', { prov: a.prov || 'ms', id_token: idt, nonce: a.nonce, link: !!a.link })
      .then(function (j) {
        if (j.signup) {
          try { sessionStorage.setItem('ysw.signup', JSON.stringify({ prov: j.prov, id_token: idt, nonce: a.nonce, name: j.name || '', email: j.email || '', ret: a.ret || '' })); } catch (e) {}
          back = location.origin + '/app/?signup=1';
          return;
        }
        if (j.linked) { try { sessionStorage.setItem('ysw.linked', a.prov || 'ms'); } catch (e) {} return; }
        ID = { pid: j.pid, tok: j.tok, name: j.name || '', email: j.email || '', ms: true, prov: j.prov || 'ms' };
        try { localStorage.setItem('ysw.team', JSON.stringify(ID)); } catch (e) {}
      })
      .catch(function (e) { try { sessionStorage.setItem('ysw.authErr', String(e && e.message || e)); } catch (x) {} })
      .then(function () { location.replace(back); });
  }
  /* ログインから戻ってきたとき：Microsoft はコードを ID トークンに換える。Google は # に ID トークンが付いてくる */
  function finish() {
    var qs = new URLSearchParams(location.search), hs = new URLSearchParams(location.hash.replace(/^#/, ''));
    var g = hs.get('id_token') || (hs.get('error') && hs.get('state'));
    var code = qs.get('code'), err = qs.get('error');
    if (!code && !err && !g) return false;
    var a = null;
    try { a = JSON.parse(sessionStorage.getItem('ysw.auth') || 'null'); sessionStorage.removeItem('ysw.auth'); } catch (e) {}
    if (!a || (g ? hs.get('state') : qs.get('state')) !== a.st) return false;
    var back = a.ret ? location.origin + a.ret : here() + (a.back || '');
    if (g) {
      history.replaceState(null, '', location.pathname + location.search);
      if (!hs.get('id_token')) { location.replace(back); return true; }
      done(a, hs.get('id_token'), back);
      return true;
    }
    if (err) { location.replace(back); return true; }
    var body = new URLSearchParams({ client_id: CFG.clientId, grant_type: 'authorization_code', code: code, redirect_uri: REDIR, code_verifier: a.ver, scope: 'openid profile email' });
    fetch(AUTH + 'token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: body.toString() })
      .then(function (r) { return r.json(); })
      .then(function (t) { if (!t.id_token) throw new Error(t.error_description || 'token'); done(a, t.id_token, back); })
      .catch(function (e) { try { sessionStorage.setItem('ysw.authErr', String(e && e.message || e)); } catch (x) {} location.replace(back); });
    return true;
  }
  /* Portal のログインの画面から：?login=1&prov=ms|google&ret=/app/（&link=1 でログインの方法を足す） */
  var canMs = !!CFG.clientId, canG = !!CFG.googleId;
  try {
    var lq = new URLSearchParams(location.search), lp = lq.get('prov') || 'ms';
    if (lq.get('login') === '1' && !lq.get('code') && ((lp === 'google' && canG) || (lp !== 'google' && canMs))) {
      window.claude = { use: function () { return new Promise(function () {}); } };
      start(lp === 'google' ? 'google' : 'ms', lq.get('ret') || '', lq.get('link') === '1');
      return;
    }
  } catch (e) {}
  if ((canMs || canG) && finish()) {
    /* 戻り先に移るまで、画面を始めない */
    window.claude = { use: function () { return new Promise(function () {}); } };
    return;
  }
  var authErr = null;
  try { authErr = sessionStorage.getItem('ysw.authErr'); sessionStorage.removeItem('ysw.authErr'); } catch (e) {}

  window.YSW = {
    api: api, pj: PJ, view: VIEW, ws: !!CFG.ws,
    portal: location.origin + '/app/',
    me: function () { return { pid: ID.pid, name: ID.name || '', email: ID.email || '', ms: !!ID.ms }; },
    canLogin: canMs || canG, login: login, logout: logout, authErr: authErr,
    guest: function () { return !!window.__yswGuest; }
  };
})();
