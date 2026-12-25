// Содержимое разделов: дороги правил, график и соединения в «Сводке», стойка своего сервера, «Обход».
// Настоящее окно с локальной заглушкой API; у каждой темы своё окно, проверки идут одновременно.
// Run: CHROMIUM_PATH=/path/to/chromium node tests/sections.browser.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '..', 'web');

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const file = path.resolve(root, '.' + (url.pathname === '/' ? '/index.html' : url.pathname));
  if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
  let content = fs.readFileSync(file);
  if (file.endsWith('/app.js')) content = content.toString().replace(/\nboot\(\);\s*$/, '\n');
  res.setHeader('Content-Type', ({ '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' })[path.extname(file)] || 'application/octet-stream');
  res.end(content);
});

function mount() {
  const now = Date.now() / 1000, srv = (id, name, type, host) => ({ id, name, type, host, port: 443, password: 'x' });
  S = { theme: 'pereval', accent: '', lang: 'ru', nav: 'list', mode: 'proxy', routing: 'ru-direct', layout: {}, experience: { home: 'compact', effects: 'off', sound: 'off', atmosphere: 'off' },
    servers: [srv('a', 'Нидерланды', 'vless', 'vps.example.invalid'), srv('a2', 'Нидерланды H2', 'hysteria2', 'vps.example.invalid'), srv('b', 'Очень длинное название сервера '.repeat(4), 'trojan', 'b.example.invalid')],
    selected: 'a', ruleLists: [], subscriptions: [], wl: { enabled: false }, zapret: { enabled: true, strategy: 'general' }, telegram: { enabled: true }, simple: {}, custom: null, wall: {}, ownServer: true, extraRules: '', extraOutbounds: '', override: '', dnsRemote: '1.1.1.1', dnsDirect: '', testUrl: '', testInterval: '3m', logLevel: 'info',
    share: { enabled: false, auth: true, port: 2090, password: 'x' }, panels: [{ id: 'p', type: '3x-ui', host: 'vps.example.invalid', access: 'tunnel', port: 2053, path: 'x' }],
    ownHosts: [{ id: 'host', host: 'vps.example.invalid', name: 'Мой VPS', sshPort: 22, sshUser: 'root', added: 1790000000 }],
    rules: [{ kind: 'domain', value: 'youtube.com', action: 'proxy' }, { kind: 'domain', value: 'example.ru', action: 'direct' }, { kind: 'process', value: 'chrome.exe', action: 'proxy' }] };
  ST = { running: true, starting: false, mode: 'proxy', os: 'windows', admin: false, install: true, startedAt: now - 4000, mixedPort: 2080, core: { present: true, version: '1.14', naive: true, cronet: true }, download: {}, conflicts: [], dataDir: 'C:\\Naivka' };
  PX = { selected: 's-a', autoNow: 's-a', delays: { 's-a': 38, 's-a2': 0, 's-b': 64 } }; SELF = { version: 'v2.48.0' }; APPUP = null;
  AD = { updates: {}, zapret: { installed: '72.5', running: true, strategies: ['general'], targets: [], pick: {}, trial: {} }, telegram: { installed: '1.0', running: true, port: 1443 } };
  STATS = { health: 'ok', session: now - 4000, totals: [1840000000, 210000000, 420000000, 60000000, 90000000, 0, 30000000, 0], userHits: { 'domain|youtube.com': 48 },
    samples: Array.from({ length: 60 }, (_, i) => ({ t: now - 60 + i, pd: 400000 + 1000 * i, pu: 30000, dd: 120000, du: 9000, zd: 60000, zu: 1000, td: 20000, tu: 500 })),
    top: [{ host: 'youtube.com', proc: 'chrome.exe', route: 'proxy', speed: 900000, total: 90000000 }, { host: 'example.ru', proc: 'chrome.exe', route: 'direct', speed: 300000, total: 9000000 }],
    delays: { a: Array.from({ length: 20 }, (_, i) => ({ t: i, ms: 30 + i })) } };
  ip.data = { proxy: { info: { countryCode: 'NL', ip: '198.51.100.24' } } };
  srvGeo.a = { info: { countryCode: 'NL', city: 'Амстердам' } };
  FRIENDS.host = { list: [{ id: 1, name: 'Аня', links: [1], until: now + 86400 * 20 }, { id: 2, name: 'Ноутбук', links: [1], paused: true }] };
  save = () => {}; saveNow = async () => true; window.calls = [];
  const conns = [['youtube.com', 'proxy'], ['example.ru', 'direct'], ['example.org', 'proxy']].map(([host, route], i) => ({ id: String(i), host, route, proc: 'chrome.exe', up: 100, down: 900, start: new Date().toISOString() }));
  api = async (url, body) => {
    calls.push({ url, body });
    if (url.startsWith('/api/stats')) return STATS; if (url === '/api/state') return ST; if (url === '/api/proxies') return PX; if (url.startsWith('/api/addons')) return AD;
    if (url === '/api/settings') return S; if (url.startsWith('/api/smart')) return { direct: 0, proxy: 0, recent: [] }; if (url === '/api/lists') return []; if (url.startsWith('/api/connections')) return { connections: conns };
    if (url === '/api/share') return { ips: [], port: 2090 }; if (url === '/api/routing/summary') return { quic: true, server: true, direct: false, final: 'proxy', mode: 'proxy', custom: false };
    return {};
  };
  view = 'overview'; main.replaceChildren(viewOverview()); applyTheme(); applySections(); updateStatusNow();
}

