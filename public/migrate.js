/* ================================================================
   前のアドレス（yahibostudio.pages.dev）から新しいアドレス（yahibostudio.com）への引き継ぎと転送（W6・W7）
   ブラウザーの保存（localStorage・IndexedDB）はアドレスごとに分かれているので、前のアドレスのデータを新しいアドレスへ渡してから移る。
   役目は 3 つ（script の data-role）：
   - old：前のアドレスのページ（functions/_middleware.js が head のいちばん前に入れる）
       前の版のデスクトップ版の窓（window.__yswApp === 'desktop'）では何もしない（今までどおり動く）。
       それ以外は、読み込みを止めて新しいアドレスへ移す。このブラウザーにデータがあり、まだ渡していなければ ?ysw_moved=1 を付ける
   - in：新しいアドレスの、?ysw_moved=1 の付いたページ（同じく middleware が入れる）
       アプリが動き出す前に止めて「データを移す」を出す。押すと、前のアドレスの /migrate/ を小さな窓で開き、そこからデータを受け取る
   - src：前のアドレスの /migrate/（小さな窓）。このブラウザーの前のアドレスのデータを読んで、開いた窓（新しいアドレス）へ送る
   受け取る側は、新しいアドレスにすでにあるもの（同じ名前の設定・同じ鍵のデータ）は変えずに残す。前のアドレスのデータは消さない
   ================================================================ */
