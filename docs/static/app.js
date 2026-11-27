// SSS Cleaner project page (prototype). All data are pre-computed by tools/build_page_data.py; this script only
// animates them. Each figure moves a sample of real pixels through the spaces the method uses.
'use strict';

const $ = (s, el = document) => el.querySelector(s);
const h = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v);
  }
  for (const c of kids.flat()) if (c != null) e.append(c.nodeType ? c : document.createTextNode(c));
  return e;
};
const getJSON = (u) => fetch(u).then((r) => { if (!r.ok) throw new Error(u); return r.json(); });
const loadImage = (src) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error(src)); i.src = src; });
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (t) => t * t * (3 - 2 * t);
const quant = (arr, q) => { const s = Float64Array.from(arr).sort(); return s[Math.floor(q * (s.length - 1))]; };
const COL = { blue: [31, 119, 180], red: [214, 39, 40], navy: [35, 57, 91], ink: '#1b1b1b', ink2: '#4d4d4d', ink3: '#8a8a8a', line: '#e4e4e1', gray: [190, 198, 206] };
const CAT = [[31, 119, 180], [255, 127, 14], [44, 160, 44], [148, 103, 189], [140, 86, 75], [227, 119, 194], [127, 127, 127], [188, 189, 34], [23, 190, 207], [174, 199, 232], [255, 187, 120], [152, 223, 138]];
const rgbs = (c, a = 1) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
const MONO = '11px "IBM Plex Mono", monospace';

function fitCanvas(cv) {
  const r = cv.getBoundingClientRect();
  const d = window.devicePixelRatio || 1;
  const W = Math.max(10, r.width), H = Math.max(10, r.height);
  if (cv.width !== Math.round(W * d) || cv.height !== Math.round(H * d)) { cv.width = Math.round(W * d); cv.height = Math.round(H * d); }
  const ctx = cv.getContext('2d');
  ctx.setTransform(d, 0, 0, d, 0, 0);
  return { ctx, W, H };
}

function diverging(v) { // v in [-1, 1]: blue - white - red
  const t = clamp(Math.abs(v));
  const c = v < 0 ? COL.blue : COL.red;
  return [lerp(245, c[0], t), lerp(245, c[1], t), lerp(245, c[2], t)];
}

// ---------------------------------------------------------------- player (play / pause, slider, stage ticks)

