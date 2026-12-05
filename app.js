'use strict';
/* プロット帳：登録不要・端末内保存のプロット作成アプリ。
   1作品 = 1つのJSONオブジェクトとして IndexedDB に保存する。 */

const APP = 'plotapp';
const FORMAT = 2; // 2: 伏線が複数のシーンを持てる・シーンに行き先（分岐）を持てる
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
// 読み込んだデータの id は画面の部品やURLに使うので、英数字だけに限る。
const okId = (v) => typeof v === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(v);
const str = (v) => (typeof v === 'string' ? v : v == null ? '' : String(v));
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const LISTS = ['memos', 'chapters', 'scenes', 'foreshadows', 'chars', 'places', 'terms'];
// 同じアプリを別のタブでも開いているとき、保存したことを知らせ合う。
const BC = !PREVIEW && typeof BroadcastChannel === 'function' ? new BroadcastChannel(APP) : null;
const tell = () => { if (BC) BC.postMessage('changed'); };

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
  plus: '<path d="M12 5v14M5 12h14"/>',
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
  async putWork(w) { if (this.db) await this.run('works', 'readwrite', (s) => s.put(w)); else this.mem.works.set(w.id, w); tell(); },
  async delWork(id) { if (this.db) await this.run('works', 'readwrite', (s) => s.delete(id)); else this.mem.works.delete(id); tell(); },
  async getMeta(k) { return this.db ? this.run('meta', 'readonly', (s) => s.get(k)) : this.mem.meta.get(k); },
  async setMeta(k, v) { if (this.db) return this.run('meta', 'readwrite', (s) => s.put(v, k)); this.mem.meta.set(k, v); },
  async clear() {
    if (this.db) {
      await this.run('works', 'readwrite', (s) => s.clear());
      await this.run('meta', 'readwrite', (s) => s.clear());
    }
    this.mem = { works: new Map(), meta: new Map() };
    tell();
  },
};

// ---------- 状態 ----------
const S = {
  works: [],
  settings: defaultSettings(),
  ui: { view: 'cards', order: 'story', filter: [], zoom: false, dense: false, fresh: null, nextOpen: false, fsTab: 'open', fsSort: 'plant', fsDesc: false, fsState: '', fsKind: '', progOpen: false, matTab: 'chars', memoSel: null, lastScene: null, q: '' },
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
    chars: [], places: [], terms: [], day1: '',
  };
}

// 読み込んだデータの欠けを埋め、型をそろえ、壊れた参照を外す。
// 外から来たファイル（読み込み・ドライブ同期）も必ずここを通す。
function normalize(w) {
  if (!isObj(w)) w = {};
  const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);
  if (!okId(w.id)) w.id = uid();
  w.title = str(w.title).trim() || '無題の作品';
  w.createdAt = num(w.createdAt, Date.now());
  w.updatedAt = num(w.updatedAt, w.createdAt);
  w.day1 = /^\d{4}-\d{2}-\d{2}$/.test(w.day1) && realDate(...w.day1.split('-').map(Number)) ? w.day1 : ''; // 「1日目」が何年何月何日か（決めていなければ空）
  const remap = new Map();
  for (const k of LISTS) {
    w[k] = (Array.isArray(w[k]) ? w[k] : []).filter(isObj);
    const seen = new Set();
    for (const x of w[k]) {
      const old = x.id;
      if (!okId(old) || seen.has(old)) {
        x.id = uid();
        if (old != null && !seen.has(old)) remap.set(k + ':' + String(old), x.id);
      }
      seen.add(x.id);
    }
  }
  const ref = (k, v) => (v == null ? null : remap.get(k + ':' + String(v)) || v);
  w.memos.forEach((m) => { m.text = str(m.text); m.createdAt = num(m.createdAt, w.createdAt); });
  if (!w.chapters.length) w.chapters.push({ id: uid(), title: '第1章', collapsed: false });
  w.chapters.forEach((c) => { c.title = str(c.title) || '無題の章'; c.collapsed = !!c.collapsed; c.vol = typeof c.vol === 'string' ? c.vol.trim().slice(0, 60) : ''; }); // vol：この章から始まる巻の名前（区切りでなければ空）
  for (const k of Object.keys(MAT)) w[k].forEach((m) => { for (const [f] of MAT[k].fields) m[f] = str(m[f]); });
  const chIds = new Set(w.chapters.map((c) => c.id));
  const charIds = new Set(w.chars.map((c) => c.id));
  const placeIds = new Set(w.places.map((c) => c.id));
  w.scenes.forEach((s, i) => {
    for (const f of ['title', 'summary', 'time', 'note']) s[f] = str(s[f]);
    s.next = (Array.isArray(s.next) ? s.next : []).filter(isObj);
    s.chapterId = ref('chapters', s.chapterId);
    s.povId = ref('chars', s.povId);
    s.placeId = ref('places', s.placeId);
    if (!chIds.has(s.chapterId)) s.chapterId = w.chapters[0].id;
    s.timeIndex = num(s.timeIndex, i);
    s.end = !!s.end;
    s.state = Object.hasOwn(STATES, s.state) ? s.state : '';
    s.target = Math.min(1e7, Math.max(0, Math.floor(num(s.target, 0))));
    s.count = Math.min(1e7, Math.max(0, Math.floor(num(s.count, 0))));
    s.charIds = (Array.isArray(s.charIds) ? s.charIds : []).map((id) => ref('chars', id)).filter((id) => charIds.has(id));
    if (!charIds.has(s.povId)) s.povId = null;
    if (!placeIds.has(s.placeId)) s.placeId = null;
  });
  const scIds = new Set(w.scenes.map((s) => s.id));
  const fsIds = new Set(w.foreshadows.map((f) => f.id));
  w.scenes.forEach((s) => {
    s.next = s.next.map((x) => ({ ...x, id: okId(x.id) ? x.id : uid(), label: str(x.label), cond: str(x.cond), toSceneId: ref('scenes', x.toSceneId),
      needs: [...new Set((Array.isArray(x.needs) ? x.needs : []).map((v) => ref('foreshadows', v)).filter((v) => fsIds.has(v)))] })).filter((x) => scIds.has(x.toSceneId));
  });
  // 伏線は「張る」「回収」とも複数のシーンを持てる。古い形式（1つずつ）はここで移す。
  const ids = (arr, one) => [...new Set([...(Array.isArray(arr) ? arr : []), one].map((v) => ref('scenes', v)).filter((v) => scIds.has(v)))];
  w.foreshadows.forEach((f) => {
    f.title = str(f.title);
    f.note = str(f.note);
    f.kind = KINDS.includes(f.kind) ? f.kind : KINDS[0];
    f.hold = !!f.hold;
    f.plantSceneIds = ids(f.plantSceneIds, f.plantSceneId);
    f.payoffSceneIds = ids(f.payoffSceneIds, f.payoffSceneId);
    delete f.plantSceneId;
    delete f.payoffSceneId;
  });
  return w;
}

// ダイアログやドラッグで待っている間に、別のタブや同期が対象を消したり入れ替えたりすることがある。
// 待ったあとは、書き込む前に必ずこれで確かめる。
const liveW = (w) => !!w && byId(S.works, w.id) === w;
const live = (w, k, o) => liveW(w) && !!o && w[k].includes(o);
function gone() {
  toast('別の場所で内容が変わったため、操作を取りやめました。もう一度お試しください');
  if (R.w && !liveW(R.w)) go('#/works'); else render();
}
function touch(w) {
  if (!liveW(w)) return; // 一覧から消えた作品を書き戻さない
  w.updatedAt = Math.max(Date.now(), (w.updatedAt || 0) + 1);
  DB.putWork(w).catch(() => toast('保存に失敗しました。空き容量を確認してください'));
  if (SYNC) SYNC.changed();
  checkUndo();
}
function saveSettings() { DB.setMeta('settings', S.settings).catch(() => {}); }
function applySettings() {
  const el = document.documentElement;
  if (!PREVIEW) { if (S.settings.theme === 'auto') delete el.dataset.theme; else el.dataset.theme = S.settings.theme; }
  el.dataset.fs = S.settings.fontSize;
}

// ---------- 作品の読み取り ----------
// i 番目の章から始まる巻に入る章（次の巻の区切りの手前まで）
const volChapters = (w, i) => { let j = i + 1; while (j < w.chapters.length && !w.chapters[j].vol) j++; return w.chapters.slice(i, j); };
const volOf = (w, c) => { let v = ''; for (const x of w.chapters) { if (x.vol) v = x.vol; if (x === c) break; } return v; };
const storyScenes = (w) => w.chapters.flatMap((c) => w.scenes.filter((s) => s.chapterId === c.id));
const numMap = (w) => new Map(storyScenes(w).map((s, i) => [s.id, i + 1]));
const byId = (arr, id) => arr.find((x) => x.id === id) || null;
const sceneTitle = (s) => s.title || '無題のシーン';
const KINDS = ['伏線', '手がかり', 'ミスリード', 'フラグ'];
const STATUS = { open: '未回収', done: '回収済み', hold: '保留' };
const fsStatus = (f) => (f.payoffSceneIds.length ? 'done' : f.hold ? 'hold' : 'open');
const newFs = (title, plantId) => ({ id: uid(), title, kind: KINDS[0], note: '', plantSceneIds: plantId ? [plantId] : [], payoffSceneIds: [], hold: false });
// 回収が、最初に張ったシーンより前（語る順）にあるか
const fsLate = (f, nums) => f.kind !== 'フラグ' && f.plantSceneIds.length && f.payoffSceneIds.length
  && Math.min(...f.payoffSceneIds.map((id) => nums.get(id))) < Math.min(...f.plantSceneIds.map((id) => nums.get(id)));
const openCount = (w) => w.foreshadows.filter((f) => fsStatus(f) === 'open').length;
const NO_TIME = '日時未設定';
// 「十年前」「３日目」「1日目夜」のような書き方の違いを吸収して、[まとまりの名前, 残り] に分ける。
function kanjiNum(t) {
  const D = { '〇': 0, '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9 };
  const U = { '十': 10, '百': 100, '千': 1000 };
  let total = 0, cur = 0;
  for (const ch of t) {
    if (ch in D) cur = cur * 10 + D[ch];
    else { total += (cur || 1) * U[ch]; cur = 0; }
  }
  return total + cur;
}
const numText = (t) => t.normalize('NFKC').replace(/[〇一二三四五六七八九十百千]+/g, (m) => String(kanjiNum(m)));
const DATE_HEAD = /^(第?\d+日目|第\d+日|半年[前後]|\d+日[前後]|\d+週間[前後]|\d+[かヶケカ箇]月[前後]|\d+年[前後]|\d{1,4}年\d{1,2}月\d{1,2}日|\d{1,4}年\d{1,2}月|\d{1,2}月\d{1,2}日|\d{4}[/.-]\d{1,2}[/.-]\d{1,2})/;
function timeParts(s) {
  const raw = (s.time || '').trim();
  if (!raw) return [NO_TIME, ''];
  const t = numText(raw);
  const m = t.match(DATE_HEAD);
  if (m) return [m[1].replace(/^第?(\d+)日目?$/, '$1日目'), t.slice(m[1].length)]; // 「第3日」「第3日目」も「3日目」にそろえる
  const first = raw.split(/\s+/)[0];
  return [first, raw.slice(first.length)];
}
const timeGroup = (s) => timeParts(s)[0];
// 作中の時間順。まとまりが同じシーンは、必ずひとまとまりにして並べる。
function timeGroupsOf(list) {
  const m = new Map();
  for (const s of list) { const g = timeGroup(s); if (!m.has(g)) m.set(g, []); m.get(g).push(s); }
  return m;
}
const byTimeIndex = (list) => [...timeGroupsOf([...list].sort((a, b) => a.timeIndex - b.timeIndex)).values()].flat();
const timeScenes = (w) => byTimeIndex(w.scenes);
const setTimeOrder = (list) => list.forEach((x, i) => { x.timeIndex = i; });

// まとまりの名前を、並べ替え用の数に直す。読み取れなければ null。
const utc = (y, mo, d) => { const t = new Date(0); t.setUTCFullYear(y, mo - 1, d); return t; }; // 1〜99年も、その年として扱う
const dayNo = (y, mo, d) => Math.round(utc(y, mo, d) / 864e5);
const realDate = (y, mo, d) => { const t = utc(y, mo, d); return mo >= 1 && mo <= 12 && d >= 1 && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d; };
// 通し日数 B の日から、暦のうえで年・月をずらした日（その月にない日は月末にする。2月29日の1年前→2月28日）
function shiftYM(B, years, months) {
  const b = new Date(B * 864e5);
  const first = utc(b.getUTCFullYear() + years, b.getUTCMonth() + 1 + months, 1);
  const y = first.getUTCFullYear(), mo = first.getUTCMonth() + 1;
  return dayNo(y, mo, Math.min(b.getUTCDate(), utc(y, mo + 1, 0).getUTCDate()));
}
function baseOf(w) { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(w.day1 || ''); return m && realDate(+m[1], +m[2], +m[3]) ? dayNo(+m[1], +m[2], +m[3]) : null; }
// 1日目の日付（base）が決まっているときは、すべてを「通し日数」に直す。
function timeKeyAbs(t, B) {
  const FAR = 20000; // 「3日後」のように、いつから数えるのか分からないものは後ろへ
  let m;
  if ((m = t.match(/^(\d{1,4})年(\d{1,2})月(\d{1,2})日/)) || (m = t.match(/^(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})/))) return dayNo(+m[1], +m[2], +m[3]);
  if ((m = t.match(/^(\d{1,4})年(\d{1,2})月/))) return dayNo(+m[1], +m[2], 1);
  if ((m = t.match(/^(\d+)年前/))) return shiftYM(B, -m[1], 0);
  if ((m = t.match(/^(\d+)[かヶケカ箇]月前/))) return shiftYM(B, 0, -m[1]);
  if ((m = t.match(/^(\d+)週間前/))) return B - m[1] * 7;
  if ((m = t.match(/^(\d+)日前/))) return B - m[1];
  if (/^半年前/.test(t)) return shiftYM(B, 0, -6);
  if (/^(前日|昨日)/.test(t)) return B - 1;
  if (/^半年後/.test(t)) return FAR + shiftYM(B, 0, 6);
  if ((m = t.match(/^(\d+)日後/))) return B + FAR + +m[1];
  if ((m = t.match(/^(\d+)週間後/))) return B + FAR + m[1] * 7;
  if ((m = t.match(/^(\d+)[かヶケカ箇]月後/))) return FAR + shiftYM(B, 0, +m[1]);
  if ((m = t.match(/^(\d+)年後/))) return FAR + shiftYM(B, +m[1], 0);
  if ((m = t.match(/^第?(\d+)日目/)) || (m = t.match(/^第(\d+)日/))) return B + +m[1] - 1;
  if (/^初日/.test(t)) return B;
  if ((m = t.match(/^(\d{1,2})月(\d{1,2})日/))) return dayNo(new Date(B * 864e5).getUTCFullYear(), +m[1], +m[2]);
  if ((m = t.match(/^(\d{1,4})年/))) return dayNo(+m[1], 1, 1);
  return null;
}
// 年の入った日付と、「N日目」のような書き方が混ざっているか（1日目の日付がないと前後を決められない）
function timeMixed(w) {
  const ks = [...new Set(w.scenes.map(timeGroup))].map((g) => (g === NO_TIME ? null : timeKey(g))).filter((k) => k !== null);
  return ks.some((k) => k >= 1e6) && ks.some((k) => k < 2e5);
}
function timeKey(group, base = null) {
  const t = numText(group);
  if (base !== null) return timeKeyAbs(t, base);
  let m;
  if ((m = t.match(/^(\d{1,4})年(\d{1,2})月(\d{1,2})日/)) || (m = t.match(/^(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})/))) return 1e6 + m[1] * 372 + (m[2] - 1) * 31 + +m[3];
  if ((m = t.match(/^(\d+)年前/))) return -m[1] * 366;
  if ((m = t.match(/^(\d+)[かヶケカ箇]月前/))) return -m[1] * 31;
  if ((m = t.match(/^(\d+)週間前/))) return -m[1] * 7;
  if ((m = t.match(/^(\d+)日前/))) return -m[1];
  if (/^半年前/.test(t)) return -183;
  if (/^半年後/.test(t)) return 1e4 + 183;
  if (/^(前日|昨日)/.test(t)) return -1;
  if ((m = t.match(/^(\d+)日後/))) return 1e4 + +m[1];
  if ((m = t.match(/^(\d+)週間後/))) return 1e4 + m[1] * 7;
  if ((m = t.match(/^(\d+)[かヶケカ箇]月後/))) return 1e4 + m[1] * 31;
  if ((m = t.match(/^(\d+)年後/))) return 1e4 + m[1] * 366;
  if ((m = t.match(/^第?(\d+)日目/)) || (m = t.match(/^第(\d+)日/))) return +m[1];
  if (/^初日/.test(t)) return 1;
  if ((m = t.match(/^(\d{1,2})月(\d{1,2})日/))) return 2e5 + m[1] * 31 + +m[2];
  if ((m = t.match(/^(\d{1,4})年(\d{1,2})月/))) return 1e6 + m[1] * 372 + (m[2] - 1) * 31;
  if ((m = t.match(/^(\d{1,4})年/))) return 1e6 + m[1] * 372;
  return null;
}
// 同じ日の中の順（朝・昼・夜、時刻）を分に直す。読み取れなければ null。
const DAY_WORDS = [['未明', 2], ['明け方', 4], ['夜明け', 5], ['早朝', 5], ['朝', 7], ['午前', 9], ['昼前', 11], ['正午', 12], ['昼過ぎ', 13], ['昼下がり', 14], ['昼', 12], ['午後', 15], ['夕方', 17], ['夕', 17], ['日没', 18], ['宵', 19], ['真夜中', 24], ['深夜', 23], ['夜中', 23], ['夜', 20], ['晩', 20]]
  .sort((a, b) => b[0].length - a[0].length);
