// Настоящая программа целиком: собранный exe запускается в пустой папке данных, и через его API
// проходят то, что делает человек. Ни окно, ни сборка по отдельности таких поломок не показывают.
// Linux: go build -mod=vendor -o /tmp/naivka . && node tests/app-smoke.cjs /tmp/naivka
// Windows (от администратора; ставит ядро и zapret из интернета): node tests/app-smoke.cjs naivka.exe --full
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawn, spawnSync } = require('node:child_process');

const exe = path.resolve(process.argv[2] || '');
const full = process.argv.includes('--full');
const win = process.platform === 'win32';
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'naivka-smoke-'));
const env = { ...process.env, APPDATA: home, XDG_CONFIG_HOME: home };
const sleep = ms => new Promise(r => setTimeout(r, ms));
let inst, app;

function api(p, body, token = inst.token) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? '' : JSON.stringify(body);
    const req = http.request({ host: '127.0.0.1', port: inst.port, path: p, method: body === undefined ? 'GET' : 'POST', timeout: 180000,
      headers: { 'X-Naivka-Token': token, ...(data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}) } }, res => {
      let raw = ''; res.on('data', c => { raw += c; });
      res.on('end', () => {
        let v = {}; try { v = raw ? JSON.parse(raw) : {}; } catch (_) { v = { raw }; }
        if (res.statusCode === 200) resolve(v); else reject(Object.assign(new Error(v.error || `код ${res.statusCode}`), { status: res.statusCode }));
      });
    });
    req.on('error', reject); req.on('timeout', () => req.destroy(new Error('нет ответа: ' + p)));
    req.end(data);
  });
}
async function until(what, ms, fn) {
  const end = Date.now() + ms;
  for (;;) {
    let v; try { v = await fn(); } catch (e) { v = null; if (e.fatal) throw e; }
    if (v) return v;
    if (Date.now() > end) throw new Error('не дождались: ' + what);
    await sleep(300);
  }
}
const running = name => win && spawnSync('tasklist', ['/FI', `IMAGENAME eq ${name}`, '/NH']).stdout.toString().toLowerCase().includes(name);
const reg = (key, name) => spawnSync('reg', ['query', key, ...(name ? ['/v', name] : ['/ve'])]).stdout.toString();
const proxyOn = () => /ProxyEnable\s+REG_DWORD\s+0x1/.test(reg('HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings', 'ProxyEnable'));
const step = async (name, fn) => { const t = Date.now(); await fn(); console.log(`  ✓ ${name} (${((Date.now() - t) / 1000).toFixed(1)} с)`); };
// Адрес машин GitHub Actions общий, и лимит запросов к API на нём часто исчерпан. Тогда берём те же файлы,
// заранее скачанные и сверенные по SHA-256 (ci.yml), и проверяем остальное. Любая другая ошибка — поломка.
const limited = e => /ограничил число запросов/.test(e || '');
const programs = path.join(process.env.ProgramFiles || home, 'Naivka'); // с правами администратора компоненты лежат там
function prepared(name, to, version) {
  const from = process.env[name];
  assert.ok(from && fs.existsSync(from), `лимит GitHub, а готовых файлов нет: ${name}`);
  console.log('    лимит GitHub — беру заранее сверенные файлы');
  fs.cpSync(from, to, { recursive: true });
  if (version) fs.writeFileSync(path.join(path.dirname(to), 'version.txt'), version);
}

const LINK = 'trojan://smoke-secret-password@127.0.0.1:9?security=tls&sni=smoke.example#Smoke';

