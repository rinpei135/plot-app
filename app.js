'use strict';
/* プロット帳：登録不要・端末内保存のプロット作成アプリ。
   1作品 = 1つのJSONオブジェクトとして IndexedDB に保存する。 */

const APP = 'plotapp';
const FORMAT = 1;
// 試用ページ（埋め込み表示）では、URLの書き換えとファイル保存が使えないため代わりの動きをする。
const PREVIEW = !!window.PLOT_PREVIEW;
let memHash = '';
const getHash = () => (PREVIEW ? memHash : location.hash);
const SYNC = window.PlotSync || null; // sync.js（Googleドライブ同期）。無ければ同期なしで動く

// ---------- 小道具 ----------
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const pad = (n) => String(n).padStart(2, '0');

function fmtDate(t) {
  if (!t) return 'なし';
  const d = new Date(t), n = new Date();
  const day0 = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day0(n) - day0(d)) / 864e5);
  const hm = `${d.getHours()}:${pad(d.getMinutes())}`;
  if (diff === 0) return `今日 ${hm}`;
  if (diff === 1) return `昨日 ${hm}`;
  if (diff > 1 && diff < 7) return `${diff}日前`;
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
}

const ICONS = {
  back: '<path d="M15 5l-7 7 7 7"/>',
  search: '<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/>',
  memo: '<path d="M4 20h4L19 9l-4-4L4 16v4z"/>',
  struct: '<rect x="4" y="4" width="16" height="6" rx="1.5"/><rect x="4" y="14" width="16" height="6" rx="1.5"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  person: '<circle cx="12" cy="8" r="4"/><path d="M4 20c1.5-4 4.5-6 8-6s6.5 2 8 6"/>',
  send: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  down: '<path d="M6 9l6 6 6-6"/>',
  right: '<path d="M9 6l6 6-6 6"/>',
  more: '<circle cx="5" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="19" cy="12" r="1.4"/>',
  sliders: '<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>',
  grip: '<circle cx="9" cy="6" r="1.3"/><circle cx="15" cy="6" r="1.3"/><circle cx="9" cy="12" r="1.3"/><circle cx="15" cy="12" r="1.3"/><circle cx="9" cy="18" r="1.3"/><circle cx="15" cy="18" r="1.3"/>',
  out: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
};
const ic = (name, size = 22) =>
  `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</svg>`;

// ---------- 保存（IndexedDB。使えない環境ではメモリに一時保存） ----------
const DB = {
  db: null,
  mem: { works: new Map(), meta: new Map() },
  async open() {
    try {
      this.db = await new Promise((res, rej) => {
        const r = indexedDB.open(APP, 1);
        r.onupgradeneeded = () => {
          r.result.createObjectStore('works', { keyPath: 'id' });
          r.result.createObjectStore('meta');
        };
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
        r.onblocked = () => rej(new Error('blocked'));
      });
    } catch (e) {
      this.db = null;
    }
  },
  run(store, mode, fn) {
    return new Promise((res, rej) => {
      const t = this.db.transaction(store, mode);
      const rq = fn(t.objectStore(store));
      t.oncomplete = () => res(rq ? rq.result : undefined);
      t.onerror = () => rej(t.error);
      t.onabort = () => rej(t.error);
    });
  },
  async allWorks() { return this.db ? this.run('works', 'readonly', (s) => s.getAll()) : [...this.mem.works.values()]; },
  async putWork(w) { if (this.db) return this.run('works', 'readwrite', (s) => s.put(w)); this.mem.works.set(w.id, w); },
  async delWork(id) { if (this.db) return this.run('works', 'readwrite', (s) => s.delete(id)); this.mem.works.delete(id); },
  async getMeta(k) { return this.db ? this.run('meta', 'readonly', (s) => s.get(k)) : this.mem.meta.get(k); },
  async setMeta(k, v) { if (this.db) return this.run('meta', 'readwrite', (s) => s.put(v, k)); this.mem.meta.set(k, v); },
  async clear() {
    if (this.db) {
      await this.run('works', 'readwrite', (s) => s.clear());
      await this.run('meta', 'readwrite', (s) => s.clear());
    }
    this.mem = { works: new Map(), meta: new Map() };
  },
};

// ---------- 状態 ----------
const S = {
  works: [],
  settings: defaultSettings(),
  ui: { view: 'cards', order: 'story', filter: 'all', fsTab: 'open', matTab: 'chars', memoSel: null, q: '' },
};
let R = { name: 'works' };

function defaultSettings() {
  return { theme: 'auto', fontSize: 'm', lastWork: null, lastBackup: null, sync: { enabled: false, folderId: null, files: {}, deleted: {}, lastSync: null } };
}

function newWork(title) {
  const t = Date.now();
  return {
    id: uid(), title, createdAt: t, updatedAt: t,
    memos: [], chapters: [{ id: uid(), title: '第1章', collapsed: false }], scenes: [], foreshadows: [],
    chars: [], places: [], terms: [],
  };
}

// 読み込んだデータの欠けを埋め、壊れた参照を外す。
function normalize(w) {
  w.id = w.id || uid();
  w.title = w.title || '無題の作品';
  w.createdAt = w.createdAt || Date.now();
  w.updatedAt = w.updatedAt || w.createdAt;
  for (const k of ['memos', 'chapters', 'scenes', 'foreshadows', 'chars', 'places', 'terms']) if (!Array.isArray(w[k])) w[k] = [];
  if (!w.chapters.length) w.chapters.push({ id: uid(), title: '第1章', collapsed: false });
  const chIds = new Set(w.chapters.map((c) => c.id));
  const charIds = new Set(w.chars.map((c) => c.id));
  const placeIds = new Set(w.places.map((c) => c.id));
  w.scenes.forEach((s, i) => {
    if (!chIds.has(s.chapterId)) s.chapterId = w.chapters[0].id;
    if (typeof s.timeIndex !== 'number') s.timeIndex = i;
    if (!Array.isArray(s.charIds)) s.charIds = [];
    s.charIds = s.charIds.filter((id) => charIds.has(id));
    if (!charIds.has(s.povId)) s.povId = null;
    if (!placeIds.has(s.placeId)) s.placeId = null;
  });
  const scIds = new Set(w.scenes.map((s) => s.id));
  w.foreshadows.forEach((f) => {
    if (!scIds.has(f.plantSceneId)) f.plantSceneId = null;
    if (!scIds.has(f.payoffSceneId)) f.payoffSceneId = null;
  });
  return w;
}

function touch(w) {
  w.updatedAt = Date.now();
  DB.putWork(w).catch(() => toast('保存に失敗しました。空き容量を確認してください'));
  if (SYNC) SYNC.changed();
}
function saveSettings() { DB.setMeta('settings', S.settings).catch(() => {}); }
function applySettings() {
  const el = document.documentElement;
  if (!PREVIEW) { if (S.settings.theme === 'auto') delete el.dataset.theme; else el.dataset.theme = S.settings.theme; }
  el.dataset.fs = S.settings.fontSize;
}

// ---------- 作品の読み取り ----------
const storyScenes = (w) => w.chapters.flatMap((c) => w.scenes.filter((s) => s.chapterId === c.id));
const timeScenes = (w) => [...w.scenes].sort((a, b) => a.timeIndex - b.timeIndex);
const numMap = (w) => new Map(storyScenes(w).map((s, i) => [s.id, i + 1]));
const byId = (arr, id) => arr.find((x) => x.id === id) || null;
const sceneTitle = (s) => s.title || '無題のシーン';
const fsStatus = (f) => (f.payoffSceneId ? 'done' : f.hold ? 'hold' : 'open');
const openCount = (w) => w.foreshadows.filter((f) => fsStatus(f) === 'open').length;
const timeGroup = (s) => (s.time || '').trim().split(/\s+/)[0] || '日時未設定';
const sceneLabel = (w, s, nums) => `${(nums || numMap(w)).get(s.id)}. ${sceneTitle(s)}`;

function matchFilter(w, s) {
  const f = S.ui.filter;
  if (f === 'all') return true;
  if (f === 'open') return w.foreshadows.some((x) => x.plantSceneId === s.id && fsStatus(x) !== 'done');
  if (f.startsWith('pov:')) return s.povId === f.slice(4);
  return true;
}

function removeScene(w, id) {
  w.scenes = w.scenes.filter((s) => s.id !== id);
  w.foreshadows.forEach((f) => {
    if (f.plantSceneId === id) f.plantSceneId = null;
    if (f.payoffSceneId === id) f.payoffSceneId = null;
  });
}
function addScene(w, chapterId, fields = {}) {
  const s = {
    id: uid(), chapterId: chapterId || w.chapters[w.chapters.length - 1].id, title: '', summary: '', povId: null, placeId: null,
    time: '', charIds: [], note: '', timeIndex: w.scenes.reduce((m, x) => Math.max(m, x.timeIndex), -1) + 1, ...fields,
  };
  w.scenes.push(s);
  return s;
}

