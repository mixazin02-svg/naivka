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
      assert.equal(await p.locator('dialog[open] .simple-steps > li').count(), 3, 'VPN: без шага про zapret');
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
    // Выбор сервера, способ обхода zapret и короткие настройки — в узком окне.
    settings = { ...JSON.parse(JSON.stringify(base)), autoConnect: true, killSwitch: false,
      servers: [...base.servers, { id: 'b2', name: 'Германия', type: 'naive', host: 'de.example.invalid', port: 443, username: 'u', password: 'p' }],
      zapret: { enabled: true, strategy: 'general', gameFilter: 'off', ipset: 'none' } };
    state.running = false; calls.length = 0;
    addons.zapret.strategies = ['general', 'general (ALT)']; addons.zapret.strategy = 'general';
    const q = await browser.newPage({ viewport: { width: 420, height: 640 } });
    q.setDefaultTimeout(10000);
    const qErrors = []; q.on('pageerror', e => qErrors.push(e.stack));
    await q.goto(origin);
    await q.waitForSelector('#simple:not([hidden]) #simplePower');
    const posted = () => calls.filter(([u]) => u === '/api/settings').map(([, b]) => b);
    const fits = () => q.evaluate(() => { const d = document.querySelector('dialog[open]'); return d.scrollWidth <= d.clientWidth + 1; });

    await q.locator('.simple-pick', { hasText: 'Сервер выберется сам' }).click();
    await q.waitForSelector('dialog[open] .simple-servers');
    assert.deepEqual(await q.locator('dialog[open] .simple-srv b').allTextContents(), ['Автоматически', 'Нидерланды', 'Германия']);
    assert.equal(await q.locator('dialog[open] .simple-srv[aria-checked="true"] b').textContent(), 'Автоматически');
    assert.ok(await fits(), 'окно выбора сервера шире экрана');
    await q.locator('dialog[open] .simple-srv', { hasText: 'Германия' }).click();
    await q.waitForSelector('dialog[open]', { state: 'detached' });
    assert.ok(calls.some(([u, b]) => u === '/api/select' && b.id === 'b2'));
    await q.waitForFunction(() => /Германия/.test(document.querySelector('#simpleInfo').textContent));

    await q.locator('.simple-pick', { hasText: 'Способ обхода:' }).click();
    await q.waitForSelector('dialog[open] select');
    assert.ok(await fits(), 'окно zapret шире экрана');
    await q.selectOption('dialog[open] select', 'general (ALT)');
    await q.locator('dialog[open] .check', { hasText: 'Режим для игр' }).click();
    await q.locator('dialog[open] .check', { hasText: 'Подстраховка сервером' }).click();
    await q.waitForTimeout(300);
    assert.equal(settings.zapret.strategy, 'general (ALT)');
    assert.equal(settings.zapret.gameFilter, 'all');
    assert.equal(settings.zapret.fallback, false, 'подстраховку можно выключить');
    await q.locator('dialog[open] button', { hasText: 'Готово' }).click();
    await q.waitForFunction(() => /general \(ALT\)/.test(document.querySelector('#simpleInfo').textContent));

    await q.click('#simpleSettings');
    await q.waitForSelector('dialog[open] .simple-set-row');
    assert.ok(await fits(), 'настройки шире экрана');
    await q.locator('dialog[open] .check', { hasText: 'Включаться при запуске Naivka' }).click();
    await q.locator('dialog[open] .seg button', { hasText: 'Светлая' }).click();
    await q.locator('dialog[open] .check', { hasText: 'VPN для всех программ' }).click();
    await q.waitForTimeout(600);
    assert.equal(settings.autoConnect, false);
    assert.equal(settings.theme, 'atlas');
    assert.equal(settings.mode, 'tun');
    assert.equal(settings.simple.enabled, true, 'настройки не выводят из простого режима');
    assert.ok(posted().length > 0);
    await q.locator('dialog[open] button', { hasText: 'Готово' }).click();

    // Без прав администратора кнопка перезапускает Naivka с правами и просит сразу подключиться.
    state.admin = false; calls.length = 0;
    await q.evaluate(() => refreshState());
    await q.click('#simplePower');
    await q.waitForTimeout(400);
    assert.ok(calls.some(([u, b]) => u === '/api/elevate' && b.connect === true), 'нет перезапуска с правами');
    assert.ok(!calls.some(([u]) => u === '/api/connect'), 'без прав не подключаемся');
    state.admin = true;

    // «Проверить сервер»: шаги, причина и кнопки, которые её исправляют.
    calls.length = 0;
    await q.click('text=Не работает?');
    await q.locator('dialog[open] .simple-steps li', { hasText: 'Проверить сервер' }).locator('button').click();
    await q.locator('dialog[open] .diag-title.bad', { hasText: 'обрывается' }).waitFor();
    assert.deepEqual(await q.locator('dialog[open] .diag-steps li').evaluateAll(l => l.map(x => x.className)), ['no', 'ok', 'no']);
    assert.ok(await fits(), 'окно проверки сервера шире экрана');
    await q.locator('dialog[open] button', { hasText: 'Проверить без zapret' }).click();
    await q.locator('dialog[open] button', { hasText: 'Включить маскировку' }).click();
    await q.waitForFunction(() => S.servers.find(x => x.id === 'b2').fragment === 'full');
    await q.waitForTimeout(400);
    assert.equal(settings.servers.find(x => x.id === 'b2').fragment, 'full');
    assert.deepEqual(calls.filter(([u]) => u === '/api/server/diagnose').map(([, b]) => [b.id, b.withoutZapret]), [['b2', false], ['b2', true], ['b2', false]]);
    await q.locator('dialog[open] button', { hasText: 'Готово' }).click();

    // zapret не справляется и сайты ушли на сервер — их можно вернуть одной кнопкой.
    await q.evaluate(() => { S.zapret.fallback = true; });
    state.running = true; Object.assign(addons.zapret, { running: true, degraded: true, degradedDc: true }); calls.length = 0;
    await q.evaluate(async () => { await refreshState(); await refreshAddons(); });
    const back = q.locator('#simpleInfo button', { hasText: 'Вернуть на zapret' });
    await back.waitFor();
    assert.match(await q.locator('#simpleInfo').innerText(), /Discord не открывается через zapret, YouTube работает\. Пока через сервер/, 'не сказано, что именно ушло на сервер');
    await back.click();
    await q.waitForTimeout(300);
    assert.ok(calls.some(([u]) => u === '/api/zapret/restore'), 'нет запроса «вернуть на zapret»');
    Object.assign(addons.zapret, { running: false, degraded: false, degradedDc: false }); state.running = false;
    assert.deepEqual(qErrors, []);
    await q.close();
    console.log('Simple mode: hidden full UI, three uses, power, reconnect on switch, trouble steps, exit/enter, narrow window, no server, server pick, zapret setup, settings, elevation, server check, return to zapret: OK');
  } finally {
    await browser.close();
    server.close();
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
