import { matchingCandidates, personError } from './core.mjs';

export function memoryField({ el, form, controls, getDraft, persist, feedback }) {
  return function field(key, label, type = 'text', parent = form) {
    const caption = el('label', label); caption.htmlFor = `memory-${key}`;
    const input = el(type === 'textarea' ? 'textarea' : 'input');
    input.id = caption.htmlFor; if (type !== 'textarea') input.type = type;
    input.value = getDraft()[key]; controls[key] = input;
    input.addEventListener('input', () => { getDraft()[key] = input.value; persist(); });
    if (type === 'text') input.addEventListener('paste', event => {
      if (/[\r\n\u2028\u2029]/.test(event.clipboardData?.getData('text') || '')) {
        event.preventDefault(); feedback.textContent = `${label}に改行は入れられません。`;
      }
    });
    parent.append(caption, input); return input;
  }
}

export function composeMetadata({ el, button, form, controls, field, getDraft, persist, feedback, candidates }) {
  const kindLabel = el('label', '日付の選び方'); kindLabel.htmlFor = 'memory-dateKind';
  const kind = el('select'); kind.id = kindLabel.htmlFor;
  for (const [value, label] of [['day', '1 日'], ['month', '月だけ（日は覚えていない）'], ['range', '期間']]) {
    const option = el('option', label); option.value = value; kind.append(option);
  }
  kind.value = getDraft().dateKind; controls.dateKind = kind;
  const dates = el('div'); form.append(dates); dates.append(kindLabel, kind);
  const dayFields = el('div'), monthFields = el('div'), endFields = el('div');
  field('date', '日付・期間の始まり（必須）', 'date', dayFields);
  field('month', '月（必須）', 'month', monthFields);
  field('end', '期間の終わり（必須）', 'date', endFields);
  dates.append(dayFields, monthFields, endFields);
  function dateFields() { dates.hidden = getDraft().dateKind === 'raw'; raw.hidden = getDraft().dateKind !== 'raw'; dayFields.hidden = getDraft().dateKind === 'month'; monthFields.hidden = getDraft().dateKind !== 'month'; endFields.hidden = getDraft().dateKind !== 'range'; }
  const raw = el('div'); raw.append(el('p', getDraft().rawDate || '', 'meta'), button('日付を選び直す', () => { getDraft().dateKind = kind.value = 'day'; dateFields(); persist(); }));
  form.append(raw);
  kind.addEventListener('change', () => { getDraft().dateKind = kind.value; dateFields(); persist(); }); dateFields();
  const place = field('place', '場所（60 字まで）');
  function suggestions(input, values, choose, label) {
    const list = el('div', '', 'suggestions'); list.setAttribute('aria-label', label); form.append(list);
    function update() {
      list.replaceChildren();
      for (const value of matchingCandidates(values, input.value)) list.append(button(value, () => { choose(value); list.replaceChildren(); }, 'suggestion'));
    }
    input.addEventListener('input', update);
    input.addEventListener('focus', update);
    return list;
  }
  const places = suggestions(place, candidates.places, value => { getDraft().place = place.value = value; persist(); }, '場所の候補');
  const person = field('person', '一緒にいた人（1 人 20 字まで）');
  const peopleSuggestions = suggestions(person, candidates.people, value => { person.value = getDraft().person = value; addPerson(); }, '人の候補');
  const chips = el('div', '', 'people-chips');
  function showPeople() {
    chips.replaceChildren();
    getDraft().people.forEach((name, index) => {
      const chip = el('span', '', 'person-chip'), remove = button('×', () => { getDraft().people.splice(index, 1); persist(); showPeople(); });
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
  const add = button('人を足す', addPerson); form.append(add, chips); showPeople();
  return { places, peopleSuggestions, showPeople, dateFields, add, chips };
}
