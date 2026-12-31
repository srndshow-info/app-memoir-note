import { memoryDraft, textLength, errorMessage } from './core.mjs';
import { memoryField, composeMetadata } from './memory-fields.mjs';

export function composeMemory({ document, window, main, el, button, header, ask, entries, candidates, now, urls, resize, submitMemory, navigate, announce, notify }) {
  let draft = entries.draft(), active = true, selecting = false, submitting = false;
  const photos = [];
  const submit = el('button', '作る', 'nav-btn bold'); submit.type = 'submit'; submit.setAttribute('form', 'memory-form');
  main.append(header({ back: { label: '‹ 一覧', action: () => navigate('list') }, title: '新しい思い出', right: submit }));
  const form = el('form', '', 'memory-form'); form.id = 'memory-form'; form.noValidate = true;
  const feedback = el('p', '', 'form-message'); feedback.setAttribute('role', 'status'); form.append(feedback);
  const controls = {};
  const field = memoryField({ el, form, controls, getDraft: () => draft, persist, feedback });
  function persist() {
    if (submitting) return;
    if (!entries.saveDraft(draft)) feedback.textContent = '下書きを端末に保存できませんでした。画面を閉じずに、空き容量やブラウザの設定を確認してください。';
  }
  const titles = el('div', '', 'list'); form.append(titles);
  field('title', '題', 'text', titles, '必須');
  const { places, peopleSuggestions, showPeople, dateFields, add, chips } = composeMetadata({ el, button, form, controls, field, getDraft: () => draft, persist, feedback, candidates });
  form.append(el('div', '本文', 'sec'));
  const bodies = el('div', '', 'list'); form.append(bodies);
  const body = field('body', '本文', 'textarea', bodies); body.rows = 8;
  const length = el('p', '', 'footnote count');
  const count = () => { length.textContent = `${textLength(body.value)} / 10000 字`; };
  body.addEventListener('input', count); count(); form.append(length);
  form.append(el('div', '写真', 'sec'));
  const photoList = el('div', '', 'list');
  const photoLabel = el('label', '写真を選ぶ', 'cell cell-btn file-cell'); photoLabel.htmlFor = 'memory-photos';
  const file = el('input', '', 'file-input'); file.id = photoLabel.htmlFor; file.type = 'file'; file.accept = 'image/*'; file.multiple = true;
  photoLabel.append(file);
  const previewCell = el('div', '', 'cell block'), previews = el('div', '', 'memory-photos'); previewCell.append(previews); previewCell.hidden = true;
  photoList.append(previewCell, photoLabel);
  const progress = el('p', '', 'footnote'); progress.setAttribute('role', 'status');
  form.append(photoList, el('p', '写真は下書きに残りません', 'footnote'), progress);
  function showPhotos() {
    previews.replaceChildren(); previewCell.hidden = !photos.length;
    photos.forEach((photo, index) => {
      const figure = el('figure', '', 'preview'), image = el('img'); image.src = photo.url; image.alt = `選んだ写真 ${index + 1}`;
      const remove = button('×', () => { urls.revokeObjectURL(photo.url); photos.splice(index, 1); showPhotos(); }, 'preview-remove');
      remove.disabled = submitting; remove.setAttribute('aria-label', `写真 ${index + 1} を外す`); figure.append(image, remove); previews.append(figure);
    });
  }
  function clearPhotos() { for (const photo of photos) urls.revokeObjectURL(photo.url); photos.length = 0; showPhotos(); }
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
  function discardDraft() {
    if (!active || selecting || submitting || !entries.saveDraft(null)) return;
    draft = memoryDraft({}, now());
    for (const [key, control] of Object.entries(controls)) control.value = draft[key];
    clearPhotos(); places.replaceChildren(); peopleSuggestions.replaceChildren(); showPeople(); dateFields(); count(); feedback.textContent = '';
  }
  const discard = button('下書きを捨てる', () => ask({
    title: '下書きを捨てますか？', message: '選んだ写真も外れます',
    buttons: [{ label: 'キャンセル', style: 'cancel' }, { label: '捨てる', style: 'destructive', onClick: discardDraft }],
  }), 'cell cell-btn destructive');
  const discardList = el('div', '', 'list'); discardList.append(discard);
  form.addEventListener('submit', async event => {
    event.preventDefault(); if (selecting || submitting) return;
    for (const [key, control] of Object.entries(controls)) draft[key] = control.value;
    submitting = true; lock(); feedback.textContent = '';
    try {
      await submitMemory(draft, photos.map(photo => photo.blob), message => {
        if (active) progress.textContent = message; else notify(message);
      });
      if (active) navigate('list');
    } catch (error) { if (active) feedback.textContent = errorMessage(error); else announce(errorMessage(error)); }
    finally { submitting = false; if (active) lock(); }
  });
  form.append(discardList); main.append(form);
  return () => { active = false; clearPhotos(); };
}
