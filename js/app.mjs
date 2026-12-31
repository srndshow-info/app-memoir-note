import { DEFAULT_PATH, normalizeMemoir, sortedNotes, openedKey, staleMessage, textLength, errorMessage, memoryCandidates, pendingNotes, creationMessage, japanISO } from './core.mjs';
import { createStore } from './storage.mjs';
import { consumeRedirect, validSession, redirectURL, loadGIS, DRIVE_SCOPE } from './login.mjs';
import { Drive } from './drive.mjs';
import { createEntries } from './entries.mjs';
import { shrinkPhoto, createGallery, thumbnailURL } from './photos.mjs';
import { composeMemory } from './compose-memory.mjs';
import { editMemory } from './edit-memory.mjs';
import { openAlert, toast } from '../ui.js';

const ICONS = {
  search: '<svg viewBox="0 0 24 24"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/></svg>',
  plus: '<svg viewBox="0 0 24 24"><path d="M12 4.5v15M4.5 12h15"/></svg>',
};

export async function startApp({ clientId = '', defaultPath = DEFAULT_PATH, window = globalThis.window, document = globalThis.document,
  fetcher = globalThis.fetch, now = Date.now, urls = globalThis.URL, resize = shrinkPhoto, registerWorker = true } = {}) {
  const $ = id => document.getElementById(id);
  const main = $('main'), notice = $('notice');
  const demo = new URLSearchParams(window.location.search).get('demo') === '1';
  const el = (tag, text = '', cls = '') => { const node = document.createElement(tag); node.textContent = text; node.className = cls; return node; };
  const button = (text, action, cls = '') => { const node = el('button', text, cls); node.type = 'button'; node.addEventListener('click', action); return node; };
  const icon = name => { const node = el('span', '', 'icon'); node.setAttribute('aria-hidden', 'true'); node.innerHTML = ICONS[name]; return node; };
  // 残す必要がある状態（ログイン・未送信・保存できない）は上の帯、1 行の結果は知らせ
  function announce(message) { notice.textContent = message; notice.hidden = !message; }
  const notify = message => toast(message);
  notice.addEventListener('click', () => { notice.hidden = true; });
  let storage;
  try { storage = window.localStorage; } catch { announce('端末の保存領域を使えません。'); }
  const store = createStore(storage, announce, defaultPath);
  const redirect = demo ? {} : consumeRedirect(window.location, window.history, store, now());
  if (redirect.error) announce(redirect.error);
  const drive = new Drive(store, () => { store.state.session = null; store.save(); announce('もう一度ログインしてください。'); }, fetcher);
  let refreshUpdates = () => {}, data = normalizeMemoir(null), view = 'today', selected = null, query = '', listPosition = 0;
  let disposeView = () => {}, loadVersion = 0, busyPhotos = false, disposed = false, popupClient = null;
  let busyCreate = false, busyPhotoNote = null, editReturn = 'note', candidates = memoryCandidates([]), justOpened = false;
  const entries = createEntries(store, drive, { demo, now, onChange: () => refreshUpdates() });
  const isLoggedIn = () => validSession(store.state.session, now());
  let loading = demo || isLoggedIn();
  const rememberKey = today => JSON.stringify([entries.scope(), openedKey(today)]);
  const thumbs = new Map(), thumbLoads = new Map();
  let thumbAbort = new AbortController(), decodeChain = Promise.resolve();

  function resetData() {
    data = normalizeMemoir(null); candidates = memoryCandidates([]);
    thumbAbort.abort(); thumbAbort = new AbortController();
    for (const url of thumbs.values()) urls.revokeObjectURL(url);
    thumbs.clear(); thumbLoads.clear();
  }
  async function load() {
    const version = ++loadVersion;
    if (!demo && !isLoggedIn()) { loading = false; resetData(); render(); return; }
    try {
      let raw;
      if (demo) {
        const response = await fetcher(new URL('demo/memoir.json', document.baseURI).href, { cache: 'no-store' });
        if (!response.ok) throw new Error('デモを読み込めませんでした。');
        raw = await response.json();
      } else raw = await drive.memoir();
      if (disposed || version !== loadVersion) return;
      loading = false;
      data = normalizeMemoir(raw); candidates = memoryCandidates(data.notes); entries.reconcile(data.applied, data.rejected); render();
      await entries.flush();
    } catch (error) {
      if (disposed || version !== loadVersion) return;
      loading = false;
      announce(errorMessage(error)); render();
      await entries.flush();
    }
  }
  async function loadBlob(photo, signal) {
    if (!demo) return drive.photoBlob(photo, signal);
    if (!/^[a-z0-9_-]+\.(svg|png|jpg)$/i.test(photo.drive_id)) throw new Error('デモの写真の名前が不正です。');
    const response = await fetcher(new URL(`demo/photos/${photo.drive_id}`, document.baseURI).href, { signal });
    if (!response.ok) throw new Error('写真を読み込めませんでした。');
    return response.blob();
  }
  // 一覧の小さな写真。大きな写真のまま並べると iPhone の記憶域が足りなくなるので、1 枚ずつ縮めてから出す
  function loadThumb(photo) {
    const id = photo.drive_id, signal = thumbAbort.signal;
    if (!thumbLoads.has(id)) thumbLoads.set(id, loadBlob(photo, signal).then(blob => {
      const step = decodeChain.then(() => signal.aborted ? null : thumbnailURL(blob, { document, Image: window.Image, urls }));
      decodeChain = step.catch(() => {});
      return step;
    }).then(url => {
      if (!url) return null;
      if (signal.aborted || disposed) { urls.revokeObjectURL(url); return null; }
      thumbs.set(id, url); return url;
    }).catch(() => { if (!signal.aborted) thumbLoads.delete(id); return null; }));
    return thumbLoads.get(id);
  }
  function navigate(next, note = null) {
    if (next === 'create' && busyCreate) { notify('新しい思い出を送っています。送信が終わってから作ってください。'); return; }
    if (view === 'list') listPosition = main.scrollTop;
    view = next; selected = note; render();
    main.scrollTop = next === 'list' ? listPosition : 0;
  }
  function header({ large = '', title = '', back = null, right = null } = {}) {
    const top = el('header', '', large ? 'top' : 'top bar'), nav = el('div', '', large ? 'nav' : 'nav bar-nav');
    nav.append(back ? button(back.label, back.action, 'nav-btn back') : demo ? el('span', 'デモ（作り物のデータ）', 'demo-badge') : el('span'));
    nav.append(title ? el('b', title, 'nav-title') : el('span'));
    const side = el('div', '', 'nav-right'); if (right) side.append(right);
    nav.append(side); top.append(nav);
    if (large) top.append(el('h1', large, 'large'));
    return top;
  }
  function empty(title, text, action) {
    const box = el('div', '', 'empty'); box.append(el('b', title));
    if (text) box.append(el('p', text));
    if (action) box.append(action);
    return box;
  }
  const ask = options => openAlert(options);
  function confirmRemove(title, message, onDelete) {
    ask({ title, message, buttons: [{ label: 'キャンセル', style: 'cancel' }, { label: '削除', style: 'destructive', onClick: onDelete }] });
  }
  function render() {
    disposeView(); disposeView = () => {}; refreshUpdates = () => {};
    main.replaceChildren(); main.className = '';
    for (const tab of ['today', 'list', 'settings']) {
      const current = view === tab || (tab === 'today' && view === 'edit' && editReturn === 'today')
        || (tab === 'list' && (['note', 'create'].includes(view) || (view === 'edit' && editReturn !== 'today')));
      $('tab-' + tab).setAttribute('aria-current', current ? 'page' : 'false');
      $('tab-' + tab).className = current ? 'tab on' : 'tab';
    }
    if (view === 'settings') return renderSettings();
    if (!demo && !isLoggedIn() && !data.notes.length && !entries.creations().length && !store.state.drafts[entries.scope()]) {
      main.append(header({ large: view === 'list' ? '一覧' : '今日' }),
        empty('ログインしていません', 'Google ドライブの思い出ノートを読みます', button('設定でログインする', () => navigate('settings'), 'pill-btn')));
      return;
    }
    if (view === 'list') return renderList();
    if (view === 'create') {
      disposeView = composeMemory({ document, window, main, el, button, header, ask, entries, candidates, now, urls, resize, submitMemory, navigate, announce, notify });
      return;
    }
    if (view === 'edit') {
      const note = data.notes.find(note => note.id === selected?.id);
      if (!note) {
        main.append(header({ back: { label: '‹ 一覧', action: () => navigate('list') } }),
          empty('ノートが書き出しにありません', '', button('一覧を見る', () => navigate('list'), 'pill-btn')));
        return;
      }
      const editor = editMemory({ main, el, button, header, ask, entries, candidates, note,
        currentNote: () => data.notes.find(item => item.id === note.id),
        canEdit: () => !entries.editBlocked(note.id) && busyPhotoNote !== note.id,
        back: () => navigate(editReturn, note), reopen: () => navigate('edit', note) });
      refreshUpdates = editor.refresh; return;
    }
    if (view === 'note') {
      selected = pendingNotes(data.notes, entries.creations()).find(note => note.id === selected?.id) || selected;
      return renderNote(selected, { back: { label: '‹ 一覧', action: () => navigate('list') }, hook: selected.hook });
    }
    const today = data.today, note = data.notes.find(note => note.id === today?.note_id);
    if (loading) {
      if (openedToday()) main.append(header({ title: '今日' }), readingSkeleton());
      else main.append(header({ large: '今日' }), ...promptSkeleton());
      return;
    }
    if (!today || !note) {
      main.append(header({ large: '今日' }), empty('今日の思い出をまだ開けません',
        today ? '今日のノートが書き出しにありません' : 'Mac の書き出しに今日の指定がありません', button('一覧を見る', () => navigate('list'), 'pill-btn')));
      return;
    }
    const stale = staleMessage(today, now());
    if (store.state.opened[rememberKey(today)]) return renderNote(note, { title: '今日', reason: today.reason, stale, hook: today.hook || note.hook });
    const prompt = el('section', '', 'prompt'); prompt.setAttribute('aria-label', '今日の問いかけ');
    if (stale) prompt.append(el('p', stale, 'stale'));
    if (today.reason) prompt.append(el('p', today.reason, 'reason'));
    prompt.append(el('p', note.title, 'prompt-title'), el('p', note.date, 'prompt-date'), el('p', today.hook || 'どんな日だった？', 'hook'));
    main.className = 'prompt-page';
    main.append(header({ large: '今日' }), prompt, button('思い出してから開く', () => {
      store.state.opened[rememberKey(today)] = true; store.save(); justOpened = true; render();
    }, 'pill-btn reveal'));
  }
  function promptSkeleton() {
    const box = el('section', '', 'prompt loading'), hook = el('div', '', 'hook-skels'); box.setAttribute('aria-busy', 'true'); box.setAttribute('aria-label', '読み込み中');
    hook.append(el('span', '', 'skel hook-skel'), el('span', '', 'skel hook-skel short'));
    box.append(el('span', '', 'skel reason-skel'), el('span', '', 'skel title-skel'), hook);
    const button = el('div', '', 'loading'); button.append(el('span', '', 'skel reveal-skel'));
    main.className = 'prompt-page';
    return [box, button];
  }
  // 読み込む前に、今日の思い出をもう開いたかを見る（開いた後の形で待たせるため）
  function openedToday() {
    const date = japanISO(now()).slice(0, 10);
    return Object.keys(store.state.opened).some(key => {
      // デモの書き出しは日付が動かないので、開いたことがあれば開いた後の形
      try { const [scope, pair] = JSON.parse(key); return scope === entries.scope() && (demo || JSON.parse(pair)[0] === date); } catch { return false; }
    });
  }
  function readingSkeleton() {
    const box = el('div', '', 'reading loading'); box.setAttribute('aria-busy', 'true'); box.setAttribute('aria-label', '読み込み中');
    const strip = el('div', '', 'photo-strip'), head = el('div', '', 'note-head'), body = el('div', '', 'body-skel');
    strip.append(el('div', '', 'photo-tile skel'));
    head.append(el('span', '', 'skel reason-skel'), el('span', '', 'skel title-skel'), el('span', '', 'skel meta-skel'));
    for (let i = 0; i < 4; i++) body.append(el('span', '', 'skel'));
    box.append(strip, head, body);
    return box;
  }
  function placeOf(note) { return (note.meta.split('/')[1] || '').trim(); }
  function thumbFor(note, observer, targets) {
    const box = el('span', '', 'thumb'); box.setAttribute('aria-hidden', 'true');
    const photo = note.photos[0];
    if (!photo) return box;
    const ready = thumbs.get(photo.drive_id);
    if (ready) { const image = el('img'); image.src = ready; image.alt = ''; box.append(image); return box; }
    if (!observer) return box;
    box.className = 'thumb waiting'; targets.set(box, photo); observer.observe(box);
    return box;
  }
  function renderList() {
    const add = button('', () => navigate('create'), 'icon-btn plus'); add.id = 'add-memory'; add.setAttribute('aria-label', '新しい思い出'); add.append(icon('plus'));
    const top = header({ large: '一覧', right: add });
    const searchBox = el('label', '', 'search'), search = el('input');
    search.id = 'search'; search.type = 'search'; search.value = query; search.placeholder = '題・場所・本文で探す';
    search.autocomplete = 'off'; search.setAttribute('enterkeyhint', 'search'); search.setAttribute('aria-label', '思い出を探す');
    searchBox.append(icon('search'), search); top.append(searchBox);
    const count = el('div', '', 'sec'), list = el('div', '', 'list with-thumb note-list'), none = el('div');
    main.append(top, count, list, none);
    if (loading) {
      count.textContent = ' '; list.className += ' loading'; list.setAttribute('aria-busy', 'true'); list.setAttribute('aria-label', '読み込み中');
      for (let i = 0; i < 6; i++) {
        const cell = el('div', '', 'cell note-row'), texts = el('div', '', 'texts');
        texts.append(el('span', '', 'skel t1'), el('span', '', 'skel t2')); cell.append(el('span', '', 'thumb skel'), texts); list.append(cell);
      }
      return;
    }
    const targets = new Map();
    const observer = window.IntersectionObserver ? new window.IntersectionObserver(records => {
      for (const record of records) {
        if (!record.isIntersecting) continue;
        const box = record.target, photo = targets.get(box); observer.unobserve(box); targets.delete(box);
        if (photo) void loadThumb(photo).then(url => {
          box.className = 'thumb';
          if (url && box.isConnected) { const image = el('img'); image.src = url; image.alt = ''; box.replaceChildren(image); }
        });
      }
    }, { root: main, rootMargin: '240px 0px' }) : null;
    function update() {
      query = search.value; list.replaceChildren(); none.replaceChildren(); observer?.disconnect(); targets.clear();
      const notes = sortedNotes(pendingNotes(data.notes, entries.creations()), query);
      count.textContent = `${notes.length} 件`; count.hidden = list.hidden = !notes.length;
      for (const note of notes) {
        const row = button('', () => navigate('note', note), 'cell note-row'), texts = el('div', '', 'texts');
        texts.append(el('strong', note.title, 't1'), el('div', [note.date, placeOf(note)].filter(Boolean).join(' · '), 't2'));
        if (note.creation) texts.append(el('div', creationMessage(note.creation), note.creation.reason ? 't2 pending-memory warn' : 't2 pending-memory'));
        row.append(thumbFor(note, observer, targets), texts, el('span', '›', 'chev')); list.append(row);
      }
      if (!notes.length) none.append(query ? empty('見つかりません', `「${query}」を含む思い出はありません`) : empty('まだ思い出がありません', '右上の ＋ で足せます'));
    }
    search.addEventListener('input', update); refreshUpdates = update; update();
    disposeView = () => observer?.disconnect();
  }
  async function submitMemory(draft, photos, progress) {
    if (busyCreate) throw new Error('新しい思い出の送信が終わるまでお待ちください。');
    const row = entries.recordCreate(draft, data.notes);
    busyCreate = true;
    try {
      progress('ノートを送っています…'); await entries.flush();
      if (row.status !== 'sent') {
        announce(`${row.error || 'ノートは未送信で端末に残っています。'}\n写真は、ノートが届いてからノートの画面で足してください`);
        return;
      }
      const failures = [];
      for (let i = 0; i < photos.length; i++) {
        progress(`${i + 1} / ${photos.length} 枚を送っています…`);
        try {
          const result = await entries.photo(row.event.note_id, photos[i]);
          if (!result.persisted) failures.push(`${i + 1} 枚目は送信済みですが、反映待ちの情報を端末に保存できませんでした。`);
        } catch (error) { failures.push(`${i + 1} 枚目：${errorMessage(error)} ノートの画面で写真をもう一度選び直してください。`); }
      }
      if (failures.length) announce(failures.join('\n')); else notify('ノートを送りました');
    } finally { busyCreate = false; }
  }
  function renderNote(note, { title = '', back = null, reason = '', stale = '', hook = '' } = {}) {
    const edit = button('直す', () => {
      if (entries.editBlocked(note.id) || busyPhotoNote === note.id) return;
      editReturn = view; navigate('edit', note);
    }, 'nav-btn');
    const editable = !note.creation && data.notes.some(item => item.id === note.id);
    main.append(header({ title, back, right: editable ? edit : null }));
    const article = el('article', '', justOpened ? 'reading reveal-in' : 'reading'); justOpened = false;
    const strip = el('div', '', 'photo-strip'); strip.setAttribute('aria-label', '思い出の写真');
    if (note.photos.length) { article.append(strip); if (note.photos.length === 1) strip.className += ' single'; }
    const gallery = createGallery({ document, window, container: strip, photos: note.photos, loadBlob, urls });
    const head = el('div', '', 'note-head');
    if (stale) head.append(el('p', stale, 'stale'));
    if (reason) head.append(el('p', reason, 'reason'));
    const meta = el('p', note.meta || note.date, 'meta'), editHint = el('p', '', 'footnote edit-hint');
    head.append(el('h1', note.title, 'note-title'), meta, editHint); article.append(head);
    if (hook) { const quote = el('p', '', 'hook-quote'); quote.append(el('span', '問いかけ', 'hook-label'), el('span', hook)); article.append(quote); }
    const body = el('div', note.body, 'note-body'); article.append(body); main.append(article);
    const updates = el('section', '', 'updates'); updates.setAttribute('aria-label', '追記と反映待ち'); updates.setAttribute('aria-live', 'polite'); main.append(updates);
    const previews = new Map(); let active = true;
    const status = row => row.status === 'sent' ? '送信済み・ノートへの反映待ち' : `未送信${row.error ? `：${row.error}` : ''}`;
    function actions(...buttons) { const list = el('div', '', 'list'); list.append(...buttons); return list; }
    function update() {
      updates.replaceChildren();
      const rows = entries.forNote(note.id), ids = new Set(rows.map(row => row.event.id));
      const creation = rows.find(row => row.event.kind === 'create');
      const blocked = entries.blocked(note.id);
      edit.disabled = entries.editBlocked(note.id) || busyPhotoNote === note.id;
      editHint.textContent = editable && edit.disabled ? 'Mac に届いてから直せます' : '';
      const pendingEdit = rows.find(row => row.event.kind === 'edit' && !row.reason);
      meta.textContent = pendingEdit ? pendingEdit.event.meta : note.meta || note.date;
      body.textContent = pendingEdit ? pendingEdit.event.body : note.body;
      for (const row of rows.filter(row => row.event.kind === 'edit')) {
        updates.append(el('p', row.reason ? `Mac で直せませんでした: ${row.reason}` : 'Mac に届くのを待っています', row.reason ? 'state-note warn' : 'state-note'));
        if (row.reason) {
          updates.append(actions(button('直した中身を写す', async () => {
            try { await window.navigator.clipboard.writeText(`${row.event.meta}\n\n${row.event.body}`); notify('3 行目と本文を写しました'); }
            catch { notify('写せませんでした。もう一度お試しください'); }
          }, 'cell cell-btn'), button('この記録を消す', () => confirmRemove('この修正の記録を削除しますか？', 'この端末からだけ消えます。Mac と Drive には残ります', () => { entries.removeRejected(row.event.id); }), 'cell cell-btn destructive')));
        } else updates.append(el('p', `${status(row)}。Mac に届いてから書き足せます`, 'footnote'));
      }
      submit.disabled = blocked || textLength(input.value) > 2000; input.disabled = blocked; file.disabled = blocked || busyPhotos;
      if (creation) {
        updates.append(el('p', creationMessage(creation), creation.reason ? 'state-note warn' : 'state-note'));
        if (creation.reason) {
          updates.append(actions(button('本文を写す', async () => {
            try {
              await window.navigator.clipboard.writeText(`# ${creation.event.title}\n\n${creation.event.meta}\n\n${creation.event.body}`);
              notify('題・3 行目・本文を写しました');
            } catch { notify('写せませんでした。本文を選んでコピーしてください'); }
          }, 'cell cell-btn'), button('この記録を消す', () => confirmRemove('この作成の記録を削除しますか？', 'この端末からだけ消えます。Mac と Drive には残ります', () => {
            if (entries.removeRejected(creation.event.id)) navigate('list');
          }), 'cell cell-btn destructive')));
        } else updates.append(el('p', blocked ? `${status(creation)}。ノートを送ってから書き足せます` : status(creation), 'footnote'));
      }
      for (const [id, url] of previews) if (!ids.has(id)) { urls.revokeObjectURL(url); previews.delete(id); }
      const texts = rows.filter(row => row.event.kind === 'text');
      if (texts.length) {
        const list = el('div', '', 'list');
        for (const row of texts) {
          const block = el('article', '', 'cell block append');
          block.append(el('p', row.event.text, 'note-body'), el('p', status(row), 't2'));
          list.append(block);
        }
        updates.append(el('div', '書き足した分（反映待ち）', 'sec'), list);
      }
      const photos = rows.filter(row => row.event.kind === 'photo');
      if (photos.length) {
        updates.append(el('p', `写真 ${photos.length} 枚が反映待ち`, 'footnote photo-count'));
        const shown = photos.filter(row => previews.has(row.event.id));
        if (shown.length) {
          const strip = el('div', '', 'pending-photos');
          for (const row of shown) {
            const figure = el('figure', '', 'preview'), image = el('img'); image.src = previews.get(row.event.id); image.alt = '追加した写真';
            figure.append(image, el('figcaption', 'Mac に届くのを待っています')); strip.append(figure);
          }
          updates.append(strip);
        }
      }
      if (rows.some(row => row.status === 'pending' && !row.reason)) updates.append(actions(button('もう一度送る', () => entries.flush(), 'cell cell-btn')));
    }
    const form = el('form', '', 'compose'), label = el('label', '思い出したことを書き足す', 'sec'); label.htmlFor = 'append-text';
    const input = el('textarea', '', 'field-input'); input.id = 'append-text'; input.rows = 4; input.placeholder = '思い出したこと、覚えていること';
    const length = el('p', '0 / 2000 字', 'footnote count'), feedback = el('p', '', 'form-message'); feedback.setAttribute('role', 'status');
    const submit = el('button', '書き足す', 'cell cell-btn'); submit.type = 'submit';
    input.addEventListener('input', () => {
      const size = textLength(input.value); length.textContent = `${size} / 2000 字`; submit.disabled = entries.blocked(note.id) || size > 2000;
      feedback.textContent = size > 2000 ? '追記は 2000 字までです。短くしてから書き足してください。' : '';
    });
    form.addEventListener('submit', async event => {
      event.preventDefault();
      try {
        entries.record(note.id, input.value); input.value = ''; length.textContent = '0 / 2000 字'; feedback.textContent = ''; submit.disabled = false;
        await entries.flush();
      } catch (error) { feedback.textContent = errorMessage(error); }
    });
    const writing = el('div', '', 'list'), inputCell = el('div', '', 'cell field'); inputCell.append(input); writing.append(inputCell, submit);
    form.append(label, writing, length, feedback); main.append(form);
    const photoLabel = el('label', '写真を足す', 'cell cell-btn file-cell'); photoLabel.htmlFor = 'photo-input';
    const file = el('input', '', 'file-input'); file.id = 'photo-input'; file.type = 'file'; file.accept = 'image/*'; file.multiple = true; file.disabled = busyPhotos;
    photoLabel.append(file);
    const progress = el('p', '', 'footnote'); progress.setAttribute('role', 'status');
    const errors = el('div', '', 'form-message'); errors.setAttribute('role', 'status');
    file.addEventListener('change', async () => {
      if (busyPhotos) return;
      if (entries.blocked(note.id)) { notify(entries.editPending(note.id) ? 'Mac に届いてから書き足せます' : 'ノートを送ってから書き足せます'); return; }
      const files = Array.from(file.files || []); busyPhotos = true; busyPhotoNote = note.id; file.disabled = true; errors.replaceChildren(); refreshUpdates();
      try {
        for (let i = 0; i < files.length; i++) {
          progress.textContent = `${i + 1} / ${files.length} 枚を送っています…`;
          try {
            const blob = await resize(files[i], { document, Image: window.Image, urls });
            const result = await entries.photo(note.id, blob);
            if (active) { previews.set(result.event.id, urls.createObjectURL(blob)); update(); }
            if (!result.persisted) announce('写真は送信済みですが、反映待ちの情報を端末に保存できませんでした。');
          } catch (error) {
            const message = `${i + 1} 枚目：${errorMessage(error)} 写真をもう一度選び直してください。`;
            if (active) errors.append(el('p', message)); else announce(message);
          }
        }
        progress.textContent = `${files.length} / ${files.length} 枚の処理が終わりました。`;
      } finally { busyPhotos = false; busyPhotoNote = null; file.disabled = entries.blocked(note.id); file.value = ''; refreshUpdates(); }
    });
    main.append(actions(photoLabel), progress, errors);
    refreshUpdates = update; update();
    disposeView = () => { active = false; gallery.dispose(); for (const url of previews.values()) urls.revokeObjectURL(url); previews.clear(); };
  }
  async function preparePopup(loginButton) {
    if (demo || store.state.settings.method !== 'popup') return;
    loginButton.disabled = true;
    try {
      const oauth = await loadGIS(document, window);
      popupClient = oauth.initTokenClient({ client_id: clientId, scope: DRIVE_SCOPE,
        callback: async response => {
          if (!response.access_token || response.error || !(Number(response.expires_in) > 0)) { announce('ログインがキャンセルされたか、許可されませんでした。'); return; }
          store.state.session = { accessToken: response.access_token, expiresAt: now() + Number(response.expires_in) * 1000 };
          store.save(); announce(''); loading = true; await load();
        }, error_callback: () => announce('ログイン画面を開けませんでした。リダイレクト方式をお試しください。'),
      });
      loginButton.disabled = false;
    } catch (error) { announce(errorMessage(error)); }
  }
  function valueCell(label, value) {
    const cell = el('div', '', 'cell'), texts = el('div', '', 'texts'), shown = el('span', value, 'val');
    texts.append(el('div', label, 't1')); cell.append(texts, shown); return { cell, shown };
  }
  function exportTime(value) {
    const time = Date.parse(value);
    if (!value || !Number.isFinite(time)) return value || 'まだ読み込んでいません';
    const iso = japanISO(time);
    return `${iso.slice(0, 4)}/${iso.slice(5, 7)}/${iso.slice(8, 10)} ${iso.slice(11, 16)}`;
  }
  function renderSettings() {
    main.append(header({ large: '設定' }), el('div', 'Google ドライブ', 'sec'));
    const account = el('div', '', 'list');
    const methodCell = el('label', '', 'cell field'), method = el('select', '', 'field-input'); method.id = 'login-method';
    for (const [value, label] of [['redirect', 'リダイレクト（既定）'], ['popup', 'ポップアップ']]) { const option = el('option', label); option.value = value; method.append(option); }
    method.value = store.state.settings.method; method.disabled = demo; methodCell.append(el('span', '方式', 'field-label'), method);
    const login = button('Google でログイン', () => {
      if (demo) return;
      if (!clientId) { announce('クライアント ID が設定されていません。'); return; }
      if (store.state.settings.method === 'popup') { popupClient?.requestAccessToken({ prompt: 'consent' }); return; }
      const state = window.crypto.randomUUID(); store.state.pendingLogin = { state, createdAt: now() };
      if (!store.save()) { announce('ログインの確認情報を端末に保存できませんでした。'); return; }
      window.location.assign(redirectURL(clientId, window.location.origin + window.location.pathname, state));
    }, 'cell cell-btn'); login.disabled = demo;
    method.addEventListener('change', () => { store.state.settings.method = method.value; store.save(); render(); });
    const logout = button('ログアウト', () => {
      // 読み込みの途中でログアウトすると古い読み込みは止まり loading が下りないので、ここで下ろす（待つ間の形が残らないように）
      store.state.session = null; store.state.pendingLogin = null; store.save(); resetData(); ++loadVersion; loading = false; render();
    }, 'cell cell-btn'); logout.disabled = demo;
    account.append(valueCell('ログイン', demo ? 'デモ' : isLoggedIn() ? 'ログイン済み' : 'していません').cell, methodCell, login, logout);
    main.append(account); void preparePopup(login);
    if (demo) main.append(el('p', 'デモではログインと Drive を使いません', 'footnote'));
    main.append(el('div', '置き場', 'sec'));
    const pathForm = el('form', '', 'list settings-group'), pathCell = el('label', '', 'cell field');
    const path = el('input', '', 'field-input'); path.id = 'folder-path'; path.value = store.state.settings.path; path.disabled = demo;
    path.autocomplete = 'off'; path.setAttribute('aria-label', 'Drive の置き場');
    pathCell.append(el('span', 'フォルダ', 'field-label'), path);
    const save = el('button', '保存して読み直す', 'cell cell-btn'); save.type = 'submit'; save.disabled = demo;
    pathForm.addEventListener('submit', async event => {
      event.preventDefault();
      if (busyPhotos || busyCreate) { notify('ノートと写真の送信が終わってから変えてください'); return; }
      const value = path.value.split('/').map(part => part.trim()).filter(Boolean).join('/');
      if (!value) { notify('置き場の道筋を入れてください'); return; }
      await entries.flush();
      store.state.settings.path = value; store.save(); resetData(); loading = isLoggedIn(); await load();
    });
    pathForm.append(pathCell, save); main.append(pathForm, el('p', 'マイドライブからの道筋', 'footnote'));
    main.append(el('div', '送信', 'sec'));
    const sending = el('div', '', 'list'), pending = valueCell('未送信', ''), elsewhere = el('p', '', 'footnote');
    refreshUpdates = () => {
      const here = entries.pendingCount(), other = entries.allPendingCount() - here;
      pending.shown.textContent = `${here} 件`;
      elsewhere.textContent = other > 0 ? `ほかの置き場に ${other} 件あります。置き場を戻すと送れます` : '';
    }; refreshUpdates();
    sending.append(pending.cell, button('もう一度送る', () => entries.flush(), 'cell cell-btn'));
    main.append(sending, elsewhere, el('div', '書き出し', 'sec'));
    const exported = el('div', '', 'list');
    exported.append(valueCell('Mac の書き出し', exportTime(data.generated)).cell, button('読み直す', load, 'cell cell-btn'));
    const reset = el('div', '', 'list');
    reset.append(button('端末に覚えたものを消す', () => confirmRemove('端末に覚えたものを削除しますか？',
      `消える：開いた思い出・覚えたフォルダ（置き場の設定は残ります）\n残る：未送信 ${entries.allPendingCount()} 件・反映待ち・下書き`,
      () => { store.clearRemembered(); notify('端末に覚えたものを消しました'); }), 'cell cell-btn destructive'));
    main.append(exported, reset);
  }
  for (const tab of ['today', 'list', 'settings']) $('tab-' + tab).addEventListener('click', () => navigate(tab));
  const onOnline = () => { void entries.flush(); };
  window.addEventListener('online', onOnline);
  if (registerWorker && window.navigator.serviceWorker) window.navigator.serviceWorker.register(new URL('sw.js', document.baseURI).href).catch(() => notify('アプリの起動用データを保存できませんでした'));
  render(); await load();
  return { store, entries, drive, load, navigate, get data() { return data; }, dispose() {
    disposed = true; ++loadVersion; disposeView(); window.removeEventListener('online', onOnline); resetData();
  } };
}
