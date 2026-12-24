// Чей это сервер: хостинг в списке, на главной и в подробностях; без ответа — адрес, а запрос повторяется.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), http = require('node:http');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '../web');
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://localhost');
  const file = path.resolve(root, '.' + (u.pathname === '/' ? '/index.html' : u.pathname));
  if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) { res.writeHead(404).end(); return; }
  let content = fs.readFileSync(file);
  if (file.endsWith('/app.js')) content = content.toString().replace(/\nboot\(\);\s*$/, '\n');
  res.setHeader('Content-Type', ({ '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' })[path.extname(file)] || 'application/octet-stream');
  res.end(content);
});
(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage({ viewport: { width: 1100, height: 760 } }); page.setDefaultTimeout(10000);
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    const names = await page.evaluate(() => ['Hetzner Online GmbH', 'DigitalOcean, LLC', 'JSC "TIMEWEB"', 'Aeza International Ltd', 'Contabo GmbH', 'HOSTKEY B.V.', 'OVH SAS', 'Alibaba (US) Technology Co., Ltd.', 'ООО «Селектел»', 'M247 Europe SRL', 'LLC', '', undefined].map(shortHoster));
    assert.deepEqual(names, ['Hetzner Online', 'DigitalOcean', 'TIMEWEB', 'Aeza International', 'Contabo', 'HOSTKEY', 'OVH', 'Alibaba (US) Technology', 'Селектел', 'M247 Europe', 'LLC', '', '']);

    await page.evaluate(() => {
      window.geoCalls = 0; window.geoAnswer = {}; window.now = 1e12; Date.now = () => window.now;
      S = { theme: 'pereval', showIp: true, mode: 'proxy', routing: 'ru-direct', layout: {}, selected: 'a', rules: [], ruleLists: [], wl: {}, zapret: {}, telegram: {}, subscriptions: [], ownHosts: [], experience: { effects: 'off' },
        servers: [{ id: 'a', name: 'Первый', type: 'vless', security: 'reality', host: 'one.example', port: 443 }, { id: 'b', name: 'Второй', type: 'hysteria2', host: 'two.example', port: 443 }] };
      ST = { os: 'windows', running: false, core: { present: true, naive: true, cronet: true }, download: {}, conflicts: [] }; PX = null; AD = { updates: {}, zapret: {}, telegram: {} }; SELF = { version: '1' };
      const plain = api; api = async (url, body) => url === '/api/geo/servers' ? (geoCalls++, structuredClone(geoAnswer)) : url.startsWith('/api/subscriptions') ? [] : url === '/api/addons' ? AD : {};
      save = () => {}; saveNow = async () => true; applyTheme(); go('servers');
    });
    const line = id => page.locator(`.scard[data-id="${id}"] .scard-title small`).innerText();
    const calls = () => page.evaluate(() => geoCalls);
    const ask = (ms = 0) => page.evaluate(async ms => { now += ms; await refreshServerGeo(false); }, ms);
    await page.waitForFunction(() => geoCalls === 1 && !srvGeoBusy);
    // Ответа нет — виден адрес сервера, строка не пустая.
    assert.match(await line('a'), /one\.example/);

    // Повторы: не чаще 20 секунд, дальше реже; подключились — сразу.
    await ask(5000); assert.equal(await calls(), 1);
    await page.evaluate(() => { geoAnswer = { a: { info: { ip: '5.9.0.1', isp: 'Hetzner Online GmbH', asn: 'AS24940', city: 'Нюрнберг', country: 'Германия', countryCode: 'DE' } }, b: { error: 'не удалось определить страну', info: { ip: '5.9.0.2' } } }; });
    await ask(16000); assert.equal(await calls(), 2);
    assert.match(await line('a'), /Hetzner Online, Нюрнберг$/); assert.match(await line('b'), /two\.example$/);
    await ask(30000); assert.equal(await calls(), 2, 'вторая пауза длиннее');
    await page.evaluate(() => { ST.running = true; geoAnswer.b = { info: { ip: '5.9.0.2', isp: 'DigitalOcean, LLC' } }; });
    await ask(); assert.equal(await calls(), 3, 'после подключения спрашивает сразу');
    assert.match(await line('b'), /DigitalOcean$/);
    await ask(9e6); assert.equal(await calls(), 3, 'всё известно — лишних запросов нет');

    // Полное название — в подробностях; в меню на главной — коротко.
    await page.evaluate(() => WorkspaceUI.server(S.servers[0]));
    const facts = await page.locator('dialog .server-facts').innerText();
    assert(facts.includes('Hetzner Online GmbH · AS24940') && facts.includes('Нюрнберг, Германия'), facts);
    await page.evaluate(() => { document.querySelector('dialog').close(); go('overview'); serverMenu(document.body); });
    assert.deepEqual(await page.locator('.server-pop .sm-host').allInnerTexts(), ['Hetzner Online', 'DigitalOcean']);

    // «Показывать IP» выключено — хостинг не показывается и не запрашивается.
    await page.evaluate(() => { closeRoutePop(); S.showIp = false; srvGeoKey = ''; go('servers'); });
    await ask(9e6); assert.equal(await calls(), 3);
    await page.evaluate(() => renderServers(true));
    assert.match(await line('a'), /one\.example$/);
    assert.deepEqual(errors, []);
    console.log('Server hosting: list, home menu, details, retries and privacy switch: OK');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => server.close());