class Player {
  constructor(el, stages, onFrame) {
    this.n = stages.length; this.t = 0; this.clock = 0; this.playing = true; this.onFrame = onFrame; this.visible = true;
    this.btn = h('button', { class: 'play', type: 'button', 'aria-label': 'pause' }, '❙❙');
    this.range = h('input', { type: 'range', min: '0', max: String(this.n - 1), step: '0.001', value: '0', 'aria-label': 'stage' });
    this.ticks = h('div', { class: 'ticks' }, stages.map((s, k) => h('button', { type: 'button', onclick: () => this.jump(k) }, s)));
    this.label = h('div', { class: 'stage' });
    el.innerHTML = '';
    el.append(this.btn, h('div', { class: 'track' }, this.range, this.ticks), this.label);
    this.btn.addEventListener('click', () => this.toggle());
    this.range.addEventListener('input', () => { this.pause(); this.t = +this.range.value; this.clock = this.t * Player.STAGE; });
    new IntersectionObserver((e) => { this.visible = e[0].isIntersecting; }).observe(el.parentElement);
    let last = performance.now();
    const loop = (now) => {
      const dt = Math.min(.1, (now - last) / 1000); last = now;
      if (this.visible) {
        if (this.playing) {
          this.clock += dt;
          const total = Player.STAGE * (this.n - 1) + Player.END;
          if (this.clock > total) this.clock = 0;
          const k = Math.floor(this.clock / Player.STAGE), c = this.clock - k * Player.STAGE;
          this.t = k >= this.n - 1 ? this.n - 1 : k + smooth(clamp((c - Player.DWELL) / (Player.STAGE - Player.DWELL)));
          this.range.value = String(this.t);
        }
        this.onFrame(this.t, now / 1000);
        const k = Math.round(this.t);
        this.ticks.querySelectorAll('button').forEach((b, i) => b.classList.toggle('on', i === k));
      }
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }
  setLabel(s) { this.label.textContent = s; }
  pause() { this.playing = false; this.btn.textContent = '▶'; this.btn.setAttribute('aria-label', 'play'); }
  play() { this.playing = true; this.btn.textContent = '❙❙'; this.btn.setAttribute('aria-label', 'pause'); this.clock = Math.round(this.t) * Player.STAGE; }
  toggle() { if (this.playing) this.pause(); else this.play(); }
  jump(k) { this.pause(); this.t = k; this.clock = k * Player.STAGE; this.range.value = String(k); }
  restart() { this.t = 0; this.clock = 0; this.range.value = '0'; }
}
Player.STAGE = 3.6; Player.DWELL = 1.6; Player.END = 2.5;

// ---------------------------------------------------------------- shared drawing helpers

function drawImageFit(ctx, img, W, H, alpha = 1) {
  if (!img || alpha <= 0) return;
  const s = Math.min(W / img.width, H / img.height);
  const w = img.width * s, hh = img.height * s;
  ctx.globalAlpha = alpha;
  ctx.drawImage(img, (W - w) / 2, (H - hh) / 2, w, hh);
  ctx.globalAlpha = 1;
}

function maskCanvas(img, color, alpha = .75) { // white pixels of a mask PNG -> coloured overlay canvas
  const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
  const x = c.getContext('2d'); x.drawImage(img, 0, 0);
  const d = x.getImageData(0, 0, c.width, c.height);
  for (let i = 0; i < d.data.length; i += 4) {
    const on = d.data[i] > 127;
    d.data[i] = color[0]; d.data[i + 1] = color[1]; d.data[i + 2] = color[2]; d.data[i + 3] = on ? alpha * 255 : 0;
  }
  x.putImageData(d, 0, 0);
  return c;
}

function layered(base, ...over) { // composite canvases / images into one canvas of the base size
  const c = document.createElement('canvas'); c.width = base.width; c.height = base.height;
  const x = c.getContext('2d'); x.drawImage(base, 0, 0);
  for (const o of over) if (o) x.drawImage(o, 0, 0, c.width, c.height);
  return c;
}

function axisLabels(ctx, W, H, xl, yl, a) {
  if (a <= 0) return;
  ctx.globalAlpha = a; ctx.fillStyle = COL.ink3; ctx.font = MONO;
  ctx.textAlign = 'center'; ctx.fillText(xl, W / 2, H - 6);
  ctx.save(); ctx.translate(12, H / 2); ctx.rotate(-Math.PI / 2); ctx.fillText(yl, 0, 0); ctx.restore();
  ctx.strokeStyle = COL.line; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(.08 * W, .06 * H); ctx.lineTo(.08 * W, .92 * H); ctx.lineTo(.96 * W, .92 * H); ctx.stroke();
  ctx.globalAlpha = 1; ctx.textAlign = 'start';
}

function ellipse(ctx, cx, cy, cxx, cxy, cyy, sx, sy, color, a) { // 2-sigma ellipse of a 2x2 covariance, mapped by (sx, sy)
  const tr = cxx + cyy, det = cxx * cyy - cxy * cxy, disc = Math.sqrt(Math.max(0, tr * tr / 4 - det));
  const l1 = tr / 2 + disc, l2 = Math.max(1e-12, tr / 2 - disc);
  const ang = Math.atan2(l1 - cxx, cxy || 1e-12);
  ctx.save(); ctx.translate(cx, cy);
  ctx.beginPath();
  for (let i = 0; i <= 48; i++) {
    const th = i / 48 * 2 * Math.PI;
    const u = 2 * Math.sqrt(l1) * Math.cos(th), v = 2 * Math.sqrt(l2) * Math.sin(th);
    const x = (u * Math.cos(ang) - v * Math.sin(ang)) * sx, y = (u * Math.sin(ang) + v * Math.cos(ang)) * sy;
    i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
  }
  ctx.globalAlpha = a * .12; ctx.fillStyle = rgbs(color); ctx.fill();
  ctx.globalAlpha = a * .9; ctx.strokeStyle = rgbs(color); ctx.lineWidth = 1.4; ctx.stroke();
  ctx.restore(); ctx.globalAlpha = 1;
}

function bars(ctx, W, H, rows, { title = '', max = null, fmt = (v) => v } = {}) { // horizontal bars [{label, value, color}]
  ctx.font = MONO; ctx.fillStyle = COL.ink3; ctx.fillText(title, 10, 18);
  const m = max ?? Math.max(...rows.map((r) => r.value), 1e-9);
  const top = 34, rh = Math.min(30, (H - top - 10) / Math.max(rows.length, 1));
  rows.forEach((r, i) => {
    const y = top + i * rh;
    ctx.fillStyle = COL.ink2; ctx.fillText(r.label, 10, y + rh * .62);
    const x0 = W * .42, w = (W * .44) * r.value / m;
    ctx.fillStyle = rgbs(r.color); ctx.fillRect(x0, y + rh * .2, Math.max(1, w), rh * .55);
    ctx.fillStyle = COL.ink2; ctx.fillText(fmt(r.value), x0 + w + 6, y + rh * .62);
  });
}

function histogram(ctx, W, H, series, { xlab = '', marks = [], bands = [] } = {}) { // stacked bars, series [{values, color}]
  const n = series[0].values.length;
  const tot = Array.from({ length: n }, (_, i) => series.reduce((a, s) => a + s.values[i], 0));
  const m = Math.max(...tot, 1);
  const x0 = .08 * W, x1 = .96 * W, y0 = .92 * H, y1 = .08 * H, bw = (x1 - x0) / n;
  for (const b of bands) { ctx.fillStyle = b.color; ctx.fillRect(x0 + b.a * (x1 - x0), y1, (b.b - b.a) * (x1 - x0), y0 - y1); }
  const acc = new Array(n).fill(0);
  for (const s of series) {
    for (let i = 0; i < n; i++) {
      const v = s.values[i], hh = (y0 - y1) * v / m;
      if (v <= 0) continue;
      ctx.fillStyle = typeof s.color === 'function' ? s.color(i) : s.color;
      ctx.fillRect(x0 + i * bw, y0 - acc[i] - hh, Math.max(1, bw - .5), hh);
      acc[i] += hh;
    }
  }
  for (const mk of marks) {
    const x = x0 + mk.x * (x1 - x0);
    ctx.strokeStyle = mk.color; ctx.setLineDash(mk.dash ? [4, 3] : []); ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(x, y1 - 4); ctx.lineTo(x, y0); ctx.stroke(); ctx.setLineDash([]);
    if (mk.label) { ctx.fillStyle = mk.color; ctx.font = MONO; ctx.fillText(mk.label, Math.min(x + 4, W - 70), y1 + 8); }
  }
  ctx.strokeStyle = COL.line; ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y0); ctx.stroke();
  ctx.fillStyle = COL.ink3; ctx.font = MONO; ctx.textAlign = 'center'; ctx.fillText(xlab, W / 2, H - 6); ctx.textAlign = 'start';
}

// ---------------------------------------------------------------- cleaning figure

const D_STAGES = ['image', 'RGB', 'curve', 'features', 'novelty', 'mask'];

class CleaningFigure {
  constructor() {
    this.cImg = $('#d-img'); this.cSpace = $('#d-space'); this.cChart = $('#d-chart');
    this.player = new Player($('#d-player'), D_STAGES, (t, now) => this.frame(t, now));
    this.d = null; this.lastStage = -1;
  }

  async load(id, title) {
    const base = `data/detect/${id}`;
    const [d, steps, small, sImg, comp, score, suspect, fin] = await Promise.all([
      getJSON(`${base}/pixels.json`), getJSON(`${base}/steps.json`), loadImage(`${base}/small.jpg`), loadImage(`${base}/s.jpg`),
      loadImage(`${base}/components.jpg`), loadImage(`${base}/score.png`), loadImage(`${base}/suspect.png`), loadImage(`${base}/final.png`)]);
    const sc = await getJSON(`${base}/score.json`);
    this.base = base; this.steps = steps.steps; this.title = title;
    this.prepare(d, sc);
    const heat = this.scoreHeat(score, sc);
    this.layers = [small, small, layered(sImg, maskCanvas(suspect, COL.red, .7)), comp, heat, layered(small, maskCanvas(fin, COL.red, .72))];
    this.lastStage = -1;
    this.player.restart(); this.player.play();
  }