const settle = p => p.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));

async function behaviour(p) {
  // Правила: сайт переносится на другую дорогу мышью и из меню с клавиатуры.
  await p.evaluate(() => go('rules')); await p.waitForSelector('.rl-lane.direct .rl-chip');
  const lane = action => p.locator(`.rl-lane.${action} .rl-chip`).evaluateAll(es => es.map(e => e.dataset.key));
  assert.deepEqual(await lane('proxy'), ['domain|youtube.com', 'process|chrome.exe']);
  await p.locator('.rl-chip[data-key="domain|youtube.com"]').dragTo(p.locator('.rl-lane.direct .rl-list')); await settle(p);
  assert.equal(await p.evaluate(() => S.rules.find(r => r.value === 'youtube.com').action), 'direct', 'dragging moves the site to another road');
  assert((await lane('direct')).includes('domain|youtube.com'));
  await p.locator('.rl-chip[data-key="domain|youtube.com"] .rl-name').focus(); await p.keyboard.press('Enter');
  const target = p.getByRole('menuitemradio', { name: 'Через сервер', exact: true });
  await target.waitFor(); await target.press('Enter'); await settle(p);
  assert.equal(await p.evaluate(() => S.rules.find(r => r.value === 'youtube.com').action), 'proxy', 'the menu does the same without a mouse');
  // Программа не может идти «Через zapret»: туда её не перетащить.
  await p.locator('.rl-chip[data-key="process|chrome.exe"]').dragTo(p.locator('.rl-lane.zapret .rl-list')); await settle(p);
  assert.equal(await p.evaluate(() => S.rules.find(r => r.value === 'chrome.exe').action), 'proxy', 'a program cannot be sent to zapret');

  // Подсказка называет настоящую причину: сайт на сервере из-за правила для всего браузера, а не потому, что «заблокирован».
  const why = await p.evaluate(() => {
    const keep = branchLeaves, leaf = { label: 'x', procs: ['Chrome'], exes: ['chrome.exe'] };
    branchLeaves = { app: { ...leaf, domains: ['example.org'] }, own: { ...leaf, domains: ['youtube.com'] }, ru: { ...leaf, domains: ['example.ru'], exes: ['other.exe'] } };
    const out = [branchWhy('app', 'proxy')[0], branchWhy('own', 'proxy')[0], branchWhy('app', 'direct')[0]];
    branchLeaves = keep; return out;
  });
  assert.deepEqual(why, ['Ваше правило для программы Chrome: через сервер.', 'Ваше правило: через сервер.', 'Напрямую: открывается из России без сервера.']);
  // Служебные адреса сервиса — в его же группе: правило для сервиса действует и на них.
  assert.deepEqual(await p.evaluate(() => ['monium.yandex', 'yastat.net', 'ozonusercontent.com', 'yandex.example'].map(h => serviceOf(h)?.name || '')), ['Яндекс', 'Яндекс', 'Ozon', '']);

  // Сводка: подсказка графика под курсором, у каждой дороги свой цвет и подпись.
  await p.evaluate(() => { diagTab = 'now'; go('diag'); }); await p.waitForSelector('.crest path');
  const box = await p.locator('.hills-view').boundingBox();
  await p.mouse.move(box.x + box.width * .6, box.y + box.height * .5); await p.waitForSelector('#chartTip:not([hidden])');
  assert.match(await p.locator('#chartTip').textContent(), /Через сервер/);
  const legend = await p.locator('#chartLegend').textContent();
  for (const name of ['Через сервер', 'Напрямую']) assert(legend.includes(name), legend);

  // Свой сервер: стойка из протоколов, панели и кнопки установки; список доступов не схлопывается при обновлении.
  await p.evaluate(() => go('own')); await p.waitForSelector('.own-status[data-host="host"] .own-unit');
  assert.deepEqual(await p.locator('.own-status .own-unit > i').evaluateAll(es => es.map(e => e.parentElement.dataset.state)), ['good', 'bad', 'panel']);
  assert.equal(await p.locator('.own-state').getAttribute('data-state'), 'part');
  assert.equal(await p.locator('.own-hero').evaluate(e => e.classList.contains('has-hosts')), true);
  await p.locator('.own-people > summary').click(); await p.evaluate(() => { FRIENDS.host = { ...FRIENDS.host }; renderOwn(); OwnStatus.paint(true); });
  assert(await p.getByRole('button', { name: 'Возобновить', exact: true }).isVisible(), 'the people list stays open after a refresh');
  await p.locator('.own-acts').getByRole('button', { name: 'Ещё', exact: true }).click();
  assert.deepEqual(await p.getByRole('menuitem').allTextContents(), ['Сменить IP', 'Обновить доступы', 'Напомнить об оплате', 'Убрать сервер из списка']);
  await p.keyboard.press('Escape'); assert.equal(await p.getByRole('menuitem').count(), 0);
  await p.locator('.own-status .own-unit', { hasText: 'Hysteria2' }).click(); await p.waitForSelector('.scard[data-id="a2"]');

  // Серверы: выбранный раскрыт прямо в списке — с флагом, крупным пингом и действиями.
  const current = p.locator('.scard.sel');
  assert.equal(await current.count(), 1);
  assert.match(await current.textContent(), /Нидерланды/);
  assert.equal(await current.locator('.flag').count(), 1);
  assert(await current.locator('.sh-ping').isVisible() && await current.locator('.sh-acts .btn').count() > 0, 'the current server shows its ping and actions');
}