function dayKey(rest) {
  const t = numText(rest);
  const m = t.match(/(午前|午後)?\s*(\d{1,2})(?:時|:)(\d{1,2})?/);
  if (m) {
    let h = +m[2];
    const before = t.slice(0, m.index);
    const late = /(深夜|真夜中|夜中)$/.test(before.trim()), night = !late && /(夕方|夕|夜|晩|宵)$/.test(before.trim());
    if ((night || late) && (h === 0 || h === 12)) h = 24; // 夜12時・夜0時は、その日の終わり
    else if ((m[1] === '午後' || night) && h < 12) h += 12; // 夜10時 → 22時
    else if (late && h <= 5) h += 24; // 深夜1時は、その日の終わりに置く
    return h * 60 + (+m[3] || 0);
  }
  for (const [k, v] of DAY_WORDS) if (t.includes(k)) return v * 60;
  return null;
}
const sceneDayKey = (s) => dayKey(timeParts(s)[1]);
// 日時を書き換えたシーンを、日時の順に合う位置へ入れる。
// 利用者が手で並べた順が日時の順と食い違っているときは、勝手に動かさない。
function placeByTime(w, s, oldGroup, oldSub) {
  const g = timeGroup(s), sub = sceneDayKey(s);
  if (g === oldGroup && sub === oldSub) return;
  const others = byTimeIndex(w.scenes.filter((x) => x.id !== s.id)); // 動かすシーンを除いてから並びを作る
  const gs = others.map(timeGroup);
  const asc = (a) => a.every((x, i) => i === 0 || a[i - 1] <= x);
  let at = -1;
  if (gs.includes(g)) {
    const lo = gs.indexOf(g), hi = gs.lastIndexOf(g) + 1;
    const subs = others.slice(lo, hi).map(sceneDayKey);
    if (sub !== null && asc(subs.filter((x) => x !== null))) {
      const j = subs.findIndex((x) => x !== null && x > sub);
      let last = -1;
      subs.forEach((x, i) => { if (x !== null) last = i; });
      at = lo + (j >= 0 ? j : last >= 0 ? last + 1 : subs.length);
    } else if (g !== oldGroup) at = hi;
  } else if (g === NO_TIME) at = others.length;
  else {
    const B = baseOf(w), key = (x) => timeKey(x, B);
    const k = key(g);
    if (k !== null) {
      // 日付が読めるまとまりのうち、自分より前（同じ）のものの最後の直後に入れる。
      // 手で並べ替えてあって順がそろっていなくても、近い日のそばに入る。
      let last = -1, best = -Infinity;
      gs.forEach((x, i) => { const kk = key(x); if (kk !== null && kk <= k && kk >= best) { best = kk; last = i; } });
      if (last >= 0) at = last + 1;
      else {
        at = gs.findIndex((x) => key(x) !== null);
        if (at < 0) at = gs.indexOf(NO_TIME);
        if (at < 0) at = others.length;
      }
    }
  }
  if (at < 0) return;
  others.splice(at, 0, s);
  setTimeOrder(others);
}
// 全体を日時の順に並べ直す。読み取れなかったまとまりの名前を返す。
function sortByTime(w) {
  const B = baseOf(w);
  const gm = timeGroupsOf(timeScenes(w));
  const gs = [...gm.keys()].map((g, i) => ({ g, i, k: g === NO_TIME ? Infinity : timeKey(g, B) }));
  const known = gs.filter((x) => x.k !== null && x.k !== Infinity).sort((a, b) => a.k - b.k || a.i - b.i);
  const unknown = gs.filter((x) => x.k === null);
  // 同じ日の中は、朝・昼・夜や時刻が読み取れるものを順に並べる（読み取れないものは後ろに元の順で）
  const inDay = (list) => list.map((x, i) => ({ x, i, k: sceneDayKey(x) })).sort((a, b) => (a.k === null) - (b.k === null) || (a.k === null ? a.i - b.i : a.k - b.k || a.i - b.i)).map((o) => o.x);
  setTimeOrder([...known, ...unknown, ...gs.filter((x) => x.k === Infinity)].flatMap((x) => inDay(gm.get(x.g))));
  return unknown.map((x) => x.g);
}
// ---------- 進み具合・分量（長編向け） ----------
const MAX_CHARS = 10000000;
const STATES = { '': '未着手', writing: '執筆中', done: '書き終えた' };
const fmtN = (v) => v.toLocaleString('ja-JP');
const sheets = (v) => Math.ceil(v / 400); // 400字詰め原稿用紙
const progUsed = (w) => w.scenes.some((s) => s.state || s.target || s.count);
function progOf(list) {
  const sum = (k) => list.reduce((a, s) => a + s[k], 0);
  return { n: list.length, done: list.filter((s) => s.state === 'done').length, writing: list.filter((s) => s.state === 'writing').length, target: sum('target'), count: sum('count') };
}
const progChars = (p) => (p.count || p.target ? `${fmtN(p.count)}${p.target ? ` / ${fmtN(p.target)}` : ''}字` : '');

// ---------- 分岐（ゲーム向け） ----------
// 行き先を書いていないシーンは、語る順で次のシーンへそのまま進むものとして扱う。
// 「結末」の印を付けたシーンと、次がない最後のシーンで物語が終わる。
function flow(w) {
  const order = storyScenes(w);
  const out = new Map();
  order.forEach((s, i) => out.set(s.id, s.end ? [] : s.next.length ? [...new Set(s.next.map((x) => x.toSceneId))] : order[i + 1] ? [order[i + 1].id] : []));
  const walk = (starts, edges) => {
    const seen = new Set(starts), todo = [...starts];
    while (todo.length) for (const t of edges.get(todo.pop()) || []) if (!seen.has(t)) { seen.add(t); todo.push(t); }
    return seen;
  };
  const back = new Map(order.map((s) => [s.id, []]));
  out.forEach((to, id) => to.forEach((t) => back.get(t).push(id)));
  const ends = order.filter((s) => !out.get(s.id).length);
  // 行き先を書いていないので次へそのまま進むシーン
  const implicit = order.filter((s, i) => !s.end && !s.next.length && order[i + 1]);
  // そのうち、分かれ道より後で、章の終わりから次の章へそのまま進むもの。ルートの終わりの書き忘れかもしれない。
  // （同じ章の中で次へ進むのは、寄り道して合流する形でふつうに起きるので数えない）
  const pos = new Map(order.map((s, i) => [s.id, i]));
  const firstFork = order.findIndex((s) => out.get(s.id).length > 1);
  // ただし、どの道を通っても必ず通るシーン（合流したあとの共通の道）は、次の章へ進んで当たり前なので数えない。
  const endIds = new Set(ends.map((s) => s.id));
  const trunk = (s) => {
    if (s === order[0]) return true;
    const seen = new Set([order[0].id]), todo = [order[0].id];
    while (todo.length) for (const t of out.get(todo.pop()) || []) if (t !== s.id && !seen.has(t)) { seen.add(t); todo.push(t); }
    return ![...seen].some((id) => endIds.has(id));
  };
  // 結末をまとめた章（「結末」の印を付けたシーンがある章）の中で、ほかから飛んで来るシーンへそのまま流れ込むものも確かめる。
  const endCh = new Set(order.filter((s) => s.end).map((s) => s.chapterId));
  const jumpTo = new Set(order.flatMap((s) => (s.end ? [] : s.next.map((x) => x.toSceneId))));
  const check = implicit.filter((s) => {
    const i = pos.get(s.id), nx = order[i + 1];
    if (firstFork < 0 || i <= firstFork) return false;
    if (nx.chapterId !== s.chapterId) return !trunk(s);
    return endCh.has(s.chapterId) && jumpTo.has(nx.id) && !trunk(s);
  });
  const memo = new Map();
  const from = (id) => { if (!memo.has(id)) memo.set(id, walk([id], out)); return memo.get(id); };
  // 条件に使っているのに、そこへ来るまでに立てるシーンを通れないフラグ
  const early = [];
  order.forEach((s) => { if (!s.end) s.next.forEach((x) => (x.needs || []).forEach((fid) => {
    const f = byId(w.foreshadows, fid);
    if (f && !f.plantSceneIds.some((p) => from(p).has(s.id))) early.push({ s, f });
  })); });
  // フラグが立てられず通れない行き先を除くと、どの結末にも行けなくなるシーン（詰み）
  const passable = (s, x) => (x.needs || []).every((fid) => { const f = byId(w.foreshadows, fid); return !f || f.plantSceneIds.some((p) => from(p).has(s.id)); });
  const backOk = new Map(order.map((s) => [s.id, []]));
  order.forEach((s) => (s.end || !s.next.length ? out.get(s.id) : s.next.filter((x) => passable(s, x)).map((x) => x.toSceneId)).forEach((t) => backOk.get(t).push(s.id)));
  const canEnd = walk(ends.map((s) => s.id), back), canEndOk = walk(ends.map((s) => s.id), backOk);
  const blocked = order.filter((s) => canEnd.has(s.id) && !canEndOk.has(s.id) && !s.end && s.next.some((x) => !passable(s, x)));
  const inUse = new Set(order.flatMap((s) => s.next.flatMap((x) => x.needs || [])));
  const idle = w.foreshadows.filter((f) => f.kind === 'フラグ' && !inUse.has(f.id) && !f.payoffSceneIds.length);
  return {
    early, idle, blocked,
    order, out, ends, implicit, check,
    lost: order.filter((s, i) => i > 0 && !walk([order[0].id], out).has(s.id)), // 最初のシーンからたどり着けない
    stuck: order.filter((s) => !canEnd.has(s.id)), // どの結末にも行けない
  };
}
// たどり確認：最初のシーンから、選択肢を選びながら実際に進んでみる。
// フラグは「通ったシーンで立てたものを持っている」として、行き先の条件を確かめる。
function playHtml(w, nums) {
  const pl = S.ui.play, g = flow(w);
  const cut = pl.path.findIndex((id) => !byId(w.scenes, id)); // 途中のシーンが消えていたら、その手前まで戻す
  if (cut >= 0) pl.path.length = cut;
  if (!pl.path.length) pl.path = [g.order[0].id];
  const cur = byId(w.scenes, pl.path[pl.path.length - 1]);
  const seen = new Set(pl.path);
  const flags = w.foreshadows.filter((f) => f.kind === 'フラグ');
  const have = new Set(flags.filter((f) => f.plantSceneIds.some((id) => seen.has(id))).map((f) => f.id));
  const times = pl.path.filter((id) => id === cur.id).length;
  const nx = g.order[g.order.indexOf(cur) + 1];
  const ended = cur.end || (!cur.next.length && !nx);
  let open = 0;
  const choices = ended ? '' : cur.next.length ? cur.next.map((x) => {
    const t = byId(w.scenes, x.toSceneId);
    const miss = (x.needs || []).map((id) => byId(w.foreshadows, id)).filter((f) => f && !have.has(f.id)).map((f) => f.title);
    if (!miss.length) open++;
    return `<button class="btn opt" data-act="playGo" data-to="${t.id}" ${miss.length ? 'disabled' : ''}><span>${esc(x.label || sceneTitle(t))}</span>
      <span class="sub">→ ${esc(sceneLabel(w, t, nums))}${x.cond ? ` ・ 条件：${esc(x.cond)}` : ''}${miss.length ? ` ・ フラグ「${esc(miss.join('」「'))}」を持っていないので進めません` : needsText(w, x) ? ` ・ フラグ「${esc(needsText(w, x))}」あり` : ''}</span></button>`;
  }).join('') : (open = 1, `<button class="btn opt" data-act="playGo" data-to="${nx.id}"><span>次へ</span><span class="sub">→ ${esc(sceneLabel(w, nx, nums))}（行き先を書いていないので、そのまま進みます）</span></button>`);
  const trail = pl.path.map((id) => nums.get(id));
  return `<div class="row between"><b>たどり確認</b><button class="pill" data-act="playEnd">分岐図に戻る</button></div>
    <p class="sub">最初のシーンから、選択肢を選びながら進んでみます。フラグは、通ったシーンで立てたものを持っている扱いです。</p>
    <div class="note">道のり（${trail.length}シーン目）：${trail.length > 14 ? '… → ' : ''}${trail.slice(-14).join(' → ')}</div>
    ${flags.length ? `<div class="note">持っているフラグ：${flags.filter((f) => have.has(f.id)).map((f) => `<span class="chip pay">${esc(f.title)}</span>`).join(' ') || 'まだありません'}</div>` : ''}
    <div class="card stack play-cur" data-focus><h3 style="font-size:1.05em;overflow-wrap:anywhere">${esc(sceneLabel(w, cur, nums))}</h3>
      ${times > 1 || ended ? `<span class="chips">${ended ? '<span class="chip dark">結末</span>' : ''}${times > 1 ? `<span class="chip plant">ここは${times}回目</span>` : ''}</span>` : ''}
      ${cur.summary ? `<p style="white-space:pre-wrap;overflow-wrap:anywhere">${esc(cur.summary)}</p>` : '<p class="sub">（要約はまだ書いていません）</p>'}
      <a href="${wh(w, 'scene/' + cur.id)}">このシーンを開いて直す</a></div>
    ${ended ? `<div class="note"><b>結末に着きました。</b>${trail.length}シーンを通りました。「1つ戻る」で別の選択肢も試せます。</div>` : `<h3 class="group-h">ここからの行き先</h3>${choices}`}
    ${!ended && !open ? '<div class="banner">行き止まりです。どの行き先も、いま持っていないフラグを必要としています。手前でフラグを立てるか、フラグのいらない行き先を足してください。</div>' : ''}
    <div class="row"><button class="btn grow" data-act="playBack" ${pl.path.length > 1 ? '' : 'disabled'}>1つ戻る</button><button class="btn grow" data-act="playReset" ${pl.path.length > 1 ? '' : 'disabled'}>最初から</button></div>`;
}
function branchHtml(w, nums) {
  if (S.ui.play && S.ui.play.w === w.id && w.scenes.length) return playHtml(w, nums);
  const g = flow(w);
  S.ui.nextOpen = true; // ここから開いたシーンでは、行き先の欄を開いておく
  const link = (x) => `<a href="${wh(w, 'scene/' + x.id)}">${esc(sceneLabel(w, x, nums))}</a>`;
  const used = w.scenes.some((x) => x.next.length || x.end);
  const ids = (list) => new Set(list.map((x) => x.id));
  const lost = ids(g.lost), stuck = ids(g.stuck), blocked = ids(g.blocked), ends = ids(g.ends), imp = ids(g.implicit), chk = ids(g.check);
  const forks = g.order.filter((x) => g.out.get(x.id).length > 1).length;
  const probs = [];
  if (g.lost.length) probs.push(`<li><b>たどり着けないシーン ${g.lost.length}件</b>：${g.lost.map(link).join('、')}<br><span class="sub">最初のシーンから進んでも、ここへ来る道がありません。どこかのシーンの行き先に加えてください。</span></li>`);
  if (g.stuck.length) probs.push(`<li><b>結末に行けないシーン ${g.stuck.length}件</b>：${g.stuck.map(link).join('、')}<br><span class="sub">ここから先は同じ場所を回り続けます。抜け出す行き先を足すか、どこかに「結末」の印を付けてください。</span></li>`);
  if (g.blocked.length) probs.push(`<li><b>フラグが足りず、先へ進めないシーン ${g.blocked.length}件</b>：${g.blocked.map(link).join('、')}<br><span class="sub">ここから結末へ向かう行き先は、どれも「そこまでに立てられないフラグ」を必要としています。このままでは行き止まりです。フラグを手前で立てるか、フラグのいらない行き先を足してください。</span></li>`);
  if (g.early.length) probs.push(`<li><b>立てる前に使っているフラグ ${g.early.length}件</b>：${g.early.map((e) => `${link(e.s)} の「${esc(e.f.title)}」${e.f.plantSceneIds.length ? '' : '（どこでも立てていません）'}`).join('、')}<br><span class="sub">その選択肢に来るまでに、フラグを立てるシーンを通りません。手前のシーンで「ここで伏線を張る」からそのフラグを立ててください。</span></li>`);
  const idle = g.idle.length ? `<div class="note">どこでも使っていないフラグ ${g.idle.length}件：${g.idle.map((f) => `<a href="${wh(w, 'foreshadow/' + f.id)}">${esc(f.title)}</a>`).join('、')}</div>` : '';
  // 章を畳むと、その章を1行にまとめる（線は章の行につなぐ）
  const fold = S.ui.brFold || (S.ui.brFold = new Set());
  const sc = new Map(g.order.map((x) => [x.id, x]));
  const node = (x) => (fold.has(x.chapterId) ? 'ch:' + x.chapterId : x.id);
  // 線の色は、出発するシーンごとに変える（どの選択肢の線かを目で追えるように）
  const kOf = new Map();
  g.order.forEach((x) => { if (!x.end && x.next.length && !kOf.has(node(x))) kOf.set(node(x), kOf.size % 5); });
  const edges = [], seenE = new Set();
  let prevCh = null;
  const rows = g.order.map((x, i) => {
    const to = g.out.get(x.id);
    to.forEach((t) => {
      const a = node(x), b = node(sc.get(t));
      if (a === b || seenE.has(a + '>' + b)) return;
      seenE.add(a + '>' + b);
      edges.push([a, b, imp.has(x.id) ? 1 : 0, kOf.has(a) ? kOf.get(a) : -1]);
    });
    const first = x.chapterId !== prevCh, folded = fold.has(x.chapterId);
    prevCh = x.chapterId;
    let ch = '';
    if (first) {
      const c = byId(w.chapters, x.chapterId) || {}, inCh = g.order.filter((y) => y.chapterId === x.chapterId);
      ch = `<h3 class="group-h">${c.vol ? `<span class="vol-tag">${esc(c.vol)}</span>` : ''}<button class="br-fold" data-act="brFold" data-id="${x.chapterId}" aria-expanded="${!folded}">${ic(folded ? 'right' : 'down', 16)}${esc(c.title || '')}</button></h3>`;
      if (folded) {
        const nEnd = inCh.filter((y) => ends.has(y.id)).length, nBad = inCh.filter((y) => lost.has(y.id) || stuck.has(y.id) || blocked.has(y.id) || chk.has(y.id)).length;
        ch += `<button class="card br-row fold" data-br-id="ch:${x.chapterId}" data-act="brFold" data-id="${x.chapterId}"><span class="t">${nums.get(inCh[0].id)}${inCh.length > 1 ? `〜${nums.get(inCh[inCh.length - 1].id)}` : ''}（${inCh.length}シーンを畳んでいます）</span>
          ${nEnd || nBad ? `<span class="chips">${nEnd ? `<span class="chip dark">結末 ${nEnd}</span>` : ''}${nBad ? `<span class="chip plant">確認が必要 ${nBad}</span>` : ''}</span>` : ''}<span class="s">押すと開きます</span></button>`;
      }
    }
    if (folded) return ch;
    const marks = `${i === 0 ? '<span class="chip pay">始まり</span>' : ''}${ends.has(x.id) ? '<span class="chip dark">結末</span>' : ''}${lost.has(x.id) ? '<span class="chip plant">たどり着けない</span>' : ''}${stuck.has(x.id) ? '<span class="chip plant">結末に行けない</span>' : ''}${blocked.has(x.id) ? '<span class="chip plant">進めない</span>' : ''}${chk.has(x.id) ? '<span class="chip plant">確認</span>' : ''}`;
    const flowOn = used && imp.has(x.id) ? `<span class="s">↓ 行き先なし（次の ${nums.get(to[0])} へそのまま進む）</span>` : '';
    const dot = kOf.has(x.id) ? `<i class="kdot k${kOf.get(x.id)}"></i>` : '';
    const outs = x.end ? '' : flowOn + x.next.map((y) => `<span class="s">${dot}→ ${nums.get(y.toSceneId)}${y.label ? ` 「${esc(y.label)}」` : ''}${y.cond ? `（条件：${esc(y.cond)}）` : ''}${needsText(w, y) ? `（フラグ：${esc(needsText(w, y))}）` : ''}</span>`).join('');
    return `${ch}<a class="card br-row" data-br-id="${x.id}" href="${wh(w, 'scene/' + x.id)}"><span class="t">${esc(sceneLabel(w, x, nums))}</span>${marks ? `<span class="chips">${marks}</span>` : ''}${outs}</a>`;
  }).join('');
  const chIds = [...new Set(g.order.map((x) => x.chapterId))];
  const tools = `<div class="row" style="flex-wrap:wrap">${g.order.length ? '<button class="btn small" data-act="playStart">最初からたどって確かめる</button>' : ''}${chIds.length > 1 ? `<button class="pill" data-act="brFoldAll">${chIds.every((id) => fold.has(id)) ? '章をすべて開く' : '章をすべて畳む'}</button>` : ''}</div>`;
  const checks = g.check.length ? `<div class="banner"><ul class="plain"><li><b>確認：書き忘れかもしれないシーン ${g.check.length}件</b>：${g.check.map(link).join('、')}<br><span class="sub">行き先を書いていないので、次のシーン（次の章の最初のシーンや、すぐ下の別の結末）へそのまま進みます。ここで物語が終わるなら「結末」の印を、別のシーンへ進むなら行き先を足してください。そのまま進むのが正しければ、次のシーンを行き先に足すとこの確認は消えます。</span></li></ul></div>` : '';
  return `<p class="sub">シーンのつながりを上から順に並べています。左の線が道筋で、離れたシーンへ進む行き先は曲がった矢印で示します。線の色は出発するシーンごとに変えていて、各シーンの「→」の前の丸と同じ色です（前へ戻る矢印は破線）。章の名前を押すと、その章を1行に畳めます。</p>
    <p class="sub">決まり：行き先を書いていないシーンは、次のシーンへそのまま進みます（点線）。「結末」の印を付けたシーンと、いちばん最後のシーンで物語が終わります。分かれ道より後で、章の終わりから次の章へそのまま進むシーンは「確認」として知らせます（ルートごとに章を分けておくと、終わりの書き忘れに気づけます。どの道でも必ず通るシーンは知らせません）。</p>
    <div class="note">シーン ${g.order.length} ・ 分かれ道 ${forks} ・ 結末 ${g.ends.length}${g.ends.length > 1 ? `（${g.ends.map(link).join('、')}）` : ''}</div>
    ${used ? '' : '<div class="note">行き先を書いたシーンがまだないので、いまは一本道です。シーンを開いて「分岐・行き先」から行き先を足すと、ここに分かれ道が出ます。</div>'}
    ${probs.length ? `<div class="banner"><ul class="plain">${probs.join('')}</ul></div>` : used ? '<div class="note">たどり着けないシーンや、結末に行けないシーンはありません。</div>' : ''}
    ${forks && !w.scenes.some((x) => x.end) ? '<div class="note">「結末」の印を付けたシーンがありません。いまは、いちばん最後のシーンだけが結末です。結末がいくつかあるときは、それぞれのシーンを開いて「結末」の印を付けてください。</div>' : ''}
    ${checks}${idle}
    ${tools}
    <div class="br" data-br data-edges="${esc(JSON.stringify(edges))}"><svg class="br-svg" aria-hidden="true"></svg>${rows}</div>`;
}
// 分岐図の線は、並べ終えた行の位置を測ってから引く。
function drawBranch() {
  const box = $('[data-br]');
  if (!box) return;
  const svg = $('svg', box), rows = $$('[data-br-id]', box);
  const idx = new Map(rows.map((r, i) => [r.dataset.brId, i]));
  const all = JSON.parse(box.dataset.edges).map(([a, b, imp, k]) => ({ a: idx.get(a), b: idx.get(b), imp, k })).filter((e) => e.a !== undefined && e.b !== undefined);
  const jumps = all.filter((e) => e.b !== e.a + 1).map((e) => ({ ...e, lo: Math.min(e.a, e.b), hi: Math.max(e.a, e.b) })).sort((x, y) => (x.hi - x.lo) - (y.hi - y.lo));
  const lanes = [];
  for (const j of jumps) {
    let l = 0;
    while (lanes[l] && lanes[l].some(([lo, hi]) => !(j.hi < lo || j.lo > hi))) l++;
    (lanes[l] = lanes[l] || []).push([j.lo, j.hi]);
    j.lane = l;
  }
  const step = lanes.length > 10 ? 8 : 12;
  const G = 26 + lanes.length * step, rail = G - 12;
  box.style.paddingLeft = `${G}px`;
  const top = box.getBoundingClientRect().top;
  const mid = rows.map((r) => { const b = r.getBoundingClientRect(); return (b.top + b.bottom) / 2 - top; });
  const arrow = (x, y, dir) => (dir === 'down' ? `M${x - 4},${y - 6}L${x},${y}L${x + 4},${y - 6}` : `M${x - 6},${y - 4}L${x},${y}L${x - 6},${y + 4}`);
  let h = '';
  for (const e of all) if (e.b === e.a + 1) h += `<path class="seq ${e.imp ? 'imp' : `exp k${e.k}`}" d="M${rail},${mid[e.a] + 5}V${mid[e.b] - 6}"/><path class="seq ${e.imp ? '' : `exp k${e.k}`}" d="${arrow(rail, mid[e.b] - 6, 'down')}"/>`;
  for (const j of jumps) {
    const x = rail - 12 - j.lane * step, y1 = mid[j.a] + 6, y2 = mid[j.b] - 6, d = y2 > y1 ? 1 : -1, r = Math.min(5, Math.abs(y2 - y1) / 2);
    const cls = `${j.b <= j.a ? 'jump back' : 'jump'} k${j.k}`;
    h += `<path class="${cls}" d="M${rail - 4},${y1}H${x + r}Q${x},${y1} ${x},${y1 + d * r}V${y2 - d * r}Q${x},${y2} ${x + r},${y2}H${G - 3}"/><path class="${cls}" d="${arrow(G - 3, y2, 'right')}"/>`;
  }
  rows.forEach((r, i) => { h += `<circle cx="${rail}" cy="${mid[i]}" r="3.5"/>`; });
  svg.setAttribute('width', G);
  svg.setAttribute('height', box.scrollHeight);
  svg.innerHTML = h;
}

