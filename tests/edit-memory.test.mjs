import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { editDraft, makeEdit, makeEvent, validEvent, textLength, memoryDraft } from '../js/core.mjs';
import { createStore, STORAGE_KEY } from '../js/storage.mjs';
import { createEntries } from '../js/entries.mjs';
import { Drive } from '../js/drive.mjs';
import { startApp } from '../js/app.mjs';
import { makeDOM } from './support/dom.mjs';
import { fakeDrive } from './support/drive.mjs';

const fixture = JSON.parse(readFileSync(new URL('../demo/memoir.json', import.meta.url)));
const notes = fixture.notes.slice(-3);
const now = () => Date.parse('2026-11-26T12:00:00+09:00');
const jpeg = () => new Blob(['fictional-image'], { type: 'image/jpeg' });
const changed = note => ({ ...editDraft(note, undefined, now()), body: note.body + '追加😀\n' });
function setup(demo = false) {
  const dom = makeDOM(), store = createStore(dom.window.localStorage);
  store.state.session = { accessToken: 'test-only', expiresAt: Math.max(Date.now(), now()) + 3600000 };
  const server = fakeDrive(fixture), drive = new Drive(store, () => {}, server.fetcher);
  return { ...dom, store, server, drive, entries: createEntries(store, drive, { demo, now }) };
}
async function boot({ dom = makeDOM(), data = structuredClone(fixture), server, resize } = {}) {
  const requests = [];
  async function fetcher(url) {
    assert.equal(this, undefined); assert.equal(new URL(url).origin, 'http://localhost:8080'); requests.push(url);
    return url.endsWith('memoir.json') ? new Response(JSON.stringify(data)) : new Response('<svg/>');
  }
  const app = await startApp({ ...dom, now, resize, registerWorker: false, fetcher: server ? server.fetcher : fetcher });
  return { ...dom, app, data, requests };
}
async function openNote(page, note = notes[0]) {
  await page.$('tab-list').click();
  await page.$('main').querySelectorAll('.note-row').find(row => row.querySelector('strong').textContent === note.title).click();
}
async function fill(page, key, value) {
  const input = page.$(`memory-${key}`); input.value = value; await input.emit(key === 'dateKind' ? 'change' : 'input');
}
const submit = page => page.$('main').querySelector('form').emit('submit');
async function addPerson(page, name) { await fill(page, 'person', name); await page.button('人を足す').click(); }
async function send(page) { await submit(page); await page.button('送る').click(); }