  scoreHeat(score, sc) {
    const c = document.createElement('canvas'); c.width = score.width; c.height = score.height;
    const x = c.getContext('2d'); x.drawImage(score, 0, 0);
    const im = x.getImageData(0, 0, c.width, c.height);
    const tq = (sc.thr - sc.lo) / (sc.hi - sc.lo) * 255;
    for (let i = 0; i < im.data.length; i += 4) {
      const v = im.data[i];
      const col = diverging(v >= tq ? .35 + .65 * (v - tq) / Math.max(1, 255 - tq) : -(1 - v / Math.max(tq, 1)) * .9);
      im.data[i] = col[0]; im.data[i + 1] = col[1]; im.data[i + 2] = col[2]; im.data[i + 3] = 255;
    }
    x.putImageData(im, 0, 0);
    return c;
  }

  prepare(d, sc) {
    this.d = d;
    const n = d.n, asp = [d.w / Math.max(d.w, d.h), d.h / Math.max(d.w, d.h)];
    const P = Array.from({ length: 6 }, () => new Float32Array(2 * n));
    const C = Array.from({ length: 6 }, () => new Uint8ClampedArray(3 * n));
    const zmax = Math.max(2.2 * d.K, quant(d.z, .985));
    const pcx = d.pc.filter((_, i) => i % 2 === 0), pcy = d.pc.filter((_, i) => i % 2 === 1);
    this.pr = { x0: quant(pcx, .01), x1: quant(pcx, .99), y0: quant(pcy, .01), y1: quant(pcy, .99) };
    const pmap = (x, y) => [.08 + .88 * (x - this.pr.x0) / (this.pr.x1 - this.pr.x0), .92 - .86 * (y - this.pr.y0) / (this.pr.y1 - this.pr.y0)];
    const inInt = (s) => d.intervals.some(([a, b]) => s >= a && s <= b);
    const rank = new Map(d.comps.map((c, i) => [c.k, i]));
    const spread = Math.max(1e-6, (quant(d.nov, .97) - quant(d.nov, .03)) / 3);
    for (let i = 0; i < n; i++) {
      const x = d.x[i], y = d.y[i];
      P[0][2 * i] = .5 + (x - .5) * asp[0] * .94; P[0][2 * i + 1] = .5 + (y - .5) * asp[1] * .94;
      P[5][2 * i] = P[0][2 * i]; P[5][2 * i + 1] = P[0][2 * i + 1];
      P[2][2 * i] = .08 + .88 * d.s[i]; P[2][2 * i + 1] = .92 - .86 * Math.min(1, d.z[i] / zmax);
      const q = pmap(d.pc[2 * i], d.pc[2 * i + 1]);
      P[3][2 * i] = q[0]; P[3][2 * i + 1] = q[1]; P[4][2 * i] = q[0]; P[4][2 * i + 1] = q[1];
      const r = d.rgb[3 * i], g = d.rgb[3 * i + 1], b = d.rgb[3 * i + 2];
      C[0].set([r, g, b], 3 * i); C[1].set([r, g, b], 3 * i);
      const sus = d.z[i] > d.K || !inInt(d.s[i]);
      C[2].set(sus ? COL.red : COL.blue, 3 * i);
      const rk = rank.get(d.comp[i]);
      C[3].set(rk === undefined ? COL.gray : CAT[rk % CAT.length], 3 * i);
      C[4].set(diverging(clamp((d.nov[i] - d.thr) / spread, -1, 1)), 3 * i);
      C[5].set(d.mask[i] ? COL.red : [lerp(r, 255, .55), lerp(g, 255, .55), lerp(b, 255, .55)], 3 * i);
    }
    this.P = P; this.C = C; this.zmax = zmax; this.pmap = pmap;
    this.curveRGB = d.curve;
  }

  rgbPositions(angle) {
    const d = this.d, n = d.n, out = this.P[1];
    const ca = Math.cos(angle), sa = Math.sin(angle), cp = Math.cos(.55), sp = Math.sin(.55);
    for (let i = 0; i < n; i++) {
      const p = this.proj(d.rgb[3 * i] / 255, d.rgb[3 * i + 1] / 255, d.rgb[3 * i + 2] / 255, ca, sa, cp, sp);
      out[2 * i] = p[0]; out[2 * i + 1] = p[1];
    }
    return [ca, sa, cp, sp];
  }

  proj(r, g, b, ca, sa, cp, sp) {
    const x = r - .5, y = g - .5, z = b - .5;
    const x1 = x * ca + z * sa, z1 = -x * sa + z * ca;
    const y1 = y * cp - z1 * sp;
    return [.5 + x1 * .62, .55 - y1 * .62];
  }

  frame(t, now) {
    if (!this.d) return;
    const k = Math.min(Math.floor(t), 4), f = t - k;
    const angle = .7 + now * .25;
    const rot = this.rgbPositions(angle);
    this.drawSpace(t, k, f, rot);
    this.drawImagePanel(k, f);
    const s = Math.round(t);
    if (s !== this.lastStage) { this.lastStage = s; this.stageText(s); this.details(s); }
    this.drawChart(s, t);
  }

