// Сцена «Перевала» (web/scene.js, scene.css) на настоящем запуске окна с локальной заглушкой API:
// солнце и луна стоят ровно на кнопке, кнопка остаётся кнопкой, картина не мешает, когда не нужна.
// Run: CHROMIUM_PATH=/path/to/chromium node tests/scene.browser.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '..', 'web');

const base = {
  theme: 'pereval', perevalAccent: '', accent: '#B6E35A', lang: 'ru', nav: 'list', mode: 'proxy', routing: 'ru-direct',
  servers: [{ id: 'a1', name: 'Нидерланды', type: 'naive', host: 'nl.example.invalid', port: 443, username: 'u', password: 'p' }],
  rules: [], ruleLists: [], subscriptions: [], selected: 'auto', achievements: false, mascot: false,
  mixedPort: 2080, dnsRemote: '1.1.1.1', dnsDirect: 'https://common.dot.dns.yandex.net/dns-query',
  testUrl: 'https://example.com', testInterval: '3m', logLevel: 'info', experience: { effects: 'off' },
  extraOutbounds: '', extraRules: '', override: '', ownServer: true, wall: {}, zapret: { enabled: true }, telegram: {}, wl: {},
  share: { enabled: false, auth: true, port: 2090, password: 'x' }, simple: { enabled: false, use: 'both' },
};
let settings = JSON.parse(JSON.stringify(base));
const state = { running: false, starting: false, admin: true, os: 'windows', core: { present: true, version: '1.14', naive: true, cronet: true }, download: {}, dataDir: 'C:\\Naivka', mixedPort: 2080 };
const addons = { zapret: { installed: '72.5', running: false, pick: {}, trial: {} }, telegram: {}, updates: { zapret: {}, telegram: {}, core: {}, naive: {}, mieru: {}, xray: {} } };
const calls = [];
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname.startsWith('/api/')) {
    let raw = ''; for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : {};
    if (req.method === 'POST') calls.push([url.pathname, body]);
    if (url.pathname === '/api/settings' && req.method === 'POST') settings = body;
    if (url.pathname === '/api/select') settings.selected = body.id;
    if (url.pathname === '/api/connect') state.running = true;
    if (url.pathname === '/api/disconnect') state.running = false;
    // Первая проверка подозревает zapret, без него выясняется, что помогает маскировка.
    const diag = { id: body.id, ok: false, verdict: 'zapret?', title: 'Соединение обрывается в самом начале', advice: 'Проверьте без zapret.', action: body.withoutZapret ? 'fragment' : 'nozapret',
      steps: [{ name: 'Запрос через сервер', ok: false, text: 'нет ответа' }, { name: 'Адрес и порт', ok: true, text: 'отвечает, 40 мс' }, { name: 'Начало шифрования', ok: false, text: 'соединение оборвалось' }] };
    const result = { '/api/server/diagnose': diag, '/api/settings': settings, '/api/state': state, '/api/addons': addons, '/api/proxies': { running: state.running, selected: settings.selected === 'auto' ? 'auto' : 's-' + settings.selected, autoNow: 's-a1', delays: { 's-a1': 42, 's-b2': 95 } } }[url.pathname] || {};
    res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(result)); return;
  }
  const file = path.resolve(root, '.' + (url.pathname === '/' ? '/index.html' : url.pathname));
  if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
  res.setHeader('Content-Type', ({ '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.webp': 'image/webp' })[path.extname(file)] || 'application/octet-stream');
  res.end(fs.readFileSync(file));
});


