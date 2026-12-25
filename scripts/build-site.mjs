// Yahibo Studio のサイトのページ（トップ・ダウンロード）を public/ に作る。
// 使い方：node scripts/build-site.mjs [最新のリリースの JSON]
//   JSON は GitHub の API（repos/YahiboStudio/YahiboStudioApp/releases/latest）の返事。なければ、ダウンロードは GitHub のリリースのページへのリンクだけにする
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, existsSync, readdirSync } from 'node:fs';
import { PRIVACY, TERMS, ADMIN, DATE as LEGAL_DATE } from './legal-content.mjs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GUIDES } from './guide-content.mjs';
import { SITE } from './site.mjs';
import { t, get, fill } from './i18n.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pub = join(root, 'public');
const REL_PAGE = 'https://github.com/YahiboStudio/YahiboStudioApp/releases/latest';
const GITHUB = 'https://github.com/YahiboStudio/YahiboStudioApp';

const h = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const mb = (n) => Math.round(n / 1048576) + ' MB';

/* ---------- リリース ---------- */
export function readRelease(j) {
  if (!j || !Array.isArray(j.assets)) return null;
  const find = (re) => {
    const a = j.assets.find((x) => re.test(x.name));
    return a ? { url: a.browser_download_url, size: mb(a.size), name: a.name } : null;
  };
  const ver = String(j.tag_name || '').replace(/^v/, '');
  const d = new Date(j.published_at || Date.now());
  const date = d.toLocaleDateString('ja-JP', { timeZone: 'Asia/Tokyo', year: 'numeric', month: 'long', day: 'numeric' });
  return {
    ver, date, notes: j.html_url || REL_PAGE,
    win: find(/_x64-setup\.exe$/),
    macArm: find(/_aarch64\.dmg$/),
    macIntel: find(/_x64\.dmg$/),
    appimage: find(/\.AppImage$/),
    deb: find(/\.deb$/),
  };
}

/* 使っている OS ごとの大きなカード（site.js が選ぶ） */
export function cards(r) {
  const c = {};
  if (r.win) c.win = { t: t('downloads.cards.win'), ds: t('downloads.cards.winDesc', { size: r.win.size }), bs: [{ label: t('downloads.download'), url: r.win.url }] };
  if (r.macArm || r.macIntel) c.mac = { t: t('downloads.cards.mac'), ds: t('downloads.cards.macDesc'), bs: [r.macArm && { label: t('downloads.cards.macArm'), url: r.macArm.url }, r.macIntel && { label: 'Intel', url: r.macIntel.url }].filter(Boolean) };
  if (r.appimage || r.deb) c.linux = { t: t('downloads.cards.linux'), ds: t('downloads.cards.linuxDesc'), bs: [r.appimage && { label: 'AppImage', url: r.appimage.url }, r.deb && { label: '.deb', url: r.deb.url }].filter(Boolean) };
  c.mobile = { t: t('downloads.cards.mobile'), ds: t('downloads.cards.mobileDesc'), bs: [{ label: t('downloads.cards.mobileOpen'), url: '/app/' }] };
  return c;
}

