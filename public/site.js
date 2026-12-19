/* 上の帯の「ログイン」：ログインしていれば名前を出す。ログインが使えるサイトのときだけ「ログイン」を出す */
(function () {
  var box = document.getElementById('acct');
  if (!box) return;
  var id = null;
  try { id = JSON.parse(localStorage.getItem('ysw.team') || 'null'); } catch (e) {}
  if (id && id.ms) {
    var w = document.createElement('span');
    w.className = 'who';
    w.textContent = id.name || id.email || '';
    box.insertBefore(w, box.firstChild);
    return;
  }
  fetch('/api/ping', { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
    if (!j || !j.clientId) return;
    var a = document.createElement('a');
    a.className = 'b';
    a.href = '/scenario/?login=1&ret=' + encodeURIComponent('/app/');
    a.textContent = /*i18n:common.nav.login*/"ログイン"/*/i18n*/;
    box.insertBefore(a, box.firstChild);
  }).catch(function () {});
})();

/* ダウンロード：使っている OS の版を大きく出す */
(function () {
  var big = document.getElementById('big');
  var data = document.getElementById('rel');
  if (!big || !data) return;
  var R = JSON.parse(data.textContent);
  var ua = navigator.userAgent || '', pf = (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || '';
  var os = /iPhone|iPad|iPod|Android/i.test(ua) || (/Mac/.test(pf) && navigator.maxTouchPoints > 1) ? 'mobile'
    : /Win/i.test(pf + ua) ? 'win' : /Mac/i.test(pf + ua) ? 'mac' : /Linux|X11|CrOS/i.test(pf + ua) ? 'linux' : '';
  var C = R.cards[os];
  if (!C) return;
  big.querySelector('.t').textContent = C.t;
  big.querySelector('.ds').textContent = C.ds;
  var bs = big.querySelector('.bs');
  bs.innerHTML = '';
  C.bs.forEach(function (b, i) {
    var a = document.createElement('a');
    a.className = 'b xl' + (i ? '' : ' pri');
    a.href = b.url;
    a.textContent = b.label;
    bs.appendChild(a);
  });
})();
