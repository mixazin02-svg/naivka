'use strict';
// Простой режим: одна кнопка и выбор «Обход блокировок / VPN / Оба». Остальной интерфейс спрятан
// целиком. Сеть устроена как обычно: выбор включает «Только zapret», zapret вместе с сервером или
// только сервер (simple_mode.go). Прежние настройки Naivka запоминает и возвращает при выходе.
const NaivkaSimple = (() => {
  const USES = [['zapret', 'Обход блокировок'], ['vpn', 'VPN'], ['both', 'Оба']];
  const ABOUT = {
    zapret: 'YouTube, Discord и сайты из списков zapret — без сервера. Остальное как обычно.',
    vpn: 'Заблокированное — через ваш сервер, российские сайты — напрямую.',
    both: 'YouTube и Discord — через zapret, остальное заблокированное — через сервер.',
  };
  const TITLE = { on: 'Работает', off: 'Выключено', wait: 'Подключаюсь…', err: 'Не получилось', blocked: 'Восстанавливаю связь…', revive: 'Восстанавливаю связь…' };
  let box = null, switching = false, sig = '';

  const active = () => !!(S && S.simple && S.simple.enabled);
  const use = () => (S && S.simple && S.simple.use) || (S && S.servers.length ? 'both' : 'zapret');
  const needsServer = u => u !== 'zapret';
  const needsZapret = u => u !== 'vpn';
  const zapretInfo = () => (typeof AD !== 'undefined' && AD && AD.zapret) || null;

  // Вход и выход перезагружают окно: обычный интерфейс собирается заново из настроек на диске.
  // Было подключено — подключаемся снова уже в новом режиме.
  async function switchMode(enabled, u) {
    if (switching) return;
    switching = true;
    try {
      const p = phase();
      const was = p === 'on' || p === 'revive' || p === 'blocked' || p === 'wait';
      if (was) await api('/api/disconnect', {});
      S.simple = { ...(S.simple || {}), enabled, use: enabled ? (u || use()) : '' };
      save(0);
      if (!await saveNow()) return;
      try {
        if (was) sessionStorage.setItem('naivka-simple-reconnect', '1');
        if (enabled) localStorage.setItem('naivka-guide', '1');
      } catch (_) { /* не важно */ }
      location.reload();
    } catch (e) {
      toast(e.message.split('\n')[0], true);
    } finally {
      switching = false;
    }
  }

  // Выбор внутри простого режима: без перезагрузки, но с переподключением, если было включено.
  async function choose(u) {
    if (switching || u === use()) return;
    switching = true;
    paint();
    try {
      const was = phase() === 'on';
      if (was) await api('/api/disconnect', {});
      S.simple = { ...S.simple, enabled: true, use: u };
      save(0);
      if (!await saveNow()) return;
      S = await api('/api/settings');
      await refreshState();
      if (was) await press();
    } catch (e) {
      toast(e.message.split('\n')[0], true);
    } finally {
      switching = false;
      paint();
    }
  }

  async function press() {
    const u = use(), p = phase();
    if (p === 'off' || p === 'err') {
      if (needsServer(u) && !S.servers.length) {
        toast('Сначала вставьте ссылку на сервер', true);
        box?.querySelector('.simple-paste')?.focus();
        return;
      }
      if (needsZapret(u)) {
        const z = zapretInfo();
        if (z && !z.installed) { await installZapret(); return; }
        if (needElevation()) {
          // Права администратора: Naivka перезапустится и подключится сама (в простом режиме автоподключение включено).
          if (u === 'zapret') S.zapret.enabled = true;
          save(0);
          if (!await saveNow()) return;
          await elevateFor('zapret');
          return;
        }
      }
    }
    await toggleConnect();
  }

  async function installZapret() {
    try {
      toast('Скачиваю zapret — это минута');
      await api('/api/zapret/install', {});
    } catch (e) { toast(e.message.split('\n')[0], true); }
    await refreshAddons();
    paint();
  }

  async function addLinks(input, err) {
    const text = input.value.trim();
    if (!text) { input.focus(); return; }
    err.textContent = 'Добавляю…';
    try {
      if (/^https?:\/\/\S+$/i.test(text)) {
        // Ссылка на подписку: сразу добавляем с автообновлением.
        if (!await saveNow()) return;
        const pre = await api('/api/subscriptions/preview', { url: text, name: '', auto: true, client: '' });
        const r = await api('/api/subscriptions/add', { token: pre.token });
        SubscriptionsUI.adopt(r.settings);
      } else {
        if (!await saveNow()) return;
        const res = await api('/api/import', { text });
        if (!res.added) { err.textContent = 'Не похоже на ссылку на сервер. Нужна та, что начинается с vless://, naive+https://, hysteria2:// и т. п.'; return; }
        S = res.settings;
      }
      input.value = '';
      err.textContent = '';
      sig = '';
      paint();
      toast('Сервер добавлен — нажмите кнопку');
    } catch (e) { err.textContent = e.message.split('\n')[0]; }
  }

  // «Не работает?»: три понятных шага вместо полной диагностики.
  function trouble() {
    const u = use();
    let dlg;
    const step = (title, text, label, action) => h('li', null, h('b', null, title), h('p', { class: 'hint' }, text),
      h('button', { class: 'btn small', onclick: async () => { dlg.close(); await action(); } }, label));
    dlg = openDialog(h('h2', null, 'Не работает?'),
      h('ol', { class: 'simple-steps' },
        step('Переподключиться', 'Помогает чаще всего: Naivka заново выберет самый быстрый сервер.', 'Переподключить', async () => {
          if (phase() === 'on') await reconnect(); else await press();
        }),
        needsZapret(u) && zapretInfo()?.installed ? step('Подобрать обход заново', 'Если не открываются YouTube или Discord: Naivka по очереди проверит способы обхода и оставит рабочий. Это пара минут.', 'Подобрать', async () => {
          try { await api('/api/zapret/pick', { full: false }); toast('Подбираю способ обхода — пара минут'); } catch (e) { toast(e.message.split('\n')[0], true); }
        }) : null,
        step('Проверить соединение', 'Naivka проверит сеть, DNS и серверы и скажет, что не так. Ничего не меняет без вашего согласия.', 'Проверить', async () => {
          openDialog(h('h2', null, 'Проверка соединения'), viewRepair());
        })),
      h('div', { class: 'row end mt' }, h('button', { class: 'btn', onclick: () => dlg.close() }, 'Закрыть')));
  }

  function serverLine(u) {
    if (!needsServer(u)) return null;
    if (!S.servers.length) {
      const input = h('textarea', { class: 'simple-paste', rows: 2, spellcheck: 'false', 'aria-label': 'Ссылка на сервер или подписку', placeholder: 'Вставьте ссылку на сервер или подписку (Ctrl+V)' });
      const err = h('p', { class: 'hint simple-err', role: 'status' });
      input.addEventListener('paste', () => setTimeout(() => addLinks(input, err), 50));
      return h('div', { class: 'simple-add' }, input,
        h('div', { class: 'row' }, h('button', { class: 'btn primary', onclick: () => addLinks(input, err) }, 'Добавить'),
          h('span', { class: 'hint' }, 'Ссылку даёт тот, у кого вы взяли VPN.')), err);
    }
    if (ST && ST.failover) return h('p', { class: 'simple-line warn' }, h('span', null, 'Основной сервер не отвечает, работаю через запасной:'), h('b', null, ST.failover.to));
    const cs = currentServer();
    const tag = PX && (PX.selected === 'auto' ? PX.autoNow : PX.selected);
    const ms = PX && PX.delays && tag ? PX.delays[tag] : null;
    const f = splitFlag(cs.name || '');
    const fl = f.cc ? flag(f.cc) : null;
    const name = phase() === 'on' ? (f.name || cs.name) : 'Сервер выберется сам';
    return h('p', { class: 'simple-line' }, fl, h('span', null, name), ms && phase() === 'on' ? h('span', { class: 'delay ' + (ms < 300 ? 'good' : ms < 800 ? 'mid' : 'bad') }, `${ms} мс`) : null);
  }

  function zapretLine(u) {
    if (!needsZapret(u)) return null;
    const z = zapretInfo();
    if (!z) return null;
    if (!z.installed) {
      return h('div', { class: 'simple-line' }, h('span', null, z.busy ? 'Скачиваю zapret…' : 'Для обхода блокировок нужен zapret'),
        z.busy ? null : h('button', { class: 'btn small', onclick: installZapret }, 'Установить'));
    }
    if (z.pick && z.pick.active) return h('p', { class: 'simple-line' }, 'Подбираю способ обхода…');
    if (z.running && z.degraded) {
      return h('div', { class: 'simple-line warn' }, h('span', null, 'YouTube и Discord не открываются'),
        h('button', { class: 'btn small', onclick: () => api('/api/zapret/pick', { full: false }).then(refreshAddons).catch(e => toast(e.message.split('\n')[0], true)) }, 'Подобрать обход'));
    }
    return null;
  }

  function subtitle(p, u) {
    if (switching) return 'Переключаю…';
    if (p === 'on') return ABOUT[u];
    if (p === 'off') return needsServer(u) && !S.servers.length ? 'Добавьте сервер, и можно включать.' : 'Нажмите на кнопку, чтобы включить.';
    if (p === 'wait') return 'Это несколько секунд.';
    if (p === 'err') return 'Нажмите «Не работает?» — Naivka подскажет, что делать.';
    return 'Связь пропала. Naivka подключится снова сама.';
  }

  function render() {
    const power = powerButton('simplePower');
    power.removeEventListener('click', toggleConnect);
    power.addEventListener('click', press);
    box.replaceChildren(
      h('div', { class: 'simple-in' },
        h('div', { class: 'simple-power' }, power),
        h('h1', { class: 'simple-title', id: 'simpleTitle' }),
        h('p', { class: 'simple-sub', id: 'simpleSub' }),
        h('div', { class: 'simple-uses', id: 'simpleUses' }),
        h('div', { class: 'simple-info', id: 'simpleInfo' }),
        h('div', { class: 'simple-foot' },
          h('button', { class: 'btn', onclick: trouble }, 'Не работает?'),
          h('button', { class: 'btn link', onclick: () => switchMode(false) }, 'Все возможности'))));
    sig = '';
  }

  function paint() {
    if (!box || !active() || !ST) return;
    const p = phase(), u = use();
    const power = box.querySelector('#simplePower');
    power.disabled = p === 'wait' || switching;
    power.setAttribute('aria-label', p === 'on' ? 'Выключить' : 'Включить');
    box.querySelector('#simpleTitle').textContent = TITLE[p] || TITLE.off;
    box.querySelector('#simpleSub').textContent = subtitle(p, u);
    const z = zapretInfo();
    const next = JSON.stringify([p, u, switching, S.servers.length, ST.failover || null, PX && PX.autoNow, PX && PX.selected,
      PX && PX.delays && PX.delays[PX.selected === 'auto' ? PX.autoNow : PX.selected], z && [z.installed, z.busy, z.running, z.degraded, z.pick && z.pick.active]]);
    if (next === sig) return;
    const focused = box.querySelector('.simple-paste') === document.activeElement;
    sig = next;
    const uses = box.querySelector('#simpleUses');
    const seg = segmented(USES, use, choose, 'Что включать');
    seg.querySelectorAll('button').forEach(b => { b.disabled = switching; });
    uses.replaceChildren(seg);
    if (!focused) box.querySelector('#simpleInfo').replaceChildren(...[serverLine(u), zapretLine(u)].filter(Boolean));
  }

  function apply() {
    const on = active();
    document.body.classList.toggle('simple-mode', on);
    box = box || document.getElementById('simple');
    if (!box) return;
    box.hidden = !on;
    if (!on) { box.replaceChildren(); return; }
    if (!box.firstChild) render();
    paint();
  }

  // После перезагрузки: если до переключения было подключено, включаем снова.
  async function resume() {
    let again = false;
    try { again = sessionStorage.getItem('naivka-simple-reconnect') === '1'; sessionStorage.removeItem('naivka-simple-reconnect'); } catch (_) { /* не важно */ }
    if (!again) return;
    if (active()) await press(); else await toggleConnect();
  }

  return { active, apply, press, update: paint, resume, enter: u => switchMode(true, u), exit: () => switchMode(false) };
})();
window.NaivkaSimple = NaivkaSimple;
