// Временная проверка: своё окно на движке 109, с подробностями.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const [, , exe, out] = process.argv;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ps = script => { const r = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8' }); if (r.stderr) console.log(r.stderr.slice(0, 600)); return r.stdout.trim(); };
const shot = f => ps(`Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $i=New-Object System.Drawing.Bitmap $b.Width,$b.Height; [System.Drawing.Graphics]::FromImage($i).CopyFromScreen(0,0,0,0,$i.Size); $i.Save('${path.join(out, f)}')`);
(async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'naivka-109-')), dir = path.join(home, 'Naivka');
  const app = spawn(exe, ['--no-elevate'], { env: { ...process.env, APPDATA: home }, stdio: 'ignore' });
  let gone = null; app.on('exit', c => { gone = c; console.log('Naivka закрылась', c); });
  const read = f => { try { return fs.readFileSync(path.join(dir, f), 'utf8'); } catch (_) { return ''; } };
  let ok = false;
  for (let i = 0; i < 16 && gone === null && !ok; i++) {
    await sleep(4000);
    ok = /"tries":0/.test(read('window.json'));
    console.log((i + 1) * 4, 'с', read('window.json'), 'окно:', ps(`(Get-Process -Id ${app.pid}).MainWindowTitle`), '| движок:',
      ps(`(Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" | ForEach-Object { "$($_.ProcessId)<$($_.ParentProcessId)" + $(if ($_.CommandLine -match '--type=([a-z-]+)') { ' ' + $matches[1] }) }) -join ', '`));
  }
  await sleep(4000); shot('own.png');
  console.log('журнал:', read('naivka.log').slice(-1500));
  const inst = JSON.parse(read('instance.json')), h = { 'X-Naivka-Token': inst.token, 'Content-Type': 'application/json' };
  const st = await (await fetch(`http://127.0.0.1:${inst.port}/api/state`, { headers: h })).json();
  console.log('своё окно:', ok, 'в браузере:', !!st.inBrowser);
  console.log(JSON.stringify(await (await fetch(`http://127.0.0.1:${inst.port}/api/report`, { headers: h })).json()).slice(-1800));
  console.log(ps(`Get-WinEvent -FilterHashtable @{LogName='Application'; ProviderName='Application Error'; StartTime=(Get-Date).AddMinutes(-3)} -MaxEvents 3 -ErrorAction SilentlyContinue | ForEach-Object Message`));
  await fetch(`http://127.0.0.1:${inst.port}/api/quit`, { method: 'POST', headers: h, body: '{}' }).catch(() => {});
  await sleep(2000);
  process.exit(ok ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
