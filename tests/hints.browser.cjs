// Подсказки, которые Naivka показывает сама: спорные свои правила (раздел «Правила» и главная), ещё не скачанные
// списки сайтов и сбои видеодрайвера.
// Run: CHROMIUM_PATH=/path/to/chromium node tests/hints.browser.cjs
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
    rules: [['domain', 'youtube.com', 'proxy'], ['domain', 'example.ru', 'direct'], ['domain', 'yandex.net', 'proxy'], ['domain', 'xn--e1afmkfd.xn--p1ai', 'proxy'], ['domain', 'google.ru', 'proxy'],
      ['domain', 'sberbank.ru', 'zapret'], ['process', 'chrome.exe', 'proxy'], ['process', 'Telegram.exe', 'proxy'], ['process', 'firefox.exe', 'direct'], ['ip', '203.0.113.0/24', 'proxy']].map(([kind, value, action]) => ({ kind, value, action })) };
  ST = { running: true, starting: false, mode: 'proxy', os: 'windows', admin: false, install: true, startedAt: now - 4000, mixedPort: 2080, core: { present: true, version: '1.14', naive: true, cronet: true }, download: {}, conflicts: [], dataDir: 'C:\\Naivka' };
  PX = { selected: 's-a', autoNow: 's-a', delays: { 's-a': 38, 's-a2': 0, 's-b': 64 } }; SELF = { version: 'v2.48.0' }; APPUP = null;
  AD = { updates: {}, zapret: { installed: '72.5', running: true, strategies: ['general'], targets: [], pick: {}, trial: {} }, telegram: { installed: '1.0', running: true, port: 1443 } };
  STATS = { health: 'ok', geoReady: true, session: now - 4000, totals: [1840000000, 210000000, 420000000, 60000000, 90000000, 0, 30000000, 0], userHits: { 'domain|youtube.com': 48 },
    samples: Array.from({ length: 60 }, (_, i) => ({ t: now - 60 + i, pd: 400000 + 1000 * i, pu: 30000, dd: 120000, du: 9000, zd: 60000, zu: 1000, td: 20000, tu: 500 })),
    top: [{ host: 'youtube.com', proc: 'chrome.exe', route: 'proxy', speed: 900000, total: 90000000, cc: 'US' }, { host: 'example.ru', proc: 'chrome.exe', route: 'direct', speed: 300000, total: 9000000, cc: 'RU' }],
    delays: { a: Array.from({ length: 20 }, (_, i) => ({ t: i, ms: 30 + i })) } };
  ip.data = { running: true, proxy: { info: { countryCode: 'NL', ip: '198.51.100.24' } }, direct: { info: { countryCode: 'RU', ip: '203.0.113.1' } } };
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

const keys = p => p.locator('.rl-doubt li').evaluateAll(es => es.map(e => e.dataset.key));
const rules = p => p.evaluate(() => S.rules.map(r => ruleKey(r)));
const lost = (p, n = 1) => p.evaluate(n => { for (let i = 0; i < n; i++) document.querySelectorAll('canvas').forEach(c => c.dispatchEvent(new Event('contextlost', { cancelable: true }))); }, n);

