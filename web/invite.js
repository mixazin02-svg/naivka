'use strict';
// Приглашения: сервер другу одной ссылкой naivka://invite/… . Получатель открывает её или вставляет
// сообщение в любое место Naivka (Ctrl+V), видит, что именно добавится, и подтверждает.
const Invites = (() => {
  const RE = /naivka:\/\/invite\/[A-Za-z0-9_-]+/i;
  let shown = '';

  const message = (from, r) => [from ? from + ' ' + tr('приглашает вас в Naivka') : tr('Приглашение в Naivka'),
    tr('1. Скачайте и откройте Naivka:') + ' ' + r.download, tr('2. Скопируйте это сообщение целиком и нажмите Ctrl+V в окне Naivka.'), r.invite].join('\n');

  // Окно «Пригласить друга»: what — { ids: [...] } для своих серверов или { links: [...] } для входа друга.
  function make(what, title) {
    let simple = true, timer = 0, run = 0;
    const text = h('textarea', { class: 'invite-text', readonly: true, rows: 6, spellcheck: 'false', 'aria-label': 'Приглашение' });
    const err = h('p', { class: 'err-text', role: 'status' });
    const name = h('input', { type: 'text', maxlength: 40, autocomplete: 'off', placeholder: 'Например, Аня', oninput: () => { clearTimeout(timer); timer = setTimeout(build, 250); } });
    const copy = h('button', { class: 'btn primary', disabled: true, onclick: async () => {
      try { await navigator.clipboard.writeText(text.value); toast('Приглашение скопировано — отправьте его другу'); } catch (_) { text.select(); toast('Не удалось скопировать', true); }
    } }, 'Скопировать приглашение');
    async function build() {
      const n = ++run;
      copy.disabled = true;
      try {
        const r = await api('/api/invite', { ...what, name: name.value, simple });
        if (n !== run) return;
        text.value = message(name.value.trim(), r);
        err.textContent = '';
        copy.disabled = false;
      } catch (e) { if (n === run) { text.value = ''; err.textContent = e.message.split('\n')[0]; } }
    }
    const dlg = openDialog(h('h2', null, 'Пригласить друга'), title ? h('p', { class: 'hint' }, title) : null,
      h('label', { class: 'field' }, h('span', null, 'От кого (необязательно)'), name),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: true, onchange: e => { simple = e.target.checked; build(); } }),
        h('span', null, h('b', null, 'Предложить простой режим'), h('small', null, 'У друга будет одна кнопка вместо всех настроек.'))),
      text, err,
      h('p', { class: 'hint' }, what.ids ? 'Друг получит тот же вход, что и у вас. Отправляйте только тем, кому доверяете: ключи внутри сообщения.' : 'Это личный вход друга: отключить его можно в разделе «Свой сервер». Ключи внутри сообщения — отправляйте его лично.'),
      h('div', { class: 'row end mt' }, h('button', { class: 'btn', onclick: () => dlg.close() }, 'Закрыть'), copy));
    dlg.classList.add('simple-dialog');
    build();
  }

  // Окно у получателя. Ссылку может открыть любой сайт, поэтому без «Добавить» ничего не меняется.
  function ask(inv) {
    if (!inv || inv.id === shown) return;
    shown = inv.id;
    let done = false, simple = inv.simple && !S.servers.length && !window.NaivkaSimple?.active();
    const fresh = inv.servers.some(x => !x.known);
    const err = h('p', { class: 'err-text', role: 'status' });
    const add = h('button', { class: 'btn primary', onclick: async () => {
      add.disabled = true;
      try {
        if (!await saveNow()) { add.disabled = false; return; }
        const r = await api('/api/invite/close', { id: inv.id, accept: true });
        done = true;
        S = r.settings;
        document.querySelectorAll('dialog[open]').forEach(d => d.close());
        document.querySelectorAll('.onb').forEach(x => x.remove());
        try { localStorage.setItem('naivka-guide', '1'); } catch (_) { /* не важно */ }
        if (simple) { await NaivkaSimple.enter(); return; }
        renderServers(); refreshServerGeo(false); updateStatus(); window.NaivkaSimple?.apply();
        toast(r.added ? 'Сервер добавлен — нажмите кнопку' : 'Этот сервер у вас уже есть');
      } catch (e) { err.textContent = e.message.split('\n')[0]; add.disabled = false; }
    } }, fresh ? 'Добавить' : 'Готово');
    const dlg = openDialog(h('h2', null, 'Приглашение'),
      h('p', null, inv.name ? h('b', null, inv.name) : null, inv.name ? ' ' : null, h('span', null, inv.name ? 'делится с вами сервером:' : 'С вами делятся сервером:')),
      h('ul', { class: 'invite-list' }, inv.servers.map(x => h('li', null, h('b', null, x.name || x.host), h('small', { class: 'hint' }, `${x.proto} · ${x.host}`), x.known ? h('small', { class: 'hint' }, 'уже есть') : null))),
      h('p', { class: 'hint' }, 'Через этот сервер пойдёт ваш интернет. Добавляйте, только если знаете, кто прислал приглашение.'),
      window.NaivkaSimple && !NaivkaSimple.active() ? h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: simple, onchange: e => { simple = e.target.checked; } }),
        h('span', null, h('b', null, 'Простой режим'), h('small', null, 'Одна кнопка вместо всех настроек. Вернуть всё можно в любой момент.'))) : null,
      err,
      h('div', { class: 'row end mt' }, h('button', { class: 'btn', onclick: () => dlg.close() }, 'Не добавлять'), add));
    dlg.classList.add('simple-dialog');
    dlg.addEventListener('close', () => { if (!done) { done = true; api('/api/invite/close', { id: inv.id, accept: false }).catch(() => {}); } });
  }

  async function open(text) {
    try { ask(await api('/api/invite/open', { text })); } catch (e) { toast(e.message.split('\n')[0], true); }
  }

  // Вставили сообщение с приглашением — где угодно: на главной, в поле для ссылки, в окне знакомства.
  document.addEventListener('paste', e => {
    const text = (e.clipboardData && e.clipboardData.getData('text')) || '';
    if (!S || MINI || !RE.test(text)) return;
    e.preventDefault();
    e.stopPropagation();
    open(text);
  }, true);

  return { make, ask, open, matches: t => RE.test(t) };
})();
window.Invites = Invites;
