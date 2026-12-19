// 前の住所（yahibostudio.pages.dev）から新しい住所（yahibostudio.com）への引き継ぎと転送（W6・W7。中身は public/migrate.js）
// - 前の住所のページ：head のいちばん前に migrate.js（old）を入れる。前の版のデスクトップ版の窓では何もしないので、サーバーでは転送しない
// - 新しい住所の ?ysw_moved=1 の付いたページ：migrate.js（in）を入れる
// - /api/・/auth/・/migrate/ と、ページ（HTML）でないものは、そのまま返す
const OLD_HOST = 'yahibostudio.pages.dev';
const OLD = 'https://yahibostudio.pages.dev', NEW = 'https://yahibostudio.com';

export async function onRequest(ctx) {
  const url = new URL(ctx.request.url), p = url.pathname;
  if (p.startsWith('/api/')) return ctx.next();
  // 手元で確かめるときだけ、環境変数で住所を変えられる（本番では設定しない）
  const e = ctx.env || {}, oldHost = e.MIGRATE_OLD_HOST || OLD_HOST, oldO = e.MIGRATE_OLD || OLD, newO = e.MIGRATE_NEW || NEW;
  const old = url.hostname === oldHost, inc = !old && url.searchParams.get('ysw_moved') === '1';
  if (!old && !inc) return ctx.next();
  if (old && (p.startsWith('/auth/') || p.startsWith('/migrate/'))) return ctx.next();
  const res = await ctx.next();
  if (!(res.headers.get('content-type') || '').includes('text/html')) return res;
  const tag = '<script src="/migrate.js" data-role="' + (old ? 'old' : 'in') + '" data-old="' + oldO + '" data-new="' + newO + '"></script>' +
    (old ? '<link rel="canonical" href="' + newO + p + '">' : '');
  return new HTMLRewriter().on('head', { element(e) { e.prepend(tag, { html: true }); } }).transform(res);
}
