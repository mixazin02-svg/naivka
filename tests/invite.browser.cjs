// Приглашения (web/invite.js): вставленное сообщение открывает окно с вопросом, без «Добавить» ничего
// не меняется; окно «Пригласить друга» собирает готовое сообщение.
// Run: CHROMIUM_PATH=/path/to/chromium node tests/invite.browser.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '..', 'web');

const base = {
  theme: 'dark', accent: '#B6E35A', lang: 'ru', nav: 'list', mode: 'proxy', routing: 'ru-direct', servers: [], rules: [], ruleLists: [], subscriptions: [],
  selected: 'auto', achievements: false, mascot: false, mixedPort: 2080, dnsRemote: '1.1.1.1', dnsDirect: 'https://common.dot.dns.yandex.net/dns-query',
  testUrl: 'https://example.com', testInterval: '3m', logLevel: 'info', experience: { effects: 'off' }, extraOutbounds: '', extraRules: '', override: '',
  ownServer: true, wall: {}, zapret: { enabled: false }, telegram: {}, wl: {}, share: { enabled: false, auth: true, port: 2090, password: 'x' }, simple: { enabled: false, use: '' },
};
const friend = { id: 'n1', name: 'Нидерланды', type: 'vless', security: 'reality', transport: 'tcp', host: 'nl.example.invalid', port: 443, uuid: 'u' };
let settings, state, calls;
const reset = () => { settings = JSON.parse(JSON.stringify(base)); calls = [];
  state = { running: false, starting: false, admin: true, os: 'windows', core: { present: true, version: '1.14', naive: true, cronet: true }, download: {}, dataDir: 'C:\\Naivka', mixedPort: 2080 }; };
const addons = { zapret: { installed: '', running: false, pick: {}, trial: {} }, telegram: {}, updates: { zapret: {}, telegram: {}, core: {}, naive: {}, mieru: {}, xray: {} } };
const invite = { id: 'i1', name: 'Аня', simple: true, servers: [{ name: 'Нидерланды', host: 'nl.example.invalid', proto: 'VLESS Reality', known: false }] };
const TEXT = 'Аня приглашает вас в Naivka\n1. Скачайте\nnaivka://invite/QUJD';

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname.startsWith('/api/')) {
    let raw = ''; for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : {};
    if (req.method === 'POST') calls.push([url.pathname, body]);
    if (url.pathname === '/api/settings' && req.method === 'POST') settings = body;
    if (url.pathname === '/api/invite/open') state.invite = invite;
    if (url.pathname === '/api/invite/close') { delete state.invite; if (body.accept) settings.servers = [...settings.servers, friend]; }
    const result = { '/api/settings': settings, '/api/state': state, '/api/addons': addons, '/api/proxies': { running: false }, '/api/logs': [], '/api/conns': [],
      '/api/invite/open': invite, '/api/invite/close': { added: 1, settings }, '/api/invite': { invite: 'naivka://invite/' + (body.simple ? 'SIMPLE' : 'FULL'), download: 'https://example.com/latest' } }[url.pathname] || {};
    res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(result)); return;
  }
  const file = path.resolve(root, '.' + (url.pathname === '/' ? '/index.html' : url.pathname));
  if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
  res.setHeader('Content-Type', ({ '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.webp': 'image/webp' })[path.extname(file)] || 'application/octet-stream');
  res.end(fs.readFileSync(file));
});

const paste = (p, sel, text) => p.evaluate(([sel, text]) => {
  const data = new DataTransfer(); data.setData('text/plain', text);
  (sel ? document.querySelector(sel) : document.body).dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
}, [sel, text]);
const posts = u => calls.filter(([x]) => x === u).map(([, b]) => b);