// Где кнопка и где её солнце или луна (середина и радиус), и что лежит сверху в середине кнопки.
const places = p => p.evaluate(() => {
  const simple = !document.getElementById('simple').hidden;
  const b = document.querySelector(simple ? '#simplePower' : '#homeConnect'), r = b.getBoundingClientRect();
  const mid = e => { const q = document.querySelector(e).getBoundingClientRect(); return [q.left + q.width / 2, q.top + q.height / 2, q.width / 2]; };
  const x = r.left + r.width / 2, y = r.top + r.height / 2, top = document.elementFromPoint(x, y);
  return { button: [x, y, r.width / 2], sun: mid('.scene-sun'), moon: mid('.scene-moon'), hit: !!top && (top === b || b.contains(top)), name: b.getAttribute('aria-label') || b.textContent,
    state: document.body.dataset.state, moonOpacity: +getComputedStyle(document.querySelector('.scene-moon')).opacity };
});
const same = (a, b, what) => a.forEach((v, i) => assert(Math.abs(v - b[i]) < 1.5, `${what}: ${a.map(Math.round)} и ${b.map(Math.round)}`));
const settled = p => p.waitForFunction(() => { const s = document.querySelector('.scene'); return s && !s.classList.contains('still') && !s.getAnimations({ subtree: true }).some(a => a instanceof CSSTransition); });
const running = p => p.evaluate(() => document.querySelector('.scene').getAnimations({ subtree: true }).filter(a => a.playState === 'running' && a instanceof CSSAnimation).map(a => a.animationName));

