import { makeEdit, staleEdit, STALE_EDIT_MESSAGE, textLength, errorMessage } from './core.mjs';
import { memoryField, composeMetadata } from './memory-fields.mjs';

export function editMemory({ main, el, button, entries, candidates, note, currentNote, canEdit, back, reopen }) {
  const draft = entries.editDraft(note), controls = {};
  let confirming = false;
  main.append(button('‹ ノートへ戻る', back, 'back'), el('h1', note.title), el('p', '題は Mac で直せます', 'muted'));
  const form = el('form', '', 'memory-form edit-form'); form.noValidate = true;
  const fields = el('fieldset', '', 'memory-fields'); form.append(fields);
  const feedback = el('p', '', 'form-message'); feedback.setAttribute('role', 'status');
  const state = el('p', '', 'banner'); state.setAttribute('role', 'status');
  function persist() {
    const saved = entries.saveEditDraft(note, draft);
    refresh();
    if (!saved) feedback.textContent = '下書きを端末に保存できませんでした。画面を閉じずに、空き容量やブラウザの設定を確認してください。';
  }
  const field = memoryField({ el, form: fields, controls, getDraft: () => draft, persist, feedback });
  composeMetadata({ el, button, form: fields, controls, field, getDraft: () => draft, persist, feedback, candidates });
  const body = field('body', '本文（20000 字まで）', 'textarea'); body.rows = 12;
  const length = el('p', '', 'muted'); fields.append(length);
  const submit = el('button', '直す', 'primary'); submit.type = 'submit';
  const confirm = el('section', '', 'confirm'); confirm.hidden = true;
  const discardConfirm = el('section', '', 'confirm'); discardConfirm.hidden = true;
  const discard = button('下書きを捨てる', () => { discardConfirm.hidden = false; });
  discardConfirm.append(el('p', 'このノートを直す下書きを捨てますか？'), button('下書きを捨てて今の中身に戻す', () => {
    if (!entries.saveEditDraft(note, null)) { feedback.textContent = '下書きを捨てられませんでした。'; return; }
    reopen();
  }), button('キャンセル', () => { discardConfirm.hidden = true; }));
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
  form.addEventListener('submit', event => {
    event.preventDefault(); if (confirming) return;
    try {
      const edit = value();
      confirm.replaceChildren(el('h2', '直す中身の確認'));
      if (edit.meta !== edit.base_meta) confirm.append(el('p', '3 行目（前）', 'muted'), el('p', edit.base_meta, 'note-body'), el('p', '3 行目（後）', 'muted'), el('p', edit.meta, 'note-body'));
      if (edit.body !== edit.base_body) confirm.append(el('p', '本文を変更します。'));
      const removed = textLength(edit.base_body) - textLength(edit.body);
      if (removed > 0) confirm.append(el('p', `本文から ${removed} 字なくなります`));
      const send = button('送る', async () => {
        if (send.disabled) return;
        try {
          value();
          entries.recordEdit(currentNote(), draft);
          send.disabled = true; back(); await entries.flush();
        } catch (error) { feedback.textContent = errorMessage(error); }
      }, 'primary');
      confirm.append(send, button('やめる', () => { confirming = false; confirm.hidden = true; refresh(); submit.focus(); }));
      confirming = true; discardConfirm.hidden = true; confirm.hidden = false; refresh(); send.focus();
    } catch (error) { feedback.textContent = errorMessage(error); }
  });
  form.append(state, feedback, submit, discard, discardConfirm, confirm); main.append(form); refresh();
  return { refresh };
}
