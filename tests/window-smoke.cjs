// Своё окно на настоящей Windows: собранный exe открывает его через WebView2, а не в браузере; если движок
// дважды не запустился — переходит в браузер, и по кнопке возвращается в своё окно.
// node tests/window-smoke.cjs Naivka.exe
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const exe = path.resolve(process.argv[2] || '');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const step = async (name, fn) => { const t = Date.now(); const v = await fn(); console.log(`  ✓ ${name} (${((Date.now() - t) / 1000).toFixed(1)} с)`); return v; };
async function until(what, ms, fn) {
  for (const end = Date.now() + ms; ;) {
    let v; try { v = await fn(); } catch (_) { v = null; }
    if (v) return v;
    if (Date.now() > end) throw new Error('не дождались: ' + what);
    await sleep(300);
  }
}
const ps = script => spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8' }).stdout.trim();

async function start(memory, env) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'naivka-window-')), dir = path.join(home, 'Naivka');
  fs.mkdirSync(dir);
  const file = path.join(dir, 'window.json');
  if (memory) fs.writeFileSync(file, JSON.stringify(memory));
  const app = spawn(exe, ['--no-elevate'], { env: { ...process.env, APPDATA: home, ...env }, stdio: 'ignore' });
  let exited = null; app.on('exit', c => { exited = c; });
  const inst = await until('instance.json', 40000, () => JSON.parse(fs.readFileSync(path.join(dir, 'instance.json'))));
  const api = async (p, body) => {
    const r = await fetch(`http://127.0.0.1:${inst.port}${p}`, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body),
      headers: { 'X-Naivka-Token': inst.token, 'Content-Type': 'application/json' } });
    assert.equal(r.status, 200, p); return r.json();
  };
  return { app, api, dir, memory: () => JSON.parse(fs.readFileSync(file)), exited: () => exited,
    title: () => ps(`(Get-Process -Id ${app.pid}).MainWindowTitle`),
    // Окно целиком на экране: иначе не видно заголовка с кнопками.
    onScreen: () => ps(`Add-Type -AssemblyName System.Windows.Forms; Add-Type 'using System; using System.Runtime.InteropServices; public struct R { public int L, T, Rt, B; } public class W { [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out R r); [DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); }'; [void][W]::SetProcessDPIAware(); $r = New-Object R; [void][W]::GetWindowRect((Get-Process -Id ${app.pid}).MainWindowHandle, [ref]$r); $s = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea; "$($r.L -ge $s.Left -and $r.T -ge $s.Top -and $r.Rt -le $s.Right -and $r.B -le $s.Bottom) $($r.L),$($r.T),$($r.Rt),$($r.B) $s"`),
    // Свой движок узнаём по папке данных: версия 109 запускает себя через посредника, и её родитель — уже не Naivka.
    engines: () => Number(ps(`@(Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" | Where-Object { $_.CommandLine -like '*${path.basename(home)}*' }).Count`)) };
}
async function quit(n) {
  await n.api('/api/quit', {}).catch(() => {});
  await until('выход', 15000, () => n.exited() !== null);
  assert.equal(n.exited(), 0);
}
// Страница ожила: движок отрисовал окно, и она сама спрашивает состояние. Снимок окна — только на глаз, его делает CI.
const alive = n => until('страница в своём окне', 60000, async () => { assert.equal(n.exited(), null, 'Naivka закрылась'); return n.memory().tries === 0 && n.title() === 'Naivka' && n.engines() > 0; })
  .catch(async e => {
    const st = await n.api('/api/state').catch(() => ({}));
    e.message += `: window.json ${JSON.stringify(n.memory())}, окно «${n.title()}», движков ${n.engines()}, в браузере ${!!st.inBrowser}`;
    throw e;
  });

(async () => {
  const version = (await step('своё окно', async () => {
    const n = await start();
    await alive(n);
    const st = await n.api('/api/state');
    assert.ok(!st.inBrowser, 'открылось в браузере');
    const place = n.onScreen();
    assert.match(place, /^True/, 'окно вышло за экран: ' + place);
    if (process.argv[3]) { await sleep(3000); ps(`Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $i=New-Object System.Drawing.Bitmap $b.Width,$b.Height; [System.Drawing.Graphics]::FromImage($i).CopyFromScreen(0,0,0,0,$i.Size); $i.Save('${path.resolve(process.argv[3])}')`); }
    await quit(n);
    return n;
  })).memory().version;
  await step('дважды не открылось — браузер, по кнопке — снова своё окно', async () => {
    const n = await start({ version, tries: 2 });
    await until('браузер', 30000, async () => (await n.api('/api/state')).inBrowser);
    assert.equal(n.engines(), 0);
    await n.api('/api/window/own', {});
    await alive(n);
    assert.ok(!(await n.api('/api/state')).inBrowser);
    await quit(n);
  });
  await step('WebView2 нет и от него отказались — браузер без вопросов', async () => {
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'naivka-empty-'));
    const n = await start({ version, declined: true }, { WEBVIEW2_BROWSER_EXECUTABLE_FOLDER: empty });
    await until('браузер', 30000, async () => (await n.api('/api/state')).inBrowser);
    assert.equal(n.engines(), 0);
    await quit(n);
  });
  console.log('Своё окно: OK');
})().catch(e => { console.error(e); process.exit(1); });