/* ---------- 共通の部品 ---------- */
const ICON = '<link rel="icon" href="/favicon.ico?v=2" sizes="48x48">\n<link rel="icon" href="/favicon-192.png?v=2" type="image/png" sizes="192x192">\n<link rel="icon" href="/favicon.svg?v=2" type="image/svg+xml">\n<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png?v=2">';
/* ロゴ（site/logo/）。見出しのマークは、ライトでは黒い背景、ダークでは白い背景（色は site.css） */
const TILE = readFileSync(join(root, 'site', 'logo', 'yahibo-tile.svg'), 'utf8').trim();
const MARK = TILE.replace('<svg ', '<svg class="mk" aria-hidden="true" focusable="false" ');
/* Yahibo Studio のアイコン（サイトのロゴと同じ） */
const PO = '<span class="lg ys" aria-hidden="true">' + TILE.replace('<svg ', '<svg focusable="false" ') + '</span>';
/* サイトの URL（検索エンジン用の canonical・サイトマップ）は scripts/site.mjs の SITE */
/* サイトマップに載せるページ（アプリは /app/・/scenario/・/editor/・/media/・/shigoro/） */
const PAGES = () => ['/', '/downloads/', '/guide/', ...GUIDES.map((g) => '/guide/' + g.slug + '/'), '/app/', '/scenario/', '/editor/', '/media/', '/shigoro/', '/privacy/', '/terms/', '/admin/'];
/* 検索エンジン用の構造化データ（schema.org） */
const ORG = { '@type': 'Organization', '@id': SITE + '/#org', name: 'Yahibo Studio', url: SITE + '/', logo: SITE + '/logo-120.png', sameAs: [GITHUB] };
const appLd = (name, path, desc, extra) => Object.assign({ '@type': 'SoftwareApplication', name, url: SITE + path, description: desc, applicationCategory: 'MultimediaApplication', inLanguage: 'ja', offers: { '@type': 'Offer', price: '0', priceCurrency: 'JPY' }, publisher: { '@id': SITE + '/#org' } }, extra || {});
const crumbs = (list) => ({ '@type': 'BreadcrumbList', itemListElement: list.map(([n, u], i) => ({ '@type': 'ListItem', position: i + 1, name: n, item: SITE + u })) });
const graph = (...g) => ({ '@context': 'https://schema.org', '@graph': g });
/* アプリのページの検索結果の説明 */
const APPS = ['app', 'scenario', 'editor', 'media', 'shigoro'].map((d) => [d, t('appPages.' + d)]);
const APP_NAMES = { app: 'Yahibo Studio', scenario: 'Yahibo Scenario Writer', editor: 'Matsuko Editor', media: 'Yahibo Media Browser', shigoro: 'Shigoro' };
function page({ title, desc, cur, body, path, ld }) {
  const link = (href, name, key) => `<a href="${href}"${cur === key ? ' aria-current="page"' : ''}>${name}</a>`;
  return `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${h(title)}</title>
<meta name="description" content="${h(desc)}">
<meta property="og:title" content="${h(title)}">
<meta property="og:description" content="${h(desc)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Yahibo Studio">
<meta property="og:locale" content="ja_JP">
<meta property="og:image" content="${SITE}/og.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="Yahibo Studio">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${h(title)}">
<meta name="twitter:description" content="${h(desc)}">
<meta name="twitter:image" content="${SITE}/og.png">
<meta name="robots" content="index, follow, max-image-preview:large">
${path ? `<link rel="canonical" href="${SITE + path}">\n<meta property="og:url" content="${SITE + path}">` : ''}
${ld ? `<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>` : ''}
<meta name="theme-color" content="#141414">
${ICON}
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Sans+JP:wght@400;500;700;900&display=swap">
<link rel="stylesheet" href="/site.css">
</head>
<body>
<!-- 生成物：scripts/build-site.mjs で作る。直接編集しない（元は scripts/build-site.mjs と site/） -->
<header class="nav"><div class="wrap">
  <a class="brand" href="/">${MARK}Yahibo Studio</a>
  <nav class="links" aria-label="${t('common.nav.label')}">${link('/#apps', t('common.nav.apps'), 'top')}${link('/downloads/', t('common.nav.downloads'), 'downloads')}${link('/guide/', t('common.nav.guide'), 'guide')}<a href="${REL_PAGE}">${t('common.nav.releaseNotes')}</a></nav>
  <span class="sp"></span>
  <div class="acct" id="acct"><a class="b pri" href="/app/">${t('common.nav.openApp')}</a></div>
</div></header>
${body}
<footer class="foot"><div class="wrap">
  <div><b>Yahibo Studio</b>© Yahibo Studio</div>
  <div><b>${t('common.footer.apps')}</b><a href="/scenario/">Scenario Writer</a><a href="/editor/">Matsuko Editor</a><a href="/media/">Media Browser</a><a href="/shigoro/">Shigoro</a><a href="/app/">Yahibo Studio</a></div>
  <div><b>${t('common.footer.support')}</b><a href="/guide/">${t('common.footer.guide')}</a><a href="/downloads/">${t('common.footer.downloads')}</a><a href="${REL_PAGE}">${t('common.footer.releaseNotes')}</a></div>
  <div><b>${t('common.footer.dev')}</b><a href="${GITHUB}">GitHub</a><a href="/privacy/">${t('common.footer.privacy')}</a><a href="/terms/">${t('common.footer.terms')}</a><a href="/admin/">${t('common.footer.admin')}</a></div>
</div></footer>
<script src="/site.js"></script>
</body>
</html>
`;
}

