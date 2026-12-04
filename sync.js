'use strict';
/* Googleドライブ同期。
   - 利用者自身のドライブに「プロット帳」フォルダを作り、1作品 = 1ファイル（JSON）で置く。
   - 権限は drive.file（このアプリが作ったファイルだけ）。運営側のサーバーは通らない。
   - app.js より先に読み込む。app.js 側の S / DB / normalize などは実行時に参照する。 */
(function () {
  const SCOPE = 'https://www.googleapis.com/auth/drive.file';
  const API = 'https://www.googleapis.com/drive/v3/files';
  const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
  const GIS = 'https://accounts.google.com/gsi/client';
  const FOLDER = 'プロット帳';
  const TOKEN_KEY = 'plotapp.token';
  const AUTO_DELAY = 15000;

  const clientId = () => (window.PLOT_CONFIG && window.PLOT_CONFIG.googleClientId) || '';
  let token = null;       // { t: アクセストークン, exp: 期限(ms) }
  let tokenClient = null;
  let gisLoading = null;
  let timer = null;
  let running = null;

  class NeedAuth extends Error {}

  const P = {
    state: 'off', // off | idle | syncing | needauth | error | offline
    error: '',
    get available() { return !!clientId() && !window.PLOT_PREVIEW; },
    get enabled() { return this.available && !!sy().enabled; },
  };

  function sy() {
    const st = S.settings;
    if (!st.sync) st.sync = { enabled: false, folderId: null, files: {}, deleted: {}, lastSync: null };
    return st.sync;
  }

  // ---- トークン ----
  function loadToken() {
    try {
      const v = JSON.parse(localStorage.getItem(TOKEN_KEY) || 'null');
      token = v && v.t && v.exp ? v : null;
    } catch (e) { token = null; }
  }
  function saveToken() {
    try { if (token) localStorage.setItem(TOKEN_KEY, JSON.stringify(token)); else localStorage.removeItem(TOKEN_KEY); } catch (e) { /* 保存できなくても動かす */ }
  }
  const tokenValid = () => !!token && token.exp > Date.now() + 60000;

  function loadGis() {
    if (window.google && window.google.accounts && window.google.accounts.oauth2) return Promise.resolve();
    if (!gisLoading) {
      gisLoading = new Promise((res, rej) => {
        const s = document.createElement('script');
        s.src = GIS; s.async = true;
        s.onload = () => res();
        s.onerror = () => { gisLoading = null; rej(new Error('Googleの読み込みに失敗しました')); };
        document.head.append(s);
      });
    }
    return gisLoading;
  }

  // Googleの認可画面を出してトークンをもらう。ボタンを押した流れの中で呼ぶこと（ポップアップのため）。
  function requestToken() {
    return new Promise((res, rej) => {
      if (!tokenClient) tokenClient = window.google.accounts.oauth2.initTokenClient({ client_id: clientId(), scope: SCOPE, callback: () => {} });
      tokenClient.callback = (r) => {
        if (!r || r.error || !r.access_token) return rej(new Error((r && r.error) || '認可されませんでした'));
        token = { t: r.access_token, exp: Date.now() + (Number(r.expires_in) || 3600) * 1000 };
        saveToken();
        res();
      };
      tokenClient.error_callback = (e) => rej(new Error((e && e.type) === 'popup_closed' ? '認可の画面が閉じられました' : (e && e.type) === 'popup_failed_to_open' ? 'ポップアップがブロックされました。ブラウザの設定で許可してください' : '認可に失敗しました'));
      tokenClient.requestAccessToken({ prompt: '' });
    });
  }
  async function ensureToken(interactive) {
    if (tokenValid()) return;
    if (!interactive) throw new NeedAuth();
    await loadGis();
    await requestToken();
  }

  // ---- ドライブAPI ----
  async function api(url, opts = {}) {
    const headers = Object.assign({ Authorization: `Bearer ${token.t}` }, opts.headers);
    let body = opts.body;
    if (opts.json) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(opts.json); }
    const r = await fetch(url, { method: opts.method || 'GET', headers, body });
    if (r.status === 401) { token = null; saveToken(); throw new NeedAuth(); }
    if (!r.ok) { const e = new Error(`ドライブがエラーを返しました（${r.status}）`); e.status = r.status; throw e; }
    return r.status === 204 ? null : r.json();
  }
  const qs = (o) => Object.entries(o).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');

  async function findFolder() {
    const r = await api(`${API}?${qs({ q: `mimeType='application/vnd.google-apps.folder' and name='${FOLDER}' and trashed=false`, fields: 'files(id,name)', pageSize: 10 })}`);
    if (r.files && r.files.length) return r.files[0].id;
    const c = await api(`${API}?fields=id`, { method: 'POST', json: { name: FOLDER, mimeType: 'application/vnd.google-apps.folder' } });
    return c.id;
  }
  async function listRemote(folderId) {
    const out = [];
    let pageToken = '';
    do {
      const r = await api(`${API}?${qs(Object.assign({ q: `'${folderId}' in parents and trashed=false`, fields: 'nextPageToken,files(id,name,appProperties)', pageSize: 200 }, pageToken ? { pageToken } : {}))}`);
      out.push(...(r.files || []));
      pageToken = r.nextPageToken || '';
    } while (pageToken);
    return out;
  }
  async function upload(w, fileId, folderId) {
    const meta = { name: `${safeName(w.title)}.plot.json`, mimeType: 'application/json', appProperties: { workId: w.id, updatedAt: String(w.updatedAt), deleted: null } };
    if (!fileId) meta.parents = [folderId];
    const b = 'plot' + uid() + uid();
    const body = `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${pack([w])}\r\n--${b}--`;
    const r = await api(`${fileId ? `${UPLOAD}/${fileId}` : UPLOAD}?uploadType=multipart&fields=id`, { method: fileId ? 'PATCH' : 'POST', headers: { 'Content-Type': `multipart/related; boundary=${b}` }, body });
    return r.id;
  }
  async function download(fileId) {
    const d = await api(`${API}/${fileId}?alt=media`);
    const w = d && Array.isArray(d.works) ? d.works[0] : d;
    if (!w || !w.id) throw new Error('ドライブ上のファイルを読めませんでした');
    return normalize(w);
  }

  // ---- 同期の本体 ----
  async function syncOnce() {
    const s = sy();
    let changedLocal = false;
    // フォルダ。見つけたフォルダが前回と違えば（別アカウントなど）、対応表を捨てて安全側に倒す。
    let remote;
    try {
      if (!s.folderId) throw Object.assign(new Error('no folder'), { status: 404 });
      // 記録していたフォルダが消されていないか確かめてから中身を読む
      const fo = await api(`${API}/${s.folderId}?fields=id,trashed`);
      if (fo.trashed) throw Object.assign(new Error('trashed'), { status: 404 });
      remote = await listRemote(s.folderId);
    } catch (e) {
      if (e.status !== 404) throw e;
      const id = await findFolder();
      if (id !== s.folderId) { s.folderId = id; s.files = {}; }
      remote = await listRemote(id);
    }
    // rmap: 生きている作品のファイル / dead: 「削除済み」の印が付いたファイル
    // 削除はファイルを消さずに印を付けて伝える。ファイルが見当たらないだけでは端末の作品を消さない。
    const rmap = new Map();
    const dead = new Map();
    for (const f of remote) {
      const wid = f.appProperties && f.appProperties.workId;
      if (!wid) continue;
      const m = f.appProperties.deleted === '1' ? dead : rmap;
      const cur = m.get(wid);
      if (!cur || Number(f.appProperties.updatedAt) > Number(cur.appProperties.updatedAt)) m.set(wid, f);
    }

    // この端末で消した作品に、ドライブ側で「削除済み」の印を付ける（中身は残るので復元できる）
    for (const wid of Object.keys(s.deleted)) {
      const f = rmap.get(wid);
      if (f) {
        await api(`${API}/${f.id}?fields=id`, { method: 'PATCH', json: { name: `削除済み_${f.name}`, appProperties: { deleted: '1' } } });
        rmap.delete(wid);
      }
      delete s.deleted[wid];
      delete s.files[wid];
    }

    const conflictCopy = async (w) => {
      const c = normalize(JSON.parse(JSON.stringify(w)));
      c.id = uid();
      c.title = `${w.title}（競合コピー）`;
      c.updatedAt = Date.now();
      S.works.push(c);
      await DB.putWork(c);
      const id = await upload(c, null, s.folderId);
      s.files[c.id] = { fileId: id, base: c.updatedAt };
      changedLocal = true;
    };
    const replaceLocal = async (w, rw) => {
      S.works[S.works.indexOf(w)] = rw;
      foreignRev.set(rw.id, rw.updatedAt); // 取り込みの前に控えた「元に戻す」を出さないため
      await DB.putWork(rw);
      changedLocal = true;
    };

    for (const w of [...S.works]) {
      const f = rmap.get(w.id);
      const rec = s.files[w.id];
      const base = rec ? rec.base : null;
      if (!f) {
        const d = dead.get(w.id);
        if (d && rec && w.updatedAt === base) {
          // 別の端末で削除され、この端末では前回の同期から手を付けていない → こちらも削除
          S.works = S.works.filter((x) => x.id !== w.id);
          await DB.delWork(w.id);
          delete s.files[w.id];
          changedLocal = true;
          continue;
        }
        // 削除の印があっても、この端末で書き進めていたなら作品を優先して復活させる
        const id = await upload(w, d ? d.id : null, s.folderId);
        s.files[w.id] = { fileId: id, base: w.updatedAt };
        continue;
      }
      const ru = Number(f.appProperties.updatedAt) || 0;
      if (ru === w.updatedAt) { s.files[w.id] = { fileId: f.id, base: ru }; continue; }
      const localChanged = base === null || w.updatedAt !== base;
      const remoteChanged = base === null || ru !== base;
      if (localChanged && remoteChanged) {
        // 両方で変更あり：新しい方を採用し、古い方は「競合コピー」として残す
        const rw = await download(f.id);
        if (ru > w.updatedAt) {
          await conflictCopy(w);
          await replaceLocal(w, rw);
          s.files[w.id] = { fileId: f.id, base: rw.updatedAt };
        } else {
          await conflictCopy(rw);
          await upload(w, f.id, s.folderId);
          s.files[w.id] = { fileId: f.id, base: w.updatedAt };
        }
      } else if (localChanged) {
        await upload(w, f.id, s.folderId);
        s.files[w.id] = { fileId: f.id, base: w.updatedAt };
      } else {
        const rw = await download(f.id);
        await replaceLocal(w, rw);
        s.files[w.id] = { fileId: f.id, base: rw.updatedAt };
      }
    }

    // ドライブにだけある作品を取り込む
    for (const [wid, f] of rmap) {
      if (byId(S.works, wid)) continue;
      const rw = await download(f.id);
      rw.id = wid;
      S.works.push(rw);
      await DB.putWork(rw);
      s.files[wid] = { fileId: f.id, base: rw.updatedAt };
      changedLocal = true;
    }

    s.lastSync = Date.now();
    return changedLocal;
  }

  function setState(state, error = '') {
    P.state = state;
    P.error = error;
    const el = document.getElementById('sync-status');
    if (el) el.textContent = P.label(typeof R !== 'undefined' ? R.w : null);
    const btn = document.getElementById('sync-reconnect');
    if (btn) btn.hidden = state !== 'needauth';
  }

  // 同期を1回走らせる。interactive=true はボタン操作から（認可画面を出してよい）。
  P.run = function (interactive = false) {
    if (!P.enabled && !interactive) return Promise.resolve(false);
    if (running) return running;
    clearTimeout(timer);
    running = (async () => {
      try {
        if (!navigator.onLine) { setState('offline'); return false; }
        await ensureToken(interactive);
        setState('syncing');
        const changed = await syncOnce();
        saveSettings();
        setState('idle');
        if (changed || interactive) render();
        return true;
      } catch (e) {
        saveSettings();
        if (e instanceof NeedAuth) { setState('needauth'); loadGis().catch(() => {}); }
        else { console.error(e); setState('error', e.message || '同期に失敗しました'); }
        if (interactive) { render(); toast(e instanceof NeedAuth ? 'Googleへの再接続が必要です' : (e.message || '同期に失敗しました')); }
        return false;
      } finally {
        running = null;
      }
    })();
    return running;
  };

  // 接続（設定画面のボタン、または「再接続」ボタンから）
  P.connect = async function () {
    if (!P.available) return false;
    try {
      await loadGis();
      if (!tokenValid()) await requestToken();
    } catch (e) {
      toast(e.message || 'Googleに接続できませんでした');
      return false;
    }
    sy().enabled = true;
    saveSettings();
    const ok = await P.run(true);
    if (ok) toast('ドライブと同期しました');
    return ok;
  };

  // 接続を解除。ドライブ上のファイルと端末内の作品はそのまま残す。
  P.disconnect = function () {
    const s = sy();
    s.enabled = false;
    try { if (token && window.google && window.google.accounts) window.google.accounts.oauth2.revoke(token.t, () => {}); } catch (e) { /* 失敗しても解除は進める */ }
    token = null;
    saveToken();
    clearTimeout(timer);
    saveSettings();
    setState('off');
  };

  // 端末のデータを全消去したとき用
  P.reset = function () {
    token = null;
    saveToken();
    clearTimeout(timer);
    setState('off');
  };

  // 作品が変更された（app.js の touch から呼ばれる）
  P.changed = function () {
    if (!P.enabled) return;
    const el = document.getElementById('sync-status');
    if (el && P.state === 'idle') el.textContent = P.label(typeof R !== 'undefined' ? R.w : null);
    clearTimeout(timer);
    timer = setTimeout(() => P.run(false), AUTO_DELAY);
  };
  // 作品が削除された
  P.deleted = function (workId) {
    const s = sy();
    if (!s.enabled && !s.files[workId]) return;
    s.deleted[workId] = Date.now();
    saveSettings();
    P.changed();
  };

  P.isDirty = function (w) {
    const s = sy();
    const one = (x) => !s.files[x.id] || s.files[x.id].base !== x.updatedAt;
    return w ? one(w) : S.works.some(one) || Object.keys(s.deleted).length > 0;
  };
  P.label = function (w) {
    if (!P.enabled) return 'この端末に保存済み';
    switch (P.state) {
      case 'syncing': return '同期中…';
      case 'needauth': return '同期が止まっています';
      case 'error': return '同期に失敗しました';
      case 'offline': return 'オフライン（あとで同期します）';
      default: return P.isDirty(w) ? '未同期の変更あり' : 'ドライブと同期済み';
    }
  };

  // 起動時（app.js の start から呼ばれる）
  P.start = function () {
    loadToken();
    if (!P.enabled) { setState('off'); return; }
    setState('idle');
    P.run(false);
    window.addEventListener('online', () => P.run(false));
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && Date.now() - (sy().lastSync || 0) > 60000) P.run(false);
      if (document.visibilityState === 'hidden' && P.isDirty() && tokenValid()) P.run(false);
    });
  };
  P.preload = function () { if (P.available && navigator.onLine) loadGis().catch(() => {}); };

  window.PlotSync = P;
})();
