import { matchingCandidates, personError } from './core.mjs';

export function memoryField({ el, form, controls, getDraft, persist, feedback }) {
  const cells = {};
  function field(key, label, type = 'text', parent = form, placeholder = '') {
    const cell = el('label', '', 'cell field');
    const input = el(type === 'textarea' ? 'textarea' : 'input', '', 'field-input');
    input.id = `memory-${key}`; if (type !== 'textarea') input.type = type;
    if (placeholder) input.placeholder = placeholder;
    input.value = getDraft()[key]; controls[key] = input;
    input.addEventListener('input', () => { getDraft()[key] = input.value; persist(); });
    if (type === 'text') input.addEventListener('paste', event => {
      if (/[\r\n\u2028\u2029]/.test(event.clipboardData?.getData('text') || '')) {
        event.preventDefault(); feedback.textContent = `${label}に改行は入れられません。`;
      }
    });
    if (type === 'textarea') { input.setAttribute('aria-label', label); cell.append(input); }
    else cell.append(el('span', label, 'field-label'), input);
    parent.append(cell); cells[key] = cell; return input;
  }
  field.cells = cells;
  return field;
}

export function composeMetadata({ el, button, form, controls, field, getDraft, persist, feedback, candidates }) {
  const cells = field.cells;
  form.append(el('div', '日付', 'sec'));
  const dates = el('div', '', 'list'); form.append(dates);
  const kindCell = el('label', '', 'cell field'), kind = el('select', '', 'field-input'); kind.id = 'memory-dateKind';
  for (const [value, label] of [['day', '1 日'], ['month', '月だけ'], ['range', '期間']]) {
    const option = el('option', label); option.value = value; kind.append(option);
  }
  kind.value = getDraft().dateKind; controls.dateKind = kind;
  kindCell.append(el('span', '選び方', 'field-label'), kind); dates.append(kindCell);
  field('date', '日付', 'date', dates);
  field('month', '月', 'month', dates);
  field('end', '終わり', 'date', dates);
  const raw = el('div', '', 'cell raw-date');
  raw.append(el('span', '日付', 'field-label'), el('span', getDraft().rawDate || '', 'val'),
    button('日付を選び直す', () => { getDraft().dateKind = kind.value = 'day'; dateFields(); persist(); }, 'link-btn'));
  dates.append(raw);
  const dateLabel = cells.date.querySelector('.field-label');
  function dateFields() {
    const value = getDraft().dateKind;
    kindCell.hidden = value === 'raw'; raw.hidden = value !== 'raw';
    cells.date.hidden = value === 'raw' || value === 'month'; cells.month.hidden = value !== 'month'; cells.end.hidden = value !== 'range';
    if (dateLabel) dateLabel.textContent = value === 'range' ? '始まり' : '日付';
  }
  kind.addEventListener('change', () => { getDraft().dateKind = kind.value; dateFields(); persist(); }); dateFields();
  form.append(el('div', '場所と人', 'sec'));
  const where = el('div', '', 'list'); form.append(where);
  const place = field('place', '場所', 'text', where);
  function suggestions(input, values, choose, label) {
    const list = el('div', '', 'chips suggestions'); list.setAttribute('aria-label', label); form.append(list);
    function update() {
      list.replaceChildren();
      for (const value of matchingCandidates(values, input.value)) list.append(button(value, () => { choose(value); list.replaceChildren(); }, 'chip suggestion'));
    }
    input.addEventListener('input', update);
    input.addEventListener('focus', update);
    return list;
  }
  const places = suggestions(place, candidates.places, value => { getDraft().place = place.value = value; persist(); }, '場所の候補');
  const who = el('div', '', 'list'); form.append(who);
  const person = field('person', '一緒にいた人', 'text', who, '名前');
  const peopleSuggestions = suggestions(person, candidates.people, value => { person.value = getDraft().person = value; addPerson(); }, '人の候補');
  const chipCell = el('div', '', 'cell block'), chips = el('div', '', 'chips people-chips'); chipCell.append(chips); who.append(chipCell);
  function showPeople() {
    chips.replaceChildren(); chipCell.hidden = !getDraft().people.length;
    getDraft().people.forEach((name, index) => {
      const chip = el('span', '', 'chip person-chip'), remove = button('×', () => { getDraft().people.splice(index, 1); persist(); showPeople(); }, 'chip-remove');
      remove.setAttribute('aria-label', `${name} を外す`); chip.append(el('span', name), remove); chips.append(chip);
    });
  }
  function addPerson() {
    const error = personError(person.value);
    if (error) { feedback.textContent = error; return; }
    const name = person.value.trim();
    if (!getDraft().people.includes(name)) getDraft().people.push(name);
    getDraft().person = person.value = ''; peopleSuggestions.replaceChildren(); feedback.textContent = ''; persist(); showPeople();
  }
  person.addEventListener('keydown', event => { if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); addPerson(); } });
  const add = button('人を足す', addPerson, 'link-btn'); cells.person.append(add); showPeople();
  return { places, peopleSuggestions, showPeople, dateFields, add, chips };
}