(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const executablePath = process.env.CHROMIUM_PATH || (fs.existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined);
  const browser = await chromium.launch({ headless: true, executablePath, args: ['--no-sandbox'] });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const errors = [];
  const openPage = async (w, hgt) => {
    const p = await browser.newPage({ viewport: { width: w, height: hgt } });
    p.setDefaultTimeout(10000);
    p.on('pageerror', e => errors.push(e.stack));
    await p.goto(origin);
    return p;
  };
  try {
    // Новичок: окно знакомства, вставка в пустое место — вопрос, «Не добавлять» ничего не меняет.
    reset();
    const p = await openPage(420, 640);
    await p.waitForSelector('.onb');
    await paste(p, '', TEXT);
    const dlg = p.locator('dialog[open]');
    await dlg.locator('.invite-list li', { hasText: 'nl.example.invalid' }).waitFor();
    assert.match(await dlg.innerText(), /Аня\s+делится с вами сервером/);
    assert.ok(await p.evaluate(() => { const d = document.querySelector('dialog[open]'); return d.scrollWidth <= d.clientWidth + 1; }), 'окно шире экрана');
    await dlg.locator('button', { hasText: 'Не добавлять' }).click();
    await p.waitForSelector('dialog[open]', { state: 'detached' });
    await p.waitForTimeout(200);
    assert.deepEqual(posts('/api/invite/close'), [{ id: 'i1', accept: false }]);
    assert.equal(settings.servers.length, 0);

    // Снова (теперь пришло от второй копии Naivka): добавляем и сразу попадаем в простой режим с сервером.
    invite.id = 'i2'; state.invite = invite;
    await p.evaluate(() => refreshState());
    await dlg.locator('.invite-list').waitFor();
    assert.equal(await dlg.locator('input[type=checkbox]').isChecked(), true);
    await Promise.all([p.waitForNavigation(), dlg.locator('button', { hasText: /^Добавить$/ }).click()]);
    await p.waitForSelector('#simple:not([hidden]) #simplePower');
    assert.equal(settings.simple.enabled, true);
    assert.equal(settings.servers.length, 1);

    // «Пригласить друга» из простого режима: готовое сообщение, галочка простого режима меняет ссылку.
    await p.locator('.simple-pick', { hasText: 'Сменить' }).first().click();
    await dlg.locator('button', { hasText: 'Пригласить друга' }).click();
    await p.waitForFunction(() => /naivka:\/\/invite\/SIMPLE$/.test(document.querySelector('.invite-text')?.value || ''));
    await dlg.locator('input[type=text]').fill('Аня');
    await p.waitForFunction(() => document.querySelector('.invite-text').value.startsWith('Аня приглашает вас в Naivka\n1. Скачайте и откройте Naivka: https://example.com/latest\n'));
    await dlg.locator('input[type=checkbox]').uncheck();
    await p.waitForFunction(() => /invite\/FULL$/.test(document.querySelector('.invite-text').value));
    assert.deepEqual(posts('/api/invite').at(-1), { ids: ['n1'], name: 'Аня', simple: false });
    assert.ok(await p.evaluate(() => { const d = document.querySelector('dialog[open]'); return d.scrollWidth <= d.clientWidth + 1; }), 'окно приглашения шире экрана');
    await p.close();

    // Обычный интерфейс: вставка в поле «Вставить ссылки» тоже спрашивает; простой режим не навязывается.
    reset(); settings.servers = [{ ...friend, id: 'old', name: 'Свой' }]; invite.id = 'i3';
    const q = await openPage(1280, 800);
    await q.waitForSelector('.shell');
    await q.waitForFunction(() => typeof ST !== 'undefined' && ST);
    await q.evaluate(() => importLinksDialog());
    await paste(q, 'dialog[open] textarea', TEXT);
    const last = q.locator('dialog[open]').last();
    await last.locator('.invite-list').waitFor();
    assert.equal(await last.locator('input[type=checkbox]').isChecked(), false);
    await last.locator('button', { hasText: /^Добавить$/ }).click();
    await q.waitForSelector('dialog[open]', { state: 'detached' });
    assert.equal(await q.evaluate(() => S.servers.length), 2);
    assert.deepEqual(posts('/api/import'), [], 'добавлено мимо вопроса');
    await q.close();

    assert.deepEqual(errors, []);
    console.log('Invite: paste anywhere asks first, decline, accept into simple mode, compose message, full mode: OK');
  } finally {
    await browser.close();
    server.close();
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