async function main() {
  const dir = path.join(home, 'Naivka');
  app = spawn(exe, ['--no-elevate'], { env, stdio: 'ignore' });
  let exited = null; app.on('exit', c => { exited = c; });
  await step('запуск', async () => {
    inst = await until('instance.json', 40000, () => { assert.equal(exited, null, 'Naivka закрылась при запуске: ' + exited); return JSON.parse(fs.readFileSync(path.join(dir, 'instance.json'))); });
    await until('ответ API', 20000, () => api('/api/state'));
  });
  const settings = () => api('/api/settings');
  const save = async patch => { await api('/api/settings', { ...await settings(), ...patch }); return settings(); };

  await step('без ключа API закрыт', async () => {
    await assert.rejects(api('/api/settings', undefined, 'чужой'.replace(/./g, 'x')), e => e.status === 403 || e.status === 401);
  });
  await step('сервер из ссылки, пароль на диске зашифрован', async () => {
    const r = await api('/api/import', { text: LINK });
    assert.equal(r.added, 1);
    const raw = fs.readFileSync(path.join(dir, 'settings.json'), 'utf8');
    if (win) assert.ok(!raw.includes('smoke-secret-password'), 'пароль лежит открытым текстом');
    assert.equal((await settings()).servers[0].password, 'smoke-secret-password');
  });
  await step('простой режим и обратно', async () => {
    await save({ routing: 'global', failover: false, autoConnect: false });
    const before = await settings();
    const on = await save({ simple: { enabled: true, use: 'zapret' } });
    assert.equal(on.simple.enabled, true); assert.equal(on.zapretOnly, true);
    const both = await save({ simple: { enabled: true, use: 'both' } });
    assert.equal(both.zapretOnly, false); assert.equal(both.zapret.enabled, true); assert.equal(both.routing, 'ru-direct');
    const off = await save({ simple: { enabled: false } });
    for (const k of ['routing', 'failover', 'autoConnect', 'zapretOnly']) assert.equal(off[k], before[k], k);
    assert.equal(off.zapret.enabled, before.zapret.enabled);
  });
  await step('приглашение через вторую копию', async () => {
    const id = (await settings()).servers[0].id;
    const { invite } = await api('/api/invite', { ids: [id], name: 'Smoke', simple: true });
    assert.match(invite, /^naivka:\/\/invite\/[\w-]+$/);
    if (win) {
      const cmd = await until('ссылки naivka:// в реестре', 10000, () => { const v = reg('HKCU\\Software\\Classes\\naivka\\shell\\open\\command'); return /--invite "%1"/.test(v) && v; });
      assert.ok(cmd.toLowerCase().includes(path.basename(exe).toLowerCase()), cmd);
    }
    const second = spawn(exe, ['--invite', invite, '--replace'], { env, stdio: 'ignore' });
    const code = await Promise.race([new Promise(r => second.on('exit', r)), sleep(20000).then(() => 'не закрылась')]);
    assert.equal(code, 0, 'вторая копия: ' + code);
    const st = await until('вопрос о приглашении', 5000, async () => { const s = await api('/api/state'); return s.invite && s; });
    assert.equal(st.invite.name, 'Smoke'); assert.equal(st.invite.servers[0].known, true);
    assert.equal((await api('/api/invite/close', { id: st.invite.id, accept: true })).added, 0);
    assert.equal((await api('/api/state')).invite, undefined);
    assert.equal((await settings()).servers.length, 1);
  });
  await step('причина сбоя сервера', async () => {
    const r = await api('/api/server/diagnose', { id: (await settings()).servers[0].id });
    // Порт 9 на этом же компьютере закрыт; без прямого выхода в интернет вывод — «нет интернета».
    assert.ok(['closed', 'offline'].includes(r.verdict), JSON.stringify(r));
    assert.ok(!JSON.stringify(r).includes('smoke-secret'));
  });
  await step('отчёт без секретов', async () => {
    assert.ok(!JSON.stringify(await api('/api/report')).includes('smoke-secret'), 'пароль попал в отчёт');
  });

  if (full) {
    await step('ядро: скачать, включить, вернуть системный прокси', async () => {
      if (!(await api('/api/state')).core.present) {
        await api('/api/core/download', {});
        const st = await until('ядро', 150000, async () => { const s = await api('/api/state'); return !s.download.active && (s.core.present || s.download.error) && s; });
        if (limited(st.download.error)) prepared('NAIVKA_SMOKE_CORE', path.join(programs, 'core'));
        else assert.ok(st.core.present, st.download.error);
      }
      assert.equal(proxyOn(), false);
      await api('/api/connect', {});
      await until('работа ядра', 20000, async () => (await api('/api/state')).running);
      await until('системный прокси', 10000, proxyOn);
      const r = await api('/api/server/diagnose', { id: (await settings()).servers[0].id });
      assert.equal(r.verdict, 'closed', JSON.stringify(r)); // тот же вывод и при включённом VPN
      await api('/api/disconnect', {});
      await until('прежний системный прокси', 10000, () => !proxyOn());
      assert.equal((await api('/api/state')).running, false);
    });
    await step('zapret: установить, включить кнопкой, выключить', async () => {
      assert.equal((await api('/api/state')).admin, true, 'нужны права администратора');
      await api('/api/zapret/install', {});
      const z = await until('zapret', 120000, async () => { const v = (await api('/api/addons')).zapret; return !v.busy && (v.installed || v.error) && v; });
      if (!z.installed && limited(z.error)) prepared('NAIVKA_SMOKE_ZAPRET', path.join(programs, 'zapret', '2.0.0'), '2.0.0');
      else assert.ok(z.installed, z.error);
      await save({ simple: { enabled: true, use: 'zapret' } });
      await api('/api/connect', {});
      assert.equal((await api('/api/state')).zapretOn, true);
      await sleep(4000);
      const v = (await api('/api/addons')).zapret;
      assert.ok(v.running && running('winws2.exe'), 'zapret закрылся: ' + v.lastError);
      assert.equal(v.degraded, false, 'сразу после запуска не должно быть «не справляется»');
      await api('/api/disconnect', {});
      await until('остановка zapret', 10000, async () => !(await api('/api/state')).zapretOn && !running('winws2.exe'));
      await save({ simple: { enabled: false } });
    });
  }
  await step('выход', async () => {
    await api('/api/quit', {});
    await until('закрытие Naivka', 20000, () => exited !== null);
    assert.equal(exited, 0, 'код выхода ' + exited);
    assert.ok(!fs.existsSync(path.join(dir, 'instance.json')), 'остался instance.json');
    if (full) for (const n of ['sing-box.exe', 'winws2.exe']) assert.ok(!running(n), 'остался ' + n);
  });
}

main().then(() => console.log('Naivka целиком: OK'), async e => {
  console.error(e);
  try { console.error('Журнал:', (await api('/api/logs')).slice(-40).map(l => l.text || l).join('\n')); } catch (_) { /* уже закрыта */ }
  try { console.error(fs.readFileSync(path.join(home, 'Naivka', 'naivka.log'), 'utf8').slice(-3000)); } catch (_) { /* нет файла */ }
  process.exitCode = 1;
}).finally(async () => {
  if (app && app.exitCode === null) app.kill();
  await sleep(500);
  try { fs.rmSync(home, { recursive: true, force: true }); } catch (_) { /* WebView2 ещё держит свою папку */ }
  process.exit(); // не ждать запасных таймеров
});