// ---------- 画面の切り替え ----------
function parse() {
  const p = getHash().replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
  if (p[0] === 'settings') return { name: 'settings' };
  if (p[0] === 'w' && p[1]) {
    const w = byId(S.works, p[1]);
    if (w) return { name: p[2] || 'memo', w, a: p[3], b: p[4] };
  }
  return { name: 'works' };
}
function go(hash) {
  if (PREVIEW) { memHash = hash; render(); } else if (location.hash === hash) render(); else location.hash = hash;
}
const wh = (w, rest) => `#/w/${w.id}/${rest}`;

function render() {
  R = parse();
  const app = $('#app');
  const key = getHash();
  const old = $('main');
  const keep = old && app.dataset.route === key ? old.scrollTop : 0;
  let html;
  if (R.name === 'works') html = worksView();
  else if (R.name === 'settings') html = settingsView();
  else {
    if (S.settings.lastWork !== R.w.id) { S.settings.lastWork = R.w.id; saveSettings(); }
    html = workShell();
  }
  app.innerHTML = html;
  app.dataset.route = key;
  const m = $('main');
  if (m && keep) m.scrollTop = keep;
  document.title = R.w ? `${R.w.title} - プロット帳` : 'プロット帳';
}

// ---------- 作品一覧 ----------
function worksView() {
  const works = [...S.works].sort((a, b) => b.updatedAt - a.updatedAt);
  const cards = works.map((w) => {
    const oc = openCount(w);
    const fs = w.foreshadows.length
      ? (oc ? `<span class="chip plant">未回収の伏線 ${oc}</span>` : '<span class="chip pay">伏線はすべて回収済み</span>')
      : '';
    return `<div class="card row">
      <a class="grow stack" style="text-decoration:none;color:inherit;gap:6px" href="${wh(w, 'memo')}">
        <span class="row between"><span class="h" style="overflow-wrap:anywhere">${esc(w.title)}</span><span class="sub" style="flex:0 0 auto">${fmtDate(w.updatedAt)}</span></span>
        <span class="chips"><span class="chip">${w.scenes.length}シーン</span><span class="chip">メモ ${w.memos.length}</span>${fs}</span>
        ${SYNC && SYNC.enabled ? `<span class="sub ${SYNC.isDirty(w) ? 'warn-text' : ''}">${SYNC.isDirty(w) ? '未同期の変更があります' : 'ドライブと同期済み'}</span>` : ''}
      </a>
      <button class="icon-btn" data-act="workMenu" data-id="${w.id}" aria-label="${esc(w.title)}の操作">${ic('more')}</button>
    </div>`;
  }).join('');
  const empty = `<div class="empty stack"><p>まだ作品がありません。</p><p class="sub">「新しい作品を作る」から始めるか、サンプルで動きを確かめられます。</p>
    <button class="btn" data-act="sample">サンプル作品を入れる</button></div>`;
  return `<div class="shell">
    <header class="bar"><h1 class="grow">作品</h1><a class="icon-btn" href="#/settings" aria-label="設定">${ic('sliders')}</a></header>
    <main class="narrow">
      ${DB.db ? '' : '<p class="banner">このブラウザでは端末への保存が使えません。閉じると内容が消えるので、設定からファイルに保存してください。</p>'}
      ${cards || empty}
      <button class="btn primary big" data-act="newWork">新しい作品を作る</button>
      <button class="btn big" data-act="importFile">ファイルから読み込む</button>
      <p class="sub center">会員登録は不要です。作品はこの端末に保存されます。</p>
    </main>
  </div>`;
}

// ---------- 作品の中の共通枠 ----------
function workShell() {
  const w = R.w;
  const sub = { scene: 'structure', material: 'materials', search: null }[R.name];
  const tab = sub === undefined ? R.name : sub;
  const views = { memo: memoView, structure: structureView, scene: sceneView, foreshadow: foreshadowView, materials: materialsView, material: materialView, search: searchView };
  const view = views[R.name] || memoView;
  const oc = openCount(w);
  const backTo = R.name === 'scene' ? wh(w, 'structure') : R.name === 'material' ? wh(w, 'materials') : R.name === 'search' ? wh(w, 'memo') : '#/works';
  const backLabel = R.name === 'scene' ? '構成に戻る' : R.name === 'material' ? '資料に戻る' : R.name === 'search' ? '作品に戻る' : '作品一覧へ戻る';
  const tabLink = (name, label, icon, extra = '') =>
    `<a href="${wh(w, name)}" ${tab === name ? 'aria-current="page"' : ''}>${ic(icon, 24)}<span>${label}${extra}</span></a>`;
  const body = view(w);
  return `<div class="shell work">
    <header class="bar">
      <a class="bar-title" href="${backTo}" aria-label="${backLabel}">${ic('back', 20)}
        <span class="txt"><span class="name">${esc(w.title)}</span><span class="sub" id="sync-status">${!DB.db ? '一時保存（閉じると消えます）' : SYNC ? esc(SYNC.label(w)) : 'この端末に保存済み'}</span></span></a>
      ${SYNC && SYNC.enabled ? `<button class="btn small line" id="sync-reconnect" data-act="syncConnect" ${SYNC.state === 'needauth' ? '' : 'hidden'}>再接続</button>` : ''}
      <a class="icon-btn" href="${wh(w, 'search')}" aria-label="検索">${ic('search')}</a>
    </header>
    <nav class="tabs" aria-label="メイン">
      ${tabLink('memo', 'メモ', 'memo', w.memos.length ? ` ${w.memos.length}` : '')}
      ${tabLink('structure', '構成', 'struct')}
      ${tabLink('foreshadow', '伏線', 'link', oc ? ` <span class="badge">未回収${oc}</span>` : '')}
      ${tabLink('materials', '資料', 'person')}
      <span class="spacer side-only"></span>
      <button class="btn side-only" data-act="exportText">${ic('out', 18)}テキストで書き出す</button>
    </nav>
    ${body.main}
    ${body.composer || ''}
    ${R.name === 'memo' || R.name === 'search' ? '' : `<button class="fab" data-act="quickMemo" aria-label="メモを追加">${ic('memo', 24)}</button>`}
  </div>`;
}

// ---------- メモ ----------
function memoView(w) {
  const ms = [...w.memos].sort((a, b) => b.createdAt - a.createdAt);
  const list = ms.map((m) => {
    const sel = S.ui.memoSel === m.id;
    return `<article class="card ${sel ? 'sel' : ''}">
      <button class="memo-body" data-act="memoSel" data-id="${m.id}" aria-expanded="${sel}"><p>${esc(m.text)}</p><span class="sub">${fmtDate(m.createdAt)}</span></button>
      ${sel ? `<div class="memo-acts">
        <button class="btn" data-act="memoTo" data-to="scene" data-id="${m.id}">シーンにする</button>
        <button class="btn" data-act="memoTo" data-to="char" data-id="${m.id}">キャラにする</button>
        <button class="btn" data-act="memoTo" data-to="fs" data-id="${m.id}">伏線にする</button>
      </div>
      <div class="row" style="margin-top:8px"><button class="btn small grow" data-act="memoEdit" data-id="${m.id}">書き直す</button><button class="btn small danger grow" data-act="memoDel" data-id="${m.id}">削除</button></div>` : ''}
    </article>`;
  }).join('');
  return {
    main: `<main class="narrow">
      <div class="row between"><h2 class="h">未整理のメモ</h2><span class="sub">${ms.length}件</span></div>
      ${list || '<p class="empty">思いついたことを下の欄に書いてください。<br>あとでシーン・キャラ・伏線に変えられます。</p>'}
      ${ms.length ? '<p class="sub center">メモを押すと、シーン・キャラ・伏線に変えられます</p>' : ''}
    </main>`,
    composer: `<form class="composer" data-form="memo"><input name="t" aria-label="メモを入力" placeholder="思いついたことを書く" autocomplete="off" enterkeyhint="send">
      <button class="send" aria-label="メモを追加">${ic('send')}</button></form>`,
  };
}

