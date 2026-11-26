import { memoryDraft, textLength, errorMessage } from './core.mjs';
import { memoryField, composeMetadata } from './memory-fields.mjs';

export function composeMemory({ document, window, main, el, button, entries, candidates, now, urls, resize, submitMemory, navigate, announce }) {
  let draft = entries.draft(), active = true, selecting = false, submitting = false;
  const photos = [];
  main.append(button('‹ 一覧へ戻る', () => navigate('list'), 'back'), el('h1', '新しい思い出'));
  const form = el('form', '', 'memory-form'); form.noValidate = true;
  const feedback = el('p', '', 'form-message'); feedback.setAttribute('role', 'status');
  const controls = {};
  const field = memoryField({ el, form, controls, getDraft: () => draft, persist, feedback });
  function persist() {
    if (submitting) return;
    if (!entries.saveDraft(draft)) feedback.textContent = '下書きを端末に保存できませんでした。画面を閉じずに、空き容量やブラウザの設定を確認してください。';
  }
  field('title', '題（必須・40 字まで）');
  const { places, peopleSuggestions, showPeople, dateFields, add, chips } = composeMetadata({ el, button, form, controls, field, getDraft: () => draft, persist, feedback, candidates });
  const body = field('body', '本文（10000 字まで）', 'textarea'); body.rows = 8;
  const length = el('p', '', 'muted');
  const count = () => { length.textContent = `${textLength(body.value)} / 10000 字`; };
  body.addEventListener('input', count); count(); form.append(length);
  const photoLabel = el('label', '写真を選ぶ', 'file-button'); photoLabel.htmlFor = 'memory-photos';
  const file = el('input'); file.id = photoLabel.htmlFor; file.type = 'file'; file.accept = 'image/*'; file.multiple = true;
  const previews = el('div', '', 'memory-photos'), progress = el('p', '', 'muted'); progress.setAttribute('role', 'status');
  form.append(photoLabel, file, el('p', '写真は下書きに残りません。この画面を出ると外れます。', 'muted'), previews, progress);
  function showPhotos() {
    previews.replaceChildren();
    photos.forEach((photo, index) => {
      const figure = el('figure', '', 'preview'), image = el('img'); image.src = photo.url; image.alt = `選んだ写真 ${index + 1}`;
      const remove = button('×', () => { urls.revokeObjectURL(photo.url); photos.splice(index, 1); showPhotos(); });
      remove.disabled = submitting; remove.setAttribute('aria-label', `写真 ${index + 1} を外す`); figure.append(image, remove); previews.append(figure);
    });
  }
  function clearPhotos() { for (const photo of photos) urls.revokeObjectURL(photo.url); photos.length = 0; previews.replaceChildren(); }
  const submit = el('button', '作る', 'primary'); submit.type = 'submit';
  function lock() {
    for (const control of Object.values(controls)) control.disabled = submitting;
    file.disabled = selecting || submitting; submit.disabled = selecting || submitting; add.disabled = submitting; discard.disabled = selecting || submitting;
    for (const control of chips.querySelectorAll('button')) control.disabled = submitting;
    for (const control of form.querySelectorAll('.suggestion')) control.disabled = submitting;
    showPhotos();
  }
  file.addEventListener('change', async () => {
    if (selecting || submitting) return;
    selecting = true; lock(); feedback.textContent = '';
    const files = Array.from(file.files || []);
    try {
      for (let i = 0; i < files.length && active; i++) {
        progress.textContent = `${i + 1} / ${files.length} 枚を準備しています…`;
        try {
          const blob = await resize(files[i], { document, Image: window.Image, urls });
          if (active) { photos.push({ blob, url: urls.createObjectURL(blob) }); showPhotos(); }
        } catch (error) { if (active) feedback.textContent += `${i + 1} 枚目：${errorMessage(error)} 写真をもう一度選び直してください。\n`; }
      }
    } finally { selecting = false; file.value = ''; if (active) { progress.textContent = ''; lock(); } }
  });
  const confirm = el('section', '', 'confirm'); confirm.hidden = true;
  const discard = button('下書きを捨てる', () => { confirm.hidden = false; });
  confirm.append(el('p', '下書きと選んだ写真を捨てますか？'), button('下書きを捨てて空にする', () => {
    if (selecting || submitting || !entries.saveDraft(null)) return;
    draft = memoryDraft({}, now());
    for (const [key, control] of Object.entries(controls)) control.value = draft[key];
    clearPhotos(); places.replaceChildren(); peopleSuggestions.replaceChildren(); showPeople(); dateFields(); count(); feedback.textContent = ''; confirm.hidden = true;
  }), button('キャンセル', () => { confirm.hidden = true; }));
  form.addEventListener('submit', async event => {
    event.preventDefault(); if (selecting || submitting) return;
    for (const [key, control] of Object.entries(controls)) draft[key] = control.value;
    submitting = true; confirm.hidden = true; lock(); feedback.textContent = '';
    try {
      await submitMemory(draft, photos.map(photo => photo.blob), message => {
        if (active) progress.textContent = message; else announce(message);
      });
      if (active) navigate('list');
    } catch (error) { if (active) feedback.textContent = errorMessage(error); else announce(errorMessage(error)); }
    finally { submitting = false; if (active) lock(); }
  });
  form.append(feedback, submit, discard, confirm); main.append(form);
  return () => { active = false; clearPhotos(); };
}
