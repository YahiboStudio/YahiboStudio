/* ================================================================
   Google ドライブの素材を、ダウンロードせずに再生するための中継（Service Worker）
   - ブラウザの中だけで動く。サーバーは通らない（<video> は認証のヘッダーを付けられないため、ここで付ける）
   - 扱うのは /play/gd/<ファイルの ID> だけ。ほかの通信には触らない・何も保存しない
   - 認証は、再生しているページにその都度たずねる（ここには保存しない）
   ================================================================ */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
const ask = async (id) => {
  const c = id && (await self.clients.get(id)); if (!c) return '';
  return new Promise((ok) => { const ch = new MessageChannel(), t = setTimeout(() => ok(''), 15000); ch.port1.onmessage = (e) => { clearTimeout(t); ok((e.data && e.data.at) || ''); }; c.postMessage({ playToken: 1 }, [ch.port2]); });
};
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url), m = u.origin === self.location.origin && e.request.method === 'GET' && u.pathname.match(/^\/play\/gd\/([\w-]{5,200})$/);
  if (!m) return;
  e.respondWith((async () => {
    const at = await ask(e.clientId); if (!at) return new Response('', { status: 401 });
    const h = { Authorization: 'Bearer ' + at }, rg = e.request.headers.get('range'); if (rg) h.Range = rg;
    const r = await fetch('https://www.googleapis.com/drive/v3/files/' + m[1] + '?alt=media', { headers: h });
    const o = new Headers({ 'cache-control': 'no-store', 'accept-ranges': 'bytes', 'content-type': u.searchParams.get('t') || r.headers.get('content-type') || 'application/octet-stream' });
    let cr = r.headers.get('content-range'); const cl = r.headers.get('content-length'), sz = +u.searchParams.get('s') || 0;
    /* Content-Range が読めないとき（CORS で隠れるとき）は、大きさから組み立てる */
    if (r.status === 206 && !cr && sz) { const a = /bytes=(\d*)-(\d*)/.exec(rg || '') || [], s = a[1] ? +a[1] : sz - +a[2]; cr = 'bytes ' + s + '-' + (a[1] && a[2] ? Math.min(+a[2], sz - 1) : sz - 1) + '/' + sz; }
    if (cr) o.set('content-range', cr); if (cl) o.set('content-length', cl);
    return new Response(r.ok ? r.body : null, { status: r.status, headers: o });
  })().catch(() => new Response('', { status: 502 })));
});