// ---------- 構成 ----------
function sceneChips(w, s, extra = '') {
  const pov = byId(w.chars, s.povId);
  const plant = w.foreshadows.filter((f) => f.plantSceneId === s.id).length;
  const pay = w.foreshadows.filter((f) => f.payoffSceneId === s.id).length;
  return `<span class="chips">${extra}${pov ? `<span class="chip">視点 ${esc(pov.name)}</span>` : ''}${plant ? `<span class="chip plant">張る ${plant}</span>` : ''}${pay ? `<span class="chip pay">回収 ${pay}</span>` : ''}</span>`;
}
function sceneCard(w, s, nums, drag, timeMode) {
  const ch = byId(w.chapters, s.chapterId);
  const head = timeMode
    ? `<span class="t">${esc(sceneTitle(s))}</span><span class="s">${esc([s.time, `語る順 ${nums.get(s.id)}`, ch ? ch.title : ''].filter(Boolean).join(' ・ '))}</span>`
    : `<span class="t">${nums.get(s.id)}. ${esc(sceneTitle(s))}</span>${s.summary ? `<span class="s">${esc(s.summary)}</span>` : ''}`;
  return `<div class="card scene ${drag ? '' : 'nodrag'}" data-scene-card="${s.id}">
    ${drag ? `<button class="handle" data-handle aria-label="${esc(sceneTitle(s))}を並べ替える">${ic('grip', 20)}</button>` : ''}
    <a class="scene-link" href="${wh(w, 'scene/' + s.id)}">${head}${sceneChips(w, s)}</a>
  </div>`;
}
function structureView(w) {
  const ui = S.ui;
  const nums = numMap(w);
  const povs = [...new Set(w.scenes.map((s) => s.povId).filter(Boolean))].map((id) => byId(w.chars, id)).filter(Boolean);
  if (ui.filter.startsWith('pov:') && !povs.some((c) => 'pov:' + c.id === ui.filter)) ui.filter = 'all';
  const pill = (v, label) => `<button class="pill" data-act="filter" data-v="${v}" aria-pressed="${ui.filter === v}">${esc(label)}</button>`;
  const controls = `
    <div class="seg" role="group" aria-label="表示の切り替え">
      <button data-act="view" data-v="cards" aria-pressed="${ui.view === 'cards'}">カード</button>
      <button data-act="view" data-v="timeline" aria-pressed="${ui.view === 'timeline'}">タイムライン</button>
    </div>
    <div class="row"><span class="label" style="flex:0 0 auto">並び順</span>
      <div class="seg2 grow" role="group" aria-label="並び順">
        <button data-act="order" data-v="story" aria-pressed="${ui.order === 'story'}">語る順</button>
        <button data-act="order" data-v="time" aria-pressed="${ui.order === 'time'}">作中の時間順</button>
      </div></div>
    <div class="pills" role="group" aria-label="絞り込み">${pill('all', 'すべて')}${povs.map((c) => pill('pov:' + c.id, '視点 ' + c.name)).join('')}${pill('open', '未回収あり')}</div>`;
  const drag = ui.filter === 'all';
  let body;
  if (ui.view === 'timeline') body = timelineHtml(w, nums);
  else if (ui.order === 'time') {
    const list = timeScenes(w).filter((s) => matchFilter(w, s));
    let prev = null;
    const items = list.map((s) => {
      const g = timeGroup(s);
      const h = g !== prev ? `<h3 class="group-h">${esc(g)}</h3>` : '';
      prev = g;
      return h + sceneCard(w, s, nums, drag, true);
    }).join('');
    body = `<div class="ch-list" data-list="time">${items || '<p class="empty">当てはまるシーンがありません。</p>'}</div>
      <p class="sub">シーン詳細の「作中の日時」の先頭の語（例：1日目）でまとめています。${drag ? '左のつまみで時間順を並べ替えられます。' : ''}</p>`;
  } else {
    body = w.chapters.map((c) => {
      const all = w.scenes.filter((s) => s.chapterId === c.id);
      const list = all.filter((s) => matchFilter(w, s));
      return `<section class="ch-list" data-list="${c.id}">
        <div class="chapter-head">
          <button class="chapter-toggle" data-act="chToggle" data-id="${c.id}" aria-expanded="${!c.collapsed}">${ic(c.collapsed ? 'right' : 'down', 18)}
            <span class="t">${esc(c.title)}</span><span class="sub" style="flex:0 0 auto">${all.length}シーン</span></button>
          <button class="icon-btn" data-act="chMenu" data-id="${c.id}" aria-label="${esc(c.title)}の操作">${ic('more')}</button>
        </div>
        ${c.collapsed ? '' : list.map((s) => sceneCard(w, s, nums, drag, false)).join('') +
          `<button class="btn dashed" data-act="sceneAdd" data-id="${c.id}">シーンを追加</button>`}
      </section>`;
    }).join('') + '<button class="btn" data-act="chAdd">章を追加</button>';
  }
  return { main: `<main class="${ui.view === 'timeline' ? '' : 'narrow'}">${controls}${body}</main>` };
}

function timelineHtml(w, nums) {
  const timeMode = S.ui.order === 'time';
  const cols = (timeMode ? timeScenes(w) : storyScenes(w)).filter((s) => matchFilter(w, s));
  if (!cols.length) return '<p class="empty">表示できるシーンがありません。カード表示でシーンを追加してください。</p>';
  const colOf = new Map(cols.map((s, i) => [s.id, i]));
  let out = '';
  let row = 1;
  // 見出し行：語る順は章、時間順は日付のまとまり
  const keyOf = (s) => (timeMode ? timeGroup(s) : s.chapterId);
  const nameOf = (s) => (timeMode ? timeGroup(s) : (byId(w.chapters, s.chapterId) || {}).title || '');
  for (let i = 0; i < cols.length;) {
    let j = i;
    while (j + 1 < cols.length && keyOf(cols[j + 1]) === keyOf(cols[i])) j++;
    out += `<div class="tl-head" style="grid-column:${i + 2}/${j + 3};grid-row:${row}">${esc(nameOf(cols[i]))}</div>`;
    i = j + 1;
  }
  row++;
  const povIds = [...new Set(cols.map((s) => s.povId || ''))];
  for (const pid of povIds) {
    const c = byId(w.chars, pid);
    out += `<div class="tl-label" style="grid-column:1;grid-row:${row}">${c ? esc(c.name) : '視点なし'}</div>`;
    out += `<div class="tl-strip" style="grid-column:2/${cols.length + 2};grid-row:${row}"></div>`;
    cols.forEach((s, i) => {
      if ((s.povId || '') !== pid) return;
      out += `<a class="tl-card" href="${wh(w, 'scene/' + s.id)}" style="grid-column:${i + 2};grid-row:${row}">
        <span class="t">${nums.get(s.id)}. ${esc(sceneTitle(s))}</span>${s.summary ? `<span class="s">${esc(s.summary)}</span>` : ''}${timeMode && s.time ? `<span class="sub">${esc(s.time)}</span>` : ''}</a>`;
    });
    row++;
  }
  const fss = w.foreshadows.filter((f) => colOf.has(f.plantSceneId));
  if (fss.length) {
    out += `<div class="tl-sec" style="grid-column:1/${cols.length + 2};grid-row:${row}">伏線（張る → 回収）</div>`;
    row++;
    for (const f of fss) {
      const a = colOf.get(f.plantSceneId);
      const done = fsStatus(f) === 'done';
      const b = done && colOf.has(f.payoffSceneId) ? colOf.get(f.payoffSceneId) : cols.length - 1;
      const lo = Math.min(a, b), hi = Math.max(a, b);
      const endLabel = done ? '回収' : f.hold ? '保留' : '未回収';
      out += `<a class="tl-label small" href="${wh(w, 'foreshadow')}" style="grid-column:1;grid-row:${row};text-decoration:none;color:inherit">${esc(f.title)}</a>`;
      out += `<div class="tl-bar ${done ? '' : 'open'} ${a > b ? 'rev' : ''}" style="grid-column:${lo + 2}/${hi + 3};grid-row:${row}"><span class="p a">張る</span><span class="ln"></span><span class="p b">${endLabel}</span></div>`;
      row++;
    }
  }
  return `<div class="tl-wrap"><div class="tl" style="grid-template-columns:7.5em repeat(${cols.length},minmax(128px,1fr))">${out}</div></div>
    <p class="sub">シーンを押すと詳細が開きます。並べ替えはカード表示で行えます。</p>`;
}

