/* Scenario Writer：保存先のクラウド（MatsukoEditor の docs/account-plan.md の段階 5-2・5-3・5-5）
   - 管理者が「保存先」に OneDrive・Google ドライブを選ぶと、プロジェクトの中身（snap() の JSON）を、
     その管理者のクラウドの「Yahibo Studio」フォルダーに「<名前>.json」で保存する。決めたことはサーバーの stores の表（中身は置かない）
   - 保存する人：
     - OneDrive：保存先を決めた人（owner）の画面だけ
     - Google ドライブ：owner と、編集できるメンバー（閲覧者だけの人を除く）。管理者が Google ドライブでファイルをメンバーと共有し、
       メンバーは Google Picker でそのファイルを選ぶ（drive.file の権限で、選んだファイルだけを読み書きできるようになる）
   - 開いているあいだ、変わっていれば 2 分ごとと、画面を閉じる・切りかえるときに保存する。直前（2 分以内）にほかの人が保存していれば、その回は保存しない
   - 中身の受け渡しは今までどおり同時編集とサーバーで行う。サーバーの中身（D1・同時編集）は消さない（D1 の写しを送る間隔だけ延ばす：collab.js）
   - 「このサーバー」に戻すと、クラウドへの保存をやめる。クラウドのファイルは消さない
   - ログインの鍵は Matsuko Editor のブラウザ版と同じ（localStorage の matsuko.od・matsuko.gd）。サーバーには置かない
   - 画面（index.html）は、メンバーのページで YSWS.card(adm) を呼ぶだけ。保存・読み込み・同期の処理（snap・apply など）は変えない */
