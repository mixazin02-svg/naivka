// Регулятор эффектов (web/experience.js): при устойчивых рывках снижает анимацию на ступень,
// помнит это, объясняет и возвращает по кнопке; с keepEffects не трогает ничего.
// Run: CHROMIUM_PATH=/path/to/chromium node tests/effects-governor.browser.cjs
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '..');

async function run(browser, { frameMs, prefs, seconds, before }) {
  const page = await browser.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.stack));
  await page.clock.install({ time: new Date('2026-12-01T12:00:00Z') });
  // Своё «происхождение» страницы — иначе нет localStorage.
  await page.route('http://naivka.test/**', r => r.fulfill({ contentType: 'text/html', body: '<!doctype html><body></body>' }));
  await page.goto('http://naivka.test/');
  // Кадры с заданным интервалом: так выглядит окно, которое не успевает рисовать.
  await page.evaluate(ms => {
    window.requestAnimationFrame = cb => setTimeout(() => cb(performance.now()), ms);
    window.cancelAnimationFrame = id => clearTimeout(id);
  }, frameMs);
  if (before) await page.evaluate(before);
  await page.addScriptTag({ path: path.join(root, 'web/experience.js') });
  const out = await page.evaluate(p => {
    window.events = [];
    NaivkaExperience.on('effects.reduced', e => events.push(e.detail));
    NaivkaExperience.configure(p);
    return document.documentElement.dataset.effects;
  }, prefs);
  await page.clock.runFor(seconds * 1000);
  const res = await page.evaluate(() => ({
    effects: document.documentElement.dataset.effects, events, reduced: NaivkaExperience.reduced,
    stored: localStorage.getItem('naivka-fx-cap'),
  }));
  res.initial = out;
  res.page = page;
  assert.deepEqual(errors, []);
  return res;
}

(async () => {
  const executablePath = process.env.CHROMIUM_PATH || (fs.existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined);
  const browser = await chromium.launch({ headless: true, executablePath, args: ['--no-sandbox'] });
  try {
    // Плавно (60 кадров/с) — ничего не меняется.
    let r = await run(browser, { frameMs: 16, prefs: { effects: 'full' }, seconds: 120 });
    assert.equal(r.effects, 'full'); assert.equal(r.events.length, 0); assert.equal(r.reduced, null);
    await r.page.close();

    // Рывки (~12 кадров/с): «Полный» → «Баланс» → «Минимум», не ниже.
    r = await run(browser, { frameMs: 80, prefs: { effects: 'full' }, seconds: 240 });
    assert.equal(r.initial, 'full');
    assert.equal(r.effects, 'low');
    assert.deepEqual(r.events.map(e => e.level), ['balanced', 'low']);
    assert.ok(r.events[0].fps >= 10 && r.events[0].fps <= 14, 'замер кадров: ' + r.events[0].fps);
    assert.equal(r.reduced.chosen, 'full'); assert.equal(r.reduced.level, 'low');
    assert.equal(JSON.parse(r.stored).level, 'low');
    // «Вернуть» снимает потолок и возвращает выбор человека.
    const back = await r.page.evaluate(() => { NaivkaExperience.restore(); return [document.documentElement.dataset.effects, localStorage.getItem('naivka-fx-cap'), NaivkaExperience.reduced]; });
    assert.deepEqual(back, ['full', null, null]);
    await r.page.close();

    // Потолок помнится между запусками (неделю) — сразу «Минимум» без новых замеров.
    r = await run(browser, {
      frameMs: 16, prefs: { effects: 'balanced' }, seconds: 1,
      before: () => localStorage.setItem('naivka-fx-cap', JSON.stringify({ level: 'low', at: Date.now(), fps: 11 })),
    });
    assert.equal(r.initial, 'low');
    await r.page.close();

    // «Не снижать»: рывки есть, но выбор человека не трогаем.
    r = await run(browser, { frameMs: 80, prefs: { effects: 'balanced', keepEffects: true }, seconds: 240 });
    assert.equal(r.effects, 'balanced'); assert.equal(r.events.length, 0);
    await r.page.close();
    console.log('Effects governor: OK');
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
