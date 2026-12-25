'use strict';
// «Никогда не проси об этом»: главная как экран взлома. Плазма бежит между двумя направляющими с засечками,
// узлы взяты в скобки прицела; при подключении скобки сходятся — узел захвачен. Геометрию даёт branches.js.
window.HackNet = (() => {
  const RAIL = 15.5, NOTCH = 34, ARM = 10;
  // Направляющие одного отрезка: у элементов сходятся к линии, на просторе идут по бокам плазмы.
  function rails(bed) {
    if (bed.rails) return bed.rails;
    const line = new Path2D(), notch = new Path2D(), reach = f => RAIL * Math.min(1, Plasma.between(bed.env, f) * 2.6), last = bed.n - 1.001;
    for (const side of [-1, 1]) {
      for (let f = 0; f <= last; f += 1) line[f ? 'lineTo' : 'moveTo'](...Plasma.spot(bed, f, side * reach(f)));
      if (last > 0) line.lineTo(...Plasma.spot(bed, last, side * reach(last))); // до самого элемента
      for (let s = NOTCH, i = 0; s < bed.s[bed.n - 1] - NOTCH / 2; s += NOTCH, i++) {
        let f = 0; while (f < bed.n - 2 && bed.s[f + 1] < s) f++;
        const r = reach(f); if (r < RAIL - .5) continue;
        const a = Plasma.spot(bed, f, side * r), b = Plasma.spot(bed, f, side * (r + (i % 4 ? 3 : 5.5))); notch.moveTo(a[0], a[1]); notch.lineTo(b[0], b[1]);
      }
    }
    return bed.rails = { line, notch };
  }
  function rail(ctx, beds, color, alpha) {
    if (alpha < .02) return;
    ctx.save(); ctx.strokeStyle = color; ctx.lineWidth = 1; ctx.globalAlpha *= alpha * .42;
    for (const bed of beds) { const q = rails(bed); ctx.stroke(q.line); ctx.stroke(q.notch); }
    ctx.restore();
  }
  // Скобки вокруг таблички: at(l) — точка её оси на расстоянии l от середины (табличка изогнута вместе с ветвью).
  // taken: 0 — узел ещё свободен, 1 — захвачен.
  function brackets(ctx, { mid, at }, w, h, color, taken) {
    const e = 1 - (1 - taken) ** 3, pad = 5 + 26 * (1 - e), E = w / 2 + pad, H = h / 2 + pad;
    const spot = (l, v) => { const [x, y, a] = at(Math.max(-w / 2, Math.min(w / 2, l))), over = l - Math.max(-w / 2, Math.min(w / 2, l)); return [mid[0] + x + Math.cos(a) * over - Math.sin(a) * v, mid[1] + y + Math.sin(a) * over + Math.cos(a) * v]; };
    ctx.save(); ctx.strokeStyle = color; ctx.lineWidth = 1.6; ctx.globalAlpha *= Math.min(1, taken * 3); ctx.beginPath();
    for (const x of [-1, 1]) for (const y of [-1, 1]) [[x * (E - ARM), y * H], [x * E, y * H], [x * E, y * (H - ARM * .7)]].forEach((p, i) => ctx[i ? 'lineTo' : 'moveTo'](...spot(...p)));
    ctx.stroke(); ctx.restore();
  }
  // Скобки вокруг шестигранного узла — его же углы.
  function corners(ctx, x, y, r, color, taken) {
    const e = 1 - (1 - taken) ** 3, R = r + 7 + 24 * (1 - e), p = i => [x + R * Math.sin(Math.PI / 3 * i), y - R * Math.cos(Math.PI / 3 * i)];
    ctx.save(); ctx.strokeStyle = color; ctx.lineWidth = 1.6; ctx.globalAlpha *= Math.min(1, taken * 3); ctx.beginPath();
    for (let i = 0; i < 6; i++) { const a = p(i), b = p(i + 1), c = p(i + 5), k = .3; ctx.moveTo(a[0] + (c[0] - a[0]) * k, a[1] + (c[1] - a[1]) * k); ctx.lineTo(...a); ctx.lineTo(a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k); }
    ctx.stroke(); ctx.restore();
  }
  // Место, где выноска метки берётся за луч.
  function clamp(ctx, [x, y], color, core) {
    ctx.save(); ctx.translate(x, y); ctx.rotate(Math.PI / 4); ctx.fillStyle = color; ctx.fillRect(-5, -5, 10, 10); ctx.fillStyle = core; ctx.fillRect(-2.4, -2.4, 4.8, 4.8); ctx.restore();
  }
  return { rail, brackets, corners, clamp };
})();