  drawSpace(t, k, f, rot) {
    const { ctx, W, H } = fitCanvas(this.cSpace);
    ctx.clearRect(0, 0, W, H);
    const w = (s) => clamp(1 - Math.abs(t - s));
    const d = this.d;
    // stage overlays
    if (w(1) > 0) { // RGB cube + palette curve
      const [ca, sa, cp, sp] = rot;
      ctx.globalAlpha = w(1) * .7; ctx.strokeStyle = COL.line; ctx.lineWidth = 1;
      const V = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]].map((v) => this.proj(...v, ca, sa, cp, sp));
      [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]].forEach(([a, b]) => { ctx.beginPath(); ctx.moveTo(V[a][0] * W, V[a][1] * H); ctx.lineTo(V[b][0] * W, V[b][1] * H); ctx.stroke(); });
      ctx.font = MONO; ctx.fillStyle = COL.ink3;
      [['R', 1, 0, 0], ['G', 0, 1, 0], ['B', 0, 0, 1]].forEach(([l, ...v]) => { const p = this.proj(...v.map((x) => x * 1.08), ca, sa, cp, sp); ctx.fillText(l, p[0] * W, p[1] * H); });
      ctx.globalAlpha = 1;
    }
    if (w(2) > 0) {
      axisLabels(ctx, W, H, 'position s on the palette curve', 'distance to the curve', w(2));
      const yK = (.92 - .86 * Math.min(1, d.K / this.zmax)) * H;
      ctx.globalAlpha = w(2); ctx.strokeStyle = rgbs(COL.blue); ctx.setLineDash([4, 3]);
      ctx.beginPath(); ctx.moveTo(.08 * W, yK); ctx.lineTo(.96 * W, yK); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = rgbs(COL.blue); ctx.font = MONO; ctx.fillText('tube', .9 * W - 20, yK - 4);
      const g = clamp((t - 1.35) / .65);
      for (const [a, b] of d.intervals) {
        const a2 = lerp(d.seed, a, g), b2 = lerp(d.seed, b, g);
        ctx.fillStyle = rgbs(COL.blue, .13); ctx.fillRect((.08 + .88 * a2) * W, .06 * H, .88 * (b2 - a2) * W, .86 * H);
      }
      const xs = (.08 + .88 * d.seed) * W;
      ctx.fillStyle = rgbs(COL.blue); ctx.beginPath(); ctx.arc(xs, .92 * H, 4, 0, 2 * Math.PI); ctx.fill();
      ctx.globalAlpha = 1;
    }
    const wf = Math.max(w(3), w(4));
    if (wf > 0) {
      axisLabels(ctx, W, H, 'PC 1 of the feature vector', 'PC 2', wf);
      const sx = .88 * W / (this.pr.x1 - this.pr.x0), sy = -.86 * H / (this.pr.y1 - this.pr.y0);
      d.comps.forEach((c, i) => {
        const p = this.pmap(c.m[0], c.m[1]);
        ellipse(ctx, p[0] * W, p[1] * H, c.c[0], c.c[1], c.c[3], sx, sy, CAT[i % CAT.length], w(3) * .9 + w(4) * .25);
      });
    }
    // points
    const P0 = k === 1 ? this.P[1] : this.P[k], P1 = this.P[k + 1], C0 = this.C[k], C1 = this.C[k + 1];
    const e = smooth(f), n = d.n, r = W < 260 ? 1.6 : 2.1;
    for (let i = 0; i < n; i++) {
      const x = lerp(P0[2 * i], P1[2 * i], e) * W, y = lerp(P0[2 * i + 1], P1[2 * i + 1], e) * H;
      ctx.fillStyle = `rgb(${lerp(C0[3 * i], C1[3 * i], e) | 0},${lerp(C0[3 * i + 1], C1[3 * i + 1], e) | 0},${lerp(C0[3 * i + 2], C1[3 * i + 2], e) | 0})`;
      ctx.fillRect(x - r / 2, y - r / 2, r, r);
    }
    if (w(1) > .05) { // palette curve on top
      const [ca, sa, cp, sp] = rot;
      ctx.globalAlpha = w(1); ctx.lineWidth = 4; ctx.lineCap = 'round';
      for (let i = 1; i < this.curveRGB.length; i++) {
        const a = this.proj(...this.curveRGB[i - 1], ca, sa, cp, sp), b = this.proj(...this.curveRGB[i], ca, sa, cp, sp);
        ctx.strokeStyle = `rgb(${this.curveRGB[i].map((v) => v * 255 | 0).join(',')})`;
        ctx.beginPath(); ctx.moveTo(a[0] * W, a[1] * H); ctx.lineTo(b[0] * W, b[1] * H); ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
  }

  drawImagePanel(k, f) {
    const { ctx, W, H } = fitCanvas(this.cImg);
    ctx.clearRect(0, 0, W, H);
    const e = smooth(f);
    drawImageFit(ctx, this.layers[k], W, H, 1);
    if (k + 1 < this.layers.length) drawImageFit(ctx, this.layers[k + 1], W, H, e);
  }

  drawChart(s, t) {
    const { ctx, W, H } = fitCanvas(this.cChart);
    ctx.clearRect(0, 0, W, H);
    const d = this.d;
    if (s <= 1) {
      ctx.font = MONO; ctx.fillStyle = COL.ink3; ctx.fillText('picked palette curve', 10, 18);
      const g = ctx.createLinearGradient(.08 * W, 0, .96 * W, 0);
      d.curve.forEach((c, i) => g.addColorStop(i / (d.curve.length - 1), `rgb(${c.map((v) => v * 255 | 0).join(',')})`));
      ctx.fillStyle = g; ctx.fillRect(.08 * W, 28, .88 * W, 16);
      const hist = new Array(40).fill(0);
      d.s.forEach((v) => { hist[Math.min(39, Math.floor(v * 40))]++; });
      histogram(ctx, W, H * .92, [{ values: hist, color: (i) => { const c = d.curve[Math.round(i / 39 * (d.curve.length - 1))]; return `rgb(${c.map((v) => v * 255 | 0).join(',')})`; } }], { xlab: '' });
      ctx.fillStyle = COL.ink3; ctx.font = MONO; ctx.textAlign = 'center'; ctx.fillText('pixels along the curve (s)', W / 2, H - 6); ctx.textAlign = 'start';
    } else if (s === 2) {
      const n = d.hist_s.length;
      const inside = (i) => d.intervals.some(([a, b]) => (i + .5) / n >= a && (i + .5) / n <= b);
      histogram(ctx, W, H, [{ values: d.hist_s, color: (i) => (inside(i) ? rgbs(COL.blue) : rgbs(COL.red)) }],
        { xlab: 'position s (in-tube pixels)', bands: d.intervals.map(([a, b]) => ({ a, b, color: rgbs(COL.blue, .1) })), marks: [{ x: d.seed, color: rgbs(COL.blue), label: 'seed' }] });
    } else if (s === 3) {
      bars(ctx, W, H, d.comps.slice(0, 8).map((c, i) => ({ label: `cluster ${c.k}`, value: c.share, color: CAT[i % CAT.length] })),
        { title: `share of pixels per clean-sonar cluster (${d.n_components} in the model)`, fmt: (v) => `${(100 * v).toFixed(0)} %` });
    } else if (s === 4) {
      const e = d.hist_nov.edges, x = (d.thr - e[0]) / (e[e.length - 1] - e[0]);
      histogram(ctx, W, H, [{ values: d.hist_nov.normal, color: rgbs(COL.blue, .8) }, { values: d.hist_nov.contam, color: rgbs(COL.red, .85) }],
        { xlab: 'novelty  -log p(clean sonar)', marks: [{ x: clamp(x), color: COL.ink, dash: true, label: 'threshold' }] });
      ctx.font = MONO; ctx.fillStyle = rgbs(COL.blue); ctx.fillText('■ sonar (GT)', 10, 18); ctx.fillStyle = rgbs(COL.red); ctx.fillText('■ contamination (GT)', 110, 18);
    } else {
      ctx.font = '600 15px "IBM Plex Sans", sans-serif'; ctx.fillStyle = COL.ink2;
      ctx.fillText('flagged', 14, 44); ctx.fillText('recall vs. hand-made GT', 14, 124);
      ctx.font = '700 34px "IBM Plex Sans", sans-serif';
      ctx.fillStyle = rgbs(COL.red); ctx.fillText(`${(100 * d.flagged).toFixed(1)} %`, 14, 88);
      ctx.fillStyle = rgbs(COL.blue); ctx.fillText(d.recall == null ? '–' : `${(100 * d.recall).toFixed(1)} %`, 14, 168);
      ctx.font = MONO; ctx.fillStyle = COL.ink3; ctx.fillText('GT is used only for this number', 14, 196);
    }
  }

  stageText(s) {
    const d = this.d;
    const T = [
      ['Image', `${d.n.toLocaleString()} sampled pixels at their place in the image (${d.w}×${d.h}).`, 'Palette', 'Every pixel starts where it is in the picture.'],
      ['Image', 'The same pixels, now positioned by colour.', 'Palette', `Clean sonar pixels line up along one black-to-white curve: the ${d.gray ? 'gray' : 'colour'} palette picked from the 26-curve library. Off-curve colours are suspicious.`],
      ['Curve position s, suspicious in red', 'Horizontal: position on the curve; vertical: distance to it.', 'Seeded DBSCAN', 'A dense stretch of the curve is grown from the image’s central colour (dot). Pixels outside the tube or outside the grown stretch turn red.'],
      ['Clean-sonar cluster per pixel', 'Each pixel as a feature vector (colour model + texture), shown in 2-D.', 'Clusters', 'Ellipses: the Gaussian clusters of clean sonar that this image uses. The mixture was fitted on clean images only.'],
      ['Novelty score', 'Same space, coloured by novelty: blue = explained by clean sonar, red = not.', 'Novelty', 'Novelty is −log p(clean sonar). Red: beyond the threshold that flags 15 % of the pixels of clean images.'],
      ['Contamination mask', 'Back in the image: flagged pixels in red.', 'Result', 'The mask is cut away or filled with the image’s own patches (see the restoration below).'],
    ][s];
    $('#d-t0').textContent = T[0]; $('#d-c1').textContent = T[1]; $('#d-t2').textContent = T[2]; $('#d-text').textContent = T[3];
    $('#d-t1').textContent = ['Pixel space · image grid', 'Pixel space · RGB', 'Pixel space · palette curve', 'Pixel space · features', 'Pixel space · features', 'Pixel space · image grid'][s];
    $('#d-c0').textContent = `${this.title}`;
    $('#d-c2').textContent = '';
    this.player.setLabel(`stage ${s + 1} / ${D_STAGES.length}: ${D_STAGES[s]}`);
  }

  details(s) {
    const box = $('#d-details');
    box.innerHTML = '';
    const map = { 1: ['tube'], 2: ['dbscan'], 3: ['features'], 4: ['score'], 5: ['mask', 'restore'] }[s] || [];
    for (const key of map) {
      const st = this.steps.find((x) => x.key === key);
      if (!st) continue;
      if (st.kind === 'compare') { box.append(compare(this.base, st.images, st.extra)); continue; }
      (st.images || []).forEach((im, i) => box.append(h('figure', {}, h('img', { src: `${this.base}/${im}`, alt: (st.captions || [])[i] || '', loading: 'lazy' }), h('figcaption', {}, (st.captions || [])[i] || ''))));
    }
  }
}

