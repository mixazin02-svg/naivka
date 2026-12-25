'use strict';
// Плазма ветвей на главной. Вдоль ветви лежит сетка: столбцы — по ходу линии, строки — поперёк. В узлах — поле:
// сколько пикселей до края сгустка. Поле рвёт и тянет шум, а рисуем мы его срезы ровными матовыми тонами, без свечения.
window.Plasma = (() => {
  const STEP = 5, ROW = 2.6, SIDE = 8, ROWS = SIDE * 2 + 1, EDGE = -3;
  // Случайные числа свои и одни и те же: рисунок зависит только от места и времени.
  const lattice = new Float32Array(65536);
  for (let i = 0, z = 20407; i < 65536; i++) { z = Math.imul(z ^ z >>> 15, 2246822519) + 0x9e3779b9 | 0; lattice[i] = ((z ^ z >>> 13) >>> 0) / 0x7fffffff - 1; }
  // Плавный шум от −1 до 1.
  function noise(x, y) {
    const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j, a = u * u * (3 - 2 * u), b = v * v * (3 - 2 * v);
    const p = i & 255, q = i + 1 & 255, m = (j & 255) << 8, n = (j + 1 & 255) << 8;
    const top = lattice[p | m] + (lattice[q | m] - lattice[p | m]) * a, low = lattice[p | n] + (lattice[q | n] - lattice[p | n]) * a;
    return top + (low - top) * b;
  }
  // Отрезок ветви между двумя элементами: точки пути { t, point, normal, env, droop } через равные шаги.
  function bed(points) {
    const n = points.length, put = f => Float32Array.from(points, f), s = new Float32Array(n);
    for (let i = 1; i < n; i++) { const a = points[i - 1].point, b = points[i].point; s[i] = s[i - 1] + Math.sqrt((b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2); }
    return { n, s, t: put(p => p.t), x: put(p => p.point[0]), y: put(p => p.point[1]), nx: put(p => p.normal[0]), ny: put(p => p.normal[1]), env: put(p => p.env), droop: put(p => p.droop),
      mid: new Float32Array(n), D: new Float32Array(n * ROWS), seen: new Uint8Array(n * ROWS), sink: 0 };
  }
  // Насколько середину плазмы уводит в сторону в месте s.
  const sway = (s, m) => m.bloom * (3.2 + 5 * m.life) * (noise((s - m.flow * .35) / 150 + m.seed, m.time * .34) * 1.1 + noise((s - m.flow * .7) / 74 + m.seed * 3, m.time * .6 + 50) * .32);
  // Один кадр: m — { time, flow, life, bloom, seed, lean, shake, clumps: [[s, сила]…], calm: s => 0…1 }.
  function stir(q, m) {
    const { n, s, env, mid, D } = q; q.sink = m.droop;
    for (let i = 0; i < n; i++) {
      const e = env[i], hush = m.calm ? m.calm(q.t[i]) : 1, c = mid[i] = e * hush * (sway(s[i], m) + (m.shake ? Math.sin(s[i] / 48 - m.time * 13) * m.shake * 4.5 : 0));
      let heat = 0; for (const [at, size] of m.clumps) { const d = (s[i] - at) / 13; if (d * d < 9) heat += size * Math.exp(-d * d); }
      const body = e * m.bloom * ((1.9 + 1.4 * m.life) * (1 + 1.1 * noise((s[i] - m.flow) / 58 + m.seed * 7, m.time * .5 + 9)) + Math.min(1.5, heat) * (1.4 + 1.2 * m.life)), rough = Math.sqrt(e) * m.bloom * hush * (7 + 3.6 * m.life), row = i * ROWS;
      for (let j = 0; j < ROWS; j++) {
        const o = (j - SIDE) * ROW, far = Math.abs(o - c), wall = Math.max(0, Math.abs(o) - 13) * 1.4;
        // Языки отстают от середины: их сносит назад, против хода.
        const x = s[i] + m.lean * far * 2.6;
        D[row + j] = j === 0 || j === ROWS - 1 || i === 0 || i === n - 1 ? EDGE : Math.max(-9, body - far * .8 - wall + rough * (noise((x - m.flow) / 46 + m.seed, o / 9 + m.time * .5) * .95 + noise((x - m.flow * 1.4) / 23 + m.seed * 5, o / 7 - m.time * .75 + 90) * .5));
      }
    }
  }
  const spot = (q, f, o) => { const i = Math.min(q.n - 2, Math.floor(f)), k = f - i, x = q.x[i] + (q.x[i + 1] - q.x[i]) * k + (q.nx[i] + (q.nx[i + 1] - q.nx[i]) * k) * o; return [x, q.y[i] + (q.y[i + 1] - q.y[i]) * k + (q.ny[i] + (q.ny[i + 1] - q.ny[i]) * k) * o + q.sink * (q.droop[i] + (q.droop[i + 1] - q.droop[i]) * k)]; };
  // Дробный номер столбца для места t на ветви; за краями отрезка — −1.
  function column(q, t) {
    if (t < q.t[0] || t > q.t[q.n - 1]) return -1;
    let lo = 0, hi = q.n - 1; while (hi - lo > 1) { const m = lo + hi >> 1; if (q.t[m] <= t) lo = m; else hi = m; }
    return lo + (t - q.t[lo]) / (q.t[hi] - q.t[lo] || 1);
  }
  const between = (list, f) => { const i = Math.min(list.length - 2, Math.floor(f)); return list[i] + (list[i + 1] - list[i]) * (f - i); };
  // Поле в произвольном месте: столбец f, отступ o пикселей.
  function at(q, f, o) {
    const r = Math.max(0, Math.min(ROWS - 1.001, o / ROW + SIDE)), i = Math.min(q.n - 2, Math.floor(f)), j = Math.floor(r), a = f - i, b = r - j, p = i * ROWS + j, { D } = q;
    return (D[p] * (1 - b) + D[p + 1] * b) * (1 - a) + (D[p + ROWS] * (1 - b) + D[p + ROWS + 1] * b) * a;
  }
  // Срез поля: замкнутые плавные контуры, внутри которых поле больше level. Рисуются в ctx одним путём, дыры — правилом evenodd.
  const line = new Float32Array(16384);
  function trace(q, level, ctx) {
    const { D, seen, n } = q; seen.fill(0); ctx.beginPath();
    const mask = (i, j) => { const p = i * ROWS + j, a = D[p] > level, b = D[p + ROWS] > level, c = D[p + ROWS + 1] > level, d = D[p + 1] > level; return (a !== b ? 1 : 0) | (b !== c ? 2 : 0) | (c !== d ? 4 : 0) | (d !== a ? 8 : 0); };
    const cut = (a, b) => (level - a) / (b - a);
    for (let i0 = 0; i0 < n - 1; i0++) for (let j0 = 0; j0 < ROWS - 1; j0++) {
      const m0 = mask(i0, j0); if (!m0) continue;
      for (let first = 1; first <= 8; first <<= 1) {
        if (!(m0 & first) || seen[i0 * ROWS + j0] & first) continue;
        let i = i0, j = j0, from = first, size = 0;
        for (;;) {
          const p = i * ROWS + j, m = mask(i, j); if (seen[p] & from) break;
          let to = m ^ from;
          // Седло: четыре пересечения. Что с чем соединить, решает середина клетки.
          if (m === 15) { const inside = D[p] > level === (D[p] + D[p + 1] + D[p + ROWS] + D[p + ROWS + 1]) / 4 > level; to = inside ? from ^ (from & 3 ? 3 : 12) : from ^ (from & 9 ? 9 : 6); }
          seen[p] |= from | to;
          let f = i, r = j;
          if (to === 1) f += cut(D[p], D[p + ROWS]); else if (to === 2) { f++; r += cut(D[p + ROWS], D[p + ROWS + 1]); } else if (to === 4) { r++; f += cut(D[p + 1], D[p + ROWS + 1]); } else r += cut(D[p], D[p + 1]);
          if (size < line.length - 1) { const [x, y] = spot(q, f, (r - SIDE) * ROW); line[size++] = x; line[size++] = y; }
          if (to === 1) { j--; from = 4; } else if (to === 2) { i++; from = 8; } else if (to === 4) { j++; from = 1; } else { i--; from = 2; }
        }
        if (size < 6) continue;
        ctx.moveTo((line[size - 2] + line[0]) / 2, (line[size - 1] + line[1]) / 2);
        for (let k = 0; k < size; k += 2) { const e = (k + 2) % size; ctx.quadraticCurveTo(line[k], line[k + 1], (line[k] + line[e]) / 2, (line[k + 1] + line[e + 1]) / 2); }
        ctx.closePath();
      }
    }
  }
  return { STEP, ROW, SIDE, noise, bed, sway, stir, spot, column, between, at, trace };
})();
