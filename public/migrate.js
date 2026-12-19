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
  /* 画面の文（site/i18n/ja.json の migrate。scripts/build-site.mjs が入れ直す） */
  var M = /*i18n:migrate*/{"movingTitle":"新しい URL に移動しています","pageTitle":"データの引き継ぎ - Yahibo Studio","heading":"Yahibo Studio の URL が変わりました","oldLabel":"以前の URL","newLabel":"新しい URL","useNew":"これからは <b>yahibostudio.com</b> を使用してください。","explain":"以前の URL（yahibostudio.pages.dev）で、このブラウザに保存していたデータ（Matsuko Editor のプロジェクト、Scenario Writer のトークン、設定など）を、新しい URL に移せます。","keep":"以前の URL のデータは消えません。新しい URL にすでにあるデータは、そのまま残します。","move":"データを移す","skip":"移さずに開く","popupBlocked":"ポップアップウィンドウを開けませんでした。ブラウザでポップアップを許可してから、もう一度お試しください。","preparing":"準備しています…","reading":"以前の URL のデータを読んでいます…","moving":"移しています…（{n} 件）","done":"移しました。開いています…","failed":"移せませんでした：{msg}","popupClosed":"ポップアップウィンドウが閉じられたため、途中で中断されました。もう一度お試しください。","srcOnly":"このページは、Yahibo Studio の新しい URL の「データを移す」から開いたときに使います。","sending":"データを送っています…","sent":"送信しました。このウィンドウは自動的に閉じます。","sendFailed":"送れませんでした：{msg}"}/*/i18n*/;
  var fmt = function (s, v) { return s.replace(/\{(\w+)\}/g, function (m, k) { return k in v ? v[k] : m; }); };
  function ls(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function dbList() { return indexedDB.databases ? indexedDB.databases().catch(function () { return []; }) : Promise.resolve(null); }
  /* 見た目はログインの画面（Yahibo Studio の .lgn）と同じ：色のぼかしの背景・丸い大きなカード・ロゴ・丸いボタン */
  var CSS = ':root{color-scheme:dark light;--ac:#3b8eea;--bg:#0d0f16;--card:#1d1f26;--tx:#f2f2f4;--tx2:#b4b6be;--mu:#8a8c94;--dv:#2e3038;--chip:#262830}' +
    '@media (prefers-color-scheme:light){:root{--bg:#eef0f6;--card:#fff;--tx:#17181c;--tx2:#4a4c55;--mu:#7a7c85;--dv:#e3e4ea;--chip:#f2f3f7}}' +
    '*{box-sizing:border-box}body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:16px;font:15px/1.7 "Noto Sans JP","Hiragino Sans","Hiragino Kaku Gothic ProN","BIZ UDPGothic","Yu Gothic UI",Meiryo,sans-serif;color:var(--tx);' +
    'background:radial-gradient(1200px 600px at 15% 10%,color-mix(in srgb,var(--ac) 45%,transparent),transparent 60%),radial-gradient(900px 600px at 90% 90%,color-mix(in srgb,#8b5cf6 40%,transparent),transparent 60%),var(--bg)}' +
    '.bx{width:min(460px,100%);background:var(--card);border-radius:16px;box-shadow:0 24px 64px rgba(0,0,0,.35);padding:36px 40px 28px;animation:in .35s cubic-bezier(.2,.8,.2,1)}' +
    '@keyframes in{from{opacity:0;transform:translateY(10px) scale(.98)}to{opacity:1;transform:none}}@media (prefers-reduced-motion:reduce){.bx{animation:none}}' +
    '.hd{display:flex;align-items:center;gap:10px;font-weight:700;font-size:15px}.hd img{width:32px;height:32px;border-radius:8px}' +
    'h1{font-size:26px;font-weight:800;line-height:1.35;margin:16px 0 6px;letter-spacing:.02em}p{margin:0 0 10px;color:var(--tx2);font-size:14px}p b{color:var(--tx)}' +
    '.mv{display:flex;align-items:center;gap:10px;margin:18px 0 16px}.ch{flex:1;min-width:0;text-align:center;padding:10px 8px;border-radius:12px;background:var(--chip);font-size:13px;color:var(--mu);overflow-wrap:anywhere}' +
    '.ch.nw{background:color-mix(in srgb,var(--ac) 16%,var(--card));color:var(--tx);font-weight:700;box-shadow:inset 0 0 0 1.5px color-mix(in srgb,var(--ac) 55%,transparent)}.ch small{display:block;font-size:11px;font-weight:400;color:var(--mu)}' +
    '.ar{flex:none;width:28px;height:28px;border-radius:50%;display:grid;place-items:center;background:var(--ac);color:#fff}.ar svg{width:16px;height:16px}' +
    '.sub{font-size:12.5px;color:var(--mu)}.row{display:flex;flex-direction:column;gap:10px;margin-top:18px}' +
    'button{font:inherit;border:0;cursor:pointer}.pri{height:48px;border-radius:24px;font-size:15px;font-weight:700;color:#fff;background:linear-gradient(135deg,var(--ac),#6d6af0);transition:filter .15s,transform .15s}' +
    '.pri:hover{filter:brightness(1.08)}.pri:active{transform:scale(.98)}.sec{height:40px;border-radius:20px;background:none;color:var(--tx2);font-size:14px}.sec:hover{background:var(--chip)}button:disabled{opacity:.5;cursor:default}' +
    '.st{margin-top:12px;font-size:13px;min-height:1.7em;text-align:center;color:var(--tx2)}.st.err{color:#f08a7a}' +
    '.bar{height:4px;border-radius:2px;background:var(--chip);overflow:hidden;margin-top:12px;display:none}.bar i{display:block;height:100%;width:40%;border-radius:2px;background:linear-gradient(90deg,var(--ac),#8b5cf6);animation:sl 1.1s ease-in-out infinite}' +
    '@keyframes sl{from{transform:translateX(-100%)}to{transform:translateX(250%)}}.busy .bar{display:block}' +
    '.sp{width:28px;height:28px;margin:4px auto 0;border-radius:50%;border:3px solid var(--chip);border-top-color:var(--ac);animation:rt .8s linear infinite}@keyframes rt{to{transform:rotate(360deg)}}' +
    '@media (max-width:520px){.bx{padding:28px 22px 22px}h1{font-size:22px}}';
  var HEAD = '<div class="hd"><img src="/logo-120.png" alt=""><span>Yahibo Studio</span></div>';
  var ARROW = '<span class="ar" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 6l6 6-6 6"/></svg></span>';
  /** 読み込みを止めて、画面を差し替える（アプリが動き出して、保存を書き換えないように） */
  function takeOver(title, body) {
    try { window.stop(); } catch (e) {}
    document.documentElement.innerHTML = '<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Sans+JP:wght@400;500;700;900&display=swap"><title>' + title + '</title><style>' + CSS + '</style></head><body>' + body + '</body>';
  }
  function target(extra) {
    var q = location.search.replace(/^\?/, '').split('&').filter(function (x) { return x && x.indexOf('ysw_moved=') !== 0; });
    if (extra) q.push(extra);
    return location.pathname + (q.length ? '?' + q.join('&') : '') + location.hash;
  }

  /* ---------- old：前のアドレスのページ ---------- */
  if (role === 'old') {
    if (window.__yswApp === 'desktop') return;
    takeOver('Yahibo Studio', '<div class="bx">' + HEAD + '<h1>' + M.movingTitle + '</h1><div class="mv"><span class="ch">yahibostudio.pages.dev</span>' + ARROW + '<span class="ch nw">yahibostudio.com</span></div><div class="sp" aria-hidden="true"></div></div>');
    var go = function (has) { location.replace(NEW + target(has && !ls(MOVED) ? 'ysw_moved=1' : '')); };
    var n = 0; try { for (var i = 0; i < localStorage.length; i++) if (localStorage.key(i) !== MOVED) n++; } catch (e) {}
    dbList().then(function (L) { go(n > 0 || !!(L && L.length)); }, function () { go(n > 0); });
    return;
  }

  /* ---------- in：新しいアドレスで受け取る ---------- */
  if (role === 'in') {
    var clean = target('');
    if (ls(SKIP)) { history.replaceState(null, '', clean); return; }
    takeOver(M.pageTitle,
      '<div class="bx" id="bx">' + HEAD + '<h1>' + M.heading + '</h1>' +
      '<div class="mv"><span class="ch"><small>' + M.oldLabel + '</small>yahibostudio.pages.dev</span>' + ARROW + '<span class="ch nw"><small>' + M.newLabel + '</small>yahibostudio.com</span></div>' +
      '<p>' + M.useNew + '</p>' +
      '<p>' + M.explain + '</p>' +
      '<p class="sub">' + M.keep + '</p>' +
      '<div class="row"><button id="mv" class="pri">' + M.move + '</button><button id="sk" class="sec">' + M.skip + '</button></div><div class="bar" aria-hidden="true"><i></i></div><div class="st" id="st" role="status"></div></div>');
    var st = document.getElementById('st'), bMv = document.getElementById('mv'), bSk = document.getElementById('sk');
    var bx = document.getElementById('bx');
    var say = function (t, err) { st.textContent = t; st.className = 'st' + (err ? ' err' : ''); bx.className = 'bx' + (busy && !err ? ' busy' : ''); };
    var pop = null, count = 0, q = Promise.resolve(), have = null, busy = false, done = false;
    bSk.onclick = function () { lsSet(SKIP, String(Date.now())); location.replace(clean); };
    bMv.onclick = function () {
      pop = window.open(OLD + '/migrate/?to=' + encodeURIComponent(location.origin), 'ysw-migrate', 'popup,width=480,height=300');
      if (!pop) { say(M.popupBlocked, true); return; }
      busy = true; bMv.disabled = bSk.disabled = true; say(M.reading);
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
        }).then(function () { count += d.items.length; say(fmt(M.moving, { n: count })); });
      }
      if (d.t === 'end') {
        Object.keys(DBS).forEach(function (k) { try { DBS[k].close(); } catch (e) {} });
        done = true; say(M.done);
        setTimeout(function () { location.replace(clean); }, 900);
        return Promise.resolve();
      }
      if (d.t === 'err') { say(fmt(M.failed, { msg: d.msg }), true); bMv.disabled = bSk.disabled = false; busy = false; }
      return Promise.resolve();
    };
    window.addEventListener('message', function (e) {
      if (e.origin !== OLD || !pop || e.source !== pop || !e.data || typeof e.data.t !== 'string') return;
      var d = e.data;
      if (d.t === 'hello') { pop.postMessage({ t: 'go' }, OLD); return; }
      q = q.then(function () { return handle(d); }).then(function () { if (d.t !== 'end' && d.t !== 'err') pop.postMessage({ t: 'ack' }, OLD); },
        function (er) { say(fmt(M.failed, { msg: er && er.message || er }), true); bMv.disabled = bSk.disabled = false; busy = false; try { pop.postMessage({ t: 'stop' }, OLD); } catch (x) {} });
    });
    /* 小さな窓が途中で閉じられたとき */
    setInterval(function () { if (busy && pop && pop.closed && !done) { busy = false; bMv.disabled = bSk.disabled = false; say(M.popupClosed, true); } }, 1000);
    return;
  }

  /* ---------- src：前のアドレスの小さな窓から送る ---------- */
  if (role === 'src') {
    var to = new URLSearchParams(location.search).get('to') || '';
    var okTo = to === NEW || to === 'https://www.yahibostudio.com' || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(to) && /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
    var msg = document.getElementById('msg');
    if (!window.opener || !okTo) { if (msg) msg.textContent = M.srcOnly; return; }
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
      if (msg) msg.textContent = M.sending;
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
        if (msg) msg.textContent = M.sent;
        setTimeout(function () { window.close(); }, 400);
      }, function (er) {
        if (stopped) return;
        try { window.opener.postMessage({ t: 'err', msg: String(er && er.message || er) }, to); } catch (x) {}
        if (msg) msg.textContent = fmt(M.sendFailed, { msg: er && er.message || er });
      });
    };
    window.opener.postMessage({ t: 'hello' }, to);
  }
})();