function compare(base, imgs, extra) {
  const top = h('div', { class: 'top' }, h('img', { src: `${base}/${imgs[0]}`, alt: 'original' }));
  const wrap = h('div', { class: 'compare' }, h('img', { src: `${base}/${imgs[1]}`, alt: 'restored' }), top);
  const range = h('input', { type: 'range', min: '0', max: '100', value: '50', 'aria-label': 'reveal original' });
  const set = () => { top.style.width = `${range.value}%`; top.firstChild.style.height = `${wrap.clientHeight}px`; };
  range.addEventListener('input', set);
  wrap.querySelector('img').addEventListener('load', set);
  new ResizeObserver(set).observe(wrap);
  return h('figure', { style: 'grid-column: span 2' }, wrap, range, h('figcaption', {}, 'restoration: drag (left = original, right = restored)'));
}

// ---------------------------------------------------------------- segmentation figure (ship chip)

const S_STAGES = ['chip', 'features', 'seabed GMM', 'not seabed', 'ship + shadow'];

function contour(field, nx, ny, thr) { // marching squares, segments in grid coordinates
  const seg = [];
  const v = (i, j) => field[j * nx + i];
  for (let j = 0; j < ny - 1; j++) {
    for (let i = 0; i < nx - 1; i++) {
      const a = v(i, j), b = v(i + 1, j), c = v(i + 1, j + 1), d = v(i, j + 1);
      const p = [];
      const edge = (x0, y0, v0, x1, y1, v1) => { if ((v0 >= thr) !== (v1 >= thr)) { const t = (thr - v0) / (v1 - v0); p.push([lerp(x0, x1, t), lerp(y0, y1, t)]); } };
      edge(i, j, a, i + 1, j, b); edge(i + 1, j, b, i + 1, j + 1, c); edge(i + 1, j + 1, c, i, j + 1, d); edge(i, j + 1, d, i, j, a);
      if (p.length >= 2) seg.push([p[0], p[1]]);
      if (p.length === 4) seg.push([p[2], p[3]]);
    }
  }
  return seg;
}