(function () {
  'use strict';
  var me = document.currentScript, role = me && me.getAttribute('data-role');
  var OLD = (me && me.getAttribute('data-old')) || 'https://yahibostudio.pages.dev';
  var NEW = (me && me.getAttribute('data-new')) || 'https://yahibostudio.com';
  var MOVED = 'ysw.moved', SKIP = 'ysw.migrate.skip';
  function ls(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function dbList() { return indexedDB.databases ? indexedDB.databases().catch(function () { return []; }) : Promise.resolve(null); }
  var CSS = ':root{color-scheme:dark light}body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;font:15px/1.7 system-ui,-apple-system,"Segoe UI","Hiragino Sans","Noto Sans JP",sans-serif;background:#141414;color:#e6e6e6}' +
    '@media (prefers-color-scheme:light){body{background:#f4f4f4;color:#1a1a1a}.bx{background:#fff!important}.sub{color:#555!important}.b2{background:#e6e6e6!important;color:#1a1a1a!important}}' +
    '.bx{max-width:460px;margin:24px;padding:28px 28px 24px;background:#1f1f1f;border-radius:10px;box-shadow:0 8px 32px rgba(0,0,0,.3)}h1{font-size:18px;margin:0 0 10px}p{margin:0 0 12px}.sub{color:#a8a8a8;font-size:13px}' +
    '.row{display:flex;gap:8px;flex-wrap:wrap;margin-top:18px}button{font:inherit;border:0;border-radius:6px;padding:8px 16px;cursor:pointer;background:#3b8eea;color:#fff}.b2{background:#2a2a2a;color:#e6e6e6}button:disabled{opacity:.5;cursor:default}' +
    '.st{margin-top:14px;font-size:13px;min-height:1.7em}.st.err{color:#f08a7a}';
  /** 読み込みを止めて、画面を差し替える（アプリが動き出して、保存を書き換えないように） */
  function takeOver(title, body) {
    try { window.stop(); } catch (e) {}
    document.documentElement.innerHTML = '<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + title + '</title><style>' + CSS + '</style></head><body>' + body + '</body>';
  }
  function target(extra) {
    var q = location.search.replace(/^\?/, '').split('&').filter(function (x) { return x && x.indexOf('ysw_moved=') !== 0; });
    if (extra) q.push(extra);
    return location.pathname + (q.length ? '?' + q.join('&') : '') + location.hash;
  }

  /* ---------- old：前のアドレスのページ ---------- */
  if (role === 'old') {
    if (window.__yswApp === 'desktop') return;
    takeOver('Yahibo Studio', '<div class="bx"><p>新しいアドレス yahibostudio.com に移動しています…</p></div>');
    var go = function (has) { location.replace(NEW + target(has && !ls(MOVED) ? 'ysw_moved=1' : '')); };
    var n = 0; try { for (var i = 0; i < localStorage.length; i++) if (localStorage.key(i) !== MOVED) n++; } catch (e) {}
    dbList().then(function (L) { go(n > 0 || !!(L && L.length)); }, function () { go(n > 0); });
    return;
  }

  /* ---------- in：新しいアドレスで受け取る ---------- */
  if (role === 'in') {
    var clean = target('');
    if (ls(SKIP)) { history.replaceState(null, '', clean); return; }
    takeOver('データの引き継ぎ - Yahibo Studio',
      '<div class="bx"><h1>Yahibo Studio は新しいアドレスに移りました</h1>' +
      '<p>これからは <b>yahibostudio.com</b> を使用してください。</p>' +
      '<p>前のアドレス（yahibostudio.pages.dev）で、このブラウザーに保存していたデータ（Matsuko Editor のプロジェクト、Scenario Writer の鍵、設定など）を、新しいアドレスに移せます。</p>' +
      '<p class="sub">前のアドレスのデータは消えません。新しいアドレスにすでにあるデータは、そのまま残します。</p>' +
      '<div class="row"><button id="mv">データを移す</button><button id="sk" class="b2">移さずに開く</button></div><div class="st" id="st" role="status"></div></div>');
    var st = document.getElementById('st'), bMv = document.getElementById('mv'), bSk = document.getElementById('sk');
    var say = function (t, err) { st.textContent = t; st.className = 'st' + (err ? ' err' : ''); };
    var pop = null, count = 0, q = Promise.resolve(), have = null, busy = false;
    bSk.onclick = function () { lsSet(SKIP, String(Date.now())); location.replace(clean); };
    bMv.onclick = function () {
      pop = window.open(OLD + '/migrate/?to=' + encodeURIComponent(location.origin), 'ysw-migrate', 'popup,width=480,height=300');
      if (!pop) { say('小さな窓を開けませんでした。ブラウザーでポップアップを許可してから、もう一度押してください。', true); return; }
      busy = true; bMv.disabled = bSk.disabled = true; say('前のアドレスのデータを読んでいます…');
    };
    var openDb = function (m) {
      return (have ? Promise.resolve(have) : dbList().then(function (L) { have = L || []; return have; })).then(function (L) {
        var exists = L.some(function (d) { return d.name === m.name; });
        return new Promise(function (res, rej) {
          var rq = exists ? indexedDB.open(m.name) : indexedDB.open(m.name, m.version || 1);
          rq.onupgradeneeded = function () {
            if (exists) return;
            var db = rq.result;
            m.stores.forEach(function (s) {
              var os = db.createObjectStore(s.name, { keyPath: s.keyPath == null ? undefined : s.keyPath, autoIncrement: !!s.autoIncrement });
              s.indexes.forEach(function (x) { os.createIndex(x.name, x.keyPath, { unique: !!x.unique, multiEntry: !!x.multiEntry }); });
            });
          };
          rq.onsuccess = function () { res(rq.result); }; rq.onerror = function () { rej(rq.error); };
          rq.onblocked = function () { rej(new Error('blocked')); };
        });
      });
    };
    var DBS = {};
    var handle = function (d) {
      if (d.t === 'ls') { Object.keys(d.items).forEach(function (k) { if (k !== MOVED && ls(k) === null) lsSet(k, d.items[k]); }); count += Object.keys(d.items).length; return Promise.resolve(); }
      if (d.t === 'db') return openDb(d).then(function (db) { DBS[d.name] = db; });
      if (d.t === 'rec') {
        var db = DBS[d.db]; if (!db || !db.objectStoreNames.contains(d.store)) return Promise.resolve();
        return new Promise(function (res) {
          var tx = db.transaction(d.store, 'readwrite'), os = tx.objectStore(d.store);
          d.items.forEach(function (it) {
            /* すでにある鍵は変えない（add が失敗しても、ほかは続ける） */
            var r = os.keyPath != null ? os.add(it[1]) : os.add(it[1], it[0]);
            r.onerror = function (e) { e.preventDefault(); e.stopPropagation(); };
          });
          tx.oncomplete = tx.onerror = tx.onabort = function () { res(); };
        }).then(function () { count += d.items.length; say('移しています…（' + count + ' 件）'); });
      }
      if (d.t === 'end') {
        Object.keys(DBS).forEach(function (k) { try { DBS[k].close(); } catch (e) {} });
        say('移しました。開いています…');
        setTimeout(function () { location.replace(clean); }, 900);
        return Promise.resolve();
      }
      if (d.t === 'err') { say('移せませんでした：' + d.msg, true); bMv.disabled = bSk.disabled = false; busy = false; }
      return Promise.resolve();
    };
    window.addEventListener('message', function (e) {
      if (e.origin !== OLD || !pop || e.source !== pop || !e.data || typeof e.data.t !== 'string') return;
      var d = e.data;
      if (d.t === 'hello') { pop.postMessage({ t: 'go' }, OLD); return; }
      q = q.then(function () { return handle(d); }).then(function () { if (d.t !== 'end' && d.t !== 'err') pop.postMessage({ t: 'ack' }, OLD); },
        function (er) { say('移せませんでした：' + (er && er.message || er), true); bMv.disabled = bSk.disabled = false; busy = false; try { pop.postMessage({ t: 'stop' }, OLD); } catch (x) {} });
    });
    /* 小さな窓が途中で閉じられたとき */
    setInterval(function () { if (busy && pop && pop.closed && st.textContent.indexOf('移しました') < 0) { busy = false; bMv.disabled = bSk.disabled = false; say('小さな窓が閉じられたため、途中で止まりました。もう一度押してください。', true); } }, 1000);
    return;
  }

  /* ---------- src：前のアドレスの小さな窓から送る ---------- */
  if (role === 'src') {
    var to = new URLSearchParams(location.search).get('to') || '';
    var okTo = to === NEW || to === 'https://www.yahibostudio.com' || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(to) && /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
    var msg = document.getElementById('msg');
    if (!window.opener || !okTo) { if (msg) msg.textContent = 'このページは、Yahibo Studio の新しいアドレスの「データを移す」から開いたときに使います。'; return; }
    var waiting = null, stopped = false;
    var send = function (d) { return new Promise(function (res, rej) { if (stopped) return rej(new Error('stop')); waiting = res; window.opener.postMessage(d, to); }); };
    window.addEventListener('message', function (e) {
      if (e.origin !== to || e.source !== window.opener || !e.data) return;
      if (e.data.t === 'go') run();
      else if (e.data.t === 'ack' && waiting) { var w = waiting; waiting = null; w(); }
      else if (e.data.t === 'stop') { stopped = true; window.close(); }
    });
    var BATCH = 20;
    var openRO = function (name) { return new Promise(function (res, rej) { var rq = indexedDB.open(name); rq.onsuccess = function () { res(rq.result); }; rq.onerror = function () { rej(rq.error); }; rq.onupgradeneeded = function () { /* なかった（作られてしまう）ときは空のまま */ }; }); };
    var batch = function (db, store, after, has) {
      return new Promise(function (res, rej) {
        var out = [], tx = db.transaction(store, 'readonly'), r = tx.objectStore(store).openCursor(has ? IDBKeyRange.lowerBound(after, true) : null);
        r.onsuccess = function () { var c = r.result; if (!c) return res(out); out.push([c.primaryKey, c.value]); if (out.length >= BATCH) res(out); else c.continue(); };
        r.onerror = function () { rej(r.error); };
      });
    };
    var run = function () {
      if (msg) msg.textContent = 'データを送っています…';
      var items = {}; try { for (var i = 0; i < localStorage.length; i++) { var k = localStorage.key(i); if (k !== MOVED) items[k] = localStorage.getItem(k); } } catch (e) {}
      send({ t: 'ls', items: items }).then(dbList).then(function (L) {
        return (L || []).reduce(function (p, info) {
          return p.then(function () {
            return openRO(info.name).then(function (db) {
              var names = [].slice.call(db.objectStoreNames), tx = names.length ? db.transaction(names, 'readonly') : null;
              var stores = names.map(function (n) { var os = tx.objectStore(n); return { name: n, keyPath: os.keyPath, autoIncrement: os.autoIncrement, indexes: [].slice.call(os.indexNames).map(function (x) { var ix = os.index(x); return { name: x, keyPath: ix.keyPath, unique: ix.unique, multiEntry: ix.multiEntry }; }) }; });
              return send({ t: 'db', name: info.name, version: db.version, stores: stores }).then(function () {
                return names.reduce(function (p2, n) {
                  var loop = function (after, has) { return batch(db, n, after, has).then(function (b) { if (!b.length) return; return send({ t: 'rec', db: info.name, store: n, items: b }).then(function () { if (b.length >= BATCH) return loop(b[b.length - 1][0], true); }); }); };
                  return p2.then(function () { return loop(null, false); });
                }, Promise.resolve());
              }).then(function () { db.close(); });
            });
          });
        }, Promise.resolve());
      }).then(function () {
        lsSet(MOVED, String(Date.now()));
        window.opener.postMessage({ t: 'end' }, to);
        if (msg) msg.textContent = '送りました。この窓は閉じます。';
        setTimeout(function () { window.close(); }, 400);
      }, function (er) {
        if (stopped) return;
        try { window.opener.postMessage({ t: 'err', msg: String(er && er.message || er) }, to); } catch (x) {}
        if (msg) msg.textContent = '送れませんでした：' + (er && er.message || er);
      });
    };
    window.opener.postMessage({ t: 'hello' }, to);
  }
})();