/* ---------- トップ ---------- */
function top() {
  return page({
    title: t('top.title'),
    path: '/',
    // 検索結果にサイト名として「Yahibo Studio」を出す
    ld: graph(
      { '@type': 'WebSite', '@id': SITE + '/#site', name: 'Yahibo Studio', alternateName: ['YahiboStudio', 'Yahibo'], url: SITE + '/', inLanguage: 'ja', publisher: { '@id': SITE + '/#org' } },
      ORG,
      ...APPS.map(([d, desc]) => appLd(APP_NAMES[d], '/' + d + '/', desc, { operatingSystem: d === 'shigoro' ? 'Web' : 'Web, Windows, macOS, Linux' })),
    ),
    desc: t('top.desc'),
    cur: 'top',
    body: `<main>
<section class="hero"><div class="wrap">
  <h1>${t('top.heading')}</h1>
  <p>${t('top.lead')}</p>
  <div class="cta"><a class="b pri xl" href="/app/">${t('top.startBrowser')}</a><a class="b xl" href="/downloads/">${t('top.downloadDesktop')}</a></div>
  <div class="shot"><div class="bar"><i></i><i></i><i></i><span class="st"><b>Yahibo Studio</b><b>Scenario Writer</b><b>Matsuko Editor</b></span></div><div class="pics"><img src="/guide/img/po-home.webp" alt="${h(t('top.shotAlt.portal'))}" width="1440" height="900"><img src="/guide/img/sw-script.webp" alt="${h(t('top.shotAlt.scenario'))}" width="1440" height="900" loading="lazy"><img src="/guide/img/me-edit.webp" alt="${h(t('top.shotAlt.editor'))}" width="1600" height="960" loading="lazy"></div></div>
</div></section>
<section class="sec" id="apps"><div class="wrap">
  <h2>${t('top.apps.heading')}</h2><p class="lead">${t('top.apps.lead')}</p>
  <div class="apps">
    <div class="app"><span class="lg sw" aria-hidden="true">S</span><h3>Scenario Writer</h3><p>${t('top.apps.scenario')}</p><div class="r"><a class="b pri" href="/scenario/">${t('top.apps.openBrowser')}</a></div></div>
    <div class="app"><span class="lg me" aria-hidden="true">M</span><h3>Matsuko Editor</h3><p>${t('top.apps.editor')}</p><div class="r"><a class="b pri" href="/editor/">${t('top.apps.openBrowser')}</a><a class="b" href="/downloads/">${t('top.apps.download')}</a></div></div>
    <div class="app"><span class="lg sg" aria-hidden="true">賽</span><h3>Shigoro</h3><p>${t('top.apps.shigoro')}</p><div class="r"><a class="b pri" href="/shigoro/">${t('top.apps.openBrowser')}</a></div></div>
    <div class="app">${PO}<h3>Yahibo Studio</h3><p>${t('top.apps.portal')}</p><div class="r"><a class="b pri" href="/app/">${t('top.apps.open')}</a></div></div>
  </div>
</div></section>
<section class="sec band"><div class="wrap">
  <h2>${t('top.start.heading')}</h2><p class="lead">${t('top.start.lead')}</p>
  <div class="flow">${get('top.start.steps').map((x) => `<div><b>${x.name}</b><span>${x.text}</span></div>`).join('')}</div>
</div></section>
</main>`,
  });
}

