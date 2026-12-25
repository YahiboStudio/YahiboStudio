// 前の住所（yahibostudio.pages.dev）から新しい住所（yahibostudio.com）への引き継ぎと転送（W6・W7。中身は public/migrate.js）
// - 前の住所のサイトだけのページ（トップ・使い方・ダウンロード・規約・管理者の方へ）：新しい住所へ 301 で転送する
// - 前の住所のアプリのページ：head のいちばん前に migrate.js（old）を入れる。前の版のデスクトップ版の窓では何もしないので、サーバーでは転送しない
// - 新しい住所の ?ysw_moved=1 の付いたページ：migrate.js（in）を入れる
// - /api/・/auth/・/migrate/ と、ページ（HTML）でないものは、そのまま返す
const OLD_HOST = 'yahibostudio.pages.dev';
const OLD = 'https://yahibostudio.pages.dev', NEW = 'https://yahibostudio.com';
// 転送するサイトのページ（/ と、次のフォルダーの中）
const SITE_PAGES = /^\/(?:$|index\.html$|(?:guide|downloads|privacy|terms|admin|shigoro)(?:\/|$))/;

// www の付いた URL は、すべて www の付かない URL へ 301 で転送する（検索で同じページが 2 つにならないように）
const WWW_HOST = 'www.yahibostudio.com';

export async function onRequest(ctx) {
  const url = new URL(ctx.request.url), p = url.pathname;
  if (url.hostname === WWW_HOST && (ctx.request.method === 'GET' || ctx.request.method === 'HEAD')) {
    return new Response(null, { status: 301, headers: { Location: NEW + p + url.search, 'Cache-Control': 'public, max-age=86400' } });
  }
  if (p.startsWith('/api/')) return ctx.next();
  // 手元で確かめるときだけ、環境変数で住所を変えられる（本番では設定しない）
  const e = ctx.env || {}, oldHost = e.MIGRATE_OLD_HOST || OLD_HOST, oldO = e.MIGRATE_OLD || OLD, newO = e.MIGRATE_NEW || NEW;
  const old = url.hostname === oldHost, inc = !old && url.searchParams.get('ysw_moved') === '1';
  if (!old && !inc) return ctx.next();
  if (old && (p.startsWith('/auth/') || p.startsWith('/migrate/'))) return ctx.next();
  // W7：前の住所の、サイトだけのページ（トップ・使い方・ダウンロード・規約など）と、引き継ぐデータがない /shigoro/ は、新しい住所へ 301 で転送する。
  // アプリのページ（/app/・/editor/・/scenario/・/media/）は、前の版のデスクトップ版の窓が開くのと、データの引き継ぎのために転送しない（migrate.js が案内する）
  if (old && ctx.request.method === 'GET' && SITE_PAGES.test(p)) {
    return new Response(null, { status: 301, headers: { Location: newO + p + url.search, 'Cache-Control': 'public, max-age=3600' } });
  }
  const res = await ctx.next();
  if (!(res.headers.get('content-type') || '').includes('text/html')) return res;
  const tag = '<script src="/migrate.js" data-role="' + (old ? 'old' : 'in') + '" data-old="' + oldO + '" data-new="' + newO + '"></script>' +
    (old ? '<link rel="canonical" href="' + newO + p + '">' : '');
  return new HTMLRewriter().on('head', { element(e) { e.prepend(tag, { html: true }); } }).transform(res);
}