// ---------- シーン詳細 ----------
function sceneView(w) {
  const s = byId(w.scenes, R.a);
  if (!s) return { main: `<main class="narrow"><p class="empty">このシーンは見つかりません。</p><a class="btn" href="${wh(w, 'structure')}">構成に戻る</a></main>` };
  const nums = numMap(w);
  const opt = (arr, cur, none) => `<option value="">${none}</option>${arr.map((x) => `<option value="${x.id}" ${x.id === cur ? 'selected' : ''}>${esc(x.name || '名前未設定')}</option>`).join('')}<option value="__new">＋ 新しく追加…</option>`;
  const plant = w.foreshadows.filter((f) => f.plantSceneId === s.id);
  const pay = w.foreshadows.filter((f) => f.payoffSceneId === s.id);
  const fsRow = (f, role) => {
    const other = role === 'plant' ? byId(w.scenes, f.payoffSceneId) : byId(w.scenes, f.plantSceneId);
    const txt = role === 'plant'
      ? (other ? `回収：${esc(sceneLabel(w, other, nums))}` : f.hold ? '保留中' : '<span class="warn-text">回収先が未設定</span>')
      : (other ? `張った場面：${esc(sceneLabel(w, other, nums))}` : '張った場面が未設定');
    return `<div class="card fs-item"><span class="chip ${role === 'plant' ? 'plant' : 'pay'}">${role === 'plant' ? '張る' : '回収'}</span>
      <div class="grow stack" style="gap:0"><span style="font-weight:600;overflow-wrap:anywhere">${esc(f.title)}</span><span class="sub">${txt}</span></div>
      <button class="btn small" data-act="fsUnlink" data-id="${f.id}" data-role="${role}">外す</button></div>`;
  };
  return { main: `<main class="narrow">
    <p class="sub">${esc((byId(w.chapters, s.chapterId) || {}).title || '')} ・ 語る順 ${nums.get(s.id)}</p>
    <div class="field"><label class="label" for="f-title">タイトル</label><input id="f-title" data-chg="scene" data-k="title" value="${esc(s.title)}" placeholder="無題のシーン" style="font-weight:700"></div>
    <div class="field"><label class="label" for="f-sum">要約</label><textarea id="f-sum" rows="3" data-chg="scene" data-k="summary" placeholder="このシーンで何が起きるか">${esc(s.summary)}</textarea></div>
    <div class="grid2">
      <div class="field"><label class="label" for="f-pov">視点キャラ</label><select id="f-pov" data-chg="scene" data-k="povId">${opt(w.chars, s.povId, 'なし')}</select></div>
      <div class="field"><label class="label" for="f-place">場所</label><select id="f-place" data-chg="scene" data-k="placeId">${opt(w.places, s.placeId, 'なし')}</select></div>
      <div class="field"><label class="label" for="f-ch">章</label><select id="f-ch" data-chg="scene" data-k="chapterId">${w.chapters.map((c) => `<option value="${c.id}" ${c.id === s.chapterId ? 'selected' : ''}>${esc(c.title)}</option>`).join('')}</select></div>
      <div class="field"><label class="label" for="f-time">作中の日時</label><input id="f-time" data-chg="scene" data-k="time" value="${esc(s.time)}" placeholder="例：1日目 夜"></div>
    </div>
    <div class="stack"><span class="label">登場キャラ</span>
      <div class="row wrap">${w.chars.map((c) => `<button class="toggle-chip" data-act="toggleChar" data-id="${c.id}" aria-pressed="${s.charIds.includes(c.id)}">${esc(c.name || '名前未設定')}</button>`).join('')}
        <button class="toggle-chip" style="border-style:dashed" data-act="charQuick">追加</button></div></div>
    <div class="stack"><span class="label">このシーンの伏線</span>
      ${plant.map((f) => fsRow(f, 'plant')).join('')}${pay.map((f) => fsRow(f, 'pay')).join('')}
      <div class="row"><button class="btn grow" data-act="fsPlantHere">ここで伏線を張る</button><button class="btn grow" data-act="fsPayHere">ここで回収する</button></div></div>
    <div class="field"><label class="label" for="f-note">メモ</label><textarea id="f-note" rows="3" data-chg="scene" data-k="note" placeholder="自由に書けます">${esc(s.note)}</textarea></div>
    <button class="btn danger" data-act="sceneDel">このシーンを削除</button>
  </main>` };
}

// ---------- 伏線 ----------
function foreshadowView(w) {
  const nums = numMap(w);
  const count = { open: 0, done: 0, hold: 0 };
  w.foreshadows.forEach((f) => count[fsStatus(f)]++);
  const tab = S.ui.fsTab;
  const seg = (v, label) => `<button data-act="fsTab" data-v="${v}" aria-pressed="${tab === v}">${label} ${count[v]}</button>`;
  const list = w.foreshadows.filter((f) => fsStatus(f) === tab).map((f) => {
    const a = byId(w.scenes, f.plantSceneId), b = byId(w.scenes, f.payoffSceneId);
    const sc = (s) => (s ? `<a href="${wh(w, 'scene/' + s.id)}">${esc(sceneLabel(w, s, nums))}</a>` : '<span class="sub">未設定</span>');
    return `<article class="card stack">
      <div class="row between"><h3 style="font-size:1em;overflow-wrap:anywhere">${esc(f.title)}</h3><button class="icon-btn" data-act="fsMenu" data-id="${f.id}" aria-label="${esc(f.title)}の操作">${ic('more')}</button></div>
      <dl class="kv"><dt class="warn-text">張る</dt><dd>${sc(a)}</dd><dt>回収</dt><dd>${sc(b)}</dd></dl>
      <div class="row">
        <button class="btn small grow" data-act="fsPick" data-role="plant" data-id="${f.id}">張るシーンを選ぶ</button>
        <button class="btn small line grow" data-act="fsPick" data-role="payoff" data-id="${f.id}">回収するシーンを選ぶ</button>
      </div>
    </article>`;
  }).join('');
  const emptyMsg = { open: '未回収の伏線はありません。', done: '回収済みの伏線はまだありません。', hold: '保留中の伏線はありません。' }[tab];
  return { main: `<main class="narrow">
    <div class="seg" role="group" aria-label="状態で絞り込む">${seg('open', '未回収')}${seg('done', '回収済み')}${seg('hold', '保留')}</div>
    ${tab === 'open' && count.open ? `<p class="banner">回収先が決まっていない伏線が${count.open}件あります。</p>` : ''}
    ${list || `<p class="empty">${emptyMsg}</p>`}
    <button class="btn dashed" data-act="fsAdd">伏線を追加</button>
  </main>` };
}

// ---------- 資料 ----------
const MAT = {
  chars: { label: 'キャラ', add: 'キャラを追加', fields: [['name', '名前'], ['role', '役割・立場'], ['look', '外見', 1], ['personality', '性格', 1], ['goal', '目的', 1], ['secret', '秘密', 1], ['note', 'メモ', 1]] },
  places: { label: '場所', add: '場所を追加', fields: [['name', '名前'], ['note', '説明', 1]] },
  terms: { label: '用語', add: '用語を追加', fields: [['name', '用語'], ['note', '説明', 1]] },
};
function matScenes(w, type, m) {
  const list = storyScenes(w);
  if (type === 'chars') return list.filter((s) => s.povId === m.id || s.charIds.includes(m.id));
  if (type === 'places') return list.filter((s) => s.placeId === m.id);
  const n = (m.name || '').trim();
  return n ? list.filter((s) => [s.title, s.summary, s.note].some((t) => (t || '').includes(n))) : [];
}
function materialsView(w) {
  const tab = S.ui.matTab;
  const seg = Object.entries(MAT).map(([k, v]) => `<button data-act="matTab" data-v="${k}" aria-pressed="${tab === k}">${v.label} ${w[k].length}</button>`).join('');
  const list = w[tab].map((m) => {
    const name = m.name || '名前未設定';
    const sub = tab === 'chars' ? (m.role || '') : (m.note || '').split('\n')[0];
    return `<a class="card list-link" href="${wh(w, `material/${tab}/${m.id}`)}"><span class="avatar" aria-hidden="true">${esc([...name][0])}</span>
      <span class="grow stack" style="gap:0"><span style="font-weight:700;overflow-wrap:anywhere">${esc(name)}</span>${sub ? `<span class="sub" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(sub)}</span>` : ''}</span>
      <span class="sub" style="flex:0 0 auto">${matScenes(w, tab, m).length}シーン</span></a>`;
  }).join('');
  return { main: `<main class="narrow">
    <div class="seg" role="group" aria-label="資料の種類">${seg}</div>
    ${list || `<p class="empty">${MAT[tab].label}はまだありません。</p>`}
    <button class="btn dashed" data-act="matAdd">${MAT[tab].add}</button>
  </main>` };
}
function materialView(w) {
  const type = MAT[R.a] ? R.a : 'chars';
  const m = byId(w[type], R.b);
  if (!m) return { main: `<main class="narrow"><p class="empty">この資料は見つかりません。</p><a class="btn" href="${wh(w, 'materials')}">資料に戻る</a></main>` };
  const nums = numMap(w);
  const fields = MAT[type].fields.map(([k, label, multi]) => `<div class="field"><label class="label" for="m-${k}">${label}</label>${multi
    ? `<textarea id="m-${k}" rows="2" data-chg="mat" data-k="${k}">${esc(m[k])}</textarea>`
    : `<input id="m-${k}" data-chg="mat" data-k="${k}" value="${esc(m[k])}" ${k === 'name' ? 'style="font-weight:700"' : ''}>`}</div>`).join('');
  const scenes = matScenes(w, type, m);
  return { main: `<main class="narrow">
    <p class="sub">${MAT[type].label}</p>
    ${fields}
    <div class="card stack" style="gap:2px"><span class="label">登場するシーン（自動）</span>
      ${scenes.map((s) => `<a class="plain-link" href="${wh(w, 'scene/' + s.id)}">${esc(sceneLabel(w, s, nums))}</a>`).join('') || `<span class="sub">${type === 'terms' ? 'この用語を含むシーンはまだありません。' : 'まだどのシーンにも登場していません。'}</span>`}
    </div>
    <button class="btn danger" data-act="matDel">この${MAT[type].label}を削除</button>
  </main>` };
}