class SegmentFigure {
  constructor() {
    this.cImg = $('#s-img'); this.cSpace = $('#s-space'); this.cChart = $('#s-chart');
    this.player = new Player($('#s-player'), S_STAGES, (t) => this.frame(t));
    this.d = null; this.lastStage = -1;
  }

  async load(id, title) {
    const base = `data/synth/chips/${id}`;
    const [d, chip, ll, matte] = await Promise.all([getJSON(`${base}/pixels.json`), loadImage(`${base}/chip.jpg`), loadImage(`${base}/ll.jpg`), loadImage(`${base}/matte.jpg`)]);
    this.title = title; this.d = d;
    const boxed = document.createElement('canvas'); boxed.width = chip.width; boxed.height = chip.height;
    const x = boxed.getContext('2d'); x.drawImage(chip, 0, 0);
    x.fillStyle = 'rgba(31,119,180,.22)'; x.fillRect(0, 0, boxed.width, boxed.height);
    const [b0, b1, b2, b3] = d.box.map((v, i) => v * (i % 2 ? boxed.height : boxed.width));
    x.drawImage(chip, b0, b1, b2 - b0, b3 - b1, b0, b1, b2 - b0, b3 - b1);
    x.strokeStyle = '#1f77b4'; x.lineWidth = Math.max(2, boxed.width / 150); x.strokeRect(b0, b1, b2 - b0, b3 - b1);
    this.layers = [chip, boxed, ll, ll, matte];
    this.prepare(d);
    this.lastStage = -1;
    this.player.restart(); this.player.play();
  }

  prepare(d) {
    const n = d.n, asp = [d.w / Math.max(d.w, d.h), d.h / Math.max(d.w, d.h)];
    const P = Array.from({ length: 5 }, () => new Float32Array(2 * n));
    const C = Array.from({ length: 5 }, () => new Uint8ClampedArray(3 * n));
    const [lo0, hi0, lo1, hi1] = d.range;
    this.map = (a, b) => [.08 + .88 * (a - lo0) / (hi0 - lo0), .92 - .86 * (b - lo1) / (hi1 - lo1)];
    for (let i = 0; i < n; i++) {
      const ix = .5 + (d.x[i] - .5) * asp[0] * .94, iy = .5 + (d.y[i] - .5) * asp[1] * .94;
      const f = this.map(d.f0[i], d.f1[i]);
      P[0].set([ix, iy], 2 * i); P[1].set(f, 2 * i); P[2].set(f, 2 * i); P[3].set(f, 2 * i); P[4].set([ix, iy], 2 * i);
      const g = d.v[i] * 255;
      C[0].set([g, g, g], 3 * i);
      const base = d.ring[i] ? COL.blue : [90, 90, 90];
      C[1].set(base, 3 * i); C[2].set(base, 3 * i);
      C[3].set(d.anom[i] ? COL.red : (d.ring[i] ? [140, 180, 210] : [170, 170, 170]), 3 * i);
      C[4].set(d.cls[i] === 1 ? COL.red : d.cls[i] === 2 ? COL.navy : [228, 228, 228], 3 * i);
    }
    this.P = P; this.C = C;
    const f = d.field;
    this.seg = contour(f.v, f.nx, f.ny, d.thr);
    const fc = document.createElement('canvas'); fc.width = f.nx; fc.height = f.ny;
    const fx = fc.getContext('2d'), im = fx.createImageData(f.nx, f.ny);
    const vmax = Math.max(...f.v);
    for (let j = 0; j < f.ny; j++) for (let i = 0; i < f.nx; i++) {
      const v = f.v[j * f.nx + i], o = ((f.ny - 1 - j) * f.nx + i) * 4;
      const a = v >= d.thr ? .1 + .3 * clamp((v - d.thr) / Math.max(1e-6, vmax - d.thr)) : 0;
      im.data[o] = 31; im.data[o + 1] = 119; im.data[o + 2] = 180; im.data[o + 3] = a * 255;
    }
    fx.putImageData(im, 0, 0);
    this.fieldCanvas = fc;
  }

  frame(t) {
    if (!this.d) return;
    const k = Math.min(Math.floor(t), 3), f = t - k, e = smooth(f), d = this.d;
    { // image panel
      const { ctx, W, H } = fitCanvas(this.cImg);
      ctx.clearRect(0, 0, W, H);
      drawImageFit(ctx, this.layers[k], W, H, 1);
      drawImageFit(ctx, this.layers[k + 1], W, H, e);
    }
    const { ctx, W, H } = fitCanvas(this.cSpace);
    ctx.clearRect(0, 0, W, H);
    const w = (s) => clamp(1 - Math.abs(t - s));
    const wf = Math.max(w(1), w(2), w(3));
    if (wf > 0) {
      axisLabels(ctx, W, H, 'smoothed intensity', 'local std (speckle)', wf);
      const wg = Math.max(w(2), w(3) * .8);
      if (wg > 0) {
        ctx.globalAlpha = wg; ctx.imageSmoothingEnabled = true;
        ctx.drawImage(this.fieldCanvas, .08 * W, .06 * H, .88 * W, .86 * H);
        ctx.strokeStyle = rgbs(COL.blue); ctx.lineWidth = 1.6; ctx.beginPath();
        const fx = (i) => (.08 + .88 * i / (d.field.nx - 1)) * W, fy = (j) => (.92 - .86 * j / (d.field.ny - 1)) * H;
        for (const [[x0, y0], [x1, y1]] of this.seg) { ctx.moveTo(fx(x0), fy(y0)); ctx.lineTo(fx(x1), fy(y1)); }
        ctx.stroke();
        const [lo0, hi0, lo1, hi1] = d.range;
        d.gmm.forEach((g) => { const p = this.map(g.m[0], g.m[1]); ellipse(ctx, p[0] * W, p[1] * H, g.c[0], g.c[1], g.c[3], .88 * W / (hi0 - lo0), -.86 * H / (hi1 - lo1), COL.navy, wg); });
        ctx.globalAlpha = 1;
      }
    }
    const P0 = this.P[k], P1 = this.P[k + 1], C0 = this.C[k], C1 = this.C[k + 1], r = W < 260 ? 1.6 : 2.1;
    for (let i = 0; i < d.n; i++) {
      ctx.fillStyle = `rgb(${lerp(C0[3 * i], C1[3 * i], e) | 0},${lerp(C0[3 * i + 1], C1[3 * i + 1], e) | 0},${lerp(C0[3 * i + 2], C1[3 * i + 2], e) | 0})`;
      ctx.fillRect(lerp(P0[2 * i], P1[2 * i], e) * W - r / 2, lerp(P0[2 * i + 1], P1[2 * i + 1], e) * H - r / 2, r, r);
    }
    const s = Math.round(t);
    if (s !== this.lastStage) { this.lastStage = s; this.stageText(s); }
    this.drawChart(s);
  }