/* ---------- ダウンロード ---------- */
function downloads(r) {
  const row = (label, a) => (a ? `<a href="${h(a.url)}">${label}<span>${a.size}</span></a>` : '');
  let inner;
  if (!r) {
    inner = `<div class="big" id="big"><span class="lg me" aria-hidden="true">M</span><div class="g"><div class="t">${t('downloads.fallbackTitle')}</div><div class="ds">Windows・Mac・Linux</div></div><div class="bs"><a class="b pri xl" href="${REL_PAGE}">${t('downloads.download')}</a></div></div>`;
  } else {
    const c = cards(r);
    const first = c.win || c.mac || c.linux;
    inner = `<div class="ver">${t('downloads.version', { ver: h(r.ver), date: h(r.date) })}<a href="${h(r.notes)}">${t('downloads.releaseNotes')}</a></div>
  <div class="big" id="big"><span class="lg me" aria-hidden="true">M</span><div class="g"><div class="t">${h(first ? first.t : '')}</div><div class="ds">${h(first ? first.ds : '')}</div></div><div class="bs">${first ? first.bs.map((b, i) => `<a class="b xl${i ? '' : ' pri'}" href="${h(b.url)}">${h(b.label)}</a>`).join('') : ''}</div></div>
  <div class="inc"><div><span class="lg me" aria-hidden="true">M</span>Matsuko Editor</div><div><span class="lg sw" aria-hidden="true">S</span>Scenario Writer</div><div>${PO}Yahibo Studio</div></div>
  <div class="os">
    <div><h3>Windows</h3>${row(t('downloads.winInstaller'), r.win)}</div>
    <div><h3>Mac</h3>${row(t('downloads.macArm'), r.macArm)}${row(t('downloads.macIntel'), r.macIntel)}</div>
    <div><h3>Linux</h3>${row('AppImage', r.appimage)}${row(t('downloads.deb'), r.deb)}</div>
  </div>
  <p class="note">${t('downloads.note')}</p>
  <script type="application/json" id="rel">${JSON.stringify({ cards: c }).replace(/</g, '\\u003c')}</script>`;
  }
  return page({
    title: t('downloads.title') + t('common.titleSuffix'),
    path: '/downloads/',
    ld: graph(ORG, crumbs([['Yahibo Studio', '/'], [t('downloads.title'), '/downloads/']]), appLd('Matsuko Editor', '/downloads/', t('downloads.ldDesc'), Object.assign({ operatingSystem: 'Windows, macOS, Linux', downloadUrl: SITE + '/downloads/' }, r && r.ver ? { softwareVersion: r.ver } : {}))),
    desc: t('downloads.desc'),
    cur: 'downloads',
    body: `<main><div class="wrap dl">
  <h1>${t('downloads.heading')}</h1>
  ${inner}
</div></main>`,
  });
}


/* ---------- 使い方 ---------- */
function guide() {
  const sec = (id, icon, title, items, more) => `<section class="gsec" id="${id}">${icon ? icon : ''}<div class="g"><h2>${title}</h2><ol>${items.map((x) => `<li>${x}</li>`).join('')}</ol>${more ? `<p class="gmore"><a href="${more}">${t('guide.more')}</a></p>` : ''}</div></section>`;
  const num = (n) => `<span class="lg gn" aria-hidden="true">${n}</span>`;
  return page({
    title: t('guide.title') + t('common.titleSuffix'),
    path: '/guide/',
    ld: graph(ORG, crumbs([['Yahibo Studio', '/'], [t('guide.title'), '/guide/']])),
    desc: t('guide.desc'),
    cur: 'guide',
    body: `<main><div class="wrap guide">
  <h1>${t('guide.heading')}</h1>
  <nav class="toc" aria-label="${t('common.toc')}"><a href="#start">${t('guide.toc.start')}</a><a href="#scenario">${t('guide.toc.scenario')}</a><a href="#editor">${t('guide.toc.editor')}</a><a href="#team">${t('guide.toc.team')}</a></nav>
  <h2 class="gh">${t('guide.perApp')}</h2>
  <div class="gcards">${GUIDES.map((g) => `<a class="gcard" href="/guide/${g.slug}/">${gicon(g.icon)}<b>${h(g.name)}</b><span>${h(g.desc)}</span></a>`).join('')}</div>
  ${sec('start', num(1), t('guide.start.title'), get('guide.start.steps'))}
  ${sec('scenario', '<span class="lg sw" aria-hidden="true">S</span>', t('guide.scenario.title'), get('guide.scenario.steps'), '/guide/scenario/')}
  ${sec('editor', '<span class="lg me" aria-hidden="true">M</span>', t('guide.editor.title'), get('guide.editor.steps'), '/guide/editor/')}
  ${sec('team', '<span class="lg gn" aria-hidden="true"><svg viewBox="0 0 24 24" focusable="false"><circle cx="9" cy="8" r="3"/><circle cx="17" cy="9" r="2.5"/><path d="M3 19c0-3 2.7-5 6-5s6 2 6 5M15 14.2c.6-.1 1.3-.2 2-.2 2.8 0 4.5 1.7 4.5 4.5"/></svg></span>', t('guide.team.title'), get('guide.team.steps'))}
</div></main>`,
  });
}