// ---------- 検索 ----------
function searchResults(w) {
  const q = S.ui.q.trim().toLowerCase();
  if (!q) return '<p class="empty">シーン・キャラ・場所・用語・伏線・メモをまとめて探せます。</p>';
  const hit = (...t) => t.some((x) => (x || '').toLowerCase().includes(q));
  const nums = numMap(w);
  const sec = (title, items) => (items.length ? `<h3 class="sec">${title}</h3>${items.join('')}` : '');
  const item = (href, title, sub) => `<a class="card list-link" href="${href}"><span class="grow stack" style="gap:0"><span style="font-weight:700;overflow-wrap:anywhere">${esc(title)}</span>${sub ? `<span class="sub">${esc(sub)}</span>` : ''}</span></a>`;
  const out = [
    sec('シーン', storyScenes(w).filter((s) => hit(s.title, s.summary, s.note, s.time)).map((s) => item(wh(w, 'scene/' + s.id), sceneLabel(w, s, nums), s.summary))),
    sec('キャラ', w.chars.filter((c) => hit(c.name, c.role, c.look, c.personality, c.goal, c.secret, c.note)).map((c) => item(wh(w, 'material/chars/' + c.id), c.name || '名前未設定', c.role))),
    sec('場所', w.places.filter((c) => hit(c.name, c.note)).map((c) => item(wh(w, 'material/places/' + c.id), c.name || '名前未設定', c.note))),
    sec('用語', w.terms.filter((c) => hit(c.name, c.note)).map((c) => item(wh(w, 'material/terms/' + c.id), c.name || '名前未設定', c.note))),
    sec('伏線', w.foreshadows.filter((f) => hit(f.title)).map((f) => item(wh(w, 'foreshadow'), f.title, { open: '未回収', done: '回収済み', hold: '保留' }[fsStatus(f)]))),
    sec('メモ', w.memos.filter((m) => hit(m.text)).map((m) => item(wh(w, 'memo'), m.text, fmtDate(m.createdAt)))),
  ].join('');
  return out || '<p class="empty">見つかりませんでした。</p>';
}
function searchView(w) {
  return { main: `<main class="narrow">
    <div class="field"><label class="label" for="q">検索</label><input id="q" type="search" data-chg="search" value="${esc(S.ui.q)}" placeholder="ことばを入力" autocomplete="off"></div>
    <div id="results" class="stack">${searchResults(w)}</div>
  </main>` };
}

// ---------- 設定 ----------
function syncCard() {
  const head = '<span style="font-weight:700">Googleドライブと同期</span>';
  if (!SYNC || !SYNC.available) {
    return `<section class="card stack">${head}
      <p class="note">${PREVIEW ? '試用ページでは使えません。' : 'まだ準備ができていません（Googleとの接続設定が未登録です）。'}下の「ファイルに保存」で端末間の受け渡しとバックアップができます。</p></section>`;
  }
  const s = S.settings.sync;
  if (!SYNC.enabled) {
    return `<section class="card stack">${head}
      <p class="sub">あなたのGoogleドライブに「プロット帳」フォルダを作り、作品を保存します。スマホとPCで同じ作品を使えます。</p>
      <p class="sub">このアプリが作ったファイルにだけアクセスします。ドライブのほかのファイルは見えません。</p>
      <button class="btn primary" data-act="syncConnect">Googleドライブに接続</button></section>`;
  }
  const stateText = { syncing: '同期中…', needauth: '停止中（再接続が必要です）', error: `失敗（${esc(SYNC.error)}）`, offline: 'オフライン', idle: SYNC.isDirty() ? '未同期の変更あり' : '同期済み' }[SYNC.state] || '';
  return `<section class="card stack">${head}
    <dl class="kv"><dt>状態</dt><dd>${stateText}</dd><dt>前回</dt><dd>${fmtDate(s.lastSync)}</dd><dt>保存先</dt><dd>マイドライブ ／ プロット帳</dd></dl>
    <p class="sub">編集すると少しあとに自動で同期します。約1時間ごとにGoogleへの再接続を求められることがあります。</p>
    <div class="row"><button class="btn line grow" data-act="${SYNC.state === 'needauth' ? 'syncConnect' : 'syncNow'}">${SYNC.state === 'needauth' ? '再接続' : '今すぐ同期'}</button><button class="btn grow" data-act="syncOff">接続を解除</button></div></section>`;
}
function settingsView() {
  if (SYNC) SYNC.preload();
  const st = S.settings;
  const o = (v, label, cur) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${label}</option>`;
  return `<div class="shell">
    <header class="bar"><a class="icon-btn" href="#/works" aria-label="作品一覧に戻る">${ic('back')}</a><h1 class="grow" style="padding-left:0">設定</h1></header>
    <main class="narrow">
      <h2 class="sec">同期</h2>
      ${syncCard()}
      <h2 class="sec">バックアップ</h2>
      <section class="card stack">
        <div class="row"><button class="btn grow" data-act="exportAll">ファイルに保存</button><button class="btn grow" data-act="importFile">ファイルから復元</button></div>
        <span class="sub">前回のファイル保存：${fmtDate(st.lastBackup)}</span>
        <span class="sub">全作品を1つのファイルにまとめます。作品ごとの保存とテキスト書き出しは、作品一覧の「…」から行えます。</span>
      </section>
      <h2 class="sec">表示</h2>
      <section class="card stack">
        ${PREVIEW ? '' : `<div class="row between"><label for="set-theme">テーマ</label><select id="set-theme" class="btn" data-chg="setting" data-k="theme">${o('auto', '端末に合わせる', st.theme)}${o('light', 'ライト', st.theme)}${o('dark', 'ダーク', st.theme)}</select></div>`}
        <div class="row between"><label for="set-fs">文字の大きさ</label><select id="set-fs" class="btn" data-chg="setting" data-k="fontSize">${o('s', '小さめ', st.fontSize)}${o('m', '標準', st.fontSize)}${o('l', '大きめ', st.fontSize)}</select></div>
      </section>
      <h2 class="sec">データ</h2>
      <button class="btn danger" data-act="wipe">この端末のデータをすべて消す</button>
      <p class="sub">消す前に「ファイルに保存」をおすすめします。ドライブ上のファイルは消えません。</p>
    </main>
  </div>`;
}

// ---------- ダイアログと通知 ----------
function dlg(inner) {
  return new Promise((res) => {
    const d = document.createElement('dialog');
    d.className = 'dlg';
    d.innerHTML = inner;
    document.body.append(d);
    let val = null;
    d.addEventListener('click', (e) => {
      const b = e.target.closest('[data-val]');
      if (b) { val = b.dataset.val; d.close(); } else if (e.target === d) d.close();
    });
    const f = $('form', d);
    if (f) f.addEventListener('submit', (e) => { e.preventDefault(); val = new FormData(f); d.close(); });
    d.addEventListener('close', () => { d.remove(); res(val); });
    d.showModal();
    const first = $('input,textarea', d);
    if (first) { first.focus(); if (first.select) first.select(); }
  });
}
async function ask(title, value = '', placeholder = '', multiline = false) {
  const field = multiline
    ? `<textarea name="v" rows="4" aria-label="${esc(title)}" placeholder="${esc(placeholder)}">${esc(value)}</textarea>`
    : `<input name="v" aria-label="${esc(title)}" value="${esc(value)}" placeholder="${esc(placeholder)}" autocomplete="off">`;
  const r = await dlg(`<form><h2>${esc(title)}</h2>${field}<div class="acts"><button type="button" class="btn" data-val="">キャンセル</button><button class="btn primary">決定</button></div></form>`);
  if (!(r instanceof FormData)) return null;
  return String(r.get('v')).trim() || null;
}
async function confirmDlg(message, okLabel = '削除する') {
  const r = await dlg(`<div class="stack"><h2>${esc(message)}</h2><div class="acts"><button class="btn" data-val="no">キャンセル</button><button class="btn danger" data-val="yes">${esc(okLabel)}</button></div></div>`);
  return r === 'yes';
}
async function pick(title, items, emptyText = '選べる項目がありません。') {
  const list = items.map((x) => `<button class="btn opt ${x.cls || ''}" data-val="${esc(x.id)}"><span>${esc(x.label)}</span>${x.sub ? `<span class="sub">${esc(x.sub)}</span>` : ''}</button>`).join('');
  return dlg(`<div class="stack"><h2>${esc(title)}</h2>${list || `<p class="sub">${esc(emptyText)}</p>`}<div class="acts"><button class="btn" data-val="">閉じる</button></div></div>`).then((r) => r || null);
}
function toast(msg) {
  $$('.toast').forEach((x) => x.remove());
  const t = document.createElement('div');
  t.className = 'toast';
  t.setAttribute('role', 'status');
  t.textContent = msg;
  document.body.append(t);
  setTimeout(() => t.remove(), 2400);
}

// ---------- 書き出し・読み込み ----------
function download(name, text, type) {
  if (PREVIEW) {
    dlg(`<div class="stack"><h2>${esc(name)}</h2><p class="sub">試用ページではファイル保存が使えません。下の内容をコピーしてください。</p><textarea rows="10" readonly aria-label="書き出した内容">${esc(text)}</textarea><div class="acts"><button class="btn" data-val="">閉じる</button></div></div>`);
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
const safeName = (s) => (s || '作品').replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 40);
const stamp = () => { const d = new Date(); return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`; };
const pack = (works) => JSON.stringify({ app: APP, format: FORMAT, exportedAt: Date.now(), works }, null, 2);

