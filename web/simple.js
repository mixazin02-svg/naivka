'use strict';
// Простой режим: одна кнопка и выбор «Обход блокировок / VPN / Оба». Остальной интерфейс спрятан
// целиком. Сеть устроена как обычно: выбор включает «Только zapret», zapret вместе с сервером или
// только сервер (simple_mode.go). Прежние настройки Naivka запоминает и возвращает при выходе.
// Под рукой — выбор сервера, способ обхода zapret и короткие «Настройки» с самым нужным.
const NaivkaSimple = (() => {
  const USES = [['zapret', 'Обход блокировок'], ['vpn', 'VPN'], ['both', 'Оба']];
  const ABOUT = {
    zapret: 'YouTube, Discord и сайты из списков zapret — без сервера. Остальное как обычно.',
    vpn: 'Заблокированное — через ваш сервер, российские сайты — напрямую.',
    both: 'YouTube и Discord — через zapret, остальное заблокированное — через сервер.',
  };
  const TITLE = { on: 'Работает', off: 'Выключено', wait: 'Подключаюсь…', err: 'Не получилось', blocked: 'Восстанавливаю связь…', revive: 'Восстанавливаю связь…' };
  let box = null, switching = false, sig = '', applyAt = 0;

  const active = () => !!(S && S.simple && S.simple.enabled);
  const use = () => (S && S.simple && S.simple.use) || (S && S.servers.length ? 'both' : 'zapret');
  const needsServer = u => u !== 'zapret';
  const needsZapret = u => u !== 'vpn';
  const zapretInfo = () => (typeof AD !== 'undefined' && AD && AD.zapret) || null;

  // Вход и выход перезагружают окно: обычный интерфейс собирается заново из настроек на диске.
  // Было подключено — подключаемся снова уже в новом режиме.
  async function switchMode(enabled, u, openView) {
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
        if (openView) sessionStorage.setItem('naivka-view', openView);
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
      }
      if (needElevation() && (needsZapret(u) || S.mode === 'tun')) {
        // Права администратора: Naivka перезапустится с правами и сразу подключится.
        if (u === 'zapret') S.zapret.enabled = true;
        save(0);
        if (!await saveNow()) return;
        await elevateFor(needsZapret(u) ? 'zapret' : 'tun', true);
        return;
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

  async function addLinks(input, err, done) {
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
      if (done) done(); else toast('Сервер добавлен — нажмите кнопку');
    } catch (e) { err.textContent = e.message.split('\n')[0]; }
  }

  // «Не работает?»: понятные шаги вместо полной диагностики.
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
        needsServer(u) && S.servers.length ? step('Проверить сервер', 'Naivka найдёт, на каком шаге обрывается связь, и скажет, что делать.', 'Проверить', async () => {
          diagnoseServer(serverById(currentServer().id) || serverById(S.selected) || S.servers[0]);
        }) : null,
        needsZapret(u) && zapretInfo()?.installed ? step('Подобрать обход заново', 'Если не открываются YouTube или Discord: Naivka по очереди проверит способы обхода и оставит рабочий. Это пара минут.', 'Подобрать', async () => {
          try { await api('/api/zapret/pick', { full: false }); toast('Подбираю способ обхода — пара минут'); } catch (e) { toast(e.message.split('\n')[0], true); }
        }) : null,
        step('Проверить соединение', 'Naivka проверит сеть, DNS и серверы и скажет, что не так. Ничего не меняет без вашего согласия.', 'Проверить', async () => {
          openDialog(h('h2', null, 'Проверка соединения'), viewRepair());
        })),
      h('div', { class: 'row end mt' }, h('button', { class: 'btn', onclick: () => dlg.close() }, 'Закрыть')));
  }

  const delayTag = ms => h('span', { class: 'delay ' + (ms < 300 ? 'good' : ms < 800 ? 'mid' : 'bad') }, `${ms} мс`);

  // Поле «вставьте ссылку»: на главном экране, пока серверов нет, и в окне выбора сервера.
  function pasteBox(done) {
    const input = h('textarea', { class: 'simple-paste', rows: 2, spellcheck: 'false', 'aria-label': 'Ссылка на сервер или подписку', placeholder: 'Вставьте ссылку на сервер или подписку (Ctrl+V)' });
    const err = h('p', { class: 'hint simple-err', role: 'status' });
    input.addEventListener('paste', () => setTimeout(() => addLinks(input, err, done), 50));
    return h('div', { class: 'simple-add' }, input,
      h('div', { class: 'row' }, h('button', { class: 'btn primary', onclick: () => addLinks(input, err, done) }, 'Добавить'),
        h('span', { class: 'hint' }, 'Ссылку даёт тот, у кого вы взяли VPN.')), err);
  }

  function serverLine(u) {
    if (!needsServer(u)) return null;
    if (!S.servers.length) return pasteBox();
    const pick = (cls, ...kids) => h('button', { type: 'button', class: 'simple-line simple-pick' + cls, onclick: serverDialog, title: 'Выбрать сервер' },
      ...kids, h('span', { class: 'simple-change' }, 'Сменить'));
    if (ST && ST.failover) return pick(' warn', h('span', null, 'Основной сервер не отвечает, работаю через запасной:'), h('b', null, ST.failover.to));
    const on = phase() === 'on';
    if (!on && S.selected === 'auto') return pick('', h('span', null, 'Сервер выберется сам'));
    const cs = on ? currentServer() : (serverById(S.selected) || {});
    const tag = PX && (PX.selected === 'auto' ? PX.autoNow : PX.selected);
    const ms = on && PX && PX.delays && tag ? PX.delays[tag] : null;
    const f = splitFlag(cs.name || '');
    return pick('', f.cc ? flag(f.cc) : null, h('span', null, f.name || cs.name || 'Сервер'),
      on && S.selected === 'auto' ? h('small', { class: 'hint' }, 'автовыбор') : null, ms ? delayTag(ms) : null);
  }

  // Выбор сервера: «Автоматически» или любой свой. Подключено — Naivka переключится сразу.
  function serverDialog() {
    let dlg, testing = false, last = '';
    const list = h('div', { class: 'simple-servers', role: 'radiogroup', 'aria-label': 'Сервер' });
    const testBtn = h('button', { class: 'btn', onclick: async () => {
      if (testing) return;
      testing = true; testBtn.disabled = true; fill();
      try { await testServers(''); } finally { testing = false; testBtn.disabled = false; fill(); }
    } }, 'Проверить скорость');
    const row = (id, title, sub, extra) => h('button', { type: 'button', class: 'simple-srv', role: 'radio', 'aria-checked': String(S.selected === id), onclick: () => choose(id) },
      h('span', { class: 'simple-srv-name' }, ...title), sub ? h('small', { class: 'hint' }, sub) : null, extra || null);
    function fill() {
      const order = typeof serverOrder === 'function' ? serverOrder() : S.servers;
      const next = JSON.stringify([S.selected, testing, order.map(sv => [sv.id, sv.name, delayFor(sv.id)])]);
      if (next === last) return;
      last = next;
      list.replaceChildren(
        row('auto', [h('b', null, 'Автоматически')], 'Самый быстрый из ваших серверов. Перестанет отвечать — Naivka возьмёт другой.'),
        ...order.map(sv => {
          const f = splitFlag(sv.name || '');
          const d = delayFor(sv.id);
          const ms = d && d.pending ? h('span', { class: 'hint' }, '…') : d && d.ms ? delayTag(d.ms) : d && d.error ? h('span', { class: 'delay bad' }, 'нет ответа') : null;
          return row(sv.id, [f.cc ? flag(f.cc) : null, h('b', null, f.name || sv.name || sv.host)], null, ms);
        }));
    }
    async function choose(id) {
      if (id === S.selected) { dlg.close(); return; }
      const was = S.selected;
      S.selected = id;
      fill();
      try { await api('/api/select', { id }); PXAt = 0; await refreshProxies(); }
      catch (e) { S.selected = was; fill(); toast(e.message.split('\n')[0], true); return; }
      sig = '';
      paint();
      dlg.close();
      toast(id === 'auto' ? 'Сервер будет выбираться сам' : 'Сервер выбран');
    }
    fill();
    const timer = setInterval(fill, 500);
    dlg = openDialog(h('h2', null, 'Сервер'), list,
      more('Добавить сервер', '', pasteBox(() => { last = ''; fill(); toast('Сервер добавлен'); })),
      h('div', { class: 'row end mt' },
        h('button', { class: 'btn link', onclick: () => {
          const sv = serverById(S.selected) || serverById(currentServer().id) || S.servers[0];
          dlg.close();
          Invites.make({ ids: [sv.id] }, sv.name || sv.host);
        } }, 'Пригласить друга'),
        testBtn, h('button', { class: 'btn primary', onclick: () => dlg.close() }, 'Готово')));
    dlg.classList.add('simple-dialog');
    dlg.addEventListener('close', () => clearInterval(timer));
  }

  // Способ обхода zapret и пара понятных переключателей вместо всей карточки zapret.
  function zapretDialog() {
    const z = zapretInfo();
    if (!z) return;
    let dlg;
    const zs = S.zapret;
    const names = (z.strategies || []).length ? z.strategies : [zs.strategy || z.strategy].filter(Boolean);
    const canPick = !needElevation();
    const toggle = (checked, title, text, set) => h('label', { class: 'check' },
      h('input', { type: 'checkbox', checked, onchange: e => { set(e.target.checked); save(0); sig = ''; } }),
      h('span', null, h('b', null, title), h('small', null, text)));
    dlg = openDialog(h('h2', null, 'Обход блокировок'),
      h('p', { class: 'hint' }, 'zapret обходит замедление YouTube, Discord и сайтов из своих списков — без сервера.'),
      h('label', { class: 'field' }, h('span', null, 'Способ обхода'),
        h('select', { disabled: !!(z.pick && z.pick.active), onchange: e => { S.zapret.strategy = e.target.value; save(0); sig = ''; } },
          names.map(n => h('option', { value: n, selected: n === (zs.strategy || z.strategy) }, n))),
        h('small', { class: 'hint' }, 'Не знаете, какой выбрать, — нажмите «Подобрать»: Naivka проверит способы по очереди и оставит рабочий.')),
      h('div', { class: 'row' },
        h('button', { class: 'btn', disabled: !canPick || !!(z.pick && z.pick.active), onclick: async () => {
          dlg.close();
          try { await api('/api/zapret/pick', { full: false }); toast('Подбираю способ обхода — пара минут'); } catch (e) { toast(e.message.split('\n')[0], true); }
          refreshAddons();
        } }, 'Подобрать'),
        canPick ? null : h('span', { class: 'hint' }, 'Нужны права администратора: включите обход кнопкой, Windows спросит разрешение.')),
      toggle(zs.gameFilter && zs.gameFilter !== 'off', 'Режим для игр', 'Обход и для игр. Античиты иногда ругаются — включайте, только если нужно.', v => { S.zapret.gameFilter = v ? 'all' : 'off'; }),
      toggle(zs.ipset === 'loaded', 'Расширенный список адресов', 'Список IP от Flowseal. Помогает, если сайт из списков всё равно не открывается.', v => { S.zapret.ipset = v ? 'loaded' : 'none'; }),
      needsServer(use()) && toggle(zs.fallback !== false, 'Подстраховка сервером', 'Перестанет открываться YouTube или Discord — через сервер временно пойдёт только то, что не открывается. Выключите, если хотите, чтобы они всегда шли только через zapret.', v => { S.zapret.fallback = v; }),
      h('div', { class: 'row end mt' },
        z.latest && z.installed && z.installed !== z.latest ? h('button', { class: 'btn', disabled: !!z.busy, onclick: () => { dlg.close(); installZapret(); } }, `Обновить до ${z.latest}`) : null,
        h('button', { class: 'btn primary', onclick: () => dlg.close() }, 'Готово')));
    dlg.classList.add('simple-dialog');
  }

  // Короткие настройки: то, что чаще всего хотят поменять. Остальное — в «Все настройки».
  function settingsDialog() {
    let dlg;
    const row = (title, control) => h('div', { class: 'simple-set-row' }, h('span', null, title), control);
    const tun = h('label', { class: 'check' },
      h('input', { type: 'checkbox', checked: S.mode === 'tun', onchange: async e => {
        S.mode = e.target.checked ? 'tun' : 'proxy';
        save(0);
        if (S.mode === 'tun' && needElevation() && phase() === 'on') { if (await saveNow()) await elevateFor('tun'); }
      } }),
      h('span', null, h('b', null, 'VPN для всех программ'), h('small', null, 'Не только браузер, но и игры, Discord и программы, которые не слушают системный прокси. Нужны права администратора — Windows спросит разрешение.')));
    dlg = openDialog(h('h2', null, 'Настройки'),
      row('Оформление', segmented([['pereval', 'Перевал'], ['dark', 'Тёмная'], ['atlas', 'Светлая']], () => S.theme, v => { S.theme = v; save(); applyTheme(); }, 'Оформление')),
      row('Язык · Language', segmented([['ru', 'Русский'], ['en', 'English']], () => S.lang === 'en' ? 'en' : 'ru', async v => {
        if ((S.lang === 'en' ? 'en' : 'ru') === v) return;
        S.lang = v; save(0); if (!await saveNow()) return;
        try { localStorage.setItem('naivka-lang', v); } catch (_) { /* загрузим из настроек */ }
        location.reload();
      }, 'Язык')),
      window.NAIVKA_HOST ? check('autoStart', 'Запускать вместе с Windows', 'Naivka запустится в трее без окна.') : null,
      check('autoConnect', 'Включаться при запуске Naivka', 'Как в прошлый раз: обход и VPN заработают сами.'),
      tun,
      check('killSwitch', 'Не пускать мимо VPN', 'Если связь с сервером пропадёт, заблокированные сайты не откроются напрямую, пока Naivka не подключится снова.'),
      check('adBlock', 'Блокировать рекламу и трекеры', 'Баннеры, счётчики и рекламные сети. Рекламу в видео YouTube так не убрать.'),
      window.NAIVKA_HOST ? check('notify', 'Уведомления Windows', 'О сбоях и восстановлении связи.') : null,
      h('div', { class: 'row end mt' },
        h('button', { class: 'btn link', onclick: () => { dlg.close(); switchMode(false, '', 'settings'); } }, 'Все настройки'),
        h('button', { class: 'btn primary', onclick: () => dlg.close() }, 'Готово')));
    dlg.classList.add('simple-dialog');
  }

  // Настройке нужно переподключение (режим TUN, защита от утечек, реклама) — в простом режиме нет
  // кнопки «Переподключить», поэтому Naivka переподключается сама, не чаще раза в 15 секунд.
  function autoApply() {
    if (!ST || !ST.needsRestart || phase() !== 'on' || switching || Date.now() - applyAt < 15000) return;
    if (S.mode === 'tun' && needElevation()) return;
    applyAt = Date.now();
    reconnect();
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
      const via = S.zapret.fallback !== false && phase() === 'on';
      return h('div', { class: 'simple-line warn' }, h('span', null, zapretTrouble(z), via ? ' Пока через сервер.' : ''),
        via ? h('button', { class: 'btn small', onclick: () => api('/api/zapret/restore', {}).then(() => { toast('Сайты zapret снова идут напрямую'); refreshAddons(); }).catch(e => toast(e.message.split('\n')[0], true)) }, 'Вернуть на zapret') : null,
        h('button', { class: 'btn small', onclick: () => api('/api/zapret/pick', { full: false }).then(refreshAddons).catch(e => toast(e.message.split('\n')[0], true)) }, 'Подобрать обход'));
    }
    const name = S.zapret.strategy || z.strategy;
    return h('button', { type: 'button', class: 'simple-line simple-pick', onclick: zapretDialog, title: 'Настроить обход' },
      h('span', { class: 'hint' }, 'Способ обхода:'), h('span', null, name || 'по умолчанию'), h('span', { class: 'simple-change' }, 'Настроить'));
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
          h('button', { class: 'btn', id: 'simpleSettings', onclick: settingsDialog }, 'Настройки'),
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
    autoApply();
    const z = zapretInfo();
    const next = JSON.stringify([p, u, switching, S.servers.length, S.selected, S.zapret.strategy, ST.failover || null, PX && PX.autoNow, PX && PX.selected,
      PX && PX.delays && PX.delays[PX.selected === 'auto' ? PX.autoNow : PX.selected], z && [z.installed, z.busy, z.running, z.degradedYt, z.degradedDc, z.strategy, z.pick && z.pick.active], S.zapret.fallback]);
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

  return { active, apply, press, update: paint, resume, enter: u => switchMode(true, u), exit: () => switchMode(false),
    servers: serverDialog, zapret: zapretDialog, settings: settingsDialog };
})();
window.NaivkaSimple = NaivkaSimple;