async function layout(p, theme) {
  const problems = [];
  await p.evaluate(theme => { S.theme = theme; applyTheme(); }, theme);
  for (const width of [1180, 600, 320]) {
    await p.setViewportSize({ width, height: 820 });
    for (const view of ['servers', 'bypass', 'rules', 'diag', 'own', 'settings']) {
      await p.evaluate(v => go(v), view); await p.waitForTimeout(120); await settle(p);
      const bad = await p.evaluate(() => {
        const body = document.querySelector('#drawerBody');
        if (/Не удалось открыть раздел/.test(body.textContent)) return ['раздел не открылся'];
        const edge = body.getBoundingClientRect().right + 1;
        const out = body.scrollWidth > body.clientWidth + 2 ? ['scroll ' + body.scrollWidth + '>' + body.clientWidth] : [];
        for (const e of body.querySelectorAll('button, input, select, b, small')) {
          const r = e.getBoundingClientRect();
          if (r.width && r.right > edge && e.checkVisibility() && !e.closest('[aria-hidden="true"], .conn-wrap, .hills-view')) out.push(e.tagName + '.' + e.className + ' ' + Math.round(r.right - edge));
        }
        // «Никогда не проси об этом»: только срезанные углы, ни одного скругления.
        if (document.documentElement.dataset.skin === 'gold') for (const e of document.querySelectorAll('.shell *')) {
          if (!e.offsetWidth || !e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || e.closest('svg, .companion, #companion')) continue;
          for (const part of [null, '::before', '::after']) {
            const c = getComputedStyle(e, part); if (part && (c.content === 'none' || c.display === 'none' || !+c.opacity) || c.clipPath !== 'none') continue; // форму обрезанного задаёт обрезка
            if ((parseFloat(c.borderTopLeftRadius) || parseFloat(c.borderBottomRightRadius)) && (c.backgroundColor !== 'rgba(0, 0, 0, 0)' || c.backgroundImage !== 'none' || parseFloat(c.borderTopWidth))) out.push('скругление: ' + e.tagName + '.' + e.className + (part || ''));
          }
        }
        return out.slice(0, 4);
      });
      if (bad.length) problems.push(`${theme} ${view} ${width}: ${bad.join('; ')}`);
    }
  }
  assert.deepEqual(problems, [], 'sections fit the window');
  // Включённая кнопка-фильтр читается в каждой теме: надпись отличается от своей плашки.
  await p.evaluate(() => go('servers')); await settle(p);
  const contrast = await p.evaluate(() => {
    const tools = document.querySelector('.servers-view .server-tools'), out = [];
    for (const host of [tools, document.querySelector('.scard .sh-acts')]) {
      const b = h('button', { class: 'btn small', 'aria-pressed': 'true', style: 'transition:none' }, 'Избранное');
      host.append(b);
      const s = getComputedStyle(b), rgb = c => c.match(/[\d.]+/g).map(Number);
      const lum = c => { const [r, g, b] = c.map(v => (v /= 255) <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4); return .2126 * r + .7152 * g + .0722 * b; };
      const bg = rgb(s.backgroundColor), a = lum(bg.slice(0, 3)), t = lum(rgb(s.color).slice(0, 3));
      out.push(bg.length > 3 && bg[3] < 1 ? 0 : (Math.max(a, t) + .05) / (Math.min(a, t) + .05));
      b.remove();
    }
    return out;
  });
  assert(contrast.every(c => c >= 4.5), theme + ': a switched-on button stays readable, contrast ' + contrast.map(c => c.toFixed(1)));
}

(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || (fs.existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined), args: ['--no-sandbox'] });
  const errors = [];
  const open = async () => {
    const p = await browser.newPage({ viewport: { width: 1180, height: 900 } });
    p.setDefaultTimeout(15000); p.on('pageerror', e => errors.push(e.stack));
    await p.goto(`http://127.0.0.1:${server.address().port}`); await p.evaluate(mount); return p;
  };
  try {
    const jobs = [open().then(behaviour), ...['pereval', 'dark', 'atlas', 'gold', 'blocks', 'custom'].map(t => open().then(p => layout(p, t)))];
    const failed = (await Promise.allSettled(jobs)).filter(r => r.status === 'rejected');
    for (const f of failed.slice(1)) console.error(f.reason);
    if (failed.length) throw failed[0].reason;
    assert.deepEqual(errors, []);
    console.log('Rules board, traffic chart, own server rack, and section layout in six themes at 320–1180 px: OK');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => server.close());