  drawChart(s) {
    const { ctx, W, H } = fitCanvas(this.cChart);
    ctx.clearRect(0, 0, W, H);
    const d = this.d, n = d.n;
    const ring = d.ring.reduce((a, b) => a + b, 0);
    if (s <= 2) {
      bars(ctx, W, H, [{ label: 'surroundings', value: ring / n, color: COL.blue }, { label: 'inside the box', value: 1 - ring / n, color: [90, 90, 90] }],
        { title: 'where the sampled pixels are', max: 1, fmt: (v) => `${(100 * v).toFixed(0)} %` });
      ctx.font = MONO; ctx.fillStyle = COL.ink3; ctx.fillText('the surroundings are a free sample', 10, H - 30); ctx.fillText('of this chip’s seabed', 10, H - 14);
    } else if (s === 3) {
      let ra = 0, ba = 0;
      for (let i = 0; i < n; i++) { if (d.anom[i]) { if (d.ring[i]) ra++; else ba++; } }
      bars(ctx, W, H, [{ label: 'surroundings', value: ra / Math.max(ring, 1), color: [140, 180, 210] }, { label: 'inside the box', value: ba / Math.max(n - ring, 1), color: COL.red }],
        { title: 'share outside the seabed contour', max: 1, fmt: (v) => `${(100 * v).toFixed(0)} %` });
    } else {
      const inBox = d.ring.map((r) => !r);
      const cnt = [0, 0, 0]; let nb = 0;
      for (let i = 0; i < n; i++) if (inBox[i]) { cnt[d.cls[i]]++; nb++; }
      bars(ctx, W, H, [{ label: 'ship highlight', value: cnt[1] / nb, color: COL.red }, { label: 'acoustic shadow', value: cnt[2] / nb, color: COL.navy }, { label: 'chip seabed', value: cnt[0] / nb, color: [200, 200, 200] }],
        { title: 'labelled box, after matting', max: 1, fmt: (v) => `${(100 * v).toFixed(0)} %` });
      ctx.font = MONO; ctx.fillStyle = COL.ink3; ctx.fillText('only ship + shadow are pasted', 10, H - 14);
    }
  }

  stageText(s) {
    const T = [
      ['Chip', 'Pixels of the cleaned chip (palette position s), at their place.', 'A cleaned ship chip from the labelled crop data.'],
      ['Labelled box and its surroundings', 'Each pixel by (smoothed intensity, local speckle std); blue = surroundings of the box.', 'Outside the labelled box there is mostly seabed: we use it as a free, label-free sample of this chip’s seabed.'],
      ['Seabed likelihood', 'A 2-component Gaussian mixture fitted on the blue pixels; the contour keeps 98 % of them.', 'The mixture describes this chip’s seabed: its brightness and its speckle.'],
      ['Seabed likelihood', 'Pixels outside the contour (red) are not seabed.', 'Almost all improbable pixels lie inside the box: they are the object.'],
      ['Ship / shadow matte', 'Back in the chip: ship highlight in red, acoustic shadow in dark blue.', 'Components touching the box are kept and dark regions attached to them become shadow; the chip’s own seabed is never pasted.'],
    ][s];
    $('#s-t0').textContent = T[0]; $('#s-c1').textContent = T[1]; $('#s-text').textContent = T[2]; $('#s-c0').textContent = this.title;
    this.player.setLabel(`stage ${s + 1} / ${S_STAGES.length}: ${S_STAGES[s]}`);
  }
}

// ---------------------------------------------------------------- pickers, composites, results, wordmark

function picker(el, items, onPick, { multi = false } = {}) {
  el.innerHTML = '';
  items.forEach((it) => {
    const b = h('button', { type: 'button', 'aria-label': it.title, ...(multi ? { 'aria-pressed': 'false' } : { role: 'option', 'aria-selected': 'false' }) },
      h('img', { src: it.src, alt: '', loading: 'lazy' }), h('span', {}, it.title));
    b.addEventListener('click', () => {
      if (multi) { b.setAttribute('aria-pressed', b.getAttribute('aria-pressed') === 'true' ? 'false' : 'true'); onPick(); return; }
      el.querySelectorAll('button').forEach((x) => x.setAttribute('aria-selected', 'false'));
      b.setAttribute('aria-selected', 'true');
      onPick(it);
    });
    el.append(b);
  });
}

async function initCleaning() {
  const idx = await getJSON('data/detect/index.json');
  const fig = new CleaningFigure();
  picker($('#d-pick'), idx.images.map((it) => ({ ...it, src: `data/detect/${it.thumb}` })), (it) => fig.load(it.id, it.title));
  $('#d-pick button')?.click();
}