const sceneLabel = (w, s, nums) => `${(nums || numMap(w)).get(s.id)}. ${sceneTitle(s)}`;

// 絞り込みは複数選べる。視点はどれかに当てはまればよく、「未回収あり」はそれに重ねて絞る。
function matchFilter(w, s) {
  const f = S.ui.filter;
  const povs = f.filter((x) => x.startsWith('pov:')).map((x) => x.slice(4));
  if (povs.length && !povs.includes(s.povId)) return false;
  if (f.includes('todo') && s.state === 'done') return false;
  if (f.includes('open') && !w.foreshadows.some((x) => x.plantSceneIds.includes(s.id) && fsStatus(x) === 'open')) return false;
  return true;
}

function removeScene(w, id) {
  w.scenes = w.scenes.filter((s) => s.id !== id);
  w.scenes.forEach((s) => { s.next = s.next.filter((x) => x.toSceneId !== id); });
  w.foreshadows.forEach((f) => {
    f.plantSceneIds = f.plantSceneIds.filter((x) => x !== id);
    f.payoffSceneIds = f.payoffSceneIds.filter((x) => x !== id);
  });
}
// 語る順でシーンを1つ前後へ動かす。章の端では隣の章へ移る。
function moveStory(w, s, dir) {
  const order = storyScenes(w);
  const t = order[order.indexOf(s) + dir];
  const ci = w.chapters.findIndex((c) => c.id === s.chapterId);
  const at = w.scenes.indexOf(s);
  w.scenes.splice(at, 1);
  if (t && t.chapterId === s.chapterId) w.scenes.splice(w.scenes.indexOf(t) + (dir > 0 ? 1 : 0), 0, s);
  else if (w.chapters[ci + dir]) placeInChapter(w, s, w.chapters[ci + dir].id, dir > 0);
  else { w.scenes.splice(at, 0, s); return false; }
  return true;
}
function placeInChapter(w, s, chapterId, atStart) {
  const i = w.scenes.indexOf(s);
  if (i >= 0) w.scenes.splice(i, 1);
  s.chapterId = chapterId;
  const first = w.scenes.findIndex((x) => x.chapterId === chapterId);
  if (atStart && first >= 0) w.scenes.splice(first, 0, s); else w.scenes.push(s);
}
function addScene(w, chapterId, fields = {}) {
  const s = {
    id: uid(), chapterId: chapterId || w.chapters[w.chapters.length - 1].id, title: '', summary: '', povId: null, placeId: null,
    time: '', charIds: [], note: '', next: [], end: false, state: '', target: 0, count: 0, timeIndex: w.scenes.reduce((m, x) => Math.max(m, x.timeIndex), -1) + 1, ...fields,
  };
  w.scenes.push(s);
  return s;
}

// ---------- 画面の切り替え ----------
const WORK_ROUTES = ['memo', 'structure', 'scene', 'foreshadow', 'materials', 'material', 'search'];
function parse() {
  let p;
  try { p = getHash().replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent); } catch (e) { p = []; }
  if (p[0] === 'settings') return { name: 'settings' };
  if (p[0] === 'w' && p[1]) {
    const w = byId(S.works, p[1]);
    if (w) return { name: WORK_ROUTES.includes(p[2]) ? p[2] : 'memo', w, a: p[3], b: p[4] };
  }
  return { name: 'works' };
}
let selfNav = false; // アプリ自身が画面を切り替えた（ブラウザの「戻る」と区別する）
function go(hash) {
  if (PREVIEW) { memHash = hash; render(); } else if (location.hash === hash) render(); else { selfNav = true; location.hash = hash; }
}
const wh = (w, rest) => `#/w/${w.id}/${rest}`;