test('edit metadata parses day, month, every range, raw dates, empty fields, dash, people and extra fields', () => {
  for (const [meta, kind, expected] of [
    ['2026.11.08 / 空想 / A', 'day', '2026.11.08 / 空想 / A'],
    ['2026.11 /  /', 'month', '2026.11 /  / '],
    ['2026.11.08-10 / 場所不明 / —', 'range', '2026.11.08-10 / 場所不明 / —'],
    ['2026.11.28-12.02 / 空想 /', 'range', '2026.11.28-12.02 / 空想 / '],
    ['2026.12.28-2027.01.02 / 空想 / A・B、C / 空想の乗り物 / 空想公演', 'range', '2026.12.28-2027.01.02 / 空想 / A・B・C / 空想の乗り物 / 空想公演'],
    ['2022.10下旬 / 空想 /', 'raw', '2022.10下旬 / 空想 / '],
    ['2022.03.15-16（っぽい） / 空想 / —', 'raw', '2022.03.15-16（っぽい） / 空想 / —'],
    ['2023.08〜（複数回） / 空想 / A', 'raw', '2023.08〜（複数回） / 空想 / A'],
    [' 2026.11.08 /  空想  / A ・ B、 C  / 追加欄 ', 'day', '2026.11.08 / 空想 / A・B・C / 追加欄'],
    ['2026.02.30 / 空想 /', 'raw', '2026.02.30 / 空想 / '],
  ]) {
    const note = { id: 'fiction', meta, body: '## 見出し\r\n\n2026-11-01 追記: 本文  \n' };
    const draft = editDraft(note, undefined, now()); assert.equal(draft.dateKind, kind, meta);
    assert.equal(draft.body, note.body); assert.throws(() => makeEdit(draft, note), /何も変わっていません/);
    draft.body += '変更'; const edit = makeEdit(draft, note);
    assert.equal(edit.meta, expected); assert.equal(edit.base_meta, meta); assert.equal(edit.base_body, note.body);
  }
  const draft = editDraft(notes[0]); draft.people = ['A', 'B'];
  assert.equal(makeEdit(draft, notes[0]).meta, '2019.04.12 / 架空の紙浜 / A・B');
});
test('edit validates shared limits and 20000 codepoints while preserving whitespace and base exactly', () => {
  const note = { ...notes[0], body: '😀\n  \n' };
  const draft = changed(note); draft.body = '😀'.repeat(20000);
  assert.equal(makeEdit(draft, note).body, draft.body);
  for (const patch of [{ body: '😀'.repeat(20001) }, { place: 'あ'.repeat(61) }, { place: 'a/b' }, { place: 'a\nb' }, { people: ['😀'.repeat(21)] }, { people: ['a/b'] }, { person: '入力中' }, { dateKind: 'range', end: '2019-04-01' }]) {
    assert.throws(() => makeEdit({ ...draft, ...patch }, note));
  }
  draft.body = ''; assert.equal(makeEdit(draft, note).body, '');
  const event = makeEvent('edit', note.id, makeEdit(draft, note), now());
  assert.ok(validEvent(event)); assert.equal('photo' in event, false); assert.equal('title' in event, false);
  for (const patch of [{ base_meta: null }, { base_body: null }, { body: 'あ'.repeat(20001) }, { meta: 'a\nb' }]) assert.equal(validEvent({ ...event, ...patch }), false);
});
test('fake Drive edit payload persists before sending; failure and lost response retry once across reload', async () => {
  for (const mode of ['failLog', 'loseResponse']) {
    const page = setup(), note = notes[0], draft = changed(note);
    page.entries.saveEditDraft(note, draft); const row = page.entries.recordEdit(note, draft);
    assert.deepEqual(row.event, { id: row.event.id, kind: 'edit', note_id: note.id, ...makeEdit(draft, note), at: '2026-11-26T12:00:00+09:00' });
    assert.equal(page.server.calls.length, 0); assert.equal(JSON.parse(page.storage.get(STORAGE_KEY)).entries[0].status, 'pending');
    assert.deepEqual(page.store.state.editDrafts, {});
    page.server.controls[mode] = true; await page.entries.flush(); assert.equal(row.status, 'pending');
    page.server.controls[mode] = false;
    const store = createStore(page.window.localStorage), entries = createEntries(store, new Drive(store, () => {}, page.server.fetcher));
    await entries.flush(); await entries.flush(); assert.equal(entries.pendingCount(), 0);
    assert.deepEqual(page.server.log().entries, [row.event]);
    for (const field of ['base_meta', 'base_body', 'meta', 'body']) await assert.rejects(page.drive.append({ ...row.event, [field]: row.event[field] + '別' }), /同じ ID/);
    assert.ok(page.server.mutations.every(row => row.name === 'append_log.json'));
  }
});
test('pending text/photo/edit block editing; pending edit blocks text/photo; applied releases both', async () => {
  for (const kind of ['text', 'photo', 'edit']) {
    const { entries } = setup(true), note = notes[0];
    const row = kind === 'text' ? entries.record(note.id, '追記') : kind === 'photo' ? await entries.photo(note.id, jpeg()) : entries.recordEdit(note, changed(note));
    assert.ok(entries.editBlocked(note.id)); assert.throws(() => entries.recordEdit(note, changed(note)), /Mac に届いてから/);
    await entries.flush(); assert.ok(entries.editBlocked(note.id));
    if (kind === 'edit') {
      assert.throws(() => entries.record(note.id, '追記'), /Mac に届いてから/);
      await assert.rejects(entries.photo(note.id, jpeg()), /Mac に届いてから/);
    }
    assert.equal(entries.editBlocked(notes[1].id), false);
    entries.reconcile([row.event.id]); assert.equal(entries.forNote(note.id).length, 0);
    assert.equal(entries.blocked(note.id), false); assert.equal(entries.editBlocked(note.id), false);
  }
});
test('in-flight photo prevents recording an edit before its event is persisted', async () => {
  const { store } = setup(); let finish;
  const entries = createEntries(store, { uploadPhoto: () => new Promise(resolve => { finish = resolve; }) });
  const sending = entries.photo(notes[0].id, jpeg());
  assert.throws(() => entries.recordEdit(notes[0], changed(notes[0])), /Mac に届いてから/);
  finish(); await sending; assert.ok(entries.editBlocked(notes[0].id));
});
test('old storage loads, edit drafts are scoped per note/path/demo and failed saves roll back', () => {
  const page = setup(true), note = notes[0];
  assert.deepEqual(page.store.state.editDrafts, {}); page.entries.saveEditDraft(note, changed(note));
  page.entries.saveEditDraft(notes[1], changed(notes[1])); assert.equal(Object.keys(page.store.state.editDrafts).length, 2);
  const production = createEntries(page.store, {}); assert.equal(production.editDraft(note).body, note.body);
  production.saveEditDraft(note, changed(note)); page.store.state.settings.path = 'another/path';
  assert.equal(production.editDraft(note).body, note.body); assert.equal(page.storage.size, 1);
  const save = page.window.localStorage.setItem; page.window.localStorage.setItem = () => { throw Error('quota'); };
  assert.equal(page.entries.saveEditDraft(note, null), false); assert.equal(page.entries.editDraft(note).body, changed(note).body);
  assert.throws(() => page.entries.recordEdit(note, changed(note)), /入力を残しました/); assert.equal(page.store.state.entries.length, 0);
  page.window.localStorage.setItem = save; page.entries.recordEdit(note, changed(note));
  assert.equal(page.entries.editDraft(note).body, note.body); assert.equal(page.entries.editDraft(notes[1]).body, changed(notes[1]).body);
  const old = createStore({ getItem: () => JSON.stringify({ entries: [], drafts: { demo: memoryDraft({ title: '以前の下書き' }) } }) });
  assert.equal(createEntries(old, {}, { demo: true }).draft().title, '以前の下書き'); assert.deepEqual(old.state.editDrafts, {});
});
test('demo list edit prefill, back, dash to two people, preview and reload use local state only', async () => {
  const page = await boot(); await openNote(page); await page.button('直す').click();
  assert.equal(page.$('memory-title'), null); assert.match(page.$('main').textContent, /題は Mac で直せます/);
  assert.equal(page.$('memory-date').value, '2019-04-12'); assert.equal(page.$('memory-place').value, '架空の紙浜');
  assert.equal(page.$('memory-body').value, notes[0].body); assert.ok(page.button('直す').disabled);
  await page.button('‹ ノートへ戻る').click(); assert.equal(page.$('main').querySelector('.note-body').textContent, notes[0].body);
  await page.button('直す').click(); await addPerson(page, 'A'); await addPerson(page, 'B'); await submit(page);
  assert.match(page.$('main').querySelectorAll('.confirm').at(-1).textContent, /3 行目（前）.*—.*3 行目（後）.*A・B/s);
  await page.button('やめる').click(); assert.equal(page.app.entries.forNote(notes[0].id).length, 0);
  await send(page); assert.equal(page.$('main').querySelector('.meta').textContent, '2019.04.12 / 架空の紙浜 / A・B');
  assert.match(page.$('main').textContent, /Mac に届くのを待っています/); assert.equal(page.app.entries.pendingCount(), 0);
  assert.deepEqual(page.app.store.state.editDrafts, {}); assert.ok(page.button('直す').disabled); assert.ok(page.button('書き足す').disabled); assert.ok(page.$('photo-input').disabled);
  page.app.dispose(); const next = await boot({ dom: makeDOM('?demo=1', page.storage) }); await openNote(next);
  assert.equal(next.$('main').querySelector('.meta').textContent, '2019.04.12 / 架空の紙浜 / A・B');
  assert.match(next.$('main').textContent, /Mac に届くのを待っています/); assert.equal(next.requests.length, 1); next.app.dispose();
});
test('raw date is preserved through reload and people edits, opt-in date replacement and extra fields survive', async () => {
  for (const note of notes.slice(1)) {
    const page = await boot(); await openNote(page, note); await page.button('直す').click();
    if (note === notes[1]) {
      assert.match(page.$('main').textContent, /2018.10下旬/); assert.ok(page.$('memory-dateKind').parent.hidden);
    } else assert.equal(page.$('memory-end').value, '2017-08-04');
    await addPerson(page, '架空A'); page.app.dispose();
    const next = await boot({ dom: makeDOM('?demo=1', page.storage) }); await openNote(next, note); await next.button('直す').click(); await send(next);
    const event = next.app.entries.forNote(note.id)[0].event;
    assert.equal(event.meta.split(' / ')[0], note.meta.split(' / ')[0]);
    if (note === notes[2]) assert.ok(event.meta.endsWith(' / 空想鉄道'));
    next.app.dispose();
  }
  const page = await boot(); await openNote(page, notes[1]); await page.button('直す').click();
  await page.button('日付を選び直す').click(); assert.equal(page.$('memory-dateKind').parent.hidden, false);
  await fill(page, 'date', '2018-10-22'); await send(page);
  assert.ok(page.app.entries.forNote(notes[1].id)[0].event.meta.startsWith('2018.10.22 /')); page.app.dispose();
});
test('draft restores exact multiline body, shortened confirmation uses codepoints and discard is confirmed', async () => {
  const page = await boot(); await openNote(page); await page.button('直す').click();
  const value = '## 残す😀\n  \n'; await fill(page, 'body', value); await fill(page, 'person', '打ちかけ'); page.app.dispose();
  const next = await boot({ dom: makeDOM('?demo=1', page.storage) }); await openNote(next); await next.button('直す').click();
  assert.equal(next.$('memory-body').value, value); assert.equal(next.$('memory-person').value, '打ちかけ');
  await fill(next, 'person', ''); await submit(next);
  assert.match(next.$('main').textContent, new RegExp(`本文から ${textLength(notes[0].body) - textLength(value)} 字なくなります`));
  await next.button('やめる').click(); await next.button('下書きを捨てる').click();
  assert.equal(next.app.entries.editDraft(notes[0]).body, value); await next.button('キャンセル').click();
  await next.button('下書きを捨てる').click(); await next.button('下書きを捨てて今の中身に戻す').click();
  assert.equal(next.$('memory-body').value, notes[0].body); assert.ok(next.button('直す').disabled); assert.deepEqual(next.app.store.state.editDrafts, {}); next.app.dispose();
});
test('Mac changes to meta or body stale the saved draft, disable sending, and discard restores current export', async () => {
  for (const field of ['meta', 'body']) {
    const page = await boot(); await openNote(page); await page.button('直す').click(); await fill(page, 'body', '下書き');
    const note = page.data.notes.find(note => note.id === notes[0].id); note[field] += ' Macの変更'; await page.app.load();
    assert.match(page.$('main').textContent, /Mac でノートが変わりました/); assert.ok(page.button('直す').disabled);
    await submit(page); assert.equal(page.app.entries.forNote(note.id).length, 0);
    assert.throws(() => page.app.entries.recordEdit(note, page.app.entries.editDraft(note)), /Mac でノートが変わりました/);
    await page.button('下書きを捨てる').click(); await page.button('下書きを捨てて今の中身に戻す').click();
    assert.equal(page.$('memory-body').value, note.body); assert.equal(page.$('main').textContent.includes('Mac でノートが変わりました'), false); page.app.dispose();
  }
});
test('rejected edit restores export, retains record on reload, copies exact meta/body and deletes only after confirmation', async () => {
  const page = await boot(); await openNote(page); await page.button('直す').click(); await fill(page, 'body', '<script>fiction()</script>😀\n'); await send(page);
  const row = page.app.entries.forNote(notes[0].id)[0]; const reason = 'Mac でノートが変わっていたので直せませんでした';
  page.data.rejected = [{ id: row.event.id, reason }]; await page.app.load();
  assert.match(page.$('main').textContent, /Mac で直せませんでした:/); assert.equal(page.$('main').querySelector('.note-body').textContent, notes[0].body);
  assert.equal(page.app.entries.forNote(notes[0].id).length, 1); page.app.dispose();
  const next = await boot({ dom: makeDOM('?demo=1', page.storage) }); await openNote(next);
  assert.ok(next.$('main').textContent.includes(reason)); let copied;
  next.window.navigator.clipboard = { async writeText(value) { copied = value; } }; await next.button('直した中身を写す').click();
  assert.equal(copied, `${row.event.meta}\n\n${row.event.body}`); assert.equal(next.$('main').querySelectorAll('script').length, 0);
  await next.button('この記録を消す').click(); assert.equal(next.app.entries.forNote(notes[0].id).length, 1);
  await next.button('キャンセル').click(); await next.button('この記録を消す').click(); await next.button('この記録を消す（確認）').click();
  assert.equal(next.app.entries.forNote(notes[0].id).length, 0); assert.equal(next.$('main').textContent.includes(reason), false); next.app.dispose();
});
test('applied edit removes durable record, displays export and unlocks both entry points', async () => {
  const page = await boot(); await openNote(page); await page.button('直す').click(); await fill(page, 'body', '直した後'); await send(page);
  const row = page.app.entries.forNote(notes[0].id)[0], note = page.data.notes.find(note => note.id === notes[0].id);
  Object.assign(note, { meta: row.event.meta, body: 'Mac が書き出した本文' }); page.data.applied.push(row.event.id); await page.app.load();
  assert.equal(page.app.entries.forNote(note.id).length, 0); assert.equal(JSON.parse(page.storage.get(STORAGE_KEY)).entries.length, 0);
  assert.equal(page.$('main').querySelector('.note-body').textContent, note.body);
  assert.equal(page.button('直す').disabled, false); assert.equal(page.button('書き足す').disabled, false); assert.equal(page.$('photo-input').disabled, false); page.app.dispose();
});
test('today can edit and return to today; pending creation never offers edit', async () => {
  const page = await boot(); await page.button('思い出してから開く').click(); await page.button('直す').click(); await page.button('‹ ノートへ戻る').click();
  assert.match(page.$('main').textContent, /今日の思い出/); assert.equal(page.$('tab-today').getAttribute('aria-current'), 'page');
  const row = page.app.entries.recordCreate(memoryDraft({ title: '空想の新規', date: '2016-01-01' })); await page.app.entries.flush();
  await openNote(page, { title: row.event.title }); assert.equal(page.button('直す'), undefined); page.app.dispose();
});
test('UI blocks edit during photo resizing and pending text; applied unlocks it', async () => {
  let finish;
  const page = await boot({ resize: () => new Promise(resolve => { finish = resolve; }) }); await openNote(page);
  const file = page.$('photo-input'); file.files = [{}]; const processing = file.emit('change');
  assert.ok(page.button('直す').disabled); await openNote(page); assert.ok(page.button('直す').disabled);
  finish(jpeg()); await processing; assert.ok(page.button('直す').disabled);
  page.data.applied.push(...page.app.entries.forNote(notes[0].id).map(row => row.event.id)); await page.app.load();
  assert.equal(page.button('直す').disabled, false);
  page.app.entries.record(notes[0].id, '追記'); assert.ok(page.button('直す').disabled); assert.match(page.$('main').textContent, /Mac に届いてから直せます/); page.app.dispose();
});
test('production UI retains failed edit, settings/reset count it, startup retries exactly once', async () => {
  const dom = makeDOM(''), server = fakeDrive(structuredClone(fixture));
  dom.storage.set(STORAGE_KEY, JSON.stringify({ session: { accessToken: 'test-only', expiresAt: Math.max(Date.now(), now()) + 3600000 } }));
  const page = await boot({ dom, server }); await openNote(page); await page.button('直す').click(); await addPerson(page, '架空A');
  server.controls.failLog = true; await send(page); assert.equal(page.app.entries.pendingCount(), 1); assert.match(page.$('main').textContent, /未送信/);
  await page.button('もう一度送る').click(); assert.equal(page.app.entries.pendingCount(), 1);
  await page.$('tab-settings').click(); assert.match(page.$('main').textContent, /：1 件（修正も含む/);
  await page.button('端末に覚えたものを消す').click(); assert.match(page.$('main').textContent, /未送信の追記が 1 件.*修正/);
  await page.button('未送信を残して消す').click(); assert.equal(page.app.entries.pendingCount(), 1); page.app.dispose();
  server.controls.failLog = false; const next = await boot({ dom: makeDOM('', page.storage), server });
  await openNote(next); assert.match(next.$('main').querySelector('.meta').textContent, /架空A/);
  assert.equal(next.app.entries.pendingCount(), 0); assert.equal(server.log().entries.length, 1); next.app.dispose();
});
test('edit storage failure retains visible input and saved draft, with no queued event', async () => {
  const page = await boot(); await openNote(page); await page.button('直す').click(); await fill(page, 'body', '残す下書き');
  page.window.localStorage.setItem = () => { throw Error('quota'); }; await send(page);
  assert.equal(page.$('memory-body').value, '残す下書き'); assert.match(page.$('main').textContent, /入力を残しました/);
  assert.equal(page.app.entries.forNote(notes[0].id).length, 0); assert.equal(page.app.entries.editDraft(notes[0]).body, '残す下書き'); page.app.dispose();
});

test('existing oversized metadata can be corrected without validating the obsolete baseline', () => {
  const note = { ...notes[0], meta: `2019.04.12 / ${'地'.repeat(61)} / ${'人'.repeat(21)}` };
  const draft = editDraft(note); draft.place = '空想'; draft.people = ['A'];
  assert.equal(makeEdit(draft, note).meta, '2019.04.12 / 空想 / A');
});
test('edit reconciliation stays scoped, rejected records stop retrying, later applied removes them', async () => {
  const { entries, store, server } = setup(true), note = notes[0];
  const row = entries.recordEdit(note, changed(note));
  const production = createEntries(store, {}); production.reconcile([row.event.id]);
  assert.equal(entries.forNote(note.id).length, 1);
  entries.reconcile([], [{ id: row.event.id, reason: '書き出しと違います' }]); await entries.flush();
  assert.equal(row.status, 'pending'); assert.equal(server.calls.length, 0);
  assert.equal(entries.editBlocked(note.id), false); assert.equal(entries.blocked(note.id), false);
  entries.reconcile([row.event.id]); assert.equal(entries.forNote(note.id).length, 0);
});