async function initSynthesis() {
  const idx = await getJSON('data/synth/index.json');
  const fig = new SegmentFigure();
  let chip = null, step = idx.pair_steps[3];
  const bgBtns = () => [...document.querySelectorAll('#bg-pick button')];
  const drawPairs = async () => {
    const box = $('#pairs');
    box.innerHTML = '';
    $('#pair-text').textContent = step.text;
    const sel = bgBtns().map((b, i) => (b.getAttribute('aria-pressed') === 'true' ? idx.bgs[i] : null)).filter(Boolean);
    if (!chip || !sel.length) { box.append(h('p', { class: 'empty' }, 'Select one or more backgrounds above.')); return; }
    for (const bg of sel) {
      const base = `data/synth/pairs/${chip.id}__${bg.id}`;
      const card = h('div', { class: 'card pair' });
      box.append(card);
      if (idx.pairs && !idx.pairs.includes(`${chip.id}__${bg.id}`)) { card.append(h('p', { class: 'empty' }, `no free seabed found on ${bg.id}`)); continue; }
      try {
        const p = await getJSON(`${base}/pair.json`);
        card.append(h('img', { src: `${base}/${p.images[step.key]}`, alt: `${step.title} on background ${bg.id}` }),
          h('div', { class: 'meta' }, `AI4S ${bg.id} · box ${p.meta.T}px · enlarged ×${p.meta.f} · contrast γ ${p.meta.gamma}`));
      } catch { card.append(h('p', { class: 'empty' }, `no free seabed found on ${bg.id}`)); }
    }
  };
  picker($('#s-pick'), idx.chips.map((c) => ({ ...c, src: `data/synth/${c.thumb}` })), (c) => { chip = c; fig.load(c.id, c.title); drawPairs(); });
  picker($('#bg-pick'), idx.bgs.map((b) => ({ ...b, title: `AI4S ${b.id.replaceAll('_', ' ')}`, src: `data/synth/${b.thumb}` })), drawPairs, { multi: true });
  const tabs = $('#pair-tabs');
  idx.pair_steps.forEach((st) => {
    const b = h('button', { type: 'button', role: 'tab', 'aria-selected': st === step ? 'true' : 'false' }, st.title);
    b.addEventListener('click', () => { tabs.querySelectorAll('button').forEach((x) => x.setAttribute('aria-selected', 'false')); b.setAttribute('aria-selected', 'true'); step = st; drawPairs(); });
    tabs.append(b);
  });
  bgBtns().slice(0, 3).forEach((b) => b.setAttribute('aria-pressed', 'true'));
  $('#s-pick button')?.click();
}

function initResults() {
  const rows = [
    { l: 'Contaminated crops, box pasted as is', v: .004, c: COL.red },
    { l: 'Cleaned crops, ship + shadow matte (ours)', v: .141, c: COL.blue },
  ];
  const box = $('#bars');
  const m = Math.max(...rows.map((r) => r.v));
  rows.forEach((r) => box.append(h('div', { class: 'bar-row' }, h('span', { class: 'l' }, r.l),
    h('div', { class: 'b', style: `width:${Math.max(1, 100 * r.v / m)}%;background:${rgbs(r.c)}` }), h('span', { class: 'v' }, r.v.toFixed(3)))));
  box.append(h('p', { class: 'legend' }, 'mAP50 on 812 AI4Shipwrecks test tiles · YOLO11m · seed 0'));
}

async function wordmark() {
  const cv = $('#wordmark');
  const W = 300, H = 64, d = window.devicePixelRatio || 1;
  cv.width = W * d; cv.height = H * d;
  await document.fonts.ready;
  const txt = document.createElement('canvas'); txt.width = W; txt.height = H;
  const tx = txt.getContext('2d');
  tx.font = '700 54px "IBM Plex Sans", sans-serif'; tx.textAlign = 'center'; tx.textBaseline = 'middle'; tx.fillText('SSS cleaner', W / 2, H / 2 + 2);
  const mask = tx.getImageData(0, 0, W, H).data;
  const inside = (x, y) => mask[(Math.floor(y) * W + Math.floor(x)) * 4 + 3] > 128;
  const pts = [];
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let k = 0; k < 40000 && pts.length < 900; k++) { const x = rnd() * W, y = rnd() * H; if (inside(x, y)) pts.push([x, y]); }
  const contaminated = pts.map(([x]) => x > W * .52 && x < W * .7 && rnd() < .8);
  for (let k = 0; k < 200 && !window.d3; k++) await new Promise((r) => setTimeout(r, 50));
  const ctx = cv.getContext('2d');
  const draw = (p) => {
    ctx.setTransform(d, 0, 0, d, 0, 0);
    ctx.clearRect(0, 0, W, H);
    if (window.d3) {
      const vor = d3.Delaunay.from(pts).voronoi([0, 0, W, H]);
      ctx.strokeStyle = 'rgba(31,119,180,.45)'; ctx.lineWidth = .5; ctx.beginPath(); vor.render(ctx); ctx.stroke();
    }
    pts.forEach(([x, y], i) => {
      const c = contaminated[i] ? [lerp(214, 31, p), lerp(39, 119, p), lerp(40, 180, p)] : COL.blue;
      ctx.fillStyle = rgbs(c); ctx.beginPath(); ctx.arc(x, y, 1.1, 0, 2 * Math.PI); ctx.fill();
    });
    ctx.globalCompositeOperation = 'destination-in';
    ctx.drawImage(txt, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.strokeStyle = 'rgba(31,119,180,.9)'; ctx.lineWidth = .8;
    tx.lineWidth = 1;
    ctx.font = '700 54px "IBM Plex Sans", sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.strokeText('SSS cleaner', W / 2, H / 2 + 2);
  };
  const t0 = performance.now();
  const anim = (now) => { const p = clamp((now - t0 - 900) / 1800); draw(smooth(p)); if (p < 1) requestAnimationFrame(anim); };
  requestAnimationFrame(anim);
}

window.addEventListener('DOMContentLoaded', () => {
  wordmark();
  initResults();
  initCleaning().catch((e) => { $('#d-text').textContent = `Data not built yet (${e.message}). Run tools/build_page_data.py.`; });
  initSynthesis().catch((e) => { $('#s-text').textContent = `Data not built yet (${e.message}). Run tools/build_page_data.py.`; });
  const links = [...document.querySelectorAll('.tabs a[href^="#"]')];
  const io = new IntersectionObserver((es) => es.forEach((e) => {
    if (e.isIntersecting) links.forEach((a) => a.classList.toggle('on', a.getAttribute('href') === `#${e.target.id}`));
  }), { rootMargin: '-40% 0px -55% 0px' });
  ['cleaning', 'synthesis', 'results', 'cite'].forEach((id) => io.observe(document.getElementById(id)));
});
