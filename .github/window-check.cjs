// Временная проверка: WebView2 нет → вопрос → «Да» → установщик Microsoft → своё окно.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const [, , exe, out] = process.argv;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ps = script => { const r = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8' }); if (r.stderr) console.log(r.stderr.slice(0, 600)); return r.stdout.trim(); };
const shot = f => ps(`Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $i=New-Object System.Drawing.Bitmap $b.Width,$b.Height; [System.Drawing.Graphics]::FromImage($i).CopyFromScreen(0,0,0,0,$i.Size); $i.Save('${path.join(out, f)}')`);
(async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'naivka-ask-')), dir = path.join(home, 'Naivka');
  const app = spawn(exe, ['--no-elevate'], { env: { ...process.env, APPDATA: home }, stdio: 'ignore' });
  app.on('exit', c => console.log('Naivka закрылась', c));
  await sleep(10000);
  shot('ask.png');
  console.log('окно вопроса:', ps(`(Get-Process -Id ${app.pid}).MainWindowTitle`));
  console.log(ps(`$w = New-Object -ComObject WScript.Shell; $w.AppActivate(${app.pid}); Start-Sleep 1; $w.SendKeys('{ENTER}')`));
  let ok = false;
  const read = f => { try { return fs.readFileSync(path.join(dir, f), 'utf8'); } catch (_) { return ''; } };
  for (let i = 0; i < 100 && !ok; i++) {
    await sleep(2000);
    ok = /"tries":0/.test(read('window.json')) && ps(`@(Get-Process msedgewebview2 -ErrorAction SilentlyContinue).Count`) !== '0';
    if (i % 5 === 0) console.log(i * 2, 'с', read('window.json'), ps(`(Get-Process | Where-Object { $_.Name -match 'webview|EdgeUpdate' } | ForEach-Object Name | Sort-Object -Unique) -join ' '`));
  }
  await sleep(4000);
  shot('done.png');
  const inst = JSON.parse(read('instance.json')), h = { 'X-Naivka-Token': inst.token, 'Content-Type': 'application/json' };
  const st = await (await fetch(`http://127.0.0.1:${inst.port}/api/state`, { headers: h })).json();
  console.log('в браузере:', !!st.inBrowser, 'своё окно:', ok);
  console.log((await (await fetch(`http://127.0.0.1:${inst.port}/api/logs`, { headers: h })).text()).slice(0, 1500));
  await fetch(`http://127.0.0.1:${inst.port}/api/quit`, { method: 'POST', headers: h, body: '{}' }).catch(() => {});
  await sleep(3000);
  process.exit(ok && !st.inBrowser ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