// 一覧系の画面は、戻ってきたときに元のスクロール位置へ戻す。
const scrollPos = new Map();
const LIST_ROUTES = new Set(['works', 'memo', 'structure', 'foreshadow', 'materials']);
let stale = false; // 別のタブで保存されたが、入力中なので描き直しを待っている
function fitTimeline() {
  const m = $('main');
  if (m) $$('.tl-ctl', m).forEach((c) => { c.style.width = `${m.clientWidth - 32}px`; });
}
function render() {
  stale = false;
  const app = $('#app');
  const old = $('main');
  if (old && app.dataset.route) scrollPos.set(app.dataset.route, [old.scrollTop, old.scrollLeft]);
  R = parse();
  const fr = S.ui.fresh;
  if (fr && !(R.name === 'scene' && R.w && R.w.id === fr.w && R.a === fr.s)) {
    S.ui.fresh = null;
    const fw = byId(S.works, fr.w), fs = fw && byId(fw.scenes, fr.s);
    const blank = fs && !fs.title.trim() && !fs.summary.trim() && !fs.time.trim() && !fs.note.trim() && !fs.povId && !fs.placeId && !fs.charIds.length && !fs.next.length && !fs.end && !fs.state && !fs.target && !fs.count
      && !fw.foreshadows.some((f) => f.plantSceneIds.includes(fs.id) || f.payoffSceneIds.includes(fs.id));
    if (blank) { removeScene(fw, fs.id); touch(fw); }
  }
  const key = getHash();
  const same = app.dataset.route === key;
  if (!same && R.w && R.a) {
    // 検索などから飛んできたとき、目当ての伏線・メモが見える状態にする
    const f = R.name === 'foreshadow' && byId(R.w.foreshadows, R.a);
    if (f && !S.ui.keepTab) S.ui.fsTab = fsStatus(f);
    if (R.name === 'memo' && byId(R.w.memos, R.a)) S.ui.memoSel = R.a;
  }
  S.ui.keepTab = false;
  let html;
  if (R.name === 'works') { S.ui.backTo = null; html = worksView(); }
  else if (R.name === 'settings') html = settingsView();
  else {
    if (S.settings.lastWork !== R.w.id) { S.settings.lastWork = R.w.id; saveSettings(); }
    html = workShell();
  }
  app.innerHTML = html;
  app.dataset.route = key;
  const m = $('main');
  fitTimeline();
  drawBranch();
  const pos = same || LIST_ROUTES.has(R.name) ? scrollPos.get(key) : null;
  if (m && pos) { m.scrollTop = pos[0]; m.scrollLeft = pos[1]; }
  if (!same) {
    const f = $('[data-focus]');
    if (f) f.scrollIntoView({ block: 'center' });
    // 直前に開いていたシーンが画面の外なら、見える位置まで送る
    const ls = !f && m && $('.scene.last', m);
    if (ls) { const a = ls.getBoundingClientRect(), b = m.getBoundingClientRect(); if (a.bottom < b.top + 8 || a.top > b.bottom - 8) ls.scrollIntoView({ block: 'center' }); }
    if (R.name === 'search' && $('#q')) $('#q').focus();
  }
  document.title = R.w ? `${R.w.title} - プロット帳` : 'プロット帳';
}
window.addEventListener('resize', () => { fitTimeline(); drawBranch(); });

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
        <span class="txt"><h1 class="name">${esc(w.title)}</h1><span class="sub" id="sync-status">${!DB.db ? '一時保存（閉じると消えます）' : SYNC ? esc(SYNC.label(w)) : 'この端末に保存済み'}</span></span></a>
      ${SYNC && SYNC.enabled ? `<button class="btn small line" id="sync-reconnect" data-act="syncConnect" ${SYNC.state === 'needauth' ? '' : 'hidden'}>再接続</button>` : ''}
      <a class="icon-btn" href="${wh(w, 'search')}" aria-label="検索">${ic('search')}</a>
      <button class="icon-btn" data-act="workMore" aria-label="書き出しと設定">${ic('more')}</button>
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
    ${R.name === 'memo' || R.name === 'search' ? '' : `<button class="fab" data-act="quickMemo" aria-label="メモを追加">${ic('plus', 20)}<span>メモ</span></button>`}
  </div>`;
}

// ---------- メモ ----------
function memoView(w) {
  const ms = [...w.memos].sort((a, b) => b.createdAt - a.createdAt);
  const list = ms.map((m) => {
    const sel = S.ui.memoSel === m.id;
    return `<article class="card ${sel ? 'sel' : ''}" ${R.a === m.id ? 'data-focus' : ''}>
      <button class="memo-body" data-act="memoSel" data-id="${m.id}" aria-expanded="${sel}"><p>${esc(m.text)}</p><span class="sub">${fmtDate(m.createdAt)}</span></button>
      ${sel ? `<div class="memo-acts">
        <button class="btn" data-act="memoTo" data-to="scene" data-id="${m.id}">シーンにする</button>
        <button class="btn" data-act="memoTo" data-to="char" data-id="${m.id}">キャラにする</button>
        <button class="btn" data-act="memoTo" data-to="fs" data-id="${m.id}">伏線にする</button>
      </div>
      <p class="sub">変えると、このメモは一覧から消えます（直後なら元に戻せます）。</p>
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
function sceneChips(w, s, nums, extra = '') {
  const pov = byId(w.chars, s.povId);
  const plant = w.foreshadows.filter((f) => f.plantSceneIds.includes(s.id)).length;
  const pay = w.foreshadows.filter((f) => f.payoffSceneIds.includes(s.id)).length;
  const next = s.next.length && nums ? `<span class="chip">→ ${[...new Set(s.next.map((x) => nums.get(x.toSceneId)))].join('・')}</span>` : '';
  const st = s.state ? `<span class="chip ${s.state === 'done' ? 'dark' : 'pay'}">${s.state === 'done' ? '済' : STATES[s.state]}</span>` : '';
  return `<span class="chips">${extra}${st}${pov ? `<span class="chip">視点 ${esc(pov.name)}</span>` : ''}${plant ? `<span class="chip plant" title="このシーンで張る伏線の数">張る ${plant}</span>` : ''}${pay ? `<span class="chip pay" title="このシーンで回収する伏線の数">回収 ${pay}</span>` : ''}${next}</span>`;
}
function sceneCard(w, s, nums, drag, timeMode) {
  const ch = byId(w.chapters, s.chapterId);
  const where = [s.time, (byId(w.places, s.placeId) || {}).name].filter(Boolean).join(' ・ ');
  const head = timeMode
    ? `<span class="t">${esc(sceneTitle(s))}</span><span class="s">${esc([s.time, `語る順 ${nums.get(s.id)}`, ch ? ch.title : ''].filter(Boolean).join(' ・ '))}</span>`
    : `<span class="t">${nums.get(s.id)}. ${esc(sceneTitle(s))}</span>${s.summary ? `<span class="s">${esc(s.summary)}</span>` : ''}${where ? `<span class="s w">${esc(where)}</span>` : ''}`;
  return `<div class="card scene ${S.ui.progEdit ? 'pe' : ''} ${drag ? '' : 'nodrag'} ${S.ui.lastScene === s.id ? 'last' : ''}" data-scene-card="${s.id}">
    ${drag ? `<button class="handle" data-handle aria-label="${esc(sceneTitle(s))}を並べ替える（上下の矢印キーでも動かせます）">${ic('grip', 20)}</button>` : ''}
    <a class="scene-link" href="${wh(w, 'scene/' + s.id)}">${head}${sceneChips(w, s, nums)}</a>
    ${S.ui.progEdit ? `<div class="pe-row"><div class="seg mini" role="group" aria-label="${esc(sceneTitle(s))}の進み具合">${Object.entries(STATES).map(([k, v]) => `<button data-act="cardState" data-id="${s.id}" data-v="${k}" aria-pressed="${s.state === k}">${v}</button>`).join('')}</div>
      <input class="mini-n" type="number" min="0" step="100" inputmode="numeric" data-chg="cardCount" data-id="${s.id}" value="${s.count || ''}" placeholder="書いた字数" aria-label="${esc(sceneTitle(s))}の書いた文字数"></div>` : ''}
  </div>`;
}
const ctlIsOpen = () => S.ui.ctlOpen ?? !(window.innerHeight < 700 || ['l', 'xl'].includes(S.settings.fontSize));
function structureView(w) {
  const ui = S.ui;
  const nums = numMap(w);
  const povs = [...new Set(w.scenes.map((s) => s.povId).filter(Boolean))].map((id) => byId(w.chars, id)).filter(Boolean);
  const prog = progUsed(w);
  ui.filter = ui.filter.filter((v) => v === 'open' || (v === 'todo' && prog) || povs.some((c) => 'pov:' + c.id === v));
  const pill = (v, label) => `<button class="pill" data-act="filter" data-v="${v}" aria-pressed="${v === 'all' ? !ui.filter.length : ui.filter.includes(v)}">${esc(label)}</button>`;
  if (!w.scenes.length && w.chapters.length === 1) {
    // 最初の画面は、切り替えを並べずに「何をする場所か」だけを見せる
    return { main: `<main class="narrow">
      <div class="empty stack"><p>ここに物語の場面（シーン）を並べていきます。</p>
        <p class="sub">1つのシーンは「誰が・どこで・何をするか」のひとまとまりです。あとから順番を入れ替えたり、章に分けたりできます。</p></div>
      <button class="btn primary big" data-act="sceneAdd" data-id="${w.chapters[0].id}">最初のシーンを追加</button>
      <button class="btn" data-act="chAdd">先に章を作る（章を追加）</button>
    </main>` };
  }
  const tl = ui.view === 'timeline';
  const viewSeg = `<div class="seg" role="group" aria-label="表示の切り替え">
      <button data-act="view" data-v="cards" aria-pressed="${ui.view === 'cards'}">カード</button>
      <button data-act="view" data-v="timeline" aria-pressed="${ui.view === 'timeline'}">タイムライン</button>
      <button data-act="view" data-v="branch" aria-pressed="${ui.view === 'branch'}">分岐図</button>
    </div>`;
  if (ui.view === 'branch') return { main: `<main class="narrow">${viewSeg}${branchHtml(w, nums)}</main>` };
  // 小さい画面や大きい文字では、最初は畳んでおく（シーンが1画面目に出るように）
  const ctlOpen = ctlIsOpen();
  const pa = progOf(w.scenes);
  const pct = pa.target && pa.count ? Math.min(100, Math.round(pa.count / pa.target * 100)) : pa.n ? Math.round(pa.done / pa.n * 100) : 0;
  const compact = window.innerHeight < 700 || ['l', 'xl'].includes(S.settings.fontSize);
  const progCard = !(prog || ui.progEdit) || tl ? '' : compact ? `<div class="card stack prog" style="gap:6px">
      <div class="row between"><b>進み具合</b><span class="sub">済 ${pa.done} / ${pa.n}${progChars(pa) ? ` ・ ${progChars(pa)}` : ''}</span></div>
      <div class="pbar" role="img" aria-label="進み具合 ${pct}%"><i style="width:${pct}%"></i></div>
      <button class="pill" data-act="progEdit" aria-pressed="${!!ui.progEdit}">一覧で付ける</button>
    </div>` : `<div class="card stack prog" style="gap:6px">
      <div class="row between"><b>進み具合</b><span class="sub">書き終えた ${pa.done} / ${pa.n} シーン${pa.writing ? ` ・ 執筆中 ${pa.writing}` : ''}</span></div>
      <div class="pbar" role="img" aria-label="進み具合 ${pct}%"><i style="width:${pct}%"></i></div>
      ${pa.count || pa.target ? `<span class="sub">書いた ${fmtN(pa.count)}字（原稿用紙 約${fmtN(sheets(pa.count))}枚）${pa.target ? ` ／ 予定 ${fmtN(pa.target)}字（約${fmtN(sheets(pa.target))}枚）` : ''}</span>` : ''}
      <button class="pill" data-act="progEdit" aria-pressed="${!!ui.progEdit}">一覧で進み具合を付ける</button>
    </div>`;
  const controls = `${tl ? '<div class="tl-ctl">' : ''}
    ${viewSeg}${progCard}
    <details class="ctl" ${ctlOpen ? 'open' : ''}><summary data-act="ctl">並び順・絞り込み<span class="sub">${ui.order === 'time' ? '作中の時間順' : '語る順'}${ui.filter.length ? ' ・ 絞り込み中' : ''}</span></summary><div class="stack">
    <div class="row"><span class="label" style="flex:0 0 auto">並び順</span>
      <div class="seg2 grow" role="group" aria-label="並び順">
        <button data-act="order" data-v="story" aria-pressed="${ui.order === 'story'}">語る順</button>
        <button data-act="order" data-v="time" aria-pressed="${ui.order === 'time'}">作中の時間順</button>
      </div></div>
    <p class="sub">${ui.order === 'time' ? '作中の時間順＝物語の中で出来事が起きた順です。回想などを時系列で確かめられます。' : `語る順＝読者（プレイヤー）に見せる順です。${ui.filter.length ? '並べ替えは、絞り込みを「すべて」にすると行えます。' : 'カードをドラッグして並べ替えられます（スマホは長押ししてから動かします）。'}`}</p>
    <div class="pills" role="group" aria-label="絞り込み">${pill('all', 'すべて')}${povs.map((c) => pill('pov:' + c.id, '視点 ' + c.name)).join('')}${pill('open', '未回収の伏線あり')}${prog ? pill('todo', '書き終えていない') : ''}${tl ? '' : `<button class="pill" data-act="dense" aria-pressed="${ui.dense}">行を詰める</button>`}${!tl && ui.order === 'story' && w.chapters.length > 1 ? `<button class="pill" data-act="chFold">${w.chapters.every((c) => c.collapsed) ? '章をすべて開く' : '章をすべて畳む'}</button>` : ''}</div>
    ${tl ? `<div class="row"><button class="pill" data-act="zoom" aria-pressed="${ui.zoom}">縮小して全体を見る</button></div>` : ''}
    </div></details>${tl ? '</div>' : ''}`;
  const drag = !ui.filter.length;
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
    body = `<p class="sub">「作中の日時」の日付の部分（例：1日目、十年前）が同じシーンをまとめ、朝・昼・夜や時刻の順に入れています。${drag ? 'カードをドラッグして並べ替えられます（スマホは長押ししてから動かします。別のまとまりへ動かすと、まとまりごと移ります）。' : '並べ替えは、絞り込みを「すべて」にすると行えます。'}</p>
      ${timeMixed(w) && !w.day1 ? '<div class="banner">「1998年4月2日」のような年の入った日付と、「3日目」「10年前」のような書き方が混ざっています。このままでは前後を決められないので、並べ直すと年の入った日付が後ろに回ります。「1日目」が何年何月何日かを決めると、まとめて正しい順に並べられます。</div>' : ''}
      ${timeMixed(w) || w.day1 ? `<button class="btn" data-act="day1">${w.day1 ? `1日目の日付：${esc(w.day1)}（変える）` : '1日目の日付を決める'}</button>` : ''}
      ${drag && list.length > 1 ? '<button class="btn" data-act="timeSort">日時の順に並べ直す</button>' : ''}
      <div class="ch-list" data-list="time">${items || '<p class="empty">当てはまるシーンがありません。</p>'}</div>`;
  } else {
    body = w.chapters.map((c, ci) => {
      const all = w.scenes.filter((s) => s.chapterId === c.id);
      const list = all.filter((s) => matchFilter(w, s));
      let vh = '';
      if (c.vol) {
        const grp = volChapters(w, ci), gids = new Set(grp.map((x) => x.id)), vp = progOf(w.scenes.filter((s) => gids.has(s.chapterId)));
        vh = `<div class="vol-head"><h2>${esc(c.vol)}</h2><span class="sub vol-prog">${grp.length}章 ・ ${vp.n}シーン${prog ? ` ・ 書き終えた ${vp.done} / ${vp.n}${progChars(vp) ? ` ・ ${progChars(vp)}` : ''}` : ''}</span>
          <button class="pill" data-act="volFold" data-id="${c.id}">${grp.every((x) => x.collapsed) ? 'この巻を開く' : 'この巻を畳む'}</button></div>`;
      }
      return `${vh}<section class="ch-list" data-list="${c.id}">
        <div class="chapter-head">
          <button class="chapter-toggle" data-act="chToggle" data-id="${c.id}" aria-expanded="${!c.collapsed}">${ic(c.collapsed ? 'right' : 'down', 18)}
            <span class="t">${esc(c.title)}</span><span class="sub" style="flex:0 0 auto">${all.length}シーン</span></button>
          <button class="icon-btn" data-act="chMenu" data-id="${c.id}" aria-label="${esc(c.title)}の操作">${ic('more')}</button>
        </div>
        ${prog && all.length ? ((cp) => `<p class="sub ch-prog">書き終えた ${cp.done} / ${cp.n}${progChars(cp) ? ` ・ ${progChars(cp)}` : ''}</p>`)(progOf(all)) : ''}
        ${c.collapsed ? '' : list.map((s) => sceneCard(w, s, nums, drag, false)).join('') +
          `<button class="btn dashed" data-act="sceneAdd" data-id="${c.id}">シーンを追加</button>`}
      </section>`;
    }).join('') + '<button class="btn" data-act="chAdd">章を追加</button>';
  }
  return { main: `<main class="${tl ? 'wide' : 'narrow'} ${ui.dense && !tl ? 'dense' : ''}">${controls}${body}</main>` };
}

function timelineHtml(w, nums) {
  const timeMode = S.ui.order === 'time';
  const cols = (timeMode ? timeScenes(w) : storyScenes(w)).filter((s) => matchFilter(w, s));
  if (!cols.length) return '<p class="empty">表示できるシーンがありません。カード表示でシーンを追加してください。</p>';
  const colOf = new Map(cols.map((s, i) => [s.id, i]));
  const zoom = S.ui.zoom;
  let out = '<div class="tl-corner" style="grid-column:1;grid-row:1"></div>';
  let row = 1;
  // 見出し行：語る順は章、時間順は日付のまとまり
  const keyOf = (s) => (timeMode ? timeGroup(s) : s.chapterId);
  const nameOf = (s) => (timeMode ? timeGroup(s) : (byId(w.chapters, s.chapterId) || {}).title || '');
  for (let i = 0; i < cols.length;) {
    let j = i;
    while (j + 1 < cols.length && keyOf(cols[j + 1]) === keyOf(cols[i])) j++;
    out += `<div class="tl-head" style="grid-column:${i + 2}/${j + 3};grid-row:${row}"><span>${esc(nameOf(cols[i]))}</span></div>`;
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
      out += zoom
        ? `<a class="tl-card mini" href="${wh(w, 'scene/' + s.id)}" title="${esc(sceneTitle(s))}" aria-label="${nums.get(s.id)}. ${esc(sceneTitle(s))}" style="grid-column:${i + 2};grid-row:${row}">${nums.get(s.id)}</a>`
        : `<a class="tl-card" href="${wh(w, 'scene/' + s.id)}" style="grid-column:${i + 2};grid-row:${row}">
        <span class="t">${nums.get(s.id)}. ${esc(sceneTitle(s))}</span>${s.summary ? `<span class="s">${esc(s.summary)}</span>` : ''}${timeMode && s.time ? `<span class="sub">${esc(s.time)}</span>` : ''}</a>`;
    });
    row++;
  }
  const fss = w.foreshadows.filter((f) => f.plantSceneIds.some((id) => colOf.has(id)));
  if (fss.length) {
    out += `<div class="tl-sec" style="grid-column:1/${cols.length + 2};grid-row:${row}"><span>伏線（張る → 回収）</span></div>`;
    row++;
    for (const f of fss) {
      const st = fsStatus(f);
      const pc = f.plantSceneIds.filter((id) => colOf.has(id));
      const qc = f.payoffSceneIds.filter((id) => colOf.has(id));
      const hidden = f.payoffSceneIds.filter((id) => !colOf.has(id)); // 絞り込みで隠れている回収先
      const all = [...pc, ...qc].map((id) => colOf.get(id));
      const toEnd = st !== 'done' || hidden.length > 0; // 行き先が見えていない線は右端まで点線で伸ばす
      const lo = Math.min(...all), hi = toEnd ? cols.length - 1 : Math.max(...all);
      const mark = (id, cls, word) => `<span class="tl-mark ${cls}" style="grid-column:${colOf.get(id) + 2};grid-row:${row}">${zoom ? nums.get(id) : `${word} ${nums.get(id)}`}</span>`;
      out += `<a class="tl-label small" href="${wh(w, 'foreshadow/' + f.id)}" style="grid-column:1;grid-row:${row};text-decoration:none;color:inherit">${esc(f.title)}</a>`;
      out += `<div class="tl-line ${toEnd ? 'open' : ''}" style="grid-column:${lo + 2}/${hi + 3};grid-row:${row}"></div>`;
      out += pc.map((id) => mark(id, 'a', '張る')).join('') + qc.map((id) => mark(id, 'b', '回収')).join('');
      if (toEnd) out += `<span class="tl-mark e" style="grid-column:${cols.length + 1};grid-row:${row}">${hidden.length ? `回収 ${hidden.map((id) => nums.get(id)).join('・')}（表示外）` : STATUS[st]}</span>`;
      row++;
    }
  }
  return `<div class="tl ${zoom ? 'zoom' : ''}" style="grid-template-columns:7.5em repeat(${cols.length},${zoom ? 44 : 150}px)">${out}</div>
    <p class="sub tl-ctl">シーンを押すと詳細が開きます。帯の数字はシーンの番号です。並べ替えはカード表示で行えます。</p>`;
}

// ---------- シーン詳細 ----------
function sceneView(w) {
  const s = byId(w.scenes, R.a);
  if (!s) return { main: `<main class="narrow"><p class="empty">このシーンは見つかりません。</p><a class="btn" href="${wh(w, 'structure')}">構成に戻る</a></main>` };
  S.ui.lastScene = s.id;
  const nums = numMap(w);
  const order = storyScenes(w);
  const oi = order.indexOf(s);
  const navBtn = (x, label) => (x ? `<a class="btn small grow" href="${wh(w, 'scene/' + x.id)}">${label}</a>` : '<span class="grow"></span>');
  const opt = (arr, cur, none) => `<option value="">${none}</option>${arr.map((x) => `<option value="${x.id}" ${x.id === cur ? 'selected' : ''}>${esc(x.name || '名前未設定')}</option>`).join('')}<option value="__new">＋ 新しく追加…</option>`;
  const plant = w.foreshadows.filter((f) => f.plantSceneIds.includes(s.id));
  const pay = w.foreshadows.filter((f) => f.payoffSceneIds.includes(s.id));
  const labels = (ids) => ids.map((id) => sceneLabel(w, byId(w.scenes, id), nums)).join('、');
  const fsRow = (f, role) => {
    const txt = role === 'plant'
      ? (f.payoffSceneIds.length ? `回収：${esc(labels(f.payoffSceneIds))}` : f.hold ? '保留中' : '<span class="warn-text">回収先が未設定</span>')
      : (f.plantSceneIds.length ? `張った場面：${esc(labels(f.plantSceneIds))}` : '張った場面が未設定');
    return `<div class="card fs-item"><span class="chip ${role === 'plant' ? 'plant' : 'pay'}">${role === 'plant' ? '張る' : '回収'}</span>
      <div class="grow stack" style="gap:0"><span style="font-weight:600;overflow-wrap:anywhere">${esc(f.title)}</span><span class="sub">${txt}</span></div>
      <button class="btn small" data-act="fsUnlink" data-id="${f.id}" data-role="${role}">外す</button></div>`;
  };
  const incoming = order.filter((x) => x.next.some((y) => y.toSceneId === s.id));
  const nextRows = s.next.map((x) => {
    const to = byId(w.scenes, x.toSceneId);
    return `<div class="row"><div class="grow stack" style="gap:0"><span style="font-weight:600;overflow-wrap:anywhere">${x.label ? esc(x.label) : '<span class="sub">（選択肢の文なし）</span>'}</span>
      <a class="sub" href="${wh(w, 'scene/' + to.id)}">→ ${esc(sceneLabel(w, to, nums))}</a>${x.cond ? `<span class="sub">条件：${esc(x.cond)}</span>` : ''}${needsText(w, x) ? `<span class="sub">必要なフラグ：${esc(needsText(w, x))}</span>` : ''}</div>
      <button class="btn small" data-act="nextEdit" data-id="${x.id}">直す</button><button class="btn small" data-act="nextDel" data-id="${x.id}">外す</button></div>`;
  }).join('');
  return { main: `<main class="narrow">
    <p class="sub">${esc((byId(w.chapters, s.chapterId) || {}).title || '')} ・ 語る順 ${nums.get(s.id)} ・ 入力した内容はそのまま保存されます</p>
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
        <button class="toggle-chip" style="border-style:dashed" data-act="charQuick">追加</button></div>
      <span class="sub">視点キャラ＝この場面を誰の目で語るか。登場キャラ＝この場面に出てくる人（視点キャラも含みます）。</span></div>
    <div class="stack"><span class="label">このシーンの伏線</span>
      ${plant.map((f) => fsRow(f, 'plant')).join('')}${pay.map((f) => fsRow(f, 'pay')).join('')}
      <div class="row"><button class="btn grow" data-act="fsPlantHere">ここで伏線を張る</button><button class="btn grow" data-act="fsPayHere">ここで回収する</button></div>
      ${plant.length || pay.length ? '' : '<span class="sub">張る＝あとで効いてくる手がかりや謎を置くこと。回収＝その答えや意味を見せること。</span>'}</div>
    <div class="field"><label class="label" for="f-note">メモ</label><textarea id="f-note" rows="3" data-chg="scene" data-k="note" placeholder="自由に書けます">${esc(s.note)}</textarea></div>
    <details class="card next-box" data-toggle="progOpen" ${s.state || s.target || s.count || S.ui.progOpen ? 'open' : ''}>
      <summary>進み具合・分量（長編向け）${s.state ? ` ${STATES[s.state]}` : ''}</summary>
      <div class="stack" style="margin-top:10px">
        <div class="seg" role="group" aria-label="進み具合">${Object.entries(STATES).map(([k, v]) => `<button data-act="sceneState" data-v="${k}" aria-pressed="${s.state === k}">${v}</button>`).join('')}</div>
        <div class="grid2">
          <div class="field"><label class="label" for="f-target">予定の文字数</label><input id="f-target" type="number" min="0" step="100" inputmode="numeric" data-chg="scene" data-k="target" value="${s.target || ''}" placeholder="例：3000"></div>
          <div class="field"><label class="label" for="f-count">書いた文字数</label><input id="f-count" type="number" min="0" step="100" inputmode="numeric" data-chg="scene" data-k="count" value="${s.count || ''}" placeholder="例：1200"></div>
        </div>
        <span class="sub">本文を書く段階の管理用です。使わなくてもかまいません。章ごと・作品全体の合計は構成の画面に出ます（400字で原稿用紙1枚として数えます）。</span>
      </div>
    </details>
    <details class="card next-box" data-toggle="nextOpen" ${s.next.length || s.end || incoming.length || S.ui.nextOpen ? 'open' : ''}>
      <summary>分岐・行き先（ゲーム向け）${s.next.length ? ` ${s.next.length}` : ''}</summary>
      <div class="stack" style="margin-top:10px">
        <span class="sub">選択肢や条件によって次に進むシーンを書いておけます。一本道の物語では使わなくてかまいません。</span>
        ${nextRows}
        ${incoming.length ? `<span class="sub">ここへ来るシーン：${incoming.map((x) => `<a href="${wh(w, 'scene/' + x.id)}">${esc(sceneLabel(w, x, nums))}</a>`).join('、')}</span>` : ''}
        <button class="btn" data-act="nextAdd">行き先を追加</button>
        <button class="toggle-chip" data-act="endToggle" aria-pressed="${s.end}">ここで物語が終わる（結末）</button>
        ${s.end && s.next.length ? '<span class="sub warn-text">結末にしているので、上の行き先は使われません。</span>' : ''}
        <a class="sub" href="${wh(w, 'structure')}" data-act="toBranch">全体のつながりは、構成の「分岐図」で確かめられます。</a>
      </div>
    </details>
    <div class="row">${navBtn(order[oi - 1], '前のシーンへ')}${navBtn(order[oi + 1], '次のシーンへ')}</div>
    <div class="row"><a class="btn grow" href="${wh(w, 'structure')}">一覧に戻る</a><button class="btn grow" data-act="sceneMove">移動・複製</button></div>
    <button class="btn danger" data-act="sceneDel">このシーンを削除</button>
  </main>` };
}

// ---------- 伏線 ----------
function fsTable(w, nums) {
  const first = (f) => (f.plantSceneIds.length ? Math.min(...f.plantSceneIds.map((id) => nums.get(id))) : Infinity);
  const list = [...w.foreshadows].sort((a, b) => first(a) - first(b));
  const cell = (ids) => ids.map((id) => nums.get(id)).sort((a, b) => a - b).join('、') || '—';
  // 画面の表では、番号だけでなく題名も出して、押すとそのシーンを開けるようにする
  const links = (ids) => [...ids].sort((a, b) => nums.get(a) - nums.get(b)).map((id) => `<a class="tbl-sc" href="${wh(w, 'scene/' + id)}">${esc(sceneLabel(w, byId(w.scenes, id), nums))}</a>`).join('') || '—';
  return { list, cell, links };
}
function foreshadowView(w) {
  const nums = numMap(w);
  const count = { open: 0, done: 0, hold: 0 };
  w.foreshadows.forEach((f) => count[fsStatus(f)]++);
  const tab = S.ui.fsTab;
  const seg = (v, label) => `<button data-act="fsTab" data-v="${v}" aria-pressed="${tab === v}">${label}${v === 'all' ? '' : ` ${count[v]}`}</button>`;
  const scList = (f, role) => {
    const ids = role === 'plant' ? f.plantSceneIds : f.payoffSceneIds;
    if (!ids.length) return '<span class="sub">未設定</span>';
    return [...ids].sort((a, b) => nums.get(a) - nums.get(b)).map((id) => {
      const sc = byId(w.scenes, id);
      return `<span class="fs-sc"><a href="${wh(w, 'scene/' + id)}">${esc(sceneLabel(w, sc, nums))}</a><button class="x" data-act="fsDrop" data-id="${f.id}" data-role="${role}" data-sid="${id}" aria-label="${esc(sceneLabel(w, sc, nums))}を外す">外す</button></span>`;
    }).join('');
  };
  let body;
  if (tab === 'all') {
    const { links } = fsTable(w, nums);
    const ui = S.ui;
    const firstOf = (ids) => (ids.length ? Math.min(...ids.map((id) => nums.get(id))) : Infinity);
    const keys = {
      title: (f) => f.title, kind: (f) => KINDS.indexOf(f.kind), plant: (f) => firstOf(f.plantSceneIds),
      payoff: (f) => firstOf(f.payoffSceneIds), status: (f) => ['open', 'hold', 'done'].indexOf(fsStatus(f)),
    };
    const cmp = (x, y) => (typeof x === 'string' ? x.localeCompare(y, 'ja') : x === y ? 0 : x < y ? -1 : 1); // 未設定（無限大）同士も同じ扱いにする
    const key = keys[ui.fsSort] || keys.plant;
    const kinds = KINDS.filter((k) => w.foreshadows.some((f) => f.kind === k));
    if (!kinds.includes(ui.fsKind)) ui.fsKind = '';
    const list = w.foreshadows.filter((f) => (!ui.fsState || fsStatus(f) === ui.fsState) && (!ui.fsKind || f.kind === ui.fsKind))
      .sort((x, y) => (cmp(key(x), key(y)) || cmp(keys.plant(x), keys.plant(y))) * (ui.fsDesc ? -1 : 1));
    const th = (v, label) => `<th aria-sort="${ui.fsSort === v ? (ui.fsDesc ? 'descending' : 'ascending') : 'none'}"><button class="th" data-act="fsSort" data-v="${v}">${label}${ui.fsSort === v ? (ui.fsDesc ? ' ▼' : ' ▲') : ''}</button></th>`;
    const fp = (k, v, label) => `<button class="pill" data-act="fsFilt" data-k="${k}" data-v="${v}" aria-pressed="${ui[k] === v}">${esc(label)}</button>`;
    body = w.foreshadows.length ? `<div class="pills" role="group" aria-label="状態で絞り込む">${fp('fsState', '', 'すべての状態')}${Object.entries(STATUS).map(([k, v]) => fp('fsState', k, v)).join('')}</div>
      ${kinds.length > 1 ? `<div class="pills" role="group" aria-label="種類で絞り込む">${fp('fsKind', '', 'すべての種類')}${kinds.map((k) => fp('fsKind', k, k)).join('')}</div>` : ''}
      <p class="sub">${list.length}件${list.length < w.foreshadows.length ? `（全${w.foreshadows.length}件のうち）` : ''}</p>
      ${list.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr>${th('title', '内容')}${th('status', '状態')}${th('plant', '張る')}${th('payoff', '回収')}${th('kind', '種類')}<th>メモ</th></tr></thead><tbody>
      ${list.map((f) => `<tr><td><button class="linklike" data-act="fsMenu" data-id="${f.id}">${esc(f.title)}</button>${fsLate(f, nums) ? ' <span class="warn-text">※回収が先</span>' : ''}</td><td class="${fsStatus(f) === 'open' ? 'warn-text' : ''}">${STATUS[fsStatus(f)]}</td><td>${links(f.plantSceneIds)}</td><td>${links(f.payoffSceneIds)}</td><td>${esc(f.kind)}</td><td>${esc(f.note)}</td></tr>`).join('')}
      </tbody></table></div>` : '<p class="empty">当てはまる伏線がありません。</p>'}
      <p class="sub">「張る」「回収」のシーン名を押すと、そのシーンを開きます（数字は語る順の番号）。見出しを押すと並べ替えられます（もう一度押すと逆順）。内容を押すと、その場で編集できます。</p>
      <button class="btn" data-act="fsCsv">すべての伏線を書き出す（CSV）</button>` : '<p class="empty">伏線はまだありません。</p>';
  } else {
    const list = w.foreshadows.filter((f) => fsStatus(f) === tab).map((f) => {
      const warn = fsLate(f, nums) ? '回収が「張る」より前のシーンになっています'
        : f.payoffSceneIds.length && !f.plantSceneIds.length ? '張るシーンが未設定です（シーンを消した場合などに起きます）' : '';
      return `<article class="card stack ${R.a === f.id ? 'sel' : ''}" ${R.a === f.id ? 'data-focus' : ''}>
        <div class="row between"><h3 style="font-size:1em;overflow-wrap:anywhere">${f.kind === KINDS[0] ? '' : `<span class="chip">${esc(f.kind)}</span> `}${esc(f.title)}</h3><button class="icon-btn" data-act="fsMenu" data-id="${f.id}" aria-label="${esc(f.title)}の操作">${ic('more')}</button></div>
        <dl class="kv"><dt class="warn-text">張る</dt><dd>${scList(f, 'plant')}</dd><dt>回収</dt><dd>${scList(f, 'payoff')}</dd>${f.note ? `<dt>メモ</dt><dd style="white-space:pre-wrap">${esc(f.note)}</dd>` : ''}</dl>
        ${warn ? `<p class="sub warn-text">${warn}</p>` : ''}
        <div class="row">
          <button class="btn small grow" data-act="fsPick" data-role="plant" data-id="${f.id}">張るシーンを選ぶ</button>
          <button class="btn small line grow" data-act="fsPick" data-role="payoff" data-id="${f.id}">回収するシーンを選ぶ</button>
        </div>
      </article>`;
    }).join('');
    const emptyMsg = { open: '未回収の伏線はありません。', done: '回収済みの伏線はまだありません。', hold: '保留中の伏線はありません。' }[tab];
    body = `${tab === 'open' && count.open ? `<p class="banner">回収先が決まっていない伏線が${count.open}件あります。</p>` : ''}
      ${list || `<p class="empty">${emptyMsg}</p>`}`;
  }
  const guide = w.foreshadows.length ? '' : `<div class="note stack" style="gap:4px"><span><b>伏線</b>は、あとで効いてくる手がかりや謎のことです（例：止まった時計、届かなかった手紙）。</span>
    <span><b>張る</b>＝その手がかりを読者に見せるシーン。<b>回収</b>＝意味や答えを明かすシーン。</span>
    <span>回収するか決めていないものは<b>保留</b>にしておけます。張りっぱなしを防ぐための一覧です。</span></div>`;
  return { main: `<main class="narrow ${tab === 'all' ? 'dense' : ''}">
    <div class="seg" role="group" aria-label="状態で絞り込む">${seg('open', '未回収')}${seg('done', '回収済み')}${seg('hold', '保留')}${seg('all', '表')}</div>
    ${guide}${body}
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
  const type = Object.hasOwn(MAT, R.a) ? R.a : 'chars';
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
  const fold = (x) => (x || '').normalize('NFKC').toLowerCase();
  const q = fold(S.ui.q.trim());
  if (!q) return '<p class="empty">シーン・キャラ・場所・用語・伏線・メモをまとめて探せます。</p>';
  const hit = (...t) => t.some((x) => fold(x).includes(q));
  const nums = numMap(w);
  const nm = (arr, id) => (byId(arr, id) || {}).name;
  const sec = (title, items) => (items.length ? `<h3 class="sec">${title}</h3>${items.join('')}` : '');
  const item = (href, title, sub) => `<a class="card list-link" href="${href}"><span class="grow stack" style="gap:0"><span style="font-weight:700;overflow-wrap:anywhere">${esc(title)}</span>${sub ? `<span class="sub">${esc(sub)}</span>` : ''}</span></a>`;
  const out = [
    sec('シーン', storyScenes(w).filter((s) => hit(s.title, s.summary, s.note, s.time, nm(w.places, s.placeId), nm(w.chars, s.povId), ...s.charIds.map((id) => nm(w.chars, id)), ...s.next.flatMap((x) => [x.label, x.cond, needsText(w, x)]))).map((s) => item(wh(w, 'scene/' + s.id), sceneLabel(w, s, nums), s.summary))),
    sec('キャラ', w.chars.filter((c) => hit(c.name, c.role, c.look, c.personality, c.goal, c.secret, c.note)).map((c) => item(wh(w, 'material/chars/' + c.id), c.name || '名前未設定', c.role))),
    sec('場所', w.places.filter((c) => hit(c.name, c.note)).map((c) => item(wh(w, 'material/places/' + c.id), c.name || '名前未設定', c.note))),
    sec('用語', w.terms.filter((c) => hit(c.name, c.note)).map((c) => item(wh(w, 'material/terms/' + c.id), c.name || '名前未設定', c.note))),
    sec('伏線', w.foreshadows.filter((f) => hit(f.title, f.note, f.kind)).map((f) => item(wh(w, 'foreshadow/' + f.id), f.title, [STATUS[fsStatus(f)], f.kind === KINDS[0] ? '' : f.kind, f.note].filter(Boolean).join(' ・ ')))),
    sec('メモ', w.memos.filter((m) => hit(m.text)).map((m) => item(wh(w, 'memo/' + m.id), m.text, fmtDate(m.createdAt)))),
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
    <header class="bar"><a class="icon-btn" href="${S.ui.backTo || '#/works'}" aria-label="${S.ui.backTo ? '作品に戻る' : '作品一覧に戻る'}">${ic('back')}</a><h1 class="grow" style="padding-left:0">設定</h1></header>
    <main class="narrow">
      <h2 class="sec">同期</h2>
      ${syncCard()}
      <h2 class="sec">バックアップ</h2>
      <section class="card stack">
        <div class="row"><button class="btn grow" data-act="exportAll">ファイルに保存</button><button class="btn grow" data-act="importFile">ファイルから復元</button></div>
        <span class="sub">前回のファイル保存：${fmtDate(st.lastBackup)}</span>
        <span class="sub">全作品を1つのファイルにまとめます。作品ごとの保存は作品一覧の「…」から、テキストの書き出しは作品を開いて右上の「…」から行えます。</span>
      </section>
      <h2 class="sec">表示</h2>
      <section class="card stack">
        ${PREVIEW ? '' : `<div class="row between"><label for="set-theme">テーマ</label><select id="set-theme" class="btn" data-chg="setting" data-k="theme">${o('auto', '端末に合わせる', st.theme)}${o('light', 'ライト', st.theme)}${o('dark', 'ダーク', st.theme)}</select></div>`}
        <div class="row between"><label for="set-fs">文字の大きさ</label><select id="set-fs" class="btn" data-chg="setting" data-k="fontSize">${o('s', '小さめ', st.fontSize)}${o('m', '標準', st.fontSize)}${o('l', '大きめ', st.fontSize)}${o('xl', '特大', st.fontSize)}</select></div>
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
    // 書きかけがあるときは、外側のタップやEscでうっかり閉じない
    const fld = $('input:not([readonly]):not([data-nodraft]),textarea:not([readonly])', d);
    const h = $('h2', d);
    if (h) { h.id = 'dlg-h' + uid(); d.setAttribute('aria-labelledby', h.id); }
    const q = $('.pick-q', d); // 長い一覧の絞り込み
    if (q) q.addEventListener('input', () => { const t = q.value.trim().toLowerCase(); $$('.opt', d).forEach((b) => { b.hidden = !!t && !b.textContent.toLowerCase().includes(t); }); });
    const init = fld ? fld.value : '';
    const dirty = () => !!fld && fld.value !== init;
    let escWarned = false;
    const warn = (text) => {
      const acts = $('.acts', d);
      let p = $('.dlg-warn', d);
      if (!p) { p = document.createElement('p'); p.className = 'sub warn-text dlg-warn'; p.setAttribute('role', 'alert'); acts.parentNode.insertBefore(p, acts); }
      p.textContent = text;
    };
    d._dirty = dirty; d._warn = warn; // ブラウザの「戻る」のときに使う
    d.addEventListener('click', (e) => {
      const b = e.target.closest('[data-val]');
      if (b) { val = b.dataset.val; return d.close(); }
      if (e.target !== d) return;
      const r = d.getBoundingClientRect();
      if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) return; // 枠の内側の余白
      if (dirty()) warn('書きかけがあります。「決定」か「キャンセル」を押してください。'); else d.close();
    });
    d.addEventListener('cancel', (e) => {
      if (dirty() && !escWarned) { e.preventDefault(); escWarned = true; warn('書きかけがあります。もう一度Escを押すか「キャンセル」で破棄します。'); }
    });
    const f = $('form', d);
    if (f) f.addEventListener('submit', (e) => {
      e.preventDefault();
      const fd = new FormData(f);
      if (f.dataset.req && !String(fd.get('v')).trim()) return warn('まだ何も入力されていません。やめるときは「キャンセル」を押してください。');
      val = fd; d.close();
    });
    d.addEventListener('close', () => { d.remove(); res(val); });
    d.showModal();
    if (fld) { fld.focus(); if (fld.select) fld.select(); }
  });
}
// emptyOk: 空のまま決定したら '' を返す（既定では null＝取り消し扱い）
async function ask(title, value = '', placeholder = '', multiline = false, emptyOk = false) {
  const field = multiline
    ? `<textarea name="v" rows="4" aria-label="${esc(title)}" placeholder="${esc(placeholder)}">${esc(value)}</textarea>`
    : `<input name="v" aria-label="${esc(title)}" value="${esc(value)}" placeholder="${esc(placeholder)}" autocomplete="off">`;
  const r = await dlg(`<form ${emptyOk ? '' : 'data-req="1"'}><h2>${esc(title)}</h2>${field}<div class="acts"><button type="button" class="btn" data-val="">キャンセル</button><button class="btn primary">決定</button></div></form>`);
  if (!(r instanceof FormData)) return null;
  const v = String(r.get('v')).trim();
  return v || (emptyOk ? '' : null);
}
async function confirmDlg(message, okLabel = '削除する') {
  const r = await dlg(`<div class="stack"><h2>${esc(message)}</h2><div class="acts"><button class="btn" data-val="no">キャンセル</button><button class="btn danger" data-val="yes">${esc(okLabel)}</button></div></div>`);
  return r === 'yes';
}
// 行き先に進むために必要なフラグを選ぶ（押すたびに付け外し）。フラグがなければ何も聞かない。
async function pickFlags(w, cur) {
  const flags = () => w.foreshadows.filter((f) => f.kind === 'フラグ');
  if (!flags().length) return cur;
  const sel = new Set(cur.filter((id) => byId(w.foreshadows, id)));
  for (;;) {
    const r = await pick(`進むために必要なフラグ（${sel.size ? `${sel.size}個選んでいます` : 'なければそのまま「決定」'}）`,
      flags().map((f) => ({ id: f.id, label: `${sel.has(f.id) ? '✓ ' : ''}${f.title}`, sub: sel.has(f.id) ? 'もう一度押すと外します' : '' })), '', '決定');
    if (!r) break;
    if (sel.has(r)) sel.delete(r); else sel.add(r);
  }
  return [...sel].filter((id) => byId(w.foreshadows, id));
}
// 条件に使ったフラグは、そのシーンで「回収（＝使う）」したものとして伏線の一覧にも載せる
function useFlags(w, sid, needs) {
  for (const id of needs) { const f = byId(w.foreshadows, id); if (f && !f.payoffSceneIds.includes(sid)) { f.payoffSceneIds.push(sid); f.hold = false; } }
}
const needsText = (w, x) => (x.needs || []).map((id) => (byId(w.foreshadows, id) || {}).title).filter(Boolean).join('、');
async function pick(title, items, emptyText = '選べる項目がありません。', closeLabel = '閉じる') {
  const list = items.map((x) => `<button class="btn opt ${x.cls || ''}" data-val="${esc(x.id)}"><span>${esc(x.label)}</span>${x.sub ? `<span class="sub">${esc(x.sub)}</span>` : ''}</button>`).join('');
  const filter = items.length > 12 ? '<input class="pick-q" data-nodraft type="search" aria-label="一覧を絞り込む" placeholder="絞り込む（番号や題名の一部）" autocomplete="off">' : '';
  return dlg(`<div class="stack"><h2>${esc(title)}</h2>${filter}${list || `<p class="sub">${esc(emptyText)}</p>`}<div class="acts"><button class="btn" data-val="">${esc(closeLabel)}</button></div></div>`).then((r) => r || null);
}
// 「元に戻す」は、その操作の直後の状態のままのときだけ使える。
// あとから別の編集（別のタブや同期を含む）が入ったら、書いた内容を巻き戻さないよう通知ごと取り下げる。
// 続けて行った操作は、新しい順に1つずつ戻せる。
let undoStack = [];
const foreignRev = new Map(); // 別のタブや同期から取り込んだ内容の更新日時（作品ごと）
const undoValid = (e) => { const w = byId(S.works, e.id); return !!w && w.updatedAt === e.after; };
function checkUndo() {
  const top = undoStack[undoStack.length - 1];
  if (!top || !undoValid(top)) $$('.toast[data-undo]').forEach((t) => t.remove());
}
function toast(msg, undo) {
  $$('.toast').forEach((x) => x.remove());
  let entry = null;
  if (undo && undo.after !== undefined) entry = undo; // 積んである1つ前の操作
  else if (undo && undo.run) { entry = undo; undoStack = []; } // 独自の戻し方（複数の作品をまとめて戻す）
  else if (undo) {
    const w = byId(S.works, undo.id);
    // 操作の前の控えを取ったあとに外から変更が入っていたら、戻すとその変更が消えるので出さない
    if (w && foreignRev.get(undo.id) > undo.rev) msg += '（別の場所でも変更があったため、「元に戻す」は使えません）';
    else if (w) {
      const prev = undoStack[undoStack.length - 1];
      if (!(prev && prev.id === undo.id && prev.after === undo.rev)) undoStack = [];
      entry = { ...undo, after: w.updatedAt };
      undoStack.push(entry);
      if (undoStack.length > 20) undoStack.shift();
    }
  }
  const t = document.createElement('div');
  t.className = 'toast';
  t.setAttribute('role', 'status');
  const sp = document.createElement('span');
  sp.textContent = msg;
  t.append(sp);
  if (entry) {
    t.dataset.undo = '1';
    const b = document.createElement('button');
    b.textContent = '元に戻す';
    b.addEventListener('click', () => { t.remove(); if (entry.run) entry.run(); else runUndo(entry); });
    t.append(b);
  }
  document.body.append(t);
  setTimeout(() => t.remove(), entry ? 10000 : 2400);
}
// 操作の前に snap(w) を取り、終わったら toast(文, undoer(snap, 戻り先)) を呼ぶ。
const snap = (w) => JSON.stringify(w);
function undoer(before, hash) { const o = JSON.parse(before); return { id: o.id, rev: o.updatedAt, before, hash }; }
function runUndo(e) {
  if (undoStack[undoStack.length - 1] !== e || !undoValid(e)) { undoStack = []; return toast('そのあとに別の変更が入ったため、元に戻せませんでした'); }
  undoStack.pop();
  const w = normalize(JSON.parse(e.before));
  S.works[S.works.findIndex((x) => x.id === w.id)] = w;
  touch(w);
  const prev = undoStack[undoStack.length - 1];
  const more = !!prev && prev.id === w.id && prev.after === e.rev;
  if (more) prev.after = w.updatedAt; else undoStack = [];
  const hash = e.hash || (R.w && R.w.id === w.id ? null : `#/w/${w.id}/memo`);
  if (hash && getHash() !== hash) go(hash); else render();
  if (more) toast('元に戻しました。その前の操作も戻せます', prev); else toast('元に戻しました');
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
  const label = (id) => sceneLabel(w, byId(w.scenes, id), nums);
  const L = [`# ${w.title}`, ''];
  if (progUsed(w)) { const pa = progOf(w.scenes); L.push(`進み具合：書き終えた ${pa.done} / ${pa.n} シーン${progChars(pa) ? ` ・ ${progChars(pa)}` : ''}`, ''); }
  for (const c of w.chapters) {
    if (c.vol) L.push(`## 【${c.vol}】`, '');
    L.push(`## ${c.title}`, '');
    for (const s of w.scenes.filter((x) => x.chapterId === c.id)) {
      L.push(`### ${nums.get(s.id)}. ${sceneTitle(s)}`);
      const meta = [['視点', name(w.chars, s.povId)], ['場所', name(w.places, s.placeId)], ['日時', s.time], ['登場', s.charIds.map((id) => name(w.chars, id)).filter(Boolean).join('、')]].filter((x) => x[1]);
      if (meta.length) L.push(meta.map(([k, v]) => `${k}：${v}`).join(' / '));
      if (s.state || s.target || s.count) L.push(`進み具合：${STATES[s.state]}${s.target || s.count ? ` / ${fmtN(s.count)}${s.target ? ` / ${fmtN(s.target)}` : ''}字` : ''}`);
      if (s.summary) L.push('', s.summary);
      const pl = w.foreshadows.filter((f) => f.plantSceneIds.includes(s.id)).map((f) => f.title);
      const py = w.foreshadows.filter((f) => f.payoffSceneIds.includes(s.id)).map((f) => f.title);
      if (pl.length) L.push('', `伏線を張る：${pl.join('、')}`);
      if (py.length) L.push('', `伏線を回収：${py.join('、')}`);
      if (s.end) L.push('', '結末：ここで物語が終わる');
      else if (s.next.length) { L.push('', '行き先：'); for (const x of s.next) L.push(`- ${x.label ? `「${x.label}」` : ''}→ ${label(x.toSceneId)}${x.cond ? `（条件：${x.cond}）` : ''}${needsText(w, x) ? `（必要なフラグ：${needsText(w, x)}）` : ''}`); }
      if (s.note) L.push('', `メモ：${s.note}`);
      L.push('');
    }
  }
  if (w.foreshadows.length) {
    L.push('## 伏線一覧', '');
    const at = (ids) => ids.map((id) => nums.get(id)).sort((a, b) => a - b).map((x) => `${x}`).join('、') || '未設定';
    for (const f of fsTable(w, nums).list) {
      L.push(`- ${f.kind === KINDS[0] ? '' : `［${f.kind}］`}${f.title}（${STATUS[fsStatus(f)]}）：張る ${at(f.plantSceneIds)} → 回収 ${at(f.payoffSceneIds)}${f.note ? ` ／ ${f.note}` : ''}`);
    }
    L.push('', '（数字はシーンの番号です）', '');
  }
  for (const [k, v] of Object.entries(MAT)) {
    if (!w[k].length) continue;
    L.push(`## ${v.label}`, '');
    for (const m of w[k]) {
      L.push(`### ${m.name || '名前未設定'}`);
      for (const [fk, lab] of v.fields.slice(1)) if (m[fk]) L.push(`- ${lab}：${m[fk]}`);
      const sc = matScenes(w, k, m).map((x) => nums.get(x.id));
      if (sc.length) L.push(`- 登場するシーン：${sc.join('、')}`);
      L.push('');
    }
  }
  if (w.memos.length) { L.push('## 未整理のメモ', ''); for (const m of w.memos) L.push(`- ${m.text}`); L.push(''); }
  return L.join('\n');
}
const csvCell = (v) => `"${String(v).replace(/^([=+\-@])/, "'$1").replace(/"/g, '""')}"`;
function fsCsv(w) {
  const nums = numMap(w);
  const { list, cell } = fsTable(w, nums);
  const rows = [['内容', '種類', '張る（シーン番号）', '回収（シーン番号）', '状態', 'メモ'], ...list.map((f) => [f.title, f.kind, cell(f.plantSceneIds), cell(f.payoffSceneIds), STATUS[fsStatus(f)], f.note])];
  return '﻿' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
// テキストの書き出し方を選ぶ（コピー・共有・ファイル）。
function sceneCsv(w) {
  const nums = numMap(w);
  const nm = (arr, id) => (byId(arr, id) || {}).name || '';
  const fsOf = (key, id) => w.foreshadows.filter((f) => f[key].includes(id)).map((f) => f.title).join('、');
  const rows = [['番号', '章', 'タイトル', '要約', '視点', '場所', '作中の日時', '登場', '進み具合', '予定の文字数', '書いた文字数', '張る伏線', '回収する伏線', '行き先', 'メモ'],
    ...storyScenes(w).map((s) => [nums.get(s.id), (byId(w.chapters, s.chapterId) || {}).title || '', sceneTitle(s), s.summary, nm(w.chars, s.povId), nm(w.places, s.placeId), s.time,
      s.charIds.map((id) => nm(w.chars, id)).filter(Boolean).join('、'), STATES[s.state], s.target || '', s.count || '', fsOf('plantSceneIds', s.id), fsOf('payoffSceneIds', s.id),
      s.end ? '結末' : s.next.map((x) => `${nums.get(x.toSceneId)}${x.label ? `「${x.label}」` : ''}`).join('、'), s.note])];
  if (w.chapters.some((c) => c.vol)) { const order = storyScenes(w); rows.forEach((r, k) => r.splice(1, 0, k ? volOf(w, byId(w.chapters, order[k - 1].chapterId)) : '巻')); } // 巻を使っているときだけ列を足す
  return '﻿' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
async function exportText(w) {
  const text = workText(w);
  if (PREVIEW) return download(`${safeName(w.title)}.md`, text, 'text/markdown');
  const r = await pick('テキストで書き出す', [
    { id: 'copy', label: 'コピーする', sub: '執筆アプリやメモ帳にそのまま貼り付けられます' },
    ...(navigator.share ? [{ id: 'share', label: '共有する', sub: 'ほかのアプリへ送ります' }] : []),
    { id: 'file', label: 'ファイルに保存', sub: `${safeName(w.title)}.md` },
  ]);
  if (r === 'copy') {
    try { await navigator.clipboard.writeText(text); toast('コピーしました'); } catch (e) { download(`${safeName(w.title)}.md`, text, 'text/markdown'); toast('コピーできなかったので、ファイルに保存しました'); }
  }
  if (r === 'share') { try { await navigator.share({ title: w.title, text }); } catch (e) { /* 取り消し */ } }
  if (r === 'file') { download(`${safeName(w.title)}.md`, text, 'text/markdown'); toast('ファイルに保存しました'); }
}

// ファイルの中身を確かめて、作品の一覧にして返す。おかしければ理由つきで失敗させる。
function readWorks(data) {
  if (!isObj(data)) throw new Error('format');
  if ('app' in data && data.app !== APP) throw new Error('other');
  if (typeof data.format === 'number' && data.format > FORMAT) throw new Error('newer');
  const looks = (x) => isObj(x) && typeof x.title === 'string' && LISTS.some((k) => Array.isArray(x[k]));
  const raw = Array.isArray(data.works) ? data.works : looks(data) ? [data] : null;
  if (!raw) throw new Error('format');
  const byWork = new Map();
  for (const x of raw.filter(looks)) {
    const w = normalize(JSON.parse(JSON.stringify(x)));
    const dup = byWork.get(w.id);
    if (!dup || w.updatedAt > dup.updatedAt) byWork.set(w.id, w);
  }
  if (!byWork.size) throw new Error(raw.length ? 'format' : 'empty');
  return { list: [...byWork.values()], skipped: raw.length - byWork.size };
}
function importFile() {
  const inp = document.createElement('input');
  inp.type = 'file';
  inp.accept = '.json,application/json';
  inp.addEventListener('change', async () => {
    const file = inp.files[0];
    if (!file) return;
    let list, skipped;
    try {
      ({ list, skipped } = readWorks(JSON.parse(await file.text())));
    } catch (e) {
      const why = { other: 'プロット帳のファイルではありません', newer: '新しい版で作られたファイルです。アプリを更新してから読み込んでください', empty: 'このファイルには作品が入っていません' }[e.message];
      return toast(why || 'このファイルは読み込めませんでした（プロット帳で保存したファイルを選んでください）');
    }
    // ここまでで中身の確認は済み。以降は途中で止まって半端に取り込むことがない。
    const fresh = [], clash = [];
    let same = 0, fileNewer = 0;
    for (const w of list) {
      const cur = byId(S.works, w.id);
      if (!cur) fresh.push(w); else if (w.updatedAt === cur.updatedAt && JSON.stringify(w) === JSON.stringify(cur)) same++; else { clash.push(w); if (w.updatedAt > cur.updatedAt) fileNewer++; }
    }
    let mode = 'keep';
    if (clash.length) {
      const names = `「${clash[0].title}」${clash.length > 1 ? `ほか${clash.length - 1}件` : ''}`;
      const which = fileNewer === clash.length ? 'ファイルのほうが新しい内容です' : fileNewer === 0 ? 'この端末にある内容のほうが新しいです' : `この端末のほうが新しいものが${clash.length - fileNewer}件、ファイルのほうが新しいものが${fileNewer}件あります`;
      mode = await pick(`${names}は、この端末にもあります。${which}。どうしますか？`, [
        { id: 'replace', label: 'ファイルの内容にする', sub: '端末の今の内容は、ファイルの内容で置き換わります' },
        { id: 'copy', label: '別の作品として追加する', sub: '今の作品は残し、ファイルの内容を「（復元）」として並べます' },
        { id: 'keep', label: 'そのままにする', sub: 'この作品は読み込みません' },
      ], '', 'やめる') || 'keep';
    }
    const put = [], olds = [];
    let undo = null;
    for (const w of fresh) { S.works.push(w); put.push(w); }
    if (mode === 'replace') {
      for (const w of clash) {
        const cur = byId(S.works, w.id);
        if (!cur) { S.works.push(w); put.push(w); continue; }
        olds.push(snap(cur));
        w.updatedAt = Math.max(Date.now(), cur.updatedAt + 1);
        S.works[S.works.indexOf(cur)] = w; put.push(w);
      }
    }
    if (mode === 'copy') for (const w of clash) { w.id = uid(); w.title += '（復元）'; w.updatedAt = Date.now(); S.works.push(w); put.push(w); }
    try {
      for (const w of put) await DB.putWork(w);
    } catch (e) {
      toast('保存に失敗しました。空き容量を確認してください');
    }
    if (put.length && SYNC) SYNC.changed();
    const parts = [];
    if (fresh.length) parts.push(`追加 ${fresh.length}`);
    if (clash.length) parts.push(`${{ replace: 'ファイルの内容にした', copy: '別の作品として追加', keep: '読み込まなかった' }[mode]} ${clash.length}`);
    if (same) parts.push(`同じ内容 ${same}`);
    if (skipped) parts.push(`読めなかった ${skipped}`);
    render();
    if (olds.length) {
      const after = new Map(olds.map((b) => { const o = JSON.parse(b); return [o.id, byId(S.works, o.id).updatedAt]; }));
      undo = { run() {
        if (![...after].every(([id, t]) => (byId(S.works, id) || {}).updatedAt === t)) return toast('そのあとに別の変更が入ったため、元に戻せませんでした');
        for (const b of olds) { const o = normalize(JSON.parse(b)); S.works[S.works.findIndex((x) => x.id === o.id)] = o; touch(o); }
        render(); toast(`元に戻しました（${olds.length}作品）`);
      } };
    }
    toast(put.length ? `読み込みました（${parts.join('・')}）` : `変更はありません（${parts.join('・')}）`, undo);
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
    { id: id(), title: '届かなかった手紙', plantSceneIds: [s[0].id], payoffSceneIds: [], hold: false },
    { id: id(), title: '左利きの筆跡', plantSceneIds: [s[1].id], payoffSceneIds: [s[3].id], hold: false },
    { id: id(), title: '止まった時計', plantSceneIds: [s[1].id], payoffSceneIds: [], hold: false },
    { id: id(), title: '配達簿の空白', plantSceneIds: [s[2].id], payoffSceneIds: [], hold: false },
  ];
  const t = Date.now();
  w.memos = [
    { id: id(), text: '灯台の光が消えた夜、手紙は一通だけ届いていない。', createdAt: t - 3000 },
    { id: id(), text: '郵便局員の上司の名前、まだ決めていない。', createdAt: t - 2000 },
  ];
  return w;
}

// ---------- 操作 ----------
// 伏線の状態が変わっても、その伏線が見えるタブに合わせて表示し続ける。
function showFs(w, f) {
  if (S.ui.fsTab === 'all') { S.ui.keepTab = true; return go(wh(w, 'foreshadow')); }
  S.ui.fsTab = fsStatus(f);
  go(wh(w, 'foreshadow/' + f.id));
}
const curScene = () => byId(R.w.scenes, R.a);
const curMat = () => (R.w && Object.hasOwn(MAT, R.a) ? byId(R.w[R.a], R.b) : null);
const actions = {
  async newWork() {
    const t = await ask('新しい作品のタイトル', '', '無題の作品', false, true);
    if (t === null) return;
    const w = newWork(t || '無題の作品');
    S.works.push(w);
    await DB.putWork(w);
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    go(wh(w, 'memo'));
  },
  async sample() { const w = normalize(sampleWork()); S.works.push(w); await DB.putWork(w); render(); },
  importFile,
  async workMenu(el) {
    const w = byId(S.works, el.dataset.id);
    if (!w) return render();
    const r = await pick(w.title, [
      { id: 'rename', label: '名前を変える' },
      { id: 'text', label: 'テキストで書き出す', sub: '執筆ツールに貼れる形式' },
      { id: 'json', label: 'ファイルに保存', sub: 'この作品だけをバックアップ' },
      { id: 'del', label: '削除する', cls: 'danger' },
    ]);
    if (!r) return;
    if (!liveW(w)) return gone();
    if (r === 'rename') { const t = await ask('作品のタイトル', w.title); if (t) { if (!liveW(w)) return gone(); w.title = t; touch(w); render(); } }
    if (r === 'text') await exportText(w);
    if (r === 'json') download(`${safeName(w.title)}_${stamp()}.json`, pack([w]), 'application/json');
    if (r === 'del' && await confirmDlg(`「${w.title}」を削除しますか？元に戻せません。`)) {
      if (!liveW(w)) return render();
      S.works = S.works.filter((x) => x.id !== w.id);
      await DB.delWork(w.id);
      if (SYNC) SYNC.deleted(w.id);
      checkUndo();
      render();
    }
  },
  exportText() { return exportText(R.w); },
  async workMore() {
    const w = R.w;
    const r = await pick(w.title, [
      { id: 'text', label: 'テキストで書き出す', sub: 'コピー・共有・ファイル保存' },
      { id: 'csv', label: 'シーン一覧を書き出す（CSV）', sub: '表計算ソフトで開けます。進み具合・文字数も入ります' },
      { id: 'settings', label: '設定を開く', sub: '文字の大きさ・バックアップ・同期' },
      { id: 'works', label: '作品一覧へ' },
    ]);
    if (!r) return;
    if (r === 'settings') { S.ui.backTo = getHash(); return go('#/settings'); }
    if (r === 'works') return go('#/works');
    if (!liveW(w)) return gone();
    if (r === 'text') await exportText(w);
    if (r === 'csv') { download(`${safeName(w.title)}_シーン一覧.csv`, sceneCsv(w), 'text/csv'); toast('シーン一覧を書き出しました'); }
  },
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
    const w = R.w;
    const t = await ask('メモを追加', '', '思いついたことを書く', true);
    if (!t) return;
    if (!liveW(w)) return gone();
    w.memos.push({ id: uid(), text: t, createdAt: Date.now() });
    touch(w); render(); toast('メモを追加しました');
  },

  // メモ
  memoSel(el) { S.ui.memoSel = S.ui.memoSel === el.dataset.id ? null : el.dataset.id; render(); },
  async memoEdit(el) {
    const w = R.w, m = byId(w.memos, el.dataset.id);
    if (!m) return render();
    const t = await ask('メモを書き直す', m.text, '', true);
    if (!t) return;
    if (!live(w, 'memos', m)) return gone();
    m.text = t; touch(w); render();
  },
  memoDel(el) {
    const w = R.w, before = snap(w);
    w.memos = w.memos.filter((m) => m.id !== el.dataset.id);
    S.ui.memoSel = null;
    touch(w); render(); toast('メモを削除しました', undoer(before));
  },
  async memoTo(el) {
    const w = R.w, m = byId(w.memos, el.dataset.id);
    if (!m) return render();
    // 控えは、待ったあと（書き込む直前）に取る。待っている間に入った別の変更を、元に戻すで消さないため
    const begin = () => { const u = undoer(snap(w), wh(w, 'memo')); w.memos = w.memos.filter((x) => x.id !== m.id); S.ui.memoSel = null; return u; };
    if (el.dataset.to === 'scene') {
      let ch = w.chapters[w.chapters.length - 1].id;
      if (w.chapters.length > 1) {
        ch = await pick('どの章に入れますか？', w.chapters.map((c) => ({ id: c.id, label: c.title, sub: `${w.scenes.filter((x) => x.chapterId === c.id).length}シーン` })));
        if (!ch) return;
      }
      if (!live(w, 'memos', m) || !byId(w.chapters, ch)) return gone();
      // 題は最初の一文が短いときだけ使う（途中で切れた題にしない）
      const first = m.text.split(/[。\n]/)[0].trim();
      const undo = begin();
      const s = addScene(w, ch, { title: [...first].length <= 24 ? first : '', summary: m.text });
      touch(w); go(wh(w, 'scene/' + s.id)); toast('シーンにしました', undo);
    } else if (el.dataset.to === 'char') {
      const name = await ask('キャラの名前', '', 'メモの内容は「メモ」欄に入ります');
      if (!name) return;
      if (!live(w, 'memos', m)) return gone();
      const undo = begin();
      const c = { id: uid(), name, role: '', look: '', personality: '', goal: '', secret: '', note: m.text };
      w.chars.push(c);
      touch(w); go(wh(w, 'material/chars/' + c.id)); toast('キャラにしました', undo);
    } else {
      const undo = begin();
      const f = newFs(m.text);
      w.foreshadows.push(f);
      touch(w); go(wh(w, 'foreshadow/' + f.id)); toast('伏線にしました', undo);
    }
  },

  // 構成
  view(el) { S.ui.view = el.dataset.v; saveUi(); render(); },
  playStart() { S.ui.play = { w: R.w.id, path: [] }; render(); const m = $('main'); if (m) m.scrollTop = 0; },
  playGo(el) { const pl = S.ui.play; if (!pl) return render(); if (byId(R.w.scenes, el.dataset.to) && pl.path.length < 500) pl.path.push(el.dataset.to); render(); const m = $('main'); if (m) m.scrollTop = 0; },
  playBack() { const pl = S.ui.play; if (pl && pl.path.length > 1) pl.path.pop(); render(); },
  playReset() { if (S.ui.play) S.ui.play.path = []; render(); },
  playEnd() { S.ui.play = null; render(); },
  brFold(el) { const f = S.ui.brFold || (S.ui.brFold = new Set()), id = el.dataset.id; if (f.has(id)) f.delete(id); else f.add(id); render(); },
  brFoldAll() { const f = S.ui.brFold || (S.ui.brFold = new Set()), ids = [...new Set(storyScenes(R.w).map((x) => x.chapterId))]; if (ids.every((id) => f.has(id))) f.clear(); else ids.forEach((id) => f.add(id)); render(); },
  toBranch() { S.ui.view = 'branch'; saveUi(); go(wh(R.w, 'structure')); },
  ctl() { S.ui.ctlOpen = !ctlIsOpen(); render(); },
  progEdit() { S.ui.progEdit = !S.ui.progEdit; render(); },
  cardState(el) {
    const w = R.w, s = byId(w.scenes, el.dataset.id), v = el.dataset.v, before = snap(w);
    if (!s) return;
    s.state = v; touch(w); render();
    if (S.ui.filter.includes('todo') && v === 'done') toast('「書き終えた」にしました（絞り込み中なので、一覧から外れます）', undoer(before));
    const b = $(`[data-act="cardState"][data-id="${s.id}"][data-v="${v}"]`); // キーボードで続けて付けられるように
    if (b) b.focus();
  },
  sceneState(el) { const s = curScene(); if (!s) return; s.state = el.dataset.v; touch(R.w); render(); },
  endToggle() { const s = curScene(); if (!s) return; s.end = !s.end; touch(R.w); render(); },
  fsSort(el) { const v = el.dataset.v; if (S.ui.fsSort === v) S.ui.fsDesc = !S.ui.fsDesc; else { S.ui.fsSort = v; S.ui.fsDesc = false; } render(); },
  fsFilt(el) { S.ui[el.dataset.k] = el.dataset.v; render(); },
  order(el) { S.ui.order = el.dataset.v; saveUi(); render(); },
  zoom() { S.ui.zoom = !S.ui.zoom; saveUi(); render(); },
  async day1() {
    const w = R.w;
    const r = await ask('「1日目」は何年何月何日ですか（空にすると取り消します）', w.day1, '例：1998-04-01 または 1998年4月1日', false, true);
    if (r === null) return;
    if (!liveW(w)) return gone();
    let v = '';
    if (r.trim()) {
      const m = numText(r.trim()).match(/^(\d{1,4})\s*[年/.-]\s*(\d{1,2})\s*[月/.-]\s*(\d{1,2})\s*日?$/);
      if (!m) return toast('日付として読めませんでした。例：1998-04-01');
      if (!realDate(+m[1], +m[2], +m[3])) return toast(`${+m[1]}年${+m[2]}月${+m[3]}日は、暦にない日付です`);
      v = `${String(m[1]).padStart(4, '0')}-${pad(+m[2])}-${pad(+m[3])}`;
    }
    const before = snap(w);
    w.day1 = v;
    touch(w); render();
    toast(v ? '1日目の日付を決めました。「日時の順に並べ直す」で反映できます' : '1日目の日付を取り消しました', undoer(before));
  },
  volFold(el) {
    const w = R.w, i = w.chapters.findIndex((c) => c.id === el.dataset.id);
    if (i < 0) return render();
    const grp = volChapters(w, i), all = grp.every((c) => c.collapsed);
    grp.forEach((c) => { c.collapsed = !all; });
    touch(w); render();
  },
  chFold() { const w = R.w, all = w.chapters.every((c) => c.collapsed); w.chapters.forEach((c) => { c.collapsed = !all; }); touch(w); render(); },
  timeSort() {
    const w = R.w, before = snap(w);
    const unknown = sortByTime(w);
    touch(w); render();
    if (timeMixed(w) && !w.day1) return toast('並べ直しました。年の入った日付は後ろに置いています（1日目の日付を決めると、正しい位置に入ります）', undoer(before));
    toast(unknown.length ? `並べ直しました。読み取れなかった日時（${unknown.slice(0, 3).join('、')}${unknown.length > 3 ? ' など' : ''}）は後ろに置いています` : '日時の順に並べ直しました', undoer(before));
  },
  filter(el) {
    const v = el.dataset.v, f = S.ui.filter;
    S.ui.filter = v === 'all' ? [] : f.includes(v) ? f.filter((x) => x !== v) : [...f, v];
    render();
  },
  dense() { S.ui.dense = !S.ui.dense; saveUi(); render(); },
  chToggle(el) { const c = byId(R.w.chapters, el.dataset.id); if (!c) return render(); c.collapsed = !c.collapsed; touch(R.w); render(); },
  async chAdd() {
    const w = R.w;
    const t = await ask('章のタイトル', `第${w.chapters.length + 1}章`);
    if (!t) return;
    if (!liveW(w)) return gone();
    w.chapters.push({ id: uid(), title: t, collapsed: false });
    touch(w); render();
  },
  async chMenu(el) {
    const w = R.w, c = byId(w.chapters, el.dataset.id);
    if (!c) return render();
    const i0 = w.chapters.indexOf(c), last = w.chapters.length - 1;
    const r = await pick(c.title, [
      { id: 'rename', label: '名前を変える' },
      ...(i0 > 0 ? [{ id: 'up', label: '前へ移動' }] : []),
      ...(i0 < last ? [{ id: 'down', label: '後ろへ移動' }] : []),
      ...(i0 > 1 ? [{ id: 'top', label: '先頭へ移動' }] : []),
      ...(i0 < last - 1 ? [{ id: 'end', label: '末尾へ移動' }] : []),
      ...(c.vol ? [{ id: 'vol', label: '巻の名前を変える', sub: `いま：${c.vol}` }, { id: 'volOff', label: '巻の区切りを外す', sub: '章やシーンは消えません' }]
        : [{ id: 'vol', label: 'ここから新しい巻を始める', sub: '長編を「第1巻」「第2巻」のようにまとめます' }]),
      ...(last > 0 ? [{ id: 'del', label: '章を削除する', sub: '中のシーンは隣の章へ移ります', cls: 'danger' }] : []),
    ]);
    if (!r) return;
    let title = null;
    if (r === 'rename') { title = await ask('章のタイトル', c.title); if (!title) return; }
    let vol = null;
    if (r === 'vol') { vol = await ask('巻の名前', c.vol || `第${w.chapters.filter((x) => x.vol).length + 1}巻`); if (!vol) return; }
    const count = () => w.scenes.filter((x) => x.chapterId === c.id).length;
    if (r === 'del' && count() && !await confirmDlg(`「${c.title}」を削除しますか？中の${count()}シーンは消えずに、隣の章へ移ります。`)) return;
    // 選んでいる間に別の場所で章が動いたり消えたりすることがあるので、位置はここで取り直す
    if (!liveW(w)) return gone();
    const i = w.chapters.indexOf(c), n = w.chapters.length;
    if (i < 0) return toast('この章は別の場所で削除されました');
    const before = snap(w), inside = count();
    if (title) c.title = title;
    if (vol) c.vol = vol;
    if (r === 'volOff') c.vol = '';
    if (r === 'up' && i > 0) w.chapters.splice(i - 1, 0, w.chapters.splice(i, 1)[0]);
    if (r === 'down' && i < n - 1) w.chapters.splice(i + 1, 0, w.chapters.splice(i, 1)[0]);
    if (r === 'top') w.chapters.unshift(w.chapters.splice(i, 1)[0]);
    if (r === 'end') w.chapters.push(w.chapters.splice(i, 1)[0]);
    let toTitle = '';
    if (r === 'del') {
      if (n < 2) return toast('最後の1章は削除できません');
      const to = w.chapters[i > 0 ? i - 1 : 1];
      toTitle = to.title;
      w.scenes.forEach((x) => { if (x.chapterId === c.id) x.chapterId = to.id; });
      if (c.vol && w.chapters[i + 1] && !w.chapters[i + 1].vol) w.chapters[i + 1].vol = c.vol; // 巻の区切りは次の章へ引き継ぐ
      w.chapters.splice(i, 1);
    }
    touch(w); render();
    if (r === 'del') toast(`「${c.title}」を削除しました${inside ? `（シーンは「${toTitle}」へ移しました）` : ''}`, undoer(before));
    if (['up', 'down', 'top', 'end'].includes(r)) toast('章を移動しました', undoer(before));
    if (r === 'vol') toast(`ここから「${vol}」にしました`, undoer(before));
    if (r === 'volOff') toast('巻の区切りを外しました', undoer(before));
  },
  sceneAdd(el) {
    const fr = S.ui.fresh; // 連打しても、作りかけの空のシーンを増やさない
    if (fr && fr.w === R.w.id && byId(R.w.scenes, fr.s)) return go(wh(R.w, 'scene/' + fr.s));
    const s = addScene(R.w, el.dataset.id);
    S.ui.fresh = { w: R.w.id, s: s.id }; // 何も書かずに戻ったら残さない
    touch(R.w); go(wh(R.w, 'scene/' + s.id));
  },
  async sceneMove() {
    const w = R.w, s = curScene();
    if (!s) return render();
    const order = storyScenes(w), i = order.indexOf(s);
    const inCh = w.scenes.filter((x) => x.chapterId === s.chapterId);
    const r = await pick(`「${sceneTitle(s)}」を移動・複製`, [
      ...(i > 0 ? [{ id: 'up', label: '1つ前へ' }] : []),
      ...(i < order.length - 1 ? [{ id: 'down', label: '1つ後ろへ' }] : []),
      ...(inCh[0] !== s ? [{ id: 'top', label: 'この章の先頭へ' }] : []),
      ...(inCh[inCh.length - 1] !== s ? [{ id: 'end', label: 'この章の末尾へ' }] : []),
      ...w.chapters.filter((c) => c.id !== s.chapterId).map((c) => ({ id: 'ch:' + c.id, label: `「${c.title}」の末尾へ移す` })),
      { id: 'copy', label: '複製する', sub: '同じ内容のシーンをすぐ後ろに作ります（伏線の結び付きは写しません）' },
    ]);
    if (!r) return;
    // 選んでいる間に、別の場所でこのシーンや移す先の章が消えていることがある
    if (!live(w, 'scenes', s) || (r.startsWith('ch:') && !byId(w.chapters, r.slice(3)))) return gone();
    const before = snap(w);
    if (r === 'up') moveStory(w, s, -1);
    if (r === 'down') moveStory(w, s, 1);
    if (r === 'top') placeInChapter(w, s, s.chapterId, true);
    if (r === 'end') placeInChapter(w, s, s.chapterId, false);
    if (r.startsWith('ch:')) placeInChapter(w, s, r.slice(3), false);
    if (r === 'copy') {
      const c = { ...JSON.parse(JSON.stringify(s)), id: uid(), title: `${sceneTitle(s)}（複製）`, timeIndex: s.timeIndex + 0.5 };
      c.next.forEach((x) => { x.id = uid(); });
      w.scenes.splice(w.scenes.indexOf(s) + 1, 0, c);
      setTimeOrder([...w.scenes].sort((a, b) => a.timeIndex - b.timeIndex));
      touch(w); go(wh(w, 'scene/' + c.id));
      return toast('複製しました。いま開いているのは複製したほうです', undoer(before, wh(w, 'scene/' + s.id)));
    }
    touch(w); render();
    toast(`移動しました（語る順 ${numMap(w).get(s.id)}）`, undoer(before));
  },
  async nextAdd() {
    const w = R.w, s = curScene(), nums = numMap(w);
    if (!s) return render();
    const to = await pick('次に進むシーン', storyScenes(w).filter((x) => x.id !== s.id).map((x) => ({ id: x.id, label: sceneLabel(w, x, nums), sub: (byId(w.chapters, x.chapterId) || {}).title })), 'ほかのシーンがまだありません。');
    if (!to) return;
    const label = await ask('選択肢の文（空でもかまいません）', '', '例：リゼを信じる', false, true);
    if (label === null) return;
    const cond = await ask('進むための条件（空でもかまいません）', '', '例：鍵を持っている', false, true);
    if (cond === null) return;
    const needs = await pickFlags(w, []);
    const now = byId(w.scenes, s.id);
    if (!liveW(w) || !now || !byId(w.scenes, to)) return toast('別の場所でシーンが変わったため、追加できませんでした');
    now.next.push({ id: uid(), label, cond, toSceneId: to, needs });
    useFlags(w, now.id, needs);
    touch(w); render();
  },
  async nextEdit(el) {
    const w = R.w, sid = R.a, id = el.dataset.id, nums = numMap(w);
    const cur = () => { const s = byId(w.scenes, sid); return s && byId(s.next, id); }; // 待っている間に入れ替わることがあるので、そのつど取り直す
    let x = cur();
    if (!x) return;
    const to = await pick('進む先のシーン', [{ id: x.toSceneId, label: `いまのまま：${sceneLabel(w, byId(w.scenes, x.toSceneId), nums)}` },
      ...storyScenes(w).filter((y) => y.id !== sid && y.id !== x.toSceneId).map((y) => ({ id: y.id, label: sceneLabel(w, y, nums), sub: (byId(w.chapters, y.chapterId) || {}).title }))]);
    if (!to) return;
    const label = await ask('選択肢の文（空でもかまいません）', x.label, '', false, true);
    if (label === null) return;
    const cond = await ask('進むための条件（空でもかまいません）', x.cond, '', false, true);
    if (cond === null) return;
    const needs = await pickFlags(w, x.needs || []);
    x = cur();
    if (!liveW(w) || !x || !byId(w.scenes, to)) return toast('別の場所でこの行き先が変わったため、直せませんでした');
    x.toSceneId = to; x.label = label; x.cond = cond; x.needs = needs;
    useFlags(w, sid, needs);
    touch(w); render();
  },
  nextDel(el) {
    const w = R.w, s = curScene();
    if (!s) return render();
    const before = snap(w);
    s.next = s.next.filter((x) => x.id !== el.dataset.id);
    touch(w); render(); toast('行き先を外しました', undoer(before));
  },

  // シーン詳細
  toggleChar(el) {
    const s = curScene(), id = el.dataset.id;
    if (!s) return render();
    s.charIds = s.charIds.includes(id) ? s.charIds.filter((x) => x !== id) : [...s.charIds, id];
    touch(R.w); render();
  },
  async charQuick() {
    const w = R.w, s = curScene();
    if (!s) return render();
    const n = await ask('キャラの名前');
    if (!n) return;
    if (!live(w, 'scenes', s)) return gone();
    const c = { id: uid(), name: n, role: '', look: '', personality: '', goal: '', secret: '', note: '' };
    w.chars.push(c);
    s.charIds.push(c.id);
    touch(w); render();
  },
  async fsPlantHere() {
    const w = R.w, sid = R.a;
    const here = () => liveW(w) && !!byId(w.scenes, sid);
    if (!here()) return render();
    // すでにある伏線（フラグ）を、このシーンでも張れる。同じ名前の重複を作らないため
    const cands = w.foreshadows.filter((f) => !f.plantSceneIds.includes(sid));
    const game = w.foreshadows.some((f) => f.kind === 'フラグ') || w.scenes.some((x) => x.next.length);
    let r = '__new';
    if (cands.length || game) {
      r = await pick('ここで張る伏線', [{ id: '__new', label: '新しい伏線を作る' }, { id: '__flag', label: '新しいフラグを作る', sub: 'ゲームの条件分岐に使う印（ここで立てる）' },
        ...cands.map((f) => ({ id: f.id, label: f.title, sub: `すでにある${f.kind === 'フラグ' ? 'フラグ' : '伏線'}を、このシーンでも${f.kind === 'フラグ' ? '立てる' : '張る'}（${STATUS[fsStatus(f)]}）` }))]);
      if (!r) return;
    }
    if (r === '__new' || r === '__flag') {
      const t = await ask(r === '__flag' ? 'ここで立てるフラグ' : 'ここで張る伏線', '', r === '__flag' ? '例：古い鍵を持っている' : '例：止まった時計');
      if (!t) return;
      if (!here()) return gone();
      const f = newFs(t, sid);
      if (r === '__flag') f.kind = 'フラグ';
      w.foreshadows.push(f);
      touch(w); return render();
    }
    const f = byId(w.foreshadows, r);
    if (!here() || !f) return gone();
    const before = snap(w);
    if (!f.plantSceneIds.includes(sid)) f.plantSceneIds.push(sid);
    touch(w); render(); toast('このシーンでも張るようにしました', undoer(before));
  },
  async fsPayHere() {
    const w = R.w, sid = R.a, nums = numMap(w);
    if (!byId(w.scenes, sid)) return render();
    const items = w.foreshadows.filter((f) => !f.payoffSceneIds.includes(R.a) && (f.kind === 'フラグ' || !f.plantSceneIds.includes(R.a))).map((f) => ({
      id: f.id, label: f.title,
      sub: `${f.plantSceneIds.length ? `張った場面：${f.plantSceneIds.map((id) => nums.get(id)).join('、')}` : '張った場面が未設定'}${f.payoffSceneIds.length ? ' ・ ほかでも回収済み' : ''}`,
    }));
    const r = await pick('ここで回収する伏線', items, '回収できる伏線がありません。先に別のシーンで伏線を張ってください。');
    if (!r) return;
    const f = byId(w.foreshadows, r);
    if (!liveW(w) || !byId(w.scenes, sid) || !f) return gone();
    const before = snap(w);
    if (!f.payoffSceneIds.includes(sid)) f.payoffSceneIds.push(sid);
    f.hold = false;
    touch(w); render();
    toast(fsLate(f, numMap(w)) ? '注意：回収が「張る」より前のシーンになっています' : 'このシーンで回収するようにしました', undoer(before));
  },
  fsUnlink(el) {
    const w = R.w, before = snap(w);
    const f = byId(w.foreshadows, el.dataset.id);
    if (!f) return render();
    const k = el.dataset.role === 'plant' ? 'plantSceneIds' : 'payoffSceneIds';
    f[k] = f[k].filter((id) => id !== R.a);
    touch(w); render(); toast('このシーンから外しました', undoer(before));
  },
  async sceneDel() {
    const w = R.w, s = curScene(), back = getHash();
    if (!s) return render();
    const linked = w.foreshadows.filter((f) => f.plantSceneIds.includes(s.id) || f.payoffSceneIds.includes(s.id)).length;
    const routes = w.scenes.reduce((sum, x) => sum + x.next.filter((y) => y.toSceneId === s.id).length, 0);
    if (!await confirmDlg(`「${sceneTitle(s)}」を削除しますか？${linked ? `このシーンに結び付けた伏線${linked}件は、結び付きが外れます。` : ''}${routes ? `ほかのシーンからここへ来る行き先${routes}件も外れます。` : ''}`)) return;
    if (!live(w, 'scenes', s)) return gone();
    const before = snap(w);
    removeScene(w, s.id);
    touch(w); go(wh(w, 'structure')); toast('シーンを削除しました', undoer(before, back));
  },

  // 伏線
  fsTab(el) { S.ui.fsTab = el.dataset.v; if (R.a) go(wh(R.w, 'foreshadow')); else render(); },
  async fsAdd() {
    const w = R.w;
    const t = await ask('伏線の内容', '', '例：届かなかった手紙');
    if (!t) return;
    if (!liveW(w)) return gone();
    const f = newFs(t);
    w.foreshadows.push(f);
    touch(w); go(wh(w, 'foreshadow/' + f.id));
  },
  async fsPick(el) {
    const w = R.w, f = byId(w.foreshadows, el.dataset.id);
    if (!f) return render();
    const plant = el.dataset.role === 'plant';
    const key = plant ? 'plantSceneIds' : 'payoffSceneIds';
    const before = snap(w), was = fsStatus(f);
    let added = 0;
    for (;;) { // 続けて何件でも選べる
      const nums = numMap(w);
      const items = storyScenes(w).filter((s) => !f[key].includes(s.id)).map((s) => ({ id: s.id, label: sceneLabel(w, s, nums), sub: (byId(w.chapters, s.chapterId) || {}).title }));
      if (added && !items.length) break;
      const title = `${plant ? '伏線を張るシーン' : '伏線を回収するシーン'}${added ? `（${added}件選びました。続けて選べます）` : '（続けて選べます）'}`;
      const r = await pick(title, items, w.scenes.length ? 'すべてのシーンを選択済みです。' : 'シーンがまだありません。構成でシーンを追加してください。', added ? '終わる' : '閉じる');
      if (!r) break;
      if (!live(w, 'foreshadows', f)) return gone();
      if (!byId(w.scenes, r) || f[key].includes(r)) continue;
      f[key].push(r);
      if (!plant) f.hold = false;
      added++;
      touch(w);
      if (S.ui.fsTab !== 'all') S.ui.fsTab = fsStatus(f);
      render();
    }
    if (!added) return;
    if (!live(w, 'foreshadows', f)) return gone();
    showFs(w, f); // 状態が変わっても同じ伏線を見せ続ける
    if (fsLate(f, numMap(w))) toast('注意：回収が「張る」より前のシーンになっています', undoer(before));
    else toast(was !== 'done' && !plant ? '回収済みに移しました' : `${added}件のシーンを選びました`, undoer(before));
  },
  fsDrop(el) {
    const w = R.w, f = byId(w.foreshadows, el.dataset.id);
    if (!f) return render();
    const before = snap(w), was = fsStatus(f);
    const key = el.dataset.role === 'plant' ? 'plantSceneIds' : 'payoffSceneIds';
    f[key] = f[key].filter((id) => id !== el.dataset.sid);
    touch(w);
    showFs(w, f);
    toast('シーンを外しました', undoer(before));
  },
  async fsMenu(el) {
    const w = R.w, f = byId(w.foreshadows, el.dataset.id);
    if (!f) return render();
    const st = fsStatus(f);
    const r = await pick(f.title, [
      { id: 'rename', label: '内容を書き直す' },
      { id: 'plant', label: '張るシーンを選ぶ' },
      { id: 'payoff', label: '回収するシーンを選ぶ' },
      { id: 'kind', label: '種類を変える', sub: `いま：${f.kind}` },
      { id: 'note', label: f.note ? 'メモを書き直す' : 'メモを書く', sub: '誰が知っているか、重要度など' },
      ...(st === 'open' ? [{ id: 'hold', label: '保留にする', sub: '回収するか決めていない伏線' }] : []),
      ...(st === 'hold' ? [{ id: 'unhold', label: '未回収に戻す' }] : []),
      { id: 'del', label: '削除する', cls: 'danger' },
    ]);
    if (!r) return;
    if (!live(w, 'foreshadows', f)) return gone();
    if (r === 'plant' || r === 'payoff') return actions.fsPick({ dataset: { id: f.id, role: r } });
    let v = null;
    if (r === 'rename') { v = await ask('伏線の内容', f.title); if (!v) return; }
    if (r === 'kind') { v = await pick('種類', KINDS.map((x) => ({ id: x, label: x, sub: x === f.kind ? '選択中' : '' }))); if (!v || v === f.kind) return; }
    if (r === 'note') { v = await ask('メモ', f.note, '誰が知っているか、重要度など', true, true); if (v === null) return; }
    // 条件に使っているフラグを消したり、フラグでなくしたりすると、その条件が外れる。黙って緩めない。
    const usedIn = () => w.scenes.filter((s) => s.next.some((x) => (x.needs || []).includes(f.id)));
    const loosen = (r === 'del' || (r === 'kind' && f.kind === 'フラグ')) && live(w, 'foreshadows', f) && usedIn().length > 0;
    if (loosen) {
      const u = usedIn(), nums = numMap(w), what = r === 'del' ? '削除する' : '種類を変える';
      if (!await confirmDlg(`「${f.title}」は、${u.length}件のシーン（${u.slice(0, 3).map((s) => sceneLabel(w, s, nums)).join('、')}${u.length > 3 ? ' など' : ''}）で「進むために必要なフラグ」に使っています。${what}と、その条件から外れます。`, what)) return;
    }
    if (!live(w, 'foreshadows', f)) return gone();
    const before = snap(w);
    if (r === 'rename') f.title = v;
    if (r === 'kind') f.kind = v;
    if (r === 'note') f.note = v;
    if (r === 'hold') f.hold = true;
    if (r === 'unhold') f.hold = false;
    if (r === 'del') w.foreshadows = w.foreshadows.filter((x) => x.id !== f.id);
    if (r === 'del' || (r === 'kind' && v !== 'フラグ')) w.scenes.forEach((s) => s.next.forEach((x) => { x.needs = (x.needs || []).filter((id) => id !== f.id); }));
    touch(w);
    if (r === 'del') render(); else showFs(w, f);
    if (r === 'del') toast('伏線を削除しました', undoer(before));
    else if (loosen) toast('種類を変えました（進むための条件からも外しました）', undoer(before));
  },
  fsCsv() { download(`${safeName(R.w.title)}_伏線.csv`, fsCsv(R.w), 'text/csv'); toast('表を書き出しました'); },

  // 資料
  matTab(el) { S.ui.matTab = el.dataset.v; render(); },
  async matAdd() {
    const w = R.w, type = S.ui.matTab;
    const n = await ask(`${MAT[type].label}の名前`);
    if (!n) return;
    if (!liveW(w)) return gone();
    const m = { id: uid(), name: n };
    MAT[type].fields.slice(1).forEach(([k]) => { m[k] = ''; });
    w[type].push(m);
    touch(w); go(wh(w, `material/${type}/${m.id}`));
  },
  async matDel() {
    const w = R.w, type = R.a, m = curMat(), back = getHash();
    if (!m) return;
    const used = type === 'terms' ? 0 : matScenes(w, type, m).length;
    if (!await confirmDlg(`「${m.name || '名前未設定'}」を削除しますか？${used ? `${used}件のシーンの${type === 'chars' ? '視点・登場キャラ' : '場所'}からも外れます。` : ''}`)) return;
    if (!live(w, type, m)) return gone();
    const before = snap(w);
    w[type] = w[type].filter((x) => x.id !== m.id);
    normalize(w);
    touch(w); go(wh(w, 'materials')); toast(`${MAT[type].label}を削除しました`, undoer(before, back));
  },
};

// 一覧で字数を打っている間も、上の合計と章ごとの合計を追随させる（欄は描き直さない）。
function refreshProg() {
  if (!R.w || R.name !== 'structure') return;
  const t = document.createElement('template');
  t.innerHTML = structureView(R.w).main;
  const a = $('.card.prog'), b = $('.card.prog', t.content);
  if (a && b) { const keep = document.activeElement; a.innerHTML = b.innerHTML; if (keep && keep.isConnected) keep.focus(); }
  const xs = $$('.ch-prog,.vol-prog'), ys = $$('.ch-prog,.vol-prog', t.content);
  if (xs.length === ys.length) xs.forEach((x, i) => { x.textContent = ys[i].textContent; });
}
// 入力欄の変更を作品データへ反映する。
const changes = {
  cardCount(el) {
    const s = R.w && byId(R.w.scenes, el.dataset.id);
    if (!s) return;
    const v = Math.min(MAX_CHARS, Math.max(0, Math.floor(+el.value) || 0));
    if (+el.value < 0 || +el.value > MAX_CHARS) el.value = v || '';
    s.count = v; touch(R.w);
    refreshProg();
  },
  async scene(el) {
    const w = R.w, s = w && curScene(), k = el.dataset.k;
    if (!s) { toast('このシーンは別の場所で削除されたため、保存できません'); return render(); }
    if (el.value === '__new') {
      const isPov = k === 'povId';
      const n = await ask(isPov ? 'キャラの名前' : '場所の名前');
      if (n && !live(w, 'scenes', s)) return gone();
      if (n) {
        const m = isPov ? { id: uid(), name: n, role: '', look: '', personality: '', goal: '', secret: '', note: '' } : { id: uid(), name: n, note: '' };
        w[isPov ? 'chars' : 'places'].push(m);
        s[k] = m.id;
        if (isPov && !s.charIds.includes(m.id)) s.charIds.push(m.id);
        touch(w);
      }
      return render();
    }
    if (k === 'target' || k === 'count') {
      const v = Math.min(MAX_CHARS, Math.max(0, Math.floor(+el.value) || 0));
      if (+el.value < 0 || +el.value > MAX_CHARS) el.value = v || ''; // 入れられない数は、その場で直して見せる
      s[k] = v; return touch(w);
    }
    const oldGroup = timeGroup(s), oldSub = sceneDayKey(s);
    s[k] = (k === 'povId' || k === 'placeId') ? (el.value || null) : el.value;
    if (k === 'time') placeByTime(w, s, oldGroup, oldSub);
    if (k === 'povId' && s.povId && !s.charIds.includes(s.povId)) s.charIds.push(s.povId);
    touch(w);
    if (el.tagName === 'SELECT') render();
  },
  mat(el) {
    const m = curMat();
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
// いま指（カーソル）がある場所から、落とす先を決めて印を付ける。
function dragMark() {
  clearDropMarks();
  drag.target = null; drag.into = null;
  const el = document.elementFromPoint(drag.x, drag.y);
  if (!el) return;
  const c = el.closest('[data-scene-card]');
  const list = el.closest('[data-list]');
  if (c && c !== drag.card) {
    const b = c.getBoundingClientRect();
    drag.after = drag.y > b.top + b.height / 2;
    drag.target = c.dataset.sceneCard;
    c.classList.add(drag.after ? 'drop-after' : 'drop-before');
  } else if (list && !c) { drag.into = list.dataset.list; list.classList.add('drop-into'); }
}
// 画面の端に指を置いている間は、止まっていてもスクロールを続ける。
function dragLoop() {
  if (!drag) return;
  const main = $('main');
  const r = main.getBoundingClientRect();
  const step = drag.y < r.top + 64 ? -12 : drag.y > r.bottom - 64 ? 12 : 0;
  // つかんだだけ（まだ動かしていない）のうちは送らない
  if (step && drag.moved) { const before = main.scrollTop; main.scrollTop += step; if (main.scrollTop !== before) dragMark(); }
  requestAnimationFrame(dragLoop);
}
function moveGhost() {
  const x = Math.max(4, Math.min(drag.x + 14, window.innerWidth - drag.ghost.offsetWidth - 4)); // 狭い画面でもはみ出さない
  drag.ghost.style.transform = `translate(${x}px, ${drag.y + 10}px)`;
}
function startDrag(card, e, cap) {
  try { cap.setPointerCapture(e.pointerId); } catch (err) { /* 古いブラウザ向け */ }
  const ghost = document.createElement('div');
  ghost.className = 'drag-ghost';
  ghost.textContent = ($('.scene-link .t', card) || card).textContent;
  document.body.append(ghost);
  drag = { id: card.dataset.sceneCard, card, ghost, target: null, after: false, into: null, x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, moved: false, body: !cap.matches('[data-handle]') };
  moveGhost();
  card.classList.add('dragging');
  requestAnimationFrame(dragLoop);
}
let pend = null; // カード本体を押してから、ドラッグが始まるまでの間
let noClick = 0, noClickId = null; // ドラッグの直後に来る、動かしたカード自身へのクリック（シーンを開く）を止める
let noMenu = 0; // 長押しで出るブラウザのメニューを止める
function cancelPend() { if (pend) { clearTimeout(pend.timer); pend = null; } }
document.addEventListener('pointerdown', (e) => {
  const h = e.target.closest('[data-handle]');
  if (h) { e.preventDefault(); return startDrag(h.closest('[data-scene-card]'), e, h); }
  // つまみ以外：マウスは少し動かしたら、指は長押ししたらドラッグを始める（軽く触れただけならシーンを開く／スクロールする）
  const link = e.target.closest('.scene:not(.nodrag) > .scene-link');
  if (!link || e.button > 0) return;
  cancelPend();
  const touch = e.pointerType !== 'mouse';
  pend = { card: link.closest('[data-scene-card]'), link, x: e.clientX, y: e.clientY, pid: e.pointerId, touch, timer: null };
  if (touch) pend.timer = setTimeout(() => {
    const q = pend;
    pend = null;
    if (!q || !q.card.isConnected) return;
    if (navigator.vibrate) navigator.vibrate(12);
    noMenu = Date.now();
    startDrag(q.card, { pointerId: q.pid, clientX: q.x, clientY: q.y }, q.link);
  }, 500);
});
document.addEventListener('pointermove', (e) => {
  if (pend && e.pointerId === pend.pid) {
    const d = Math.hypot(e.clientX - pend.x, e.clientY - pend.y);
    if (pend.touch) { if (d > 8) cancelPend(); } // 動いたらスクロールとして扱う
    else if (d > 6) { const q = pend; pend = null; startDrag(q.card, e, q.link); }
  }
  if (!drag) return;
  drag.x = e.clientX; drag.y = e.clientY;
  if (Math.hypot(drag.x - drag.x0, drag.y - drag.y0) > 10) drag.moved = true;
  moveGhost();
  dragMark();
});
document.addEventListener('touchmove', (e) => { if (drag) e.preventDefault(); }, { passive: false }); // ドラッグ中は画面を指でスクロールさせない
document.addEventListener('contextmenu', (e) => { if ((drag || pend || Date.now() - noMenu < 1500) && e.target.closest && e.target.closest('.scene-link')) e.preventDefault(); });
document.addEventListener('dragstart', (e) => { if (e.target.closest && e.target.closest('.scene-link')) e.preventDefault(); });
document.addEventListener('click', (e) => {
  const c = Date.now() - noClick < 400 && e.target.closest && e.target.closest('.scene-link') && e.target.closest('[data-scene-card]');
  if (c && c.dataset.sceneCard === noClickId) { e.preventDefault(); e.stopPropagation(); noClick = 0; }
}, true);
function endDrag(apply) {
  if (!drag) return;
  const d = drag;
  drag = null;
  d.ghost.remove();
  clearDropMarks();
  const w = R.w;
  if (apply && w && !d.target && !d.into) {
    const cards = $$('[data-scene-card]'), last = cards[cards.length - 1];
    if (last && last.dataset.sceneCard !== d.id && d.y > last.getBoundingClientRect().bottom) {
      const ls = byId(w.scenes, last.dataset.sceneCard);
      if (S.ui.order === 'time') { d.target = last.dataset.sceneCard; d.after = true; } else if (ls) d.into = ls.chapterId;
    }
  }
  if (!apply || !w || (!d.target && !d.into)) return render();
  // つかんでいる間に、別の場所でそのシーンや落とす先が消えていることがある
  const s = byId(w.scenes, d.id), t = d.target ? byId(w.scenes, d.target) : null;
  if (!liveW(w) || !s || (d.target && !t)) { render(); return toast('別の場所でシーンが変わったため、並べ替えを取りやめました'); }
  const before = snap(w);
  const sig = () => [storyScenes(w).map((x) => x.id + '@' + x.chapterId), timeScenes(w).map((x) => x.id)].join();
  const sig0 = sig();
  let msg = '並べ替えました';
  if (S.ui.order === 'time') {
    if (!d.target) return render();
    const gs = timeGroup(s), gt = timeGroup(t);
    const order = timeScenes(w);
    if (gs === gt) {
      const list = order.filter((x) => x.id !== s.id);
      list.splice(list.indexOf(t) + (d.after ? 1 : 0), 0, s);
      setTimeOrder(list);
    } else {
      // 別のまとまりへ落としたら、まとまりごと移す（1件だけ別の日へ移すには日時を書き換える）
      const mine = order.filter((x) => timeGroup(x) === gs);
      const rest = order.filter((x) => timeGroup(x) !== gs);
      const g = rest.map(timeGroup);
      rest.splice(d.after ? g.lastIndexOf(gt) + 1 : g.indexOf(gt), 0, ...mine);
      setTimeOrder(rest);
      msg = `「${gs}」のまとまりごと移しました`;
    }
  } else if (d.target) {
    w.scenes.splice(w.scenes.indexOf(s), 1);
    s.chapterId = t.chapterId;
    w.scenes.splice(w.scenes.indexOf(t) + (d.after ? 1 : 0), 0, s);
  } else if (byId(w.chapters, d.into)) {
    w.scenes.splice(w.scenes.indexOf(s), 1);
    s.chapterId = d.into;
    w.scenes.push(s);
  } else return render();
  if (sig() === sig0) return render(); // 元の場所に落とした
  touch(w);
  render();
  toast(msg, undoer(before));
}
document.addEventListener('pointerup', (e) => {
  cancelPend();
  if (drag && drag.body) { noClick = Date.now(); noClickId = drag.id; }
  // 画面の外で離したら、取りやめる
  endDrag(!(e.clientX < 0 || e.clientY < 0 || e.clientX > window.innerWidth || e.clientY > window.innerHeight));
});
document.addEventListener('pointercancel', () => { cancelPend(); endDrag(false); });
document.addEventListener('keydown', (e) => {
  if (drag && e.key === 'Escape') { e.preventDefault(); return endDrag(false); }
  if (e.key === 'Enter' && !e.isComposing && e.target.matches && e.target.matches('.mini-n')) { // 字数は、Enterで次のシーンへ
    e.preventDefault();
    const all = $$('.mini-n'), nx = all[all.indexOf(e.target) + 1];
    if (nx) { nx.focus(); nx.select(); } else e.target.blur();
    return;
  }
  // つまみにフォーカスして上下の矢印キーを押すと、1つずつ動かせる
  const h = !drag && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && e.target.closest && e.target.closest('[data-handle]');
  if (!h || !R.w) return;
  e.preventDefault();
  const w = R.w, id = h.closest('[data-scene-card]').dataset.sceneCard, s = byId(w.scenes, id), dir = e.key === 'ArrowUp' ? -1 : 1;
  if (!s) return render();
  const before = snap(w);
  if (S.ui.order === 'time' && S.ui.view === 'cards') {
    const order = timeScenes(w), i = order.indexOf(s), t = order[i + dir];
    if (!t || timeGroup(t) !== timeGroup(s)) return toast('同じ日時のまとまりの中だけ動かせます');
    order.splice(i, 1); order.splice(i + dir, 0, s); setTimeOrder(order);
  } else if (!moveStory(w, s, dir)) return;
  touch(w); render();
  toast('並べ替えました', undoer(before));
  const again = $(`[data-scene-card="${id}"] [data-handle]`);
  if (again) again.focus();
});
document.addEventListener('toggle', (e) => { const k = e.target.dataset && e.target.dataset.toggle; if (k) S.ui[k] = e.target.open; }, true);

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
let fwd = false;
window.addEventListener('hashchange', () => {
  if (fwd) { fwd = false; return; }
  const ds = $$('dialog[open]');
  if (ds.length && !selfNav) {
    // ブラウザの「戻る」はダイアログを閉じるだけにする。書きかけがあれば閉じずに知らせる。
    fwd = true;
    setTimeout(() => { fwd = false; }, 600);
    history.forward();
    ds.forEach((d) => { if (d._dirty()) d._warn('書きかけがあります。「決定」か「キャンセル」を押してください。'); else d.close(); });
    return;
  }
  selfNav = false;
  render();
});

// 別のタブで保存されたら、こちらも最新の内容を取り込む（古い内容で上書きしないため）。
// 開いているダイアログや入力欄が持っている参照を切らさないよう、同じ入れ物のまま中身を入れ替える。
let composing = false; // 日本語の変換中は、欄の中身を外から書き換えない
document.addEventListener('compositionstart', () => { composing = true; });
document.addEventListener('compositionend', () => { composing = false; });
function syncFields() {
  if (!R.w) return;
  for (const el of $$('[data-chg="cardCount"]')) {
    const sc = byId(R.w.scenes, el.dataset.id), t = sc && sc.count ? String(sc.count) : '';
    if (sc && !(composing && el === document.activeElement) && el.value !== t) el.value = t;
  }
  for (const el of $$('[data-chg="scene"],[data-chg="mat"]')) {
    if (el.tagName === 'SELECT' || (composing && el === document.activeElement)) continue;
    const m = el.dataset.chg === 'scene' ? (R.name === 'scene' ? curScene() : null) : curMat();
    if (!m) continue;
    const v = m[el.dataset.k], t = typeof v === 'number' ? (v ? String(v) : '') : str(v);
    if (el.value !== t) el.value = t;
  }
}
const typing = () => { const a = document.activeElement; return !!a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName); };
function adopt(old, fresh) {
  for (const k of LISTS) {
    const m = new Map(old[k].map((x) => [x.id, x]));
    fresh[k] = fresh[k].map((x) => {
      const o = m.get(x.id);
      if (!o) return x;
      for (const key of Object.keys(o)) delete o[key];
      return Object.assign(o, x);
    });
  }
  for (const key of Object.keys(old)) delete old[key];
  return Object.assign(old, fresh);
}
if (BC) {
  BC.onmessage = async () => {
    let fresh;
    try { fresh = (await DB.allWorks()).map(normalize); } catch (e) { return; }
    S.works = fresh.map((f) => { const o = byId(S.works, f.id); if (o && f.updatedAt > o.updatedAt) foreignRev.set(f.id, f.updatedAt); return !o ? f : f.updatedAt > o.updatedAt ? adopt(o, f) : o; });
    checkUndo();
    if (!(drag || $('dialog[open]') || typing())) return render();
    // 描き直しは待つが、入力欄の中身だけは最新にそろえる。欄は1文字ごとに保存しているので、
    // 欄と手元の内容が違えば、それは別の場所で書かれた分。古い表示のまま打って消してしまうのを防ぐ。
    R = parse(); stale = true;
    syncFields();
  };
  document.addEventListener('focusout', () => setTimeout(() => { if (stale && !drag && !$('dialog[open]') && !typing()) render(); }, 0));
}
function saveUi() { S.settings.ui = { view: S.ui.view, order: S.ui.order, zoom: S.ui.zoom, dense: S.ui.dense }; saveSettings(); }

// ---------- 起動 ----------
(async function start() {
  await DB.open();
  try {
    for (const raw of await DB.allWorks()) {
      const oldId = raw && raw.id;
      const w = normalize(raw);
      if (w.id !== oldId) { await DB.delWork(oldId).catch(() => {}); await DB.putWork(w); } // 以前に取り込んだ不正なidを直す
      S.works.push(w);
    }
    const st = await DB.getMeta('settings');
    if (st) Object.assign(S.settings, st);
    const ui = S.settings.ui || {};
    if (ui.view === 'timeline' || ui.view === 'branch') S.ui.view = ui.view;
    if (ui.order === 'time') S.ui.order = 'time';
    S.ui.zoom = !!ui.zoom;
    S.ui.dense = !!ui.dense;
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
