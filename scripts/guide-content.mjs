// 使い方（/guide/）のアプリごとの詳しいページの形（並び・画像・リンク先）。文は site/i18n/ja.json の guides にある
// 1 つの節：{ id, img（画像の名前。拡張子なし）, phone（スマホの画像）, link（リンク先） }。見出し・説明・画像の説明・項目は ja.json の guides.<slug>.sections.<id>
import { get } from './i18n.mjs';

const SHAPE = [
  { slug: 'portal', icon: 'po', open: '/app/', secs: [
    { id: 'home', img: 'po-home' },
    { id: 'apps', img: 'po-apps' },
    { id: 'projects', img: 'po-projects' },
    { id: 'new', img: 'po-new' },
    { id: 'join', img: 'po-join' },
    { id: 'login', img: 'po-welcome-3', link: '/admin/' },
    { id: 'account' },
    { id: 'welcome', img: 'po-welcome-1' },
    { id: 'install', img: 'po-welcome-4' },
    { id: 'phone', phone: ['po-phone'] },
    { id: 'desktop' },
  ] },
  { slug: 'scenario', icon: 'sw', open: '/scenario/', secs: [
    { id: 'screen', img: 'sw-project' },
    { id: 'plan' },
    { id: 'members', img: 'sw-members' },
    { id: 'progress', img: 'sw-progress' },
    { id: 'flow', img: 'sw-flow' },
    { id: 'cast', img: 'sw-cast' },
    { id: 'board', img: 'sw-board' },
    { id: 'script', img: 'sw-script' },
    { id: 'output', img: 'sw-output' },
    { id: 'preview', img: 'sw-output-preview' },
    { id: 'link' },
    { id: 'history', img: 'sw-history' },
    { id: 'view', img: 'sw-menu-view' },
    { id: 'save' },
    { id: 'desktop' },
  ] },
  { slug: 'editor', icon: 'me', open: '/editor/', secs: [
    { id: 'screen', img: 'me-edit' },
    { id: 'media', img: 'me-media' },
    { id: 'script', img: 'me-script' },
    { id: 'cut', img: 'me-cut' },
    { id: 'edit', img: 'me-edit' },
    { id: 'fx', img: 'me-fx' },
    { id: 'audio', img: 'me-audio' },
    { id: 'export', img: 'me-export' },
    { id: 'dvd' },
    { id: 'new-project', img: 'me-new' },
    { id: 'file', img: 'me-menu-file' },
    { id: 'cloud' },
    { id: 'team' },
    { id: 'tstore' },
    { id: 'phone', phone: ['me-phone-edit', 'me-phone-menu'] },
  ] },
  { slug: 'media', icon: 'mb', open: '/media/', secs: [
    { id: 'home', img: 'mb-home' },
    { id: 'add', img: 'mb-rec' },
    { id: 'terms', img: 'mb-diff' },
    { id: 'team' },
    { id: 'desktop' },
    { id: 'editor' },
    { id: 'library' },
    { id: 'projects' },
    { id: 'cloud' },
    { id: 'phone', phone: ['mb-phone'] },
  ] },
];

/* 形と文を合わせて、build-site.mjs が使う形にする（{ slug, name, icon, desc, open: { href, label }, secs: [{ id, t, p, img, alt, phone, items, link }] }） */
export const GUIDES = SHAPE.map((g) => {
  const tx = get('guides.' + g.slug);
  return {
    slug: g.slug, name: tx.name, icon: g.icon, desc: tx.desc, open: { href: g.open, label: tx.open },
    secs: g.secs.map((s) => {
      const x = tx.sections[s.id];
      if (!x) throw new Error('i18n：ja.json に guides.' + g.slug + '.sections.' + s.id + ' がありません');
      const r = { id: s.id, t: x.title, p: x.text };
      if (s.img) r.img = s.img;
      if (x.alt) r.alt = x.alt;
      if (s.phone) r.phone = s.phone;
      if (x.items) r.items = x.items.map((i) => [i.name, i.text]);
      if (s.link) r.link = [x.link.label, s.link, x.link.text];
      return r;
    }),
  };
});
