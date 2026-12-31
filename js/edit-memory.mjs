import { makeEdit, staleEdit, STALE_EDIT_MESSAGE, textLength, errorMessage } from './core.mjs';
import { memoryField, composeMetadata } from './memory-fields.mjs';

export function editMemory({ main, el, button, header, ask, entries, candidates, note, currentNote, canEdit, back, reopen }) {
  const draft = entries.editDraft(note), controls = {};
  let confirming = false;
  const submit = el('button', '直す', 'nav-btn bold'); submit.type = 'submit'; submit.setAttribute('form', 'edit-form');
  main.append(header({ back: { label: '‹ ノート', action: back }, title: note.title, right: submit }));
  const form = el('form', '', 'memory-form edit-form'); form.id = 'edit-form'; form.noValidate = true;
  const state = el('p', '', 'state-note'); state.setAttribute('role', 'status');
  const feedback = el('p', '', 'form-message'); feedback.setAttribute('role', 'status');
  form.append(state, feedback, el('p', '題は Mac で直せます', 'footnote'));
  const fields = el('fieldset', '', 'memory-fields'); form.append(fields);
  function persist() {
    const saved = entries.saveEditDraft(note, draft);
    refresh();
    if (!saved) feedback.textContent = '下書きを端末に保存できませんでした。画面を閉じずに、空き容量やブラウザの設定を確認してください。';
  }
  const field = memoryField({ el, form: fields, controls, getDraft: () => draft, persist, feedback });
  composeMetadata({ el, button, form: fields, controls, field, getDraft: () => draft, persist, feedback, candidates });
  fields.append(el('div', '本文', 'sec'));
  const bodies = el('div', '', 'list'); fields.append(bodies);
  const body = field('body', '本文', 'textarea', bodies); body.rows = 12;
  const length = el('p', '', 'footnote count'); fields.append(length);
  const discard = button('下書きを捨てる', () => ask({
    title: '下書きを捨てますか？', message: '今の中身に戻ります',
    buttons: [{ label: 'キャンセル', style: 'cancel' }, { label: '捨てる', style: 'destructive', onClick: () => {
      if (!entries.saveEditDraft(note, null)) { feedback.textContent = '下書きを捨てられませんでした。'; return; }
      reopen();
    } }],
  }), 'cell cell-btn destructive');
  const discardList = el('div', '', 'list'); discardList.append(discard);
  function value() {
    const latest = currentNote();
    if (!latest || staleEdit(draft, latest)) throw new Error(STALE_EDIT_MESSAGE);
    if (!canEdit()) throw new Error('Mac に届いてから直せます');
    return makeEdit(draft, latest);
  }
  function refresh() {
    length.textContent = `${textLength(draft.body)} / 20000 字`;
    let error = '';
    try { value(); } catch (failure) { error = errorMessage(failure); }
    const stale = !currentNote() || staleEdit(draft, currentNote());
    state.textContent = stale ? STALE_EDIT_MESSAGE : !canEdit() ? 'Mac に届いてから直せます' : '';
    state.hidden = !state.textContent;
    feedback.textContent = error === 'まだ何も変わっていません。' || state.textContent ? '' : error;
    submit.disabled = confirming || Boolean(error);
    discard.disabled = confirming;
    fields.disabled = confirming || stale;
    for (const tag of ['input', 'textarea', 'select', 'button']) {
      for (const control of fields.querySelectorAll(tag)) control.disabled = fields.disabled;
    }
  }
  function stopConfirming() { confirming = false; refresh(); }
  form.addEventListener('submit', event => {
    event.preventDefault(); if (confirming) return;
    try {
      const edit = value(), lines = [];
      if (edit.meta !== edit.base_meta) lines.push('3 行目（前）', edit.base_meta, '3 行目（後）', edit.meta);
      if (edit.body !== edit.base_body) lines.push('本文を変えます');
      const removed = textLength(edit.base_body) - textLength(edit.body);
      if (removed > 0) lines.push(`本文から ${removed} 字なくなります`);
      confirming = true; refresh();
      ask({ title: '直しますか？', message: lines.join('\n'), buttons: [
        { label: 'やめる', style: 'cancel', onClick: () => { stopConfirming(); submit.focus(); } },
        { label: '送る', onClick: async () => {
          try {
            value();
            entries.recordEdit(currentNote(), draft);
            back(); await entries.flush();
          } catch (error) { stopConfirming(); feedback.textContent = errorMessage(error); }
        } },
      ] });
    } catch (error) { feedback.textContent = errorMessage(error); }
  });
  form.append(discardList); main.append(form); refresh();
  return { refresh };
}
