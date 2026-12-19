'use strict';
// «Свой сервер»: живое состояние каждого VPS — отвечает ли, что на нём стоит,
// как нагружен, сколько друзей — и короткие действия «добавить» рядом.
// Только уже собранные данные: пинги серверов, последний SSH-отчёт, список друзей.
window.OwnStatus = (() => {
  const busy = new Set();
  const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
  const serversOf = o => (S.servers || []).filter(sv => same(sv.host, o.host));
  const panelsOf = o => (S.panels || []).filter(p => same(p.host, o.host));
  const ago = sec => {
    if (!Number.isFinite(sec)) return '';
    const m = Math.max(0, Math.round((Date.now() / 1000 - sec) / 60));
    return m < 1 ? 'только что' : m < 60 ? m + ' мин назад' : m < 1440 ? Math.round(m / 60) + ' ч назад' : Math.round(m / 1440) + ' д назад';
  };
  const pct = (m, k) => m && m[k + '_total'] > 0 && Number.isFinite(m[k + '_used']) ? Math.round(100 * m[k + '_used'] / m[k + '_total']) : null;
  const check = (r, id) => (r && r.checks || []).find(c => c.id === id);
  // Фоновое наблюдение (own_watch.go): раз в 5 минут — открывается ли хоть один порт сервера.
  let WATCH = {};
  async function loadWatch() {
    try { WATCH = (await api('/api/own/watch')) || {}; paint(); } catch (_) { /* окно ещё не готово */ }
  }

  // Состояние по пингам протоколов: хоть один ответил — сервер жив.
  function health(o) {
    const list = serversOf(o).map(sv => ({ sv, d: delayFor(sv.id), hist: (STATS && STATS.delays && STATS.delays[sv.id]) || [] }));
    const live = list.filter(x => x.d && !x.d.pending && x.d.ms && !x.d.error);
    const dead = list.filter(x => x.d && !x.d.pending && (x.d.error || !x.d.ms));
    const pending = list.some(x => x.d && x.d.pending);
    const cur = typeof currentServer === 'function' ? currentServer() : null;
    const inUse = !!(ST && ST.running && cur && list.some(x => x.sv.id === cur.id));
    const report = (VPS_HISTORY.get(o.id) || []).at(-1);
    let state = 'unknown', word = 'Не проверен';
    if (pending) { state = 'pending'; word = 'Проверяю'; }
    else if (live.length) { state = live.length === list.length ? 'ok' : 'part'; word = live.length === list.length ? 'Работает' : 'Работает частично'; }
    else if (dead.length) { state = 'down'; word = 'Не отвечает'; }
    const W = WATCH[o.id], lastW = W && W.samples && W.samples.at(-1);
    if (state === 'unknown' && W && W.down) { state = 'down'; word = 'Не отвечает'; }
    else if (state === 'unknown' && lastW && lastW.s === 1) { state = 'ok'; word = 'Отвечает'; }
    else if (state === 'unknown' && report) { state = 'ssh'; word = 'SSH доступен'; }
    const best = live.sort((a, b) => a.d.ms - b.d.ms)[0];
    const hist = (best || list.find(x => x.hist.length) || {}).hist || [];
    return { list, live, dead, inUse, state, word, best, hist, report, watch: W };
  }

  function gauge(label, n, title) {
    const v = Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : null;
    const el = h('div', { class: 'os-gauge', 'data-level': v === null ? 'none' : v >= 90 ? 'bad' : v >= 70 ? 'mid' : 'good', title },
      h('span', { class: 'os-gauge-k' }, label),
      h('span', { class: 'os-gauge-bar' }, h('i')),
      h('b', null, v === null ? '—' : v + '%'));
    el.querySelector('i').style.setProperty('--v', (v || 0) / 100);
    return el;
  }

  // Сутки по получасам: зелёный — отвечал всё время, жёлтый — с перебоями, красный — не отвечал.
  const SLOTS = 48, SLOT = 1800;
  function upbar(W) {
    if (!W || !W.samples || !W.samples.length) return null;
    const end = Math.floor(Date.now() / 1000 / SLOT) * SLOT + SLOT;
    const slots = Array.from({ length: SLOTS }, () => [0, 0]);
    for (const x of W.samples) {
      const i = SLOTS - 1 - Math.floor((end - 1 - x.t) / SLOT);
      if (i >= 0 && i < SLOTS && x.s >= 0) { slots[i][1]++; if (x.s === 1) slots[i][0]++; }
    }
    const hhmm = t => new Date(t * 1000).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
    const bar = h('div', { class: 'os-up-bar', role: 'img', 'aria-label': 'Доступность за сутки' },
      slots.map(([up, all], i) => h('i', {
        'data-q': !all ? 'none' : up === all ? 'good' : up ? 'mid' : 'bad',
        title: hhmm(end - (SLOTS - i) * SLOT) + (all ? ` — ответил ${up} из ${all}` : ' — не проверялся'),
      })));
    const since = W.down && W.since ? 'не отвечает с ' + hhmm(W.since) : '';
    return h('div', { class: 'os-up', 'data-down': W.down ? '1' : '' },
      h('span', { class: 'os-up-k' }, '24 ч'), bar,
      h('b', { class: 'num' }, W.uptime >= 0 ? String(W.uptime).replace('.', ',') + '%' : '—'),
      since ? h('small', null, since) : null);
  }

  // Ранние предупреждения (own_alerts.go): UDP у Hysteria2/TUIC, срок сертификата, диск, оплата VPS.
  const day = t => new Date(t * 1000).toLocaleDateString('ru-RU');
  const daysLeft = t => Math.floor((t * 1000 - Date.now()) / 86400000);
  function paidDialog(o) {
    const input = h('input', { type: 'date', value: o.paidUntil || '', 'aria-label': 'Оплачен до' });
    const err = h('div', { class: 'err-text' });
    const save = async date => {
      try { const r = await api('/api/own/paid', { host: o.id, date }); S.ownHosts = r.settings.ownHosts; dlg.close(); paint(true); }
      catch (e) { err.textContent = e.message; }
    };
    const dlg = openDialog(h('h2', null, 'Оплата сервера «' + (o.name || o.host) + '»'),
      h('p', { class: 'hint' }, 'Naivka напомнит за неделю, за три дня и за день до окончания. Дату видно только вам.'),
      h('label', { class: 'field' }, h('span', null, 'Оплачен до'), input), err,
      h('div', { class: 'row end mt' },
        o.paidUntil ? h('button', { class: 'btn', onclick: () => save('') }, 'Не следить') : null,
        h('span', { class: 'spacer' }),
        h('button', { class: 'btn', onclick: () => dlg.close() }, 'Отмена'),
        h('button', { class: 'btn primary', onclick: () => save(input.value) }, 'Сохранить')));
    input.focus();
  }
  function alerts(o, H) {
    const W = H.watch || {}, items = [];
    const byId = new Map(H.list.map(x => [x.sv.id, x.sv]));
    for (const [id, u] of Object.entries(W.udp || {})) {
      const sv = byId.get(id); if (!sv) continue;
      items.push(h('span', { 'data-q': u.ok ? 'good' : 'bad', title: 'Проверка UDP (QUIC) раз в 30 минут, без ключей' },
        protoName(sv) + (u.ok ? ': UDP отвечает' : ': UDP не отвечает')));
    }
    const certs = Object.entries(W.certs || {}).filter(([id]) => byId.has(id)).sort((a, b) => a[1] - b[1]);
    if (certs.length) {
      const [id, t] = certs[0], left = daysLeft(t);
      items.push(h('span', { 'data-q': left < 0 ? 'bad' : left <= 14 ? 'mid' : 'good', title: 'Сертификат «' + byId.get(id).name + '»' },
        left < 0 ? 'сертификат истёк ' + day(t) : 'сертификат до ' + day(t)));
    }
    if (W.disk && W.disk.total > 0) {
      const low = W.disk.free < 2 ** 30 || W.disk.free < 0.05 * W.disk.total;
      if (low) items.push(h('span', { 'data-q': 'bad', title: 'По последнему замеру VPS' }, 'мало места: ' + (W.disk.free / 2 ** 30).toFixed(1).replace('.', ',') + ' ГиБ'));
    }
    if (o.paidUntil) {
      const t = new Date(o.paidUntil + 'T23:59:59').getTime() / 1000, left = daysLeft(t);
      items.push(h('button', { class: 'os-paid', 'data-q': left < 0 ? 'bad' : left <= 7 ? 'mid' : 'good', onclick: () => paidDialog(o), title: 'Изменить дату оплаты' },
        left < 0 ? 'оплата закончилась ' + day(t) : 'оплачен до ' + day(t)));
    } else {
      items.push(h('button', { class: 'os-paid', onclick: () => paidDialog(o), title: 'Напомнить о продлении аренды' }, '+ срок оплаты'));
    }
    return h('div', { class: 'os-alerts' }, items);
  }

  async function report(o, creds) {
    if (busy.has(o.id)) return;
    busy.add(o.id); paint(true);
    try {
      const r = await api('/api/vps/report', { host: o.id, ...(creds || {}) });
      if (r.needAuth) { busy.delete(o.id); paint(true); return sshAuthDialog(o, c => report(o, c)); }
      vpsRemember(o.id, r); globalThis.VPSCenter?.observe(o, r); loadWatch();
    } catch (e) {
      globalThis.VPSCenter?.observe(o, null);
      if (creds) { busy.delete(o.id); paint(true); throw e; }
      toast(e.message, true);
    } finally { busy.delete(o.id); paint(true); }
  }
  async function ping(o) {
    api('/api/own/watch/check', {}).then(() => setTimeout(loadWatch, 9000)).catch(() => {});
    for (const sv of serversOf(o)) await testServers(sv.id);
    paint(true);
  }

  function card(o) {
    const H = health(o), r = H.report, m = r && r.metrics, fr = FRIENDS[o.id];
    const sing = check(r, 'service_sing-box'), warn = (r && r.checks || []).filter(c => c.level === 'warning').length;
    const head = h('div', { class: 'os-head' },
      h('span', { class: 'os-led', 'data-state': H.state, 'aria-hidden': 'true' }),
      h('div', { class: 'os-word' }, h('b', null, H.word),
        h('small', null, [H.inUse ? 'вы подключены через него' : '',
          H.best ? H.best.d.ms + ' мс · ' + protoName(H.best.sv) : '',
          H.list.length ? H.live.length + ' из ' + H.list.length + ' протоколов' : 'протоколов в списке нет'].filter(Boolean).join(' · '))),
      H.hist.length > 1 ? h('div', { class: 'os-spark', title: 'Задержка за сеанс' }, spark(H.hist.slice(-30), 120, 28)) : null,
      h('button', { class: 'btn small', disabled: H.state === 'pending', onclick: () => ping(o), title: 'Проверить, отвечают ли протоколы' }, 'Пинг'));

    const chips = h('div', { class: 'os-chips', role: 'list', 'aria-label': 'Установлено на сервере' },
      H.list.map(({ sv, d }) => h('button', {
        class: 'os-chip', role: 'listitem', 'data-q': !d || d.pending ? 'none' : d.error || !d.ms ? 'bad' : d.ms < 300 ? 'good' : 'mid',
        title: (sv.name || '') + (d && d.ms ? ' · ' + d.ms + ' мс' : d && d.error ? ' · ' + d.error : ''), onclick: () => { go('servers'); requestAnimationFrame(() => document.querySelector(`.scard[data-id="${CSS.escape(sv.id)}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })); }
      }, h('i', { 'aria-hidden': 'true' }), protoName(sv), d && d.ms ? h('small', null, d.ms) : null)),
      panelsOf(o).map(p => h('button', { class: 'os-chip panel', role: 'listitem', onclick: () => openPanel(p), title: 'Открыть панель' },
        h('i', { 'aria-hidden': 'true' }), PANEL_TITLE[p.type] || p.type)),
      sing ? h('span', { class: 'os-chip svc', role: 'listitem', 'data-q': sing.value === 'active' ? 'good' : sing.value === 'failed' ? 'bad' : 'mid',
        title: 'Служба sing-box на сервере' }, h('i', { 'aria-hidden': 'true' }), 'sing-box: ' + (VPS_VALUES[sing.value] || sing.value || '?').toLowerCase()) : null,
      h('button', { class: 'os-chip add', role: 'listitem', disabled: !(ST && ST.install), title: 'Поставить ещё протоколы или панель на этот сервер',
        onclick: () => installServerDialog({ host: o.host, port: o.sshPort || 22, user: o.sshUser || 'root', name: o.name || '' }) }, '+ протокол'));

    const load = h('div', { class: 'os-load' },
      m ? [gauge('CPU', m.cpu_usage, 'Загрузка процессора'), gauge('RAM', pct(m, 'memory'), 'Оперативная память'), gauge('Диск', pct(m, 'disk'), 'Корневой диск')]
        : h('div', { class: 'os-empty' }, 'Нагрузка VPS не замерялась'),
      h('div', { class: 'os-facts' },
        m && Number.isFinite(m.uptime) ? h('span', { title: 'Время работы ОС' }, 'аптайм ' + (m.uptime >= 86400 ? Math.floor(m.uptime / 86400) + ' д ' : '') + Math.floor(m.uptime % 86400 / 3600) + ' ч') : null,
        r ? h('span', { 'data-q': warn ? 'bad' : 'good', title: 'Предупреждения аудита' }, warn ? 'предупреждений: ' + warn : 'аудит без замечаний') : null,
        r ? h('span', { title: new Date(r.checkedAt * 1000).toLocaleString('ru-RU') }, ago(r.checkedAt)) : null),
      h('div', { class: 'os-act' },
        h('button', { class: 'btn small', disabled: busy.has(o.id), onclick: () => report(o) }, busy.has(o.id) ? 'Замер…' : r ? 'Обновить' : 'Замерить'),
        r ? h('button', { class: 'btn small', onclick: () => vpsDialog(o) }, 'Подробно') : null));

    const list = fr && fr.list;
    const people = h('div', { class: 'os-people' },
      h('span', { class: 'os-people-n' }, list ? String(list.length) : '—'),
      h('span', null, list ? [
        list.filter(f => !f.paused && !f.expired).length + ' активно',
        list.filter(f => f.paused).length ? list.filter(f => f.paused).length + ' на паузе' : '',
        list.filter(f => f.expired).length ? list.filter(f => f.expired).length + ' истекло' : ''].filter(Boolean).join(' · ') : 'доступы не загружены'),
      h('button', { class: 'btn small', disabled: fr && fr.busy, onclick: () => list ? inviteDialog(o) : friendsCall(o, { action: 'list' }) }, list ? '+ доступ' : 'Показать'));

    return h('div', { class: 'os-body' }, head, upbar(H.watch), alerts(o, H), chips, h('div', { class: 'os-grid' }, load, people));
  }

  function summary() {
    const hosts = S.ownHosts || [];
    if (!hosts.length) return null;
    const all = hosts.map(health);
    const pl = (n, a, b, c) => { const m = Math.abs(n) % 100, d = m % 10; return m > 10 && m < 20 ? c : d === 1 ? a : d > 1 && d < 5 ? b : c; };
    const tile = (n, label, q) => h('div', { class: 'os-tile', 'data-q': q || '' }, h('b', null, n), h('span', null, label));
    const friends = hosts.reduce((a, o) => a + ((FRIENDS[o.id] && FRIENDS[o.id].list) ? FRIENDS[o.id].list.length : 0), 0);
    const protos = all.reduce((a, x) => a + x.list.length, 0);
    const ok = all.filter(x => x.live.length).length, down = all.filter(x => x.state === 'down').length;
    return h('div', { class: 'os-summary' },
      tile(ok + '/' + hosts.length, 'отвечают', down ? 'bad' : ok ? 'good' : ''),
      tile(protos, pl(protos, 'протокол', 'протокола', 'протоколов')),
      tile((S.panels || []).length, pl((S.panels || []).length, 'панель', 'панели', 'панелей')),
      tile(friends || '—', friends ? pl(friends, 'доступ', 'доступа', 'доступов') : 'доступы'));
  }

  const sig = o => {
    const H = health(o), r = H.report, fr = FRIENDS[o.id];
    return JSON.stringify([o, H.state, H.list.map(x => [x.sv.id, x.d && x.d.ms, x.d && x.d.error, x.d && x.d.pending]), H.inUse, H.hist.length,
      r && r.checkedAt, (S.panels || []).length, fr && fr.list && fr.list.length, fr && fr.busy, busy.has(o.id), ST && ST.install,
      r ? Math.floor((Date.now() / 1000 - r.checkedAt) / 60) : 0,
      H.watch ? [H.watch.samples.length, (H.watch.samples.at(-1) || {}).t, H.watch.down, H.watch.uptime, H.watch.udp, H.watch.certs, H.watch.disk] : 0, Math.floor(Date.now() / 1000 / SLOT)]);
  };
  function paint(force) {
    for (const el of document.querySelectorAll('.own-status[data-host]')) {
      const o = (S.ownHosts || []).find(x => x.id === el.dataset.host);
      if (!o) continue;
      const k = sig(o);
      if (!force && el.dataset.sig === k) continue;
      el.dataset.sig = k; el.replaceChildren(card(o));
    }
    const box = document.getElementById('ownSummary');
    if (box) {
      const k = JSON.stringify((S.ownHosts || []).map(sig)) + (S.panels || []).length;
      if (force || box.dataset.sig !== k) { box.dataset.sig = k; box.replaceChildren(...[summary()].filter(Boolean)); }
    }
    const hero = document.querySelector('.own-hero');
    if (hero) hero.classList.toggle('has-hosts', !!(S.ownHosts || []).length);
  }
  setInterval(() => { if (document.querySelector('.own-status, #ownSummary') && !document.hidden) paint(); }, 1200);
  setInterval(() => { if ((S.ownHosts || []).length && !document.hidden) loadWatch(); }, 60000);
  setTimeout(loadWatch, 1500);
  new MutationObserver(() => { if (document.querySelector('.own-status:not([data-sig]), #ownSummary:not([data-sig])')) paint(); })
    .observe(document.getElementById('main') || document.body, { childList: true, subtree: true });
  return { paint, health, loadWatch, _setWatch: w => { WATCH = w || {}; paint(true); } };
})();
