// Простой режим (web/simple.js) на настоящем запуске окна с локальной заглушкой API:
// обычный интерфейс спрятан, три варианта и кнопка работают, выход и вход из настроек сохраняют режим.
// Run: CHROMIUM_PATH=/path/to/chromium node tests/simple-mode.browser.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '..', 'web');

const base = {
  theme: 'dark', accent: '#B6E35A', lang: 'ru', nav: 'list', mode: 'proxy', routing: 'ru-direct',
  servers: [{ id: 'a1', name: 'Нидерланды', type: 'naive', host: 'nl.example.invalid', port: 443, username: 'u', password: 'p' }],
  rules: [], ruleLists: [], subscriptions: [], selected: 'auto', achievements: false, mascot: false,
  mixedPort: 2080, dnsRemote: '1.1.1.1', dnsDirect: 'https://common.dot.dns.yandex.net/dns-query',
  testUrl: 'https://example.com', testInterval: '3m', logLevel: 'info', experience: { effects: 'off' },
  extraOutbounds: '', extraRules: '', override: '', ownServer: true, wall: {}, zapret: { enabled: true }, telegram: {}, wl: {},
  share: { enabled: false, auth: true, port: 2090, password: 'x' }, simple: { enabled: true, use: 'both' },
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
    if (url.pathname === '/api/connect') state.running = true;
    if (url.pathname === '/api/disconnect') state.running = false;
    const result = { '/api/settings': settings, '/api/state': state, '/api/addons': addons, '/api/proxies': { running: state.running, selected: 'auto', autoNow: 's-a1', delays: { 's-a1': 42 } } }[url.pathname] || {};
    res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(result)); return;
  }
  const file = path.resolve(root, '.' + (url.pathname === '/' ? '/index.html' : url.pathname));
  if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
  res.setHeader('Content-Type', ({ '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.webp': 'image/webp' })[path.extname(file)] || 'application/octet-stream');
  res.end(fs.readFileSync(file));
});

(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const executablePath = process.env.CHROMIUM_PATH || (fs.existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined);
  const browser = await chromium.launch({ headless: true, executablePath, args: ['--no-sandbox'] });
  const origin = `http://127.0.0.1:${server.address().port}`;
  try {
    for (const [w, hgt] of [[1280, 800], [420, 640]]) {
      settings = JSON.parse(JSON.stringify(base)); state.running = false; calls.length = 0;
      const p = await browser.newPage({ viewport: { width: w, height: hgt } });
      p.setDefaultTimeout(10000);
      const errors = []; p.on('pageerror', e => errors.push(e.stack));
      await p.addInitScript(() => { try { localStorage.setItem('naivka-guide', '1'); } catch (_) {} });
      await p.goto(origin);
      await p.waitForSelector('#simple:not([hidden]) #simplePower');

      // Обычный интерфейс спрятан целиком; лишнего на экране нет.
      const view = await p.evaluate(() => ({
        shell: getComputedStyle(document.querySelector('.shell')).display,
        uses: [...document.querySelectorAll('#simpleUses button')].map(b => [b.textContent, b.getAttribute('aria-pressed')]),
        title: document.querySelector('#simpleTitle').textContent,
        server: document.querySelector('#simpleInfo').textContent,
        overflow: document.querySelector('.simple-in').scrollWidth > document.querySelector('.simple-in').clientWidth + 1,
      }));
      assert.equal(view.shell, 'none');
      assert.deepEqual(view.uses, [['Обход блокировок', 'false'], ['VPN', 'false'], ['Оба', 'true']]);
      assert.equal(view.title, 'Выключено');
      assert.match(view.server, /Сервер выберется сам/);
      assert.equal(view.overflow, false, `ширина ${w}: элементы вылезают за край`);

      // Цифры разделов в простом режиме ничего не открывают.
      await p.keyboard.press('Digit2');
      assert.equal(await p.evaluate(() => document.querySelector('#drawer').hidden), true);

      // Кнопка включает.
      await p.click('#simplePower');
      await p.waitForFunction(() => document.querySelector('#simpleTitle').textContent === 'Работает');
      assert.ok(calls.some(([u]) => u === '/api/connect'));
      await p.waitForFunction(() => /Нидерланды/.test(document.querySelector('#simpleInfo').textContent));

      // Смена варианта при включённом: отключить, сохранить, включить снова.
      calls.length = 0;
      await p.click('#simpleUses button[data-v="vpn"]');
      await p.waitForFunction(() => document.querySelector('#simpleUses button[data-v="vpn"]').getAttribute('aria-pressed') === 'true' && document.querySelector('#simpleTitle').textContent === 'Работает');
      // Фоновые запросы окна (журнал, логотип) могут вклиниться — проверяем только порядок самих действий.
      const flow = new Set(['/api/disconnect', '/api/settings', '/api/connect']);
      assert.deepEqual(calls.map(([u]) => u).filter(u => flow.has(u)), ['/api/disconnect', '/api/settings', '/api/connect']);
      assert.equal(settings.simple.use, 'vpn');

      // «Не работает?» — понятные шаги, без настроек.
      await p.click('text=Не работает?');
      await p.waitForSelector('dialog[open] .simple-steps');
      assert.equal(await p.locator('dialog[open] .simple-steps > li').count(), 2, 'VPN: без шага про zapret');
      await p.keyboard.press('Escape');

      // Выход: режим выключается, окно перезагружается в обычный интерфейс и подключается снова.
      calls.length = 0;
      await Promise.all([p.waitForNavigation(), p.click('text=Все возможности')]);
      await p.waitForSelector('.shell');
      await p.waitForFunction(() => getComputedStyle(document.querySelector('.shell')).display !== 'none' && document.querySelector('#simple').hidden);
      assert.equal(settings.simple.enabled, false);
      await p.waitForFunction(() => document.body.dataset.state === 'on');

      // Вход из настроек.
      await p.evaluate(() => go('settings'));
      await p.locator('#setSearch').fill('Простой');
      const enter = p.locator('.settings-action button', { hasText: 'Включить' });
      await p.waitForTimeout(400);
      if (!await enter.isVisible()) await p.locator('.settings-open:visible').first().click();
      await enter.waitFor();
      await Promise.all([p.waitForNavigation(), enter.click()]);
      await p.waitForSelector('#simple:not([hidden]) #simplePower');
      assert.equal(settings.simple.enabled, true);
      assert.deepEqual(errors, []);
      await p.close();
    }

    // Без серверов и с VPN: вместо строки о сервере — поле для ссылки, кнопка не включает.
    settings = { ...JSON.parse(JSON.stringify(base)), servers: [], simple: { enabled: true, use: 'vpn' } }; state.running = false; calls.length = 0;
    const p = await browser.newPage({ viewport: { width: 1000, height: 700 } });
    const errors = []; p.on('pageerror', e => errors.push(e.stack));
    await p.goto(origin);
    await p.waitForSelector('#simple:not([hidden]) .simple-paste');
    await p.click('#simplePower');
    await p.waitForTimeout(300);
    assert.ok(!calls.some(([u]) => u === '/api/connect'), 'без сервера не подключаемся');
    assert.equal(await p.evaluate(() => document.activeElement && document.activeElement.className), 'simple-paste');
    assert.deepEqual(errors, []);
    await p.close();
    console.log('Simple mode: hidden full UI, three uses, power, reconnect on switch, trouble steps, exit/enter, narrow window, no server: OK');
  } finally {
    await browser.close();
    server.close();
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