(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--no-sandbox'] });
  try {
    const p = await browser.newPage({ viewport: { width: 1280, height: 860 } }), errors = [];
    p.on('pageerror', e => errors.push(e.stack));
    const logged = []; await p.route('**/api/uilog', r => { logged.push(r.request().postDataJSON()); return r.fulfill({ json: null }); });
    await p.goto(`http://127.0.0.1:${server.address().port}`); await p.evaluate(mount);
    const notices = () => p.locator('#notices').innerText();

    // Главная: о правиле говорим, только когда по нему в этом сеансе уже шли соединения.
    assert.doesNotMatch(await notices(), /по вашим правилам/);
    await p.evaluate(() => { STATS.userHits['process|chrome.exe'] = 9; updateStatusNow(); });
    assert.match(await notices(), /Через сервер по вашим правилам: Chrome\s/); assert.doesNotMatch(await notices(), /Ещё не скачано/);
    // Недостающие списки: предупреждение появляется и само уходит, когда они докачаны.
    await p.evaluate(() => { ST.setsWaiting = ['Российские сайты', 'Российские адреса']; updateStatusNow(); });
    assert.match(await notices(), /Ещё не скачано: Российские сайты, Российские адреса/);
    await p.evaluate(() => { delete ST.setsWaiting; updateStatusNow(); }); assert.doesNotMatch(await notices(), /Ещё не скачано/);
    await p.getByRole('button', { name: 'Показать' }).click(); await p.waitForSelector('.rl-doubt');

    // Только своё «через сервер» для российского сайта или браузера целиком; google.ru, Telegram, IP и другие пути ни при чём.
    assert.deepEqual(await keys(p), ['domain|yandex.net', 'domain|xn--e1afmkfd.xn--p1ai', 'process|chrome.exe']);
    const all = await rules(p); assert.equal(all.length, 10, 'Naivka сама ничего не меняет');
    const box = await p.locator('.rl-doubt').evaluate(e => ({ wide: e.scrollWidth - e.clientWidth, out: [...e.querySelectorAll('*')].filter(x => x.getBoundingClientRect().right > e.getBoundingClientRect().right + 1).length }));
    assert.deepEqual(box, { wide: 0, out: 0 }, 'ничего не выходит за рамку');

    // «Убрать» — одно правило, с отменой; «Оставить» — запоминается и больше не спрашивается.
    await p.getByRole('button', { name: 'Убрать правило yandex.net' }).click();
    assert.deepEqual(await rules(p), all.filter(k => k !== 'domain|yandex.net')); assert.equal((await keys(p)).length, 2);
    assert.match(await p.locator('#routeUndo').innerText(), /yandex\.net/);
    await p.locator('#routeUndo').getByRole('button', { name: 'Отменить' }).click(); await p.waitForFunction(() => document.querySelectorAll('.rl-doubt li').length === 3);
    assert.deepEqual((await rules(p)).sort(), [...all].sort()); assert.equal(await p.locator('.rl-lane.proxy .rl-chip[data-key="domain|yandex.net"]').count(), 1);
    await p.getByRole('button', { name: 'Оставить правило Chrome' }).click();
    assert.deepEqual(await p.evaluate(() => S.experience.keptRules), ['process|chrome.exe']); assert.ok(!(await keys(p)).includes('process|chrome.exe'));
    assert.deepEqual((await rules(p)).sort(), [...all].sort());
    // В режиме «Всё через сервер» спорить не о чем.
    await p.locator('.rl-mode[data-v="global"]').click(); assert.equal(await p.locator('.rl-doubt').count(), 0);
    await p.locator('.rl-mode[data-v="ru-direct"]').click(); assert.equal((await keys(p)).length, 2);
    await p.getByRole('button', { name: 'Убрать все' }).click(); assert.equal(await p.locator('.rl-doubt').count(), 0);
    assert.deepEqual((await rules(p)).sort(), all.filter(k => !/yandex|xn--/.test(k)).sort());
    await p.evaluate(() => { go('overview'); updateStatusNow(); }); assert.doesNotMatch(await notices(), /по вашим правилам/, 'оставленное правило больше не упоминается');

    // Видеодрайвер: один сбой гасит сразу все холсты и считается один раз; второй подряд — анимации меньше.
    await p.evaluate(() => { S.experience.effects = 'full'; applyTheme(); }); await p.waitForSelector('.br-canvas');
    const fx = () => p.evaluate(() => document.documentElement.dataset.effects);
    assert.equal(await fx(), 'full'); await lost(p, 3); assert.equal(await fx(), 'full', 'один сбой бывает и после сна');
    await p.waitForTimeout(1200); await lost(p); assert.equal(await fx(), 'balanced');
    assert.match(await p.locator('#toast').innerText(), /Видеодрайвер сбоит: анимация упрощена до «Баланс»/);
    await p.evaluate(() => { go('settings'); });
    assert.deepEqual(await p.evaluate(() => { const { level, chosen, why } = NaivkaExperience.reduced; return { level, chosen, why }; }), { level: 'balanced', chosen: 'full', why: 'gpu' });
    assert.match(await p.evaluate(() => fxNote().textContent), /«Баланс» вместо «Полный».*Видеодрайвер сбоил/);
    assert.deepEqual(logged.map(x => [x.gpu, x.msg.match(/за сеанс: (\d)/)?.[1], /упрощена/.test(x.msg)]), [[true, '1', false], [true, '2', true]]);

    // Браузеры на движке 109 (Windows 7) не смешивают цвета: подложка уведомлений не пропадает, текст читается.
    const old = await browser.newPage({ viewport: { width: 1280, height: 860 } }); old.on('pageerror', e => errors.push(e.stack));
    await old.addInitScript(() => { const real = CSS.supports; CSS.supports = (...a) => !a.join().includes('color-mix') && real.apply(CSS, a); });
    await old.goto(`http://127.0.0.1:${server.address().port}`); await old.evaluate(mount);
    await old.evaluate(() => { ST.setsWaiting = ['Российские сайты']; });
    for (const theme of ['pereval', 'atlas', 'dark', 'gold', 'blocks', 'custom']) {
      const read = await old.evaluate(theme => {
        S.theme = theme; applyTheme(); updateStatusNow();
        const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true }), rgba = v => { c.clearRect(0, 0, 1, 1); c.fillStyle = v; c.fillRect(0, 0, 1, 1); return [...c.getImageData(0, 0, 1, 1).data]; };
        const hex = v => '#' + v.slice(0, 3).map(x => x.toString(16).padStart(2, '0')).join('');
        return [...document.querySelectorAll('#notices .notice')].map(e => { const plate = rgba(getComputedStyle(e).backgroundColor); return { solid: plate[3], contrast: contrast(hex(plate), hex(rgba(getComputedStyle(e.querySelector('b')).color))) }; });
      }, theme);
      assert(read.length && read.every(n => n.solid > 200 && n.contrast >= 4.5), `${theme}: уведомление не прочитать без color-mix: ${JSON.stringify(read)}`);
    }
    assert.deepEqual(errors, []);
    console.log('Questionable rules, missing lists and video driver failures: OK');
  } finally { await browser.close(); server.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