(function () {
  if (!window.YSW) return;
  var W = window, DIR = 'Yahibo Studio', EVERY = 2 * 60 * 1000;
  var NAME = { od: 'OneDrive', gd: 'Google ドライブ' };
  var CFG = null, ST = undefined, last = '', lastAt = 0, busy = false, warned = false, err = '';

  function now() { return Math.floor(Date.now() / 1000); }
  function J(n) { return /[A-Za-z]$/.test(n) ? n + ' ' : n; }
  function e(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function toast(m) { if (typeof W.toast === 'function') W.toast(m); }
  /* カードだけを書き換える（ページ全体を描き直さない。入力中の欄に触らないため） */
  function rerender() {
    bar();
    var el = document.querySelector('[data-sws-card]'); if (!el) return;
    var h = card(typeof W.hasR === 'function' && W.hasR('管理者'));
    if (el.outerHTML === h) return;
    if (!h) { el.remove(); return; }
    var t = document.createElement('div'); t.innerHTML = h; el.replaceWith(t.firstChild);
  }
  /* ログインが切れたとき：どのページでも、画面の下に「再ログイン」を出す（メンバーのページに戻らなくてよいように） */
  function bar() {
    var need = !!ST && err === 'LOGIN' && saver(), el = document.getElementById('sws-relog');
    if (!need) { if (el) el.remove(); return; }
    if (el) return;
    el = document.createElement('div'); el.id = 'sws-relog'; el.setAttribute('role', 'status');
    el.style.cssText = 'position:fixed;left:50%;bottom:16px;transform:translateX(-50%);z-index:9000;display:flex;gap:10px;align-items:center;flex-wrap:wrap;max-width:calc(100vw - 32px);padding:10px 14px;border-radius:10px;background:var(--bg2,#2a2a2e);color:var(--tx,#fff);border:1px solid var(--bd,#444);box-shadow:0 6px 24px rgba(0,0,0,.3);font-size:13px';
    el.innerHTML = '<span>' + e(J(NAME[ST.prov])) + 'のログインが切れました</span><button class="b" data-sws-login>再ログイン</button>';
    document.body.appendChild(el);
  }
  function rnd(n) { var c = 'abcdefghijkmnpqrstuvwxyz23456789', a = new Uint8Array(n), s = ''; crypto.getRandomValues(a); for (var i = 0; i < n; i++) s += c[a[i] % c.length]; return s; }
  function b64u(buf) { var s = '', b = new Uint8Array(buf); for (var i = 0; i < b.length; i++) s += String.fromCharCode(b[i]); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
  function load(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (x) { return null; } }
  function store(k, v) { try { if (v) localStorage.setItem(k, JSON.stringify(v)); else localStorage.removeItem(k); } catch (x) { } }
  /* ログインの戻り先：Microsoft・Google とも /auth/（Entra・Google に登録した小さなページ） */
  function redir() { return location.origin + '/auth/'; }
  function cfg() {
    if (CFG) return Promise.resolve(CFG);
    return fetch('/api/ping', { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (j) { CFG = { od: j.clientId || '', gd: j.googleId || '', key: j.gkey || '', gcode: !!j.gcode }; return CFG; });
  }

  /* ---------- ログイン（ポップアップ。Matsuko Editor の onedrive.ts・gdrive.ts と同じ形） ---------- */
  function popup(w, url, st) {
    return Promise.resolve(url).then(function (u) {
      w.location.href = u;
      return new Promise(function (ok, ng) {
        var t = setInterval(function () {
          if (w.closed) { clearInterval(t); ng(new Error('cancel')); return; }
          var href = ''; try { href = w.location.href; } catch (x) { return; }
          if (!href || href.indexOf(location.origin) !== 0) return;
          /* Google のコードは ? に、トークンと Microsoft のコードは # に入って戻る */
          var hs = new URLSearchParams((w.location.hash || '').replace(/^#/, ''));
          if (hs.get('state') !== st) hs = new URLSearchParams((w.location.search || '').replace(/^\?/, ''));
          if (hs.get('state') !== st) return;
          clearInterval(t); try { w.close(); } catch (x) { }
          if (hs.get('error')) ng(new Error(hs.get('error_description') || hs.get('error'))); else ok(hs);
        }, 100);
      });
    });
  }
  var OD_AUTH = 'https://login.microsoftonline.com/common/oauth2/v2.0/', OD_SCOPE0 = 'openid profile offline_access User.Read Files.ReadWrite';
  /* Matsuko Editor で、チームで共有されたファイルのために広げたログイン（all）はそのまま使う */
  function OD_SC() { return (load('matsuko.od') || {}).all ? OD_SCOPE0 + '.All' : OD_SCOPE0; }
  function odToken(p) {
    var body = new URLSearchParams(Object.assign({ client_id: CFG.od, scope: OD_SC() }, p));
    return fetch(OD_AUTH + 'token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: body }).then(function (r) { return r.json(); }).then(function (j) {
      if (!j.access_token) throw new Error(j.error_description || j.error || 'token');
      var old = load('matsuko.od') || {}, id = {};
      try { if (j.id_token) id = JSON.parse(decodeURIComponent(escape(atob(j.id_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))))); } catch (x) { }
      store('matsuko.od', { at: j.access_token, rt: j.refresh_token || old.rt, exp: now() + (j.expires_in || 3600), name: id.name || old.name || '', email: id.preferred_username || old.email || '', all: old.all || undefined });
      return j.access_token;
    });
  }
  function login(prov) {
    var st = prov + rnd(20);
    /* ポップアップは押した直後に開く（ブラウザが止めないように）。アドレスはあとで入れる */
    var w = W.open('', 'ysw-cloud', 'width=520,height=680');
    if (!w) { toast('ポップアップを許可してください'); return Promise.reject(new Error('popup')); }
    if (!CFG) { try { w.close(); } catch (x) { } return Promise.reject(new Error('設定を読み込めませんでした')); }
    if (prov === 'gd') {
      /* Matsuko Editor の core/gauth.ts と同じ形。サーバーにシークレットがあれば（gcode）、コードで受け取り、更新の鍵も持つ */
      var old = load('matsuko.gd') || {}, gv = rnd(64), code = CFG.gcode;
      return (code ? crypto.subtle.digest('SHA-256', new TextEncoder().encode(gv)).then(function (d) { return b64u(d); }) : Promise.resolve('')).then(function (ch) {
        var q = new URLSearchParams({ client_id: CFG.gd, redirect_uri: redir(), scope: 'openid email profile https://www.googleapis.com/auth/drive.file', state: st, include_granted_scopes: 'true' });
        if (code) { q.set('response_type', 'code'); q.set('access_type', 'offline'); q.set('code_challenge', ch); q.set('code_challenge_method', 'S256'); if (!old.rt) q.set('prompt', 'consent' + (old.email ? '' : ' select_account')); }
        else q.set('response_type', 'token');
        if (old.email) q.set('login_hint', old.email); else if (!q.get('prompt')) q.set('prompt', 'select_account');
        return popup(w, 'https://accounts.google.com/o/oauth2/v2/auth?' + q, st);
      }).then(function (hs) {
        if (!code) return { access_token: hs.get('access_token'), expires_in: +hs.get('expires_in') || 3600, scope: hs.get('scope') || '' };
        return fetch('/api/gtoken', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: hs.get('code'), verifier: gv }) }).then(function (r) {
          return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok || !j.access_token) throw new Error(j.desc || j.error || 'ログインできませんでした'); return j; });
        });
      }).then(function (j) {
        if (!/drive\.file/.test(j.scope || '')) throw new Error('Google ドライブへのアクセスが許可されていません');
        var at = j.access_token, exp = now() + (+j.expires_in || 3600);
        return fetch('https://www.googleapis.com/oauth2/v3/userinfo', { headers: { Authorization: 'Bearer ' + at } }).then(function (r) { return r.ok ? r.json() : {}; }).catch(function () { return {}; }).then(function (u) {
          var o = load('matsuko.gd') || {}, same = !u.email || !o.email || o.email === u.email;
          store('matsuko.gd', { at: at, exp: exp, rt: j.refresh_token || (same ? o.rt : undefined) || undefined, name: u.name || (same ? o.name : '') || '', email: u.email || (same ? o.email : '') || '' });
        });
      });
    }
    var ver = rnd(64);
    return crypto.subtle.digest('SHA-256', new TextEncoder().encode(ver)).then(function (dg) {
      var q2 = new URLSearchParams({ client_id: CFG.od, response_type: 'code', redirect_uri: redir(), response_mode: 'fragment', scope: OD_SC(), state: st, code_challenge: b64u(dg), code_challenge_method: 'S256', prompt: 'select_account' });
      return popup(w, OD_AUTH + 'authorize?' + q2, st);
    }).then(function (hs) { return odToken({ grant_type: 'authorization_code', code: hs.get('code'), redirect_uri: redir(), code_verifier: ver }); });
  }
  function user(prov) { var t = load(prov === 'gd' ? 'matsuko.gd' : 'matsuko.od'); return t && (prov === 'gd' ? t.email : t.rt) ? { name: t.name || '', email: t.email || '' } : null; }
  function ready(prov) { var t = load(prov === 'gd' ? 'matsuko.gd' : 'matsuko.od'); return prov === 'gd' ? !!(t && ((t.at && t.exp - 60 > now()) || (t.rt && CFG && CFG.gcode))) : !!(t && t.rt); }
  /* Google の鍵の更新（サーバーの /api/gtoken を通す。サーバーは何も保存しない） */
  var gref = null;
  function gRefresh(rt) {
    if (gref) return gref;
    gref = fetch('/api/gtoken', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ refresh_token: rt }) }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        var t = load('matsuko.gd') || {};
        if (!r.ok || !j.access_token) { if (r.status === 400) { delete t.rt; t.exp = 0; store('matsuko.gd', t); } throw new Error('LOGIN'); }
        store('matsuko.gd', Object.assign(t, { at: j.access_token, exp: now() + (+j.expires_in || 3600), rt: j.refresh_token || t.rt || rt }));
        return j.access_token;
      });
    });
    gref.then(function () { gref = null; }, function () { gref = null; });
    return gref;
  }
  function token(prov) {
    var t = load(prov === 'gd' ? 'matsuko.gd' : 'matsuko.od');
    if (t && t.at && t.exp - 60 > now()) return Promise.resolve(t.at);
    if (prov === 'od' && t && t.rt) return cfg().then(function () { return odToken({ grant_type: 'refresh_token', refresh_token: t.rt }); });
    if (prov === 'gd' && t && t.rt) return cfg().then(function () { if (!CFG.gcode) throw new Error('LOGIN'); return gRefresh(t.rt); });
    return Promise.reject(new Error('LOGIN'));
  }
  function ensure(prov) { return ready(prov) ? Promise.resolve() : login(prov); }

  /* ---------- クラウドに書く ---------- */
  function jsonOrThrow(r) { if (r.ok) return r.json(); return r.json().catch(function () { return {}; }).then(function (j) { if (r.status === 401) throw new Error('LOGIN'); throw new Error((r.status === 403 || r.status === 404 ? 'HTTP ' + r.status + '：' : '') + ((j.error && j.error.message) || 'HTTP ' + r.status)); }); }
  function q(v) { return "'" + String(v).replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'"; }
  /** 中身を保存する。fid があれば、そのファイルを書き換える。返すのは { fid } */
  function put(prov, fid, name, text) {
    return token(prov).then(function (at) {
      var A = { Authorization: 'Bearer ' + at };
      if (prov === 'od') {
        var url = fid ? 'https://graph.microsoft.com/v1.0/me/drive/items/' + encodeURIComponent(fid) + '/content'
          : 'https://graph.microsoft.com/v1.0/me/drive/root:/' + encodeURIComponent(DIR) + '/' + encodeURIComponent(name) + ':/content?@microsoft.graph.conflictBehavior=rename';
        return fetch(url, { method: 'PUT', headers: Object.assign({ 'content-type': 'application/json' }, A), body: text }).then(jsonOrThrow).then(function (j) { return { fid: j.id, name: j.name }; });
      }
      var API = 'https://www.googleapis.com/drive/v3', UP = 'https://www.googleapis.com/upload/drive/v3';
      if (fid) return fetch(UP + '/files/' + encodeURIComponent(fid) + '?uploadType=media&fields=id,name', { method: 'PATCH', headers: Object.assign({ 'content-type': 'application/json' }, A), body: text }).then(jsonOrThrow).then(function (j) { return { fid: j.id, name: j.name }; });
      return fetch(API + '/files?q=' + encodeURIComponent('name=' + q(DIR) + " and mimeType='application/vnd.google-apps.folder' and 'root' in parents and trashed=false") + '&fields=files(id)', { headers: A }).then(jsonOrThrow).then(function (j) {
        if (j.files && j.files.length) return j.files[0].id;
        return fetch(API + '/files?fields=id', { method: 'POST', headers: Object.assign({ 'content-type': 'application/json' }, A), body: JSON.stringify({ name: DIR, mimeType: 'application/vnd.google-apps.folder', parents: ['root'] }) }).then(jsonOrThrow).then(function (f) { return f.id; });
      }).then(function (dir) {
        var bd = 'ysw' + rnd(16);
        var body = '--' + bd + '\r\ncontent-type: application/json; charset=UTF-8\r\n\r\n' + JSON.stringify({ name: name, parents: [dir], mimeType: 'application/json' }) + '\r\n--' + bd + '\r\ncontent-type: application/json\r\n\r\n' + text + '\r\n--' + bd + '--';
        return fetch(UP + '/files?uploadType=multipart&fields=id,name', { method: 'POST', headers: Object.assign({ 'content-type': 'multipart/related; boundary=' + bd }, A), body: body }).then(jsonOrThrow).then(function (f) { return { fid: f.id, name: f.name }; });
      });
    });
  }
  function content() { return typeof W.snap === 'function' ? JSON.stringify(W.snap()) : ''; }
  function fileName() { var t = (W.S && W.S.plan && W.S.plan.title) || YSW.pj || 'project'; return String(t).replace(/[\\/:*?"<>|]/g, '_').trim().slice(0, 80) + '.json'; }

  /* ---------- Google Picker（共有されたファイルを、このアプリで使えるようにする） ---------- */
  function okKey() { return 'ysw.gdok.' + (ST && ST.fid); }
  function granted() { try { return !!(ST && ST.fid && localStorage.getItem(okKey()) === '1'); } catch (x) { return false; } }
  function grant(on) { try { if (on) localStorage.setItem(okKey(), '1'); else localStorage.removeItem(okKey()); } catch (x) { } }
  function writer() { return typeof W.myRoles === 'function' && W.myRoles().some(function (r) { return r !== '閲覧者'; }); }
  /** この画面が保存するか */
  function saver() { return !!ST && (ST.mine || (ST.prov === 'gd' && writer() && granted())); }
  var gapiP = null;
  function loadPicker() {
    if (gapiP) return gapiP;
    gapiP = new Promise(function (ok, ng) {
      var sc = document.createElement('script'); sc.src = 'https://apis.google.com/js/api.js'; sc.async = true;
      sc.onload = function () { W.gapi.load('picker', { callback: ok, onerror: function () { ng(new Error('Google Picker を読み込めませんでした')); } }); };
      sc.onerror = function () { gapiP = null; ng(new Error('Google Picker を読み込めませんでした')); };
      document.head.appendChild(sc);
    });
    return gapiP;
  }
  function pick() {
    var fid = ST.fid;
    return token('gd').then(function (at) {
      return loadPicker().then(function () {
        var P = W.google.picker;
        return new Promise(function (ok, ng) {
          var v = new P.DocsView(P.ViewId.DOCS).setIncludeFolders(false).setMode(P.DocsViewMode.LIST);
          if (typeof v.setFileIds === 'function') v.setFileIds(fid); else v.setQuery(ST.name || '');
          var b = new P.PickerBuilder().setOAuthToken(at).setAppId(String(CFG.gd).split('-')[0]).addView(v).setTitle('「' + (ST.name || '') + '」を選択').setLocale('ja')
            .setCallback(function (d) {
              if (d[P.Response.ACTION] === P.Action.PICKED) { var ids = (d[P.Response.DOCUMENTS] || []).map(function (x) { return x[P.Document.ID]; }); if (ids.indexOf(fid) >= 0) ok(); else ng(new Error('別のファイルが選ばれました')); }
              else if (d[P.Response.ACTION] === P.Action.CANCEL) ng(new Error('cancel'));
            });
          if (CFG.key) b.setDeveloperKey(CFG.key);
          b.build().setVisible(true);
        });
      });
    }).then(function () {
      /* 読めるか確かめる */
      return token('gd').then(function (at) { return fetch('https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(fid) + '?fields=id,capabilities/canEdit', { headers: { Authorization: 'Bearer ' + at } }); }).then(jsonOrThrow).then(function (j) {
        if (j.capabilities && j.capabilities.canEdit === false) throw new Error('このファイルを編集する権限がありません（Google ドライブの共有で「編集者」にしてもらってください）');
        grant(true); err = ''; toast('Google ドライブのファイルを使えるようにしました'); rerender();
      });
    });
  }
  function usePick() {
    var go = ready('gd') ? Promise.resolve() : login('gd');
    go.then(pick).catch(function (x) { var m = String(x && x.message || x); if (m !== 'cancel' && m !== 'popup') toast(m === 'LOGIN' ? 'もう一度 Google ドライブにログインしてください' : m); rerender(); });
  }

  /* ---------- 保存先（サーバーの stores） ---------- */
  function refresh() { return YSW.api('store').then(function (j) { ST = j.store || null; rerender(); return ST; }).catch(function () { }); }
  function saveNow(force) {
    if (!saver() || busy) return Promise.resolve();
    var txt = content(); if (!txt || (!force && txt === last)) return Promise.resolve();
    /* ほかの人が直前に保存していれば、その回は保存しない（中身は同時編集で同じになっている） */
    if (!force && ST.sby && ST.sby !== YSW.me().pid && Date.now() - (ST.saved || 0) < EVERY) { lastAt = Date.now(); return Promise.resolve(); }
    if (!ready(ST.prov)) { err = 'LOGIN'; if (!warned) { warned = true; rerender(); } return Promise.resolve(); }
    busy = true;
    return put(ST.prov, ST.fid, ST.name || fileName(), txt).then(function (r) {
      busy = false; last = txt; lastAt = Date.now(); err = ''; warned = false;
      var nf = r.fid !== ST.fid; ST.fid = r.fid; ST.saved = Date.now(); ST.sby = YSW.me().pid;
      return YSW.api('store', { saved: true, fid: nf ? r.fid : undefined }).catch(function () { });
    }).catch(function (x) { busy = false; err = String(x && x.message || x);
      /* 共有が解除された・ファイルがなくなった：もう一度選んでもらう */
      if (!ST.mine && /HTTP 40[34]|not found|permission/i.test(err)) grant(false); if (err === 'LOGIN') store(ST.prov === 'gd' ? 'matsuko.gd' : 'matsuko.od', Object.assign(load(ST.prov === 'gd' ? 'matsuko.gd' : 'matsuko.od') || {}, { exp: 0 })); rerender(); });
  }
  function choose(prov) {
    if (!prov) {
      if (!confirm('保存先を「このサーバー」に戻します。クラウドのファイルは削除しません。')) { rerender(); return; }
      YSW.api('store', { prov: null }).then(function () { ST = null; toast('保存先をこのサーバーに戻しました'); rerender(); }).catch(function (x) { toast(String(x.message || x)); rerender(); });
      return;
    }
    busy = true;
    ensure(prov).then(function () {
      var txt = content(), nm = fileName();
      return put(prov, null, nm, txt).then(function (r) {
        var u = user(prov) || {};
        return YSW.api('store', { prov: prov, fid: r.fid, name: r.name || nm, email: u.email || '' }).then(function () { last = txt; lastAt = Date.now(); err = ''; return refresh(); }).then(function () { toast(J(NAME[prov]) + 'の「' + DIR + '」に「' + (r.name || nm) + '」を保存しました'); });
      });
    }).catch(function (x) { var m = String(x && x.message || x); if (m !== 'cancel' && m !== 'popup') toast('保存先を変えられませんでした：' + m); }).then(function () { busy = false; rerender(); });
  }

  /** メンバーのページのカード */
  function card(adm) {
    if (!W.CB || !W.CB.on || W.CB.guest) return '';
    if (ST === undefined) return '<div data-sws-card hidden></div>';
    var nm = function (pid) { return W.CB.mem && W.CB.mem[pid] ? W.CB.mem[pid].name : ''; };
    var who = ST ? nm(ST.owner) : '';
    var cur = ST ? ST.prov : '';
    var h = '<div class="card" data-sws-card><b>保存先</b><div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:6px">';
    if (adm) h += '<select data-sws-prov aria-label="保存先" style="width:auto">' + [['', 'このサーバー'], ['od', 'OneDrive'], ['gd', 'Google ドライブ']].filter(function (o) { return !o[0] || (CFG && CFG[o[0]]); }).map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === cur ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select>';
    else h += '<span>' + (ST ? e(NAME[ST.prov]) : 'このサーバー') + '</span>';
    if (busy) h += '<span style="color:var(--mu)">保存しています…</span>';
    h += '</div>';
    if (ST) {
      h += '<div style="color:var(--mu);margin-top:6px">' + e(NAME[ST.prov]) + ' › ' + DIR + ' › ' + e(ST.name) + '</div>';
      var by = ST.sby && ST.sby !== ST.owner ? (ST.sby === YSW.me().pid ? '自分' : nm(ST.sby)) : '';
      h += '<div style="color:var(--mu)">ファイルの持ち主：' + e(ST.mine ? '自分' + (ST.email ? '（' + ST.email + '）' : '') : who || '管理者') + (ST.saved ? '・最後の保存：' + e(new Date(ST.saved).toLocaleString()) + (by ? '（' + e(by) + '）' : '') : '') + '</div>';
      var bt = [];
      if (ST.mine && ST.prov === 'gd' && ST.fid) bt.push('<a class="b" href="https://drive.google.com/file/d/' + encodeURIComponent(ST.fid) + '/view" target="_blank" rel="noopener">Google ドライブで共有</a>');
      if (saver()) bt.push(ready(ST.prov) ? '<button class="b" data-sws-save>今すぐ保存</button>' : '<button class="b" data-sws-login>' + (user(ST.prov) ? '再ログイン' : e(J(NAME[ST.prov])) + 'にログイン') + '</button>');
      else if (ST.prov === 'gd' && writer() && ST.fid) bt.push('<button class="b" data-sws-pick>共有されたファイルを選択</button>');
      if (bt.length) h += '<div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap;align-items:center">' + bt.join('') + '</div>';
      if (saver() && err && err !== 'LOGIN') h += '<div style="color:var(--er,#e5484d);margin-top:6px">保存できませんでした：' + e(err) + '</div>';
    }
    return h + '</div>';
  }

  document.addEventListener('change', function (ev) {
    var s = ev.target.closest && ev.target.closest('[data-sws-prov]'); if (!s) return;
    if (typeof W.hasR !== 'function' || !W.hasR('管理者')) return;
    choose(s.value);
  });
  document.addEventListener('click', function (ev) {
    var b = ev.target.closest && ev.target.closest('[data-sws-save],[data-sws-login],[data-sws-pick]'); if (!b || !ST) return;
    if (b.hasAttribute('data-sws-pick')) { usePick(); return; }
    if (!saver()) return;
    if (b.hasAttribute('data-sws-login')) { login(ST.prov).then(function () { err = ''; warned = false; rerender(); return saveNow(true); }).then(function () { if (!err) toast('保存しました'); }).catch(function (x) { var m = String(x && x.message || x); if (m !== 'cancel' && m !== 'popup') toast('ログインできませんでした：' + m); }); return; }
    saveNow(true).then(function () { if (!err) toast('保存しました'); rerender(); });
  });
  document.addEventListener('visibilitychange', function () { if (document.hidden) saveNow(false); });
  addEventListener('pagehide', function () { saveNow(false); });

  /* 共同作業が始まったら、保存先を読む。そのあと、変わっていれば 2 分ごとに保存する */
  var started = false;
  setInterval(function () {
    if (!W.CB || !W.CB.on || W.CB.guest) return;
    if (!started) { started = true; cfg().catch(function () { }); refresh(); setInterval(refresh, 5 * 60 * 1000); return; }
    if (saver() && Date.now() - lastAt >= EVERY) {
      /* 保存する前に、ほかの人が直前に保存していないかを読む */
      if (ST.mine && ST.prov === 'od') saveNow(false); else refresh().then(function () { saveNow(false); });
    }
  }, 5000);

  /* ---------- 保存の画面（Scenario Writer の「名前を付けて保存」「開く」）：クラウドの「Scenario Writer」フォルダーのファイル ----------
     チームの自動保存（上の put・DIR）とは別。中身はプロジェクトファイル（.swdx）を、そのまま読み書きする */
  var FDIR = 'Scenario Writer', GAPI = 'https://www.googleapis.com/drive/v3', GUP = 'https://www.googleapis.com/upload/drive/v3', GRAPH = 'https://graph.microsoft.com/v1.0/me/drive';
  var fdirId = {};
  function blobOrThrow(r) { if (r.ok) return r.blob(); if (r.status === 401) throw new Error('LOGIN'); throw new Error('HTTP ' + r.status); }
  function gdir(A, make) {
    if (fdirId.gd) return Promise.resolve(fdirId.gd);
    return fetch(GAPI + '/files?q=' + encodeURIComponent('name=' + q(FDIR) + " and mimeType='application/vnd.google-apps.folder' and 'root' in parents and trashed=false") + '&fields=files(id)&spaces=drive', { headers: A }).then(jsonOrThrow).then(function (j) {
      if (j.files && j.files.length) return (fdirId.gd = j.files[0].id);
      if (!make) return '';
      return fetch(GAPI + '/files?fields=id', { method: 'POST', headers: Object.assign({ 'content-type': 'application/json' }, A), body: JSON.stringify({ name: FDIR, mimeType: 'application/vnd.google-apps.folder', parents: ['root'] }) }).then(jsonOrThrow).then(function (f) { return (fdirId.gd = f.id); });
    });
  }
  function isProj(n) { return /\.(swdx|json)$/i.test(n || ''); }
  var files = {
    dir: FDIR,
    /** 使えるか：none（このサイトで使えない）・login（ログインしていない）・expired（接続が解除されている）・ok */
    state: function (prov) { return cfg().then(function (c) { if (!c[prov]) return 'none'; return ready(prov) ? 'ok' : user(prov) ? 'expired' : 'login'; }).catch(function () { return 'none'; }); },
    login: function (prov) { return cfg().then(function () { return login(prov); }); },
    /** 一覧：[{ id, name, mt, size }]（新しい順） */
    list: function (prov) {
      return token(prov).then(function (at) {
        var A = { Authorization: 'Bearer ' + at };
        if (prov === 'od') return fetch(GRAPH + '/root:/' + encodeURIComponent(FDIR) + ':/children?$top=500&$select=id,name,size,lastModifiedDateTime,file', { headers: A }).then(function (r) { if (r.status === 404) return { value: [] }; return jsonOrThrow(r); }).then(function (j) {
          return (j.value || []).filter(function (x) { return x.file && isProj(x.name); }).map(function (x) { return { id: x.id, name: x.name, mt: Date.parse(x.lastModifiedDateTime) || 0, size: x.size || 0 }; });
        });
        return gdir(A, false).then(function (d) {
          if (!d) return [];
          return fetch(GAPI + '/files?q=' + encodeURIComponent(q(d) + ' in parents and trashed=false') + '&fields=' + encodeURIComponent('files(id,name,size,modifiedTime)') + '&pageSize=500&spaces=drive', { headers: A }).then(jsonOrThrow).then(function (j) {
            return (j.files || []).filter(function (x) { return isProj(x.name); }).map(function (x) { return { id: x.id, name: x.name, mt: Date.parse(x.modifiedTime) || 0, size: +x.size || 0 }; });
          });
        });
      }).then(function (L) { return L.sort(function (a, b) { return b.mt - a.mt; }); });
    },
    /** 保存：同じ名前のファイルがあれば上書きする（id を渡したとき・一覧にあるとき）。返すのは { id, name } */
    put: function (prov, name, blob, id) {
      return token(prov).then(function (at) {
        var A = { Authorization: 'Bearer ' + at }, ct = { 'content-type': 'application/octet-stream' };
        if (prov === 'od') {
          var url = id ? GRAPH + '/items/' + encodeURIComponent(id) + '/content' : GRAPH + '/root:/' + encodeURIComponent(FDIR) + '/' + encodeURIComponent(name) + ':/content?@microsoft.graph.conflictBehavior=replace';
          if (blob.size <= 4000000) return fetch(url, { method: 'PUT', headers: Object.assign(ct, A), body: blob }).then(jsonOrThrow).then(function (j) { return { id: j.id, name: j.name }; });
          var su = id ? GRAPH + '/items/' + encodeURIComponent(id) + '/createUploadSession' : GRAPH + '/root:/' + encodeURIComponent(FDIR) + '/' + encodeURIComponent(name) + ':/createUploadSession';
          return fetch(su, { method: 'POST', headers: Object.assign({ 'content-type': 'application/json' }, A), body: JSON.stringify({ item: { '@microsoft.graph.conflictBehavior': 'replace' } }) }).then(jsonOrThrow).then(function (s) {
            var CH = 5 * 1024 * 1024 * 2, off = 0;
            var next = function () {
              var end = Math.min(off + CH, blob.size);
              return fetch(s.uploadUrl, { method: 'PUT', headers: { 'content-range': 'bytes ' + off + '-' + (end - 1) + '/' + blob.size }, body: blob.slice(off, end) }).then(function (r) {
                if (!r.ok && r.status !== 202) throw new Error('HTTP ' + r.status);
                off = end; return off < blob.size ? next() : r.json().then(function (j) { return { id: j.id, name: j.name }; });
              });
            };
            return next();
          });
        }
        if (id) return fetch(GUP + '/files/' + encodeURIComponent(id) + '?uploadType=media&fields=id,name', { method: 'PATCH', headers: Object.assign(ct, A), body: blob }).then(jsonOrThrow).then(function (j) { return { id: j.id, name: j.name }; });
        return gdir(A, true).then(function (d) {
          return fetch(GUP + '/files?uploadType=resumable&fields=id,name', { method: 'POST', headers: Object.assign({ 'content-type': 'application/json; charset=UTF-8' }, A), body: JSON.stringify({ name: name, parents: [d] }) }).then(function (r) {
            if (r.status === 401) throw new Error('LOGIN'); if (!r.ok) throw new Error('HTTP ' + r.status);
            return fetch(r.headers.get('location'), { method: 'PUT', body: blob }).then(jsonOrThrow);
          }).then(function (j) { return { id: j.id, name: j.name }; });
        });
      });
    },
    /** 読み込み：Blob を返す */
    get: function (prov, id) {
      return token(prov).then(function (at) {
        var url = prov === 'od' ? GRAPH + '/items/' + encodeURIComponent(id) + '/content' : GAPI + '/files/' + encodeURIComponent(id) + '?alt=media';
        return fetch(url, { headers: { Authorization: 'Bearer ' + at } }).then(blobOrThrow);
      });
    }
  };

  W.YSWS = {
    card: card,
    files: files,
    /** 保存先がクラウドか（collab.js が、D1 の写しを送る間隔を延ばすのに使う） */
    cloud: function () { return !!ST; }
  };
})();