/* ---------- 使い方：アプリごとの詳しいページ（中身は scripts/guide-content.mjs、画像は site/guide/img/） ---------- */
function gicon(k) {
  if (k === 'po') return PO;
  if (k === 'mb') return '<span class="lg mb" aria-hidden="true">B</span>';
  return k === 'sw' ? '<span class="lg sw" aria-hidden="true">S</span>' : '<span class="lg me" aria-hidden="true">M</span>';
}
function gimg(name, alt, cls = '') {
  const phone = cls === 'ph';
  return `<img${cls ? ` class="${cls}"` : ''} src="/guide/img/${name}.webp" alt="${h(alt)}" width="${phone ? 390 : 1440}" height="${phone ? 664 : 900}" loading="lazy" decoding="async">`;
}
function guidePage(g) {
  const body = g.secs.map((x) => {
    const fig = x.img ? `<figure class="gfig"><a href="/guide/img/${x.img}.webp">${gimg(x.img, x.alt)}</a></figure>` :
      x.phone ? `<figure class="gfig ph">${x.phone.map((n, i) => gimg(n, x.alt + (x.phone.length > 1 ? t('guide.page.imageNo', { n: i + 1 }) : ''), 'ph')).join('')}</figure>` : '';
    const items = x.items ? `<dl class="gdl">${x.items.map(([a, b]) => `<dt>${h(a)}</dt><dd>${h(b)}</dd>`).join('')}</dl>` : '';
    return `<section class="gd" id="${x.id}"><h2>${h(x.t)}</h2>${x.link ? `<a class="gcall" href="${h(x.link[1])}"><b>${h(x.link[0])}</b><span>${h(x.link[2] || '')}</span></a>` : ''}<p>${h(x.p)}</p>${fig}${items}</section>`;
  }).join('\n');
  const others = GUIDES.filter((o) => o !== g).map((o) => `<a href="/guide/${o.slug}/">${h(o.name)}</a>`).join('');
  return page({
    title: t('guide.page.title', { name: g.name }) + t('common.titleSuffix'),
    path: '/guide/' + g.slug + '/',
    ld: graph(ORG, crumbs([['Yahibo Studio', '/'], [t('guide.title'), '/guide/'], [g.name, '/guide/' + g.slug + '/']]), { '@type': 'TechArticle', headline: t('guide.page.title', { name: g.name }), description: g.desc, inLanguage: 'ja', url: SITE + '/guide/' + g.slug + '/', image: g.secs.filter((x) => x.img).slice(0, 3).map((x) => SITE + '/guide/img/' + x.img + '.webp'), publisher: { '@id': SITE + '/#org' }, author: { '@id': SITE + '/#org' } }),
    desc: t('guide.page.desc', { name: g.name, desc: g.desc }),
    cur: 'guide',
    body: `<main><div class="wrap guide gpage">
  <p class="crumb"><a href="/guide/">${t('guide.title')}</a> ／ ${h(g.name)}</p>
  <div class="ghead">${gicon(g.icon)}<div><h1>${h(t('guide.page.title', { name: g.name }))}</h1><p>${h(g.desc)}</p></div><a class="b pri" href="${g.open.href}">${h(g.open.label)}</a></div>
  <nav class="toc" aria-label="${t('common.toc')}">${g.secs.map((x) => `<a href="#${x.id}">${h(x.t)}</a>`).join('')}</nav>
  ${body}
  <nav class="gnext" aria-label="${t('guide.page.others')}"><b>${t('guide.page.others')}</b>${others}</nav>
</div></main>`,
  });
}