function workText(w) {
  const nums = numMap(w);
  const name = (arr, id) => (byId(arr, id) || {}).name || '';
  const L = [`# ${w.title}`, ''];
  for (const c of w.chapters) {
    L.push(`## ${c.title}`, '');
    for (const s of w.scenes.filter((x) => x.chapterId === c.id)) {
      L.push(`### ${nums.get(s.id)}. ${sceneTitle(s)}`);
      const meta = [['視点', name(w.chars, s.povId)], ['場所', name(w.places, s.placeId)], ['日時', s.time], ['登場', s.charIds.map((id) => name(w.chars, id)).filter(Boolean).join('、')]].filter((x) => x[1]);
      if (meta.length) L.push(meta.map(([k, v]) => `${k}：${v}`).join(' / '));
      if (s.summary) L.push('', s.summary);
      const pl = w.foreshadows.filter((f) => f.plantSceneId === s.id).map((f) => f.title);
      const py = w.foreshadows.filter((f) => f.payoffSceneId === s.id).map((f) => f.title);
      if (pl.length) L.push('', `伏線を張る：${pl.join('、')}`);
      if (py.length) L.push(`伏線を回収：${py.join('、')}`);
      if (s.note) L.push('', `メモ：${s.note}`);
      L.push('');
    }
  }
  if (w.foreshadows.length) {
    L.push('## 伏線一覧', '');
    for (const f of w.foreshadows) {
      const a = byId(w.scenes, f.plantSceneId), b = byId(w.scenes, f.payoffSceneId);
      L.push(`- ${f.title}（${{ open: '未回収', done: '回収済み', hold: '保留' }[fsStatus(f)]}）：${a ? sceneLabel(w, a, nums) : '未設定'} → ${b ? sceneLabel(w, b, nums) : '未設定'}`);
    }
    L.push('');
  }
  for (const [k, v] of Object.entries(MAT)) {
    if (!w[k].length) continue;
    L.push(`## ${v.label}`, '');
    for (const m of w[k]) {
      L.push(`### ${m.name || '名前未設定'}`);
      for (const [fk, label] of v.fields.slice(1)) if (m[fk]) L.push(`- ${label}：${m[fk]}`);
      L.push('');
    }
  }
  if (w.memos.length) { L.push('## 未整理のメモ', ''); for (const m of w.memos) L.push(`- ${m.text}`); L.push(''); }
  return L.join('\n');
}

function importFile() {
  const inp = document.createElement('input');
  inp.type = 'file';
  inp.accept = '.json,application/json';
  inp.addEventListener('change', async () => {
    const file = inp.files[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      const list = Array.isArray(data.works) ? data.works : data.id && data.title ? [data] : null;
      if (!list) throw new Error('format');
      let added = 0, updated = 0, kept = 0;
      for (const raw of list) {
        const w = normalize(raw);
        const cur = byId(S.works, w.id);
        if (!cur) { S.works.push(w); added++; }
        else if (w.updatedAt > cur.updatedAt) { S.works[S.works.indexOf(cur)] = w; updated++; }
        else { kept++; continue; }
        await DB.putWork(w);
      }
      toast(`読み込みました（追加 ${added}・更新 ${updated}${kept ? `・変更なし ${kept}` : ''}）`);
      render();
    } catch (e) {
      toast('このファイルは読み込めませんでした');
    }
  });
  inp.click();
}

// ---------- サンプル作品 ----------
function sampleWork() {
  const w = newWork('灯台守の手紙（サンプル）');
  const id = () => uid();
  const [mio, wataru, sofu] = [id(), id(), id()];
  const [p1, p2] = [id(), id()];
  const [c1, c2, c3] = [w.chapters[0].id, id(), id()];
  w.chapters = [{ id: c1, title: '第1章 帰郷', collapsed: false }, { id: c2, title: '第2章 記録', collapsed: false }, { id: c3, title: '第3章 嵐', collapsed: false }];
  w.chars = [
    { id: mio, name: '澪', role: '主人公 ・ 27歳', look: '左利き。祖父譲りの古い腕時計をしている。', personality: '口数が少なく、物を捨てられない。', goal: '灯台が消えた夜に何があったかを知る。', secret: '島を出た本当の理由を誰にも話していない。', note: '' },
    { id: wataru, name: '航', role: '郵便局員 ・ 澪の幼なじみ', look: '', personality: '', goal: '', secret: '', note: '' },
    { id: sofu, name: '祖父', role: '先代の灯台守 ・ 回想のみ', look: '', personality: '', goal: '', secret: '', note: '' },
  ];
  w.places = [{ id: p1, name: '灯台の宿直室', note: '' }, { id: p2, name: '郵便局', note: '' }];
  const sc = (ch, title, summary, pov, place, time, chars, ti) => ({ id: id(), chapterId: ch, title, summary, povId: pov, placeId: place, time, charIds: chars, note: '', timeIndex: ti });
  const s = [
    sc(c1, '岬のバス停', '澪が十年ぶりに島へ戻る。', mio, null, '1日目 昼', [mio], 1),
    sc(c1, '消えた灯', '灯台が点かない夜、澪は祖父の机で書きかけの手紙を見つける。', mio, p1, '1日目 夜', [mio, sofu], 2),
    sc(c2, '郵便局の記録', '航が配達簿の空白に気づく。', wataru, p2, '2日目 朝', [wataru], 3),
    sc(c2, '祖父の日誌', '日誌の筆跡が、手紙の字と一致する。', mio, p1, '2日目 夕方', [mio], 4),
    sc(c3, '嵐の夜', '十年前、灯が消えた夜を航が思い出す。', wataru, null, '10年前', [wataru, sofu], 0),
    sc(c3, '最後の手紙', '澪が祖父の日誌を海に返す。', mio, null, '3日目 朝', [mio, wataru], 5),
  ];
  w.scenes = s;
  w.foreshadows = [
    { id: id(), title: '届かなかった手紙', plantSceneId: s[0].id, payoffSceneId: null, hold: false },
    { id: id(), title: '左利きの筆跡', plantSceneId: s[1].id, payoffSceneId: s[3].id, hold: false },
    { id: id(), title: '止まった時計', plantSceneId: s[1].id, payoffSceneId: null, hold: false },
    { id: id(), title: '配達簿の空白', plantSceneId: s[2].id, payoffSceneId: null, hold: false },
  ];
  const t = Date.now();
  w.memos = [
    { id: id(), text: '灯台の光が消えた夜、手紙は一通だけ届いていない。', createdAt: t - 3000 },
    { id: id(), text: '郵便局員の上司の名前、まだ決めていない。', createdAt: t - 2000 },
  ];
  return w;
}

