// PWA の見た目の部品の動き（依存なし・ES モジュール）。2026-12-29 DanceSongList の app.js から抜き出した。
// アプリへ写して import { el, openSheet, openAlert, toast, segment, switchEl } from './ui.js' で使う。
// ページには <div id="layer"></div> と <div id="toast" class="toast" role="status" aria-live="polite"></div> を置く。

// 要素を作る。props の class・text・on〇〇（イベント）・value/checked/disabled/hidden はそのまま、ほかは属性
export function el(tag, props = {}, ...children) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k === 'text') n.textContent = v;
    else if (k.startsWith('on') && typeof v === 'function') n.addEventListener(k.slice(2), v);
    else if (k === 'value' || k === 'checked' || k === 'disabled' || k === 'hidden') n[k] = v;
    else n.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    n.append(c instanceof Node ? c : String(c)); // 文字はテキストノードになる（HTML として読まない）
  }
  return n;
}

const layer = () => document.getElementById('layer') || document.body;

// ---- 知らせ（数秒で消える） ----
let toastTimer = null;
export function toast(message, ms = 3800) {
  const t = document.getElementById('toast');
  if (!t) return;
  t.textContent = message;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

// ---- 下から出るシート ----
// left / right: { label, onClick, bold?, disabled? }。戻り値の close() で閉じる。背景を押す・つまみを下へ引くと閉じる
// beforeClose: 背景・つまみ・close() で閉じる前に呼ぶ。false を返すと閉じない（書きかけの確かめ用）。close(true) は確かめずに閉じる
const openSheets = [];
export function openSheet({ title, left, right, body, onClose, beforeClose, className = '' }) {
  const titleEl = el('b', { class: 'nav-title', text: title });
  const leftBtn = left ? el('button', { class: 'nav-btn', type: 'button', onclick: () => left.onClick() }, left.label) : el('span');
  const rightBtn = right
    ? el('button', { class: `nav-btn ${right.bold ? 'bold' : ''}`, type: 'button', disabled: right.disabled, onclick: () => right.onClick() }, right.label)
    : el('span');
  const sheet = el('div', { class: `sheet ${className}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    el('div', { class: 'grab', 'aria-hidden': 'true' }),
    el('div', { class: 'nav sheet-nav' }, leftBtn, titleEl, rightBtn),
    el('div', { class: 'sheet-body' }, body));
  const wrap = el('div', { class: 'sheet-wrap' }, el('div', { class: 'backdrop', onclick: () => api.close() }), sheet);
  layer().append(wrap);

  // つまみ・見出しを下へ引くと閉じる（ボタンの上から始めたときは引かない）
  let drag = null;
  const setY = (y) => { sheet.style.transition = y ? 'none' : ''; sheet.style.transform = y ? `translateY(${y}px)` : ''; };
  for (const z of [sheet.querySelector('.grab'), sheet.querySelector('.sheet-nav')]) {
    z.addEventListener('pointerdown', (e) => {
      if (e.target.closest && e.target.closest('button')) return;
      drag = { y: e.clientY, t: Date.now(), dy: 0, id: e.pointerId };
      try { z.setPointerCapture(e.pointerId); } catch { /* なくても動く */ }
    });
    z.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      drag.dy = Math.max(0, e.clientY - drag.y);
      setY(drag.dy);
    });
    const end = (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const { dy, t } = drag;
      drag = null;
      setY(0);
      if (dy > 110 || (dy > 30 && dy / Math.max(1, Date.now() - t) > 0.6)) api.close();
    };
    z.addEventListener('pointerup', end);
    z.addEventListener('pointercancel', end);
  }

  document.documentElement.classList.add('sheet-open');
  requestAnimationFrame(() => requestAnimationFrame(() => wrap.classList.add('open')));
  let closed = false;
  const api = {
    wrap, sheet, titleEl, leftBtn, rightBtn,
    close(force = false) {
      if (closed) return;
      if (!force && beforeClose && beforeClose() === false) return;
      closed = true;
      if (onClose) onClose();
      wrap.classList.remove('open');
      wrap.classList.add('closing'); // 閉じかけの間は押せない
      const i = openSheets.indexOf(api);
      if (i >= 0) openSheets.splice(i, 1);
      if (!openSheets.length) document.documentElement.classList.remove('sheet-open');
      setTimeout(() => wrap.remove(), 300);
    },
  };
  openSheets.push(api);
  return api;
}
export function closeAllSheets() { [...openSheets].forEach((s) => s.close()); }

// ---- 確かめの表示 ----
// buttons: [{ label, style: 'cancel' | 'destructive' | '', onClick }]。3 つ以上は縦に並ぶ
export function openAlert({ title, message, buttons }) {
  buttons = buttons.filter(Boolean);
  let wrap;
  const close = () => wrap.remove();
  const box = el('div', { class: 'alert', role: 'alertdialog', 'aria-modal': 'true', 'aria-label': title },
    el('div', { class: 'alert-text' }, el('b', { text: title }), message ? el('p', { text: message }) : null),
    el('div', { class: `alert-btns ${buttons.length > 2 ? 'stack' : ''}` },
      buttons.map((b) => el('button', {
        type: 'button', class: `alert-btn ${b.style || ''}`,
        onclick: () => { close(); if (b.onClick) b.onClick(); },
      }, b.label))));
  wrap = el('div', { class: 'alert-wrap' }, box);
  layer().append(wrap);
  const first = box.querySelector('.alert-btn');
  if (first) first.focus();
}

// 削除の確かめ（よく使う形）
export function confirmDelete(name, onDelete) {
  openAlert({
    title: `「${name}」を削除しますか？`,
    message: 'この操作は取り消せません',
    buttons: [{ label: 'キャンセル', style: 'cancel' }, { label: '削除', style: 'destructive', onClick: onDelete }],
  });
}

// ---- セグメント ----
// items: [{ value, label, count? }]。押すと onChange(value)。戻り値の set(value) で外から切り替える
export function segment({ items, value, onChange, label = '' }) {
  const root = el('div', { class: 'seg', role: 'group', 'aria-label': label });
  const draw = () => {
    root.replaceChildren(...items.map((it) => el('button', {
      type: 'button', class: `seg-item ${it.value === value ? 'on' : ''}`, 'aria-pressed': String(it.value === value),
      onclick: () => { if (it.value === value) return; value = it.value; draw(); if (onChange) onChange(value); },
    }, el('span', { class: 'seg-label', text: it.label }), it.count !== undefined ? el('span', { class: 'seg-count', text: String(it.count) }) : null)));
  };
  draw();
  return { root, set(v) { value = v; draw(); }, setItems(next) { items = next; draw(); } };
}

// ---- スイッチ ----
export function switchEl({ checked = false, label = '', onChange }) {
  const b = el('button', { type: 'button', class: 'switch', role: 'switch', 'aria-checked': String(checked), 'aria-label': label });
  b.addEventListener('click', () => {
    checked = !checked;
    b.setAttribute('aria-checked', String(checked));
    if (onChange) onChange(checked);
  });
  return b;
}