(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const executablePath = process.env.CHROMIUM_PATH || (fs.existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined);
  const browser = await chromium.launch({ headless: true, executablePath, args: ['--no-sandbox'] });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const errors = [];
  const open = async (viewport, extra = {}, media = {}) => {
    settings = { ...JSON.parse(JSON.stringify(base)), ...extra }; state.running = false; calls.length = 0;
    const p = await browser.newPage({ viewport, ...media }); p.setDefaultTimeout(10000);
    p.on('pageerror', e => errors.push(e.stack));
    await p.addInitScript(() => { try { localStorage.setItem('naivka-guide', '1'); } catch (_) {} });
    await p.goto(origin); await p.waitForSelector('#homeConnect', { state: 'attached' });
    return p;
  };
  try {
    for (const [width, height] of [[1280, 800], [1000, 640], [640, 900], [420, 720]]) {
      const p = await open({ width, height }), at = `${width}×${height}`;
      await p.waitForSelector(':root[data-scene] .scene[aria-hidden="true"]', { state: 'attached' }); await settled(p);
      let s = await places(p);
      assert.equal(s.state, 'off'); assert.equal(s.name, 'Подключить'); assert(s.hit, `${at}: кнопку ничего не перекрывает`);
      same(s.moon, s.button, `${at}: луна стоит на кнопке`); assert(s.sun[1] - s.button[1] > s.button[2] * 2, 'днём ещё не пахнет: солнце за горизонтом');

      await p.locator('#homeConnect').click();
      await p.waitForFunction(() => document.body.dataset.state === 'on'); await p.waitForTimeout(300); await settled(p);
      s = await places(p);
      assert(calls.some(c => c[0] === '/api/connect')); assert.equal(s.name, 'Отключить'); assert(s.hit, `${at}: подключённую кнопку ничего не перекрывает`);
      same(s.sun, s.button, `${at}: солнце стоит на кнопке`); assert.equal(s.moonOpacity, 0);

      // Заголовок, сервер и кнопка не налезают друг на друга и не выходят за окно.
      const boxes = await p.evaluate(() => ['#homeConnect', '#statusTitle', '#statusSub', '#homeServerSelect', '#sysLine'].map(q => {
        const e = document.querySelector(q), r = document.createRange(); r.selectNodeContents(e);
        const b = e.matches('#statusTitle, #statusSub') ? r.getBoundingClientRect() : e.getBoundingClientRect(); return [q, b.left, b.top, b.right, b.bottom]; }).filter(b => b[3] - b[1] > 1));
      for (const a of boxes) {
        assert(a[1] >= 0 && a[3] <= width + 1, `${at}: ${a[0]} за краем окна`);
        for (const b of boxes) if (a !== b) assert(a[3] <= b[1] + 1 || b[3] <= a[1] + 1 || a[4] <= b[2] + 1 || b[4] <= a[2] + 1, `${at}: ${a[0]} налезает на ${b[0]}`);
      }

      // Раздел: главная под ним скрыта и не ловит фокус; быстрый возврат её показывает.
      await p.evaluate(() => go('servers')); await p.waitForSelector('#drawer.open'); await p.waitForTimeout(300);
      assert.deepEqual(await p.evaluate(() => [getComputedStyle(document.querySelector('#main')).visibility, document.querySelector('.scene').classList.contains('away')]), ['hidden', true]);
      await p.evaluate(() => go('overview')); await p.waitForTimeout(400);
      await p.evaluate(() => { go('servers'); go('overview'); }); await p.waitForTimeout(450);
      assert.deepEqual(await p.evaluate(() => [getComputedStyle(document.querySelector('#main')).visibility, document.querySelector('.scene').classList.contains('away')]), ['visible', false], `${at}: быстрый возврат оставляет главную видимой`);
      await settled(p); s = await places(p); same(s.sun, s.button, `${at}: после раздела`);

      // Размер окна и прокрутка: картина держится за кнопку.
      await p.setViewportSize({ width: width + 60, height }); await p.waitForTimeout(150); await settled(p);
      s = await places(p); same(s.sun, s.button, `${at}: после смены размера`);
      await p.evaluate(() => { document.querySelector('#main').scrollTop = 40; }); await p.waitForTimeout(150); await settled(p);
      s = await places(p); same(s.sun, s.button, `${at}: после прокрутки`);

      // Другие темы и свой фон сцену убирают, возврат к «Перевалу» — возвращает.
      for (const theme of ['dark', 'atlas', 'gold', 'blocks']) {
        await p.evaluate(t => { S.theme = t; applyTheme(); }, theme); await p.waitForFunction(() => !document.querySelector('.scene') && !document.documentElement.hasAttribute('data-scene'));
      }
      await p.evaluate(() => { S.theme = 'pereval'; applyTheme(); }); await p.waitForSelector('.scene', { state: 'attached' });
      await p.evaluate(() => { document.documentElement.dataset.wall = 'image'; }); await p.waitForFunction(() => !document.querySelector('.scene'));
      await p.evaluate(() => { delete document.documentElement.dataset.wall; }); await p.waitForSelector('.scene', { state: 'attached' });
      await p.close();
    }

    // Простой режим: сцена стоит на его кнопке.
    let p = await open({ width: 900, height: 700 }, { simple: { enabled: true, use: 'both' } });
    await p.waitForSelector('#simple:not([hidden]) #simplePower'); await p.waitForTimeout(150); await settled(p);
    let s = await places(p); assert(s.hit); same(s.moon, s.button, 'простой режим'); await p.close();

    // Движение: полные эффекты — кабина едет; «без эффектов» и просьба системы — ничего не движется.
    p = await open({ width: 1280, height: 800 }, { experience: { effects: 'full' } });
    await p.locator('#homeConnect').click(); await p.waitForFunction(() => document.body.dataset.state === 'on'); await p.waitForTimeout(300);
    assert((await running(p)).includes('cabin-ride'));
    await p.evaluate(() => go('servers')); await p.waitForTimeout(300); assert(!(await running(p)).includes('cabin-ride'), 'за открытым разделом кабина стоит');
    await p.close();
    for (const [effects, media] of [['off', {}], ['full', { reducedMotion: 'reduce' }]]) {
      p = await open({ width: 1280, height: 800 }, { experience: { effects } }, media);
      await p.locator('#homeConnect').click(); await p.waitForFunction(() => document.body.dataset.state === 'on'); await p.waitForTimeout(300);
      assert.deepEqual(await running(p), [], `${effects}, ${media.reducedMotion || 'обычно'}: сцена неподвижна`); await p.close();
    }
    assert.deepEqual(errors, []);
    console.log('scene: солнце на кнопке, кнопка доступна, разделы, темы, простой режим и движение — в порядке');
  } finally { await browser.close(); server.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