/* プライバシーポリシー・利用規約（文は scripts/legal-content.mjs。段落の中の <a> はそのまま出す） */
function legal(d) {
  const body = d.secs.map((x) => {
    const items = x.items ? `<dl class="gdl">${x.items.map(([a, b]) => `<dt>${h(a)}</dt><dd>${b}</dd>`).join('')}</dl>` : '';
    const list = x.list ? `<ul class="lgl">${x.list.map((t) => `<li>${t}</li>`).join('')}</ul>` : '';
    return `<section class="gd" id="s${d.secs.indexOf(x) + 1}"><h2>${h(x.t)}</h2>${x.p ? `<p>${x.p}</p>` : ''}${items}${list}${x.after ? `<p>${x.after}</p>` : ''}</section>`;
  }).join('\n');
  return page({
    title: d.title + t('common.titleSuffix'),
    path: '/' + d.slug + '/',
    ld: graph(ORG, crumbs([['Yahibo Studio', '/'], [d.title, '/' + d.slug + '/']])),
    desc: d.desc,
    cur: '',
    body: `<main><div class="wrap guide gpage legal">
  <h1>${h(d.title)}</h1>
  <p class="lgl-date">${t('legal.updated', { date: d.date || LEGAL_DATE })}</p>
  <p class="lgl-lead">${h(d.lead)}</p>
  ${body}
</div></main>${d.slug === 'admin' ? `<script>(function(){var m=/[?&]ok=([01])/.exec(location.search);if(!m)return;var p=document.createElement('p');p.className='lgl-lead';p.style.fontWeight='600';p.textContent=m[1]==='1'?${JSON.stringify(t('legal.adminOk'))}:${JSON.stringify(t('legal.adminNg'))};var l=document.querySelector('.lgl-lead');l.parentNode.insertBefore(p,l);})();</script>` : ''}`,
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const f = process.argv[2];
  const rel = f && existsSync(f) ? readRelease(JSON.parse(readFileSync(f, 'utf8'))) : null;
  mkdirSync(join(pub, 'downloads'), { recursive: true });
  writeFileSync(join(pub, 'index.html'), top());
  writeFileSync(join(pub, 'downloads', 'index.html'), downloads(rel));
  mkdirSync(join(pub, 'guide'), { recursive: true });
  writeFileSync(join(pub, 'guide', 'index.html'), guide());
  for (const d of [PRIVACY, TERMS, ADMIN]) { mkdirSync(join(pub, d.slug), { recursive: true }); writeFileSync(join(pub, d.slug, 'index.html'), legal(d)); }
  copyFileSync(join(root, 'site', 'logo', 'logo-120.png'), join(pub, 'logo-120.png'));
  mkdirSync(join(pub, 'guide', 'img'), { recursive: true });
  for (const g of GUIDES) {
    mkdirSync(join(pub, 'guide', g.slug), { recursive: true });
    writeFileSync(join(pub, 'guide', g.slug, 'index.html'), guidePage(g));
    for (const x of g.secs) for (const n of [x.img, ...(x.phone || [])].filter(Boolean)) copyFileSync(join(root, 'site', 'guide', 'img', n + '.webp'), join(pub, 'guide', 'img', n + '.webp'));
  }
  // アプリのページ（同期で置いたもの）：検索結果の説明と canonical を足す
  for (const [d, desc] of APPS) {
    const f = join(pub, d, 'index.html');
    if (!existsSync(f)) continue;
    let x = readFileSync(f, 'utf8');
    if (x.includes('<meta property="og:image"')) continue;
    const ttl = (/<title>([^<]*)<\/title>/.exec(x) || [])[1] || APP_NAMES[d];
    const add = [
      x.includes('<meta name="description"') ? '' : `<meta name="description" content="${h(desc)}">`,
      x.includes('rel="canonical"') ? '' : `<link rel="canonical" href="${SITE}/${d}/">`,
      `<meta property="og:title" content="${ttl}">`, `<meta property="og:description" content="${h(desc)}">`, '<meta property="og:type" content="website">',
      `<meta property="og:url" content="${SITE}/${d}/">`, '<meta property="og:site_name" content="Yahibo Studio">', '<meta property="og:locale" content="ja_JP">',
      `<meta property="og:image" content="${SITE}/og.png">`, '<meta name="twitter:card" content="summary_large_image">',
      `<script type="application/ld+json">${JSON.stringify(graph(ORG, appLd(APP_NAMES[d], '/' + d + '/', desc, { operatingSystem: 'Web' })))}</script>`,
    ].filter(Boolean).join('\n');
    x = x.replace(/<\/title>/, '</title>\n' + add);
    writeFileSync(f, x);
  }
  // 検索エンジン用：robots.txt とサイトマップ
  writeFileSync(join(pub, 'robots.txt'), `User-agent: *\nAllow: /\nDisallow: /api/\n\nSitemap: ${SITE}/sitemap.xml\n`);
  writeFileSync(join(pub, 'sitemap.xml'), '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + PAGES().map((u) => `  <url><loc>${SITE + u}</loc><lastmod>${new Date().toISOString().slice(0, 10)}</lastmod></url>\n`).join('') + '</urlset>\n');
  // Google Search Console などの所有権の確認のファイル（site/verify/ に置いたものを、そのまま公開する）
  const vd = join(root, 'site', 'verify');
  if (existsSync(vd)) for (const n of readdirSync(vd)) if (/^[\w.-]+\.(html|txt|xml)$/.test(n)) copyFileSync(join(vd, n), join(pub, n));
  // ログインの戻り先（/auth/）
  mkdirSync(join(pub, 'auth'), { recursive: true });
  writeFileSync(join(pub, 'auth', 'index.html'), fill(readFileSync(join(root, 'site', 'auth', 'index.html'), 'utf8')));
  copyFileSync(join(root, 'site', 'site.css'), join(pub, 'site.css'));
  writeFileSync(join(pub, 'site.js'), fill(readFileSync(join(root, 'site', 'site.js'), 'utf8')));
  // public/ に直接置いているブラウザーのファイルの文も、site/i18n/ja.json から入れ直す
  for (const n of ['team.js', 'migrate.js', join('migrate', 'index.html')]) {
    const f = join(pub, n);
    if (!existsSync(f)) continue;
    const a = readFileSync(f, 'utf8'), b = fill(a);
    if (a !== b) writeFileSync(f, b);
  }
  copyFileSync(join(root, 'site', 'logo', 'favicon.svg'), join(pub, 'favicon.svg'));
  copyFileSync(join(root, 'site', 'logo', 'favicon.ico'), join(pub, 'favicon.ico'));
  copyFileSync(join(root, 'site', 'logo', 'favicon-192.png'), join(pub, 'favicon-192.png'));
  copyFileSync(join(root, 'site', 'logo', 'apple-touch-icon.png'), join(pub, 'apple-touch-icon.png'));
  copyFileSync(join(root, 'site', 'logo', 'matsuko-editor.png'), join(pub, 'matsuko-editor.png'));
  copyFileSync(join(root, 'site', 'logo', 'media-browser.png'), join(pub, 'media-browser.png'));
  copyFileSync(join(root, 'site', 'logo', 'shigoro.svg'), join(pub, 'shigoro.svg'));
  copyFileSync(join(root, 'site', 'logo', 'og.png'), join(pub, 'og.png'));
  console.log('build-site: public/index.html・public/downloads/index.html・public/guide/index.html' + (rel ? `（${rel.ver}）` : '（リリースなし）'));
}