// ---------- 操作 ----------
const curScene = () => byId(R.w.scenes, R.a);
const actions = {
  async newWork() {
    const t = await ask('新しい作品のタイトル', '', '無題の作品');
    if (t === null) return;
    const w = newWork(t);
    S.works.push(w);
    await DB.putWork(w);
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    go(wh(w, 'memo'));
  },
  async sample() { const w = sampleWork(); S.works.push(w); await DB.putWork(w); render(); },
  importFile,
  async workMenu(el) {
    const w = byId(S.works, el.dataset.id);
    const r = await pick(w.title, [
      { id: 'rename', label: '名前を変える' },
      { id: 'text', label: 'テキストで書き出す', sub: '執筆ツールに貼れる形式' },
      { id: 'json', label: 'ファイルに保存', sub: 'この作品だけをバックアップ' },
      { id: 'del', label: '削除する', cls: 'danger' },
    ]);
    if (r === 'rename') { const t = await ask('作品のタイトル', w.title); if (t) { w.title = t; touch(w); render(); } }
    if (r === 'text') download(`${safeName(w.title)}.md`, workText(w), 'text/markdown');
    if (r === 'json') download(`${safeName(w.title)}_${stamp()}.json`, pack([w]), 'application/json');
    if (r === 'del' && await confirmDlg(`「${w.title}」を削除しますか？元に戻せません。`)) {
      S.works = S.works.filter((x) => x.id !== w.id);
      await DB.delWork(w.id);
      if (SYNC) SYNC.deleted(w.id);
      render();
    }
  },
  exportText() { download(`${safeName(R.w.title)}.md`, workText(R.w), 'text/markdown'); },
  exportAll() {
    if (!S.works.length) return toast('保存する作品がありません');
    download(`plot_backup_${stamp()}.json`, pack(S.works), 'application/json');
    S.settings.lastBackup = Date.now();
    saveSettings();
    render();
  },
  async wipe() {
    if (!await confirmDlg('この端末の全作品と設定を消しますか？元に戻せません。', 'すべて消す')) return;
    await DB.clear();
    S.works = [];
    S.settings = defaultSettings();
    if (SYNC) SYNC.reset();
    applySettings();
    go('#/works');
    toast('すべて消しました');
  },
  async syncConnect() { await SYNC.connect(); render(); },
  async syncNow() { if (await SYNC.run(true)) toast('同期しました'); },
  async syncOff() {
    if (!await confirmDlg('ドライブとの接続を解除しますか？端末内の作品とドライブ上のファイルはそのまま残ります。', '解除する')) return;
    SYNC.disconnect();
    render();
  },
  async quickMemo() {
    const t = await ask('メモを追加', '', '思いついたことを書く', true);
    if (!t) return;
    R.w.memos.push({ id: uid(), text: t, createdAt: Date.now() });
    touch(R.w); render(); toast('メモを追加しました');
  },

  // メモ
  memoSel(el) { S.ui.memoSel = S.ui.memoSel === el.dataset.id ? null : el.dataset.id; render(); },
  async memoEdit(el) {
    const m = byId(R.w.memos, el.dataset.id);
    const t = await ask('メモを書き直す', m.text, '', true);
    if (t) { m.text = t; touch(R.w); render(); }
  },
  memoDel(el) { const w = R.w; w.memos = w.memos.filter((m) => m.id !== el.dataset.id); S.ui.memoSel = null; touch(w); render(); },
  memoTo(el) {
    const w = R.w;
    const m = byId(w.memos, el.dataset.id);
    const head = [...m.text.replace(/\s+/g, ' ')].slice(0, 14).join('');
    w.memos = w.memos.filter((x) => x.id !== m.id);
    S.ui.memoSel = null;
    if (el.dataset.to === 'scene') {
      const s = addScene(w, null, { title: head, summary: m.text });
      touch(w); go(wh(w, 'scene/' + s.id)); toast('シーンにしました');
    } else if (el.dataset.to === 'char') {
      const c = { id: uid(), name: '', role: '', look: '', personality: '', goal: '', secret: '', note: m.text };
      w.chars.push(c);
      touch(w); go(wh(w, 'material/chars/' + c.id)); toast('キャラにしました。名前を入れてください');
    } else {
      w.foreshadows.push({ id: uid(), title: m.text, plantSceneId: null, payoffSceneId: null, hold: false });
      S.ui.fsTab = 'open';
      touch(w); go(wh(w, 'foreshadow')); toast('伏線にしました');
    }
  },

  // 構成
  view(el) { S.ui.view = el.dataset.v; render(); },
  order(el) { S.ui.order = el.dataset.v; render(); },
  filter(el) { S.ui.filter = el.dataset.v; render(); },
  chToggle(el) { const c = byId(R.w.chapters, el.dataset.id); c.collapsed = !c.collapsed; touch(R.w); render(); },
  async chAdd() {
    const t = await ask('章のタイトル', `第${R.w.chapters.length + 1}章`);
    if (!t) return;
    R.w.chapters.push({ id: uid(), title: t, collapsed: false });
    touch(R.w); render();
  },
  async chMenu(el) {
    const w = R.w;
    const c = byId(w.chapters, el.dataset.id);
    const i = w.chapters.indexOf(c);
    const r = await pick(c.title, [
      { id: 'rename', label: '名前を変える' },
      ...(i > 0 ? [{ id: 'up', label: '前へ移動' }] : []),
      ...(i < w.chapters.length - 1 ? [{ id: 'down', label: '後ろへ移動' }] : []),
      ...(w.chapters.length > 1 ? [{ id: 'del', label: '章を削除する', sub: '中のシーンは隣の章へ移ります', cls: 'danger' }] : []),
    ]);
    if (r === 'rename') { const t = await ask('章のタイトル', c.title); if (t) c.title = t; }
    if (r === 'up') w.chapters.splice(i - 1, 0, w.chapters.splice(i, 1)[0]);
    if (r === 'down') w.chapters.splice(i + 1, 0, w.chapters.splice(i, 1)[0]);
    if (r === 'del') {
      const to = w.chapters[i > 0 ? i - 1 : 1];
      w.scenes.forEach((s) => { if (s.chapterId === c.id) s.chapterId = to.id; });
      w.chapters.splice(i, 1);
    }
    if (r) { touch(w); render(); }
  },
  sceneAdd(el) { const s = addScene(R.w, el.dataset.id); touch(R.w); go(wh(R.w, 'scene/' + s.id)); },

  // シーン詳細
  toggleChar(el) {
    const s = curScene(), id = el.dataset.id;
    s.charIds = s.charIds.includes(id) ? s.charIds.filter((x) => x !== id) : [...s.charIds, id];
    touch(R.w); render();
  },
  async charQuick() {
    const n = await ask('キャラの名前');
    if (!n) return;
    const c = { id: uid(), name: n, role: '', look: '', personality: '', goal: '', secret: '', note: '' };
    R.w.chars.push(c);
    curScene().charIds.push(c.id);
    touch(R.w); render();
  },
  async fsPlantHere() {
    const t = await ask('ここで張る伏線', '', '例：止まった時計');
    if (!t) return;
    R.w.foreshadows.push({ id: uid(), title: t, plantSceneId: R.a, payoffSceneId: null, hold: false });
    touch(R.w); render();
  },
  async fsPayHere() {
    const w = R.w, nums = numMap(w);
    const items = w.foreshadows.filter((f) => fsStatus(f) !== 'done' && f.plantSceneId !== R.a).map((f) => {
      const a = byId(w.scenes, f.plantSceneId);
      return { id: f.id, label: f.title, sub: a ? `張った場面：${sceneLabel(w, a, nums)}` : '張った場面が未設定' };
    });
    const r = await pick('ここで回収する伏線', items, '回収できる伏線がありません。先に別のシーンで伏線を張ってください。');
    if (!r) return;
    const f = byId(w.foreshadows, r);
    f.payoffSceneId = R.a; f.hold = false;
    touch(w); render();
  },
  fsUnlink(el) {
    const f = byId(R.w.foreshadows, el.dataset.id);
    if (el.dataset.role === 'plant') f.plantSceneId = null; else f.payoffSceneId = null;
    touch(R.w); render();
  },
  async sceneDel() {
    const s = curScene();
    if (!await confirmDlg(`「${sceneTitle(s)}」を削除しますか？`)) return;
    removeScene(R.w, s.id);
    touch(R.w); go(wh(R.w, 'structure'));
  },

  // 伏線
  fsTab(el) { S.ui.fsTab = el.dataset.v; render(); },
  async fsAdd() {
    const t = await ask('伏線の内容', '', '例：届かなかった手紙');
    if (!t) return;
    R.w.foreshadows.push({ id: uid(), title: t, plantSceneId: null, payoffSceneId: null, hold: false });
    S.ui.fsTab = 'open';
    touch(R.w); render();
  },
  async fsPick(el) {
    const w = R.w, f = byId(w.foreshadows, el.dataset.id), nums = numMap(w);
    const key = el.dataset.role === 'plant' ? 'plantSceneId' : 'payoffSceneId';
    const items = storyScenes(w).map((s) => ({ id: s.id, label: sceneLabel(w, s, nums), sub: s.id === f[key] ? '選択中' : (byId(w.chapters, s.chapterId) || {}).title }));
    if (f[key]) items.unshift({ id: '__none', label: '未設定に戻す' });
    const r = await pick(el.dataset.role === 'plant' ? '伏線を張るシーン' : '伏線を回収するシーン', items, 'シーンがまだありません。構成でシーンを追加してください。');
    if (!r) return;
    f[key] = r === '__none' ? null : r;
    if (key === 'payoffSceneId' && f[key]) { f.hold = false; toast('回収済みに移しました'); }
    touch(w); render();
  },
  async fsMenu(el) {
    const w = R.w, f = byId(w.foreshadows, el.dataset.id);
    const st = fsStatus(f);
    const r = await pick(f.title, [
      { id: 'rename', label: '内容を書き直す' },
      ...(st === 'open' ? [{ id: 'hold', label: '保留にする', sub: '回収するか決めていない伏線' }] : []),
      ...(st === 'hold' ? [{ id: 'unhold', label: '未回収に戻す' }] : []),
      { id: 'del', label: '削除する', cls: 'danger' },
    ]);
    if (r === 'rename') { const t = await ask('伏線の内容', f.title); if (t) f.title = t; }
    if (r === 'hold') f.hold = true;
    if (r === 'unhold') f.hold = false;
    if (r === 'del') w.foreshadows = w.foreshadows.filter((x) => x.id !== f.id);
    if (r) { touch(w); render(); }
  },

  // 資料
  matTab(el) { S.ui.matTab = el.dataset.v; render(); },
  async matAdd() {
    const type = S.ui.matTab;
    const n = await ask(`${MAT[type].label}の名前`);
    if (!n) return;
    const m = { id: uid(), name: n };
    MAT[type].fields.slice(1).forEach(([k]) => { m[k] = ''; });
    R.w[type].push(m);
    touch(R.w); go(wh(R.w, `material/${type}/${m.id}`));
  },
  async matDel() {
    const w = R.w, type = R.a, m = byId(w[type], R.b);
    if (!await confirmDlg(`「${m.name || '名前未設定'}」を削除しますか？`)) return;
    w[type] = w[type].filter((x) => x.id !== m.id);
    normalize(w);
    touch(w); go(wh(w, 'materials'));
  },
};

// 入力欄の変更を作品データへ反映する。
const changes = {
  async scene(el) {
    const w = R.w, s = curScene(), k = el.dataset.k;
    if (!s) return;
    if (el.value === '__new') {
      const isPov = k === 'povId';
      const n = await ask(isPov ? 'キャラの名前' : '場所の名前');
      if (n) {
        const m = isPov ? { id: uid(), name: n, role: '', look: '', personality: '', goal: '', secret: '', note: '' } : { id: uid(), name: n, note: '' };
        w[isPov ? 'chars' : 'places'].push(m);
        s[k] = m.id;
        if (isPov && !s.charIds.includes(m.id)) s.charIds.push(m.id);
        touch(w);
      }
      return render();
    }
    s[k] = (k === 'povId' || k === 'placeId') ? (el.value || null) : el.value;
    if (k === 'povId' && s.povId && !s.charIds.includes(s.povId)) s.charIds.push(s.povId);
    touch(w);
    if (el.tagName === 'SELECT') render();
  },
  mat(el) {
    const m = byId(R.w[R.a] || [], R.b);
    if (!m) return;
    m[el.dataset.k] = el.value;
    touch(R.w);
  },
  search(el) { S.ui.q = el.value; const r = $('#results'); if (r) r.innerHTML = searchResults(R.w); },
  setting(el) { S.settings[el.dataset.k] = el.value; saveSettings(); applySettings(); },
};

// ---------- 並べ替え（つまみをドラッグ） ----------
let drag = null;
function clearDropMarks() { $$('.drop-before,.drop-after,.drop-into').forEach((x) => x.classList.remove('drop-before', 'drop-after', 'drop-into')); }
document.addEventListener('pointerdown', (e) => {
  const h = e.target.closest('[data-handle]');
  if (!h) return;
  const card = h.closest('[data-scene-card]');
  e.preventDefault();
  try { h.setPointerCapture(e.pointerId); } catch (err) { /* 古いブラウザ向け */ }
  drag = { id: card.dataset.sceneCard, card, target: null, after: false, list: null };
  card.classList.add('dragging');
});
document.addEventListener('pointermove', (e) => {
  if (!drag) return;
  const main = $('main');
  const r = main.getBoundingClientRect();
  if (e.clientY < r.top + 56) main.scrollTop -= 14; else if (e.clientY > r.bottom - 56) main.scrollTop += 14;
  clearDropMarks();
  drag.target = null; drag.list = null;
  const el = document.elementFromPoint(e.clientX, e.clientY);
  if (!el) return;
  const c = el.closest('[data-scene-card]');
  const list = el.closest('[data-list]');
  drag.list = list ? list.dataset.list : null;
  if (c && c !== drag.card) {
    const b = c.getBoundingClientRect();
    drag.after = e.clientY > b.top + b.height / 2;
    drag.target = c.dataset.sceneCard;
    c.classList.add(drag.after ? 'drop-after' : 'drop-before');
  } else if (list && !c) list.classList.add('drop-into');
});
function endDrag(apply) {
  if (!drag) return;
  const d = drag;
  drag = null;
  clearDropMarks();
  const w = R.w;
  if (!apply || !w || (!d.target && !d.list)) return render();
  const s = byId(w.scenes, d.id);
  if (S.ui.order === 'time') {
    if (!d.target) return render();
    const list = timeScenes(w).filter((x) => x.id !== s.id);
    const i = list.findIndex((x) => x.id === d.target) + (d.after ? 1 : 0);
    list.splice(i, 0, s);
    list.forEach((x, n) => { x.timeIndex = n; });
  } else if (d.target) {
    const t = byId(w.scenes, d.target);
    w.scenes.splice(w.scenes.indexOf(s), 1);
    s.chapterId = t.chapterId;
    w.scenes.splice(w.scenes.indexOf(t) + (d.after ? 1 : 0), 0, s);
  } else if (byId(w.chapters, d.list)) {
    w.scenes.splice(w.scenes.indexOf(s), 1);
    s.chapterId = d.list;
    w.scenes.push(s);
  }
  touch(w);
  render();
}
document.addEventListener('pointerup', () => endDrag(true));
document.addEventListener('pointercancel', () => endDrag(false));

// ---------- イベントの受け口 ----------
document.addEventListener('click', (e) => {
  const a = PREVIEW && e.target.closest('a[href^="#/"]');
  if (a) { e.preventDefault(); return go(a.getAttribute('href')); }
  const el = e.target.closest('[data-act]');
  if (!el || el.closest('dialog')) return;
  const fn = actions[el.dataset.act];
  if (fn) { e.preventDefault(); Promise.resolve(fn(el)).catch((err) => { console.error(err); toast('うまくいきませんでした。もう一度お試しください'); }); }
});
function onChange(e) {
  const el = e.target.closest('[data-chg]');
  if (!el) return;
  if (e.type === 'input' && el.tagName === 'SELECT') return;
  if (e.type === 'change' && el.tagName !== 'SELECT') return;
  const fn = changes[el.dataset.chg];
  if (fn) Promise.resolve(fn(el)).catch((err) => console.error(err));
}
document.addEventListener('input', onChange);
document.addEventListener('change', onChange);
document.addEventListener('submit', (e) => {
  const f = e.target.closest('[data-form="memo"]');
  if (!f) return;
  e.preventDefault();
  const t = f.elements.t.value.trim();
  if (!t) return;
  R.w.memos.push({ id: uid(), text: t, createdAt: Date.now() });
  touch(R.w);
  render();
  const inp = $('.composer input');
  if (inp) inp.focus();
});
window.addEventListener('hashchange', render);

// ---------- 起動 ----------
(async function start() {
  await DB.open();
  try {
    S.works = (await DB.allWorks()).map(normalize);
    const st = await DB.getMeta('settings');
    if (st) Object.assign(S.settings, st);
    S.settings.sync = Object.assign(defaultSettings().sync, S.settings.sync);
  } catch (e) {
    console.error(e);
  }
  applySettings();
  if (!getHash() && S.settings.lastWork && byId(S.works, S.settings.lastWork)) {
    if (PREVIEW) memHash = `#/w/${S.settings.lastWork}/memo`; else location.hash = `#/w/${S.settings.lastWork}/memo`;
  }
  render();
  if (SYNC) SYNC.start();
  if (!PREVIEW && 'serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
