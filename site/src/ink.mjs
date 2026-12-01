// The stroke. Photographs of sumi ink (FLUX.1 [dev], brand/gen) turned into greyscale masks by scratch/ink-process.py:
// white is ink density, black is paper. Here each mask becomes alpha on canvas and is coloured by the design tokens:
//   the --model grey record, full length;
//   the --ink, clipped from the start of the stroke to the checked fraction;
//   a --wet head at the clip edge that dries in 600 ms.
// Ink moves only when the caller reports a check that returned. Nothing here runs on a timer, scroll or hover, except the
// 280 ms beat that carries the ink to the joint a check just reached, and the drying of its head.
// A file's stroke comes from its SHA-256: mask n = first byte mod 12, mirrored across its length when bit 0 of the second
// byte is set; bytes 3 to 5 set its weight, arch and tilt, so files that land on the same mask still differ and only
// byte-identical files draw the same stroke.

const MIB = 1048576;
export const blocksOf = (size) => Math.max(1, Math.ceil(size / MIB));
/** joints at exact 1 MiB offsets along the stroke: the last block is as short as the file's tail */
export const exactJoints = (size) => Array.from({ length: blocksOf(size) + 1 }, (_, k) => Math.min(1, (k * MIB) / size));

// ---------- colour: the design system's OKLCH tokens, converted once for canvas ----------
function oklchRGB(L, C, hue) {
  const r = (hue * Math.PI) / 180, a = C * Math.cos(r), b = C * Math.sin(r);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const lin = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
  return lin.map((x) => { x = Math.min(1, Math.max(0, x)); return Math.round(255 * (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055)); });
}
const TOK = { paper: [0.975, 0.004, 95], ink: [0.17, 0.01, 60], ink2: [0.38, 0.01, 60], ink3: [0.52, 0.01, 60], model: [0.82, 0.005, 95], wet: [0.32, 0.03, 250], rule: [0.88, 0.005, 95], refuse: [0.72, 0.14, 70] };
const RGB = Object.fromEntries(Object.entries(TOK).map(([k, v]) => [k, oklchRGB(...v)]));
const css = (k, alpha = 1) => `rgba(${RGB[k][0]},${RGB[k][1]},${RGB[k][2]},${alpha})`;

export const REDUCED = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const DPR = () => Math.min(2.5, Math.max(1, window.devicePixelRatio || 1));

// ---------- masks: greyscale JPEGs in the site's own ink/ folder, loaded only when a stroke needs one ----------
// An <img> from this origin: TapeKit's worker serves it from X Layer like any other file of the site, it needs no fetch
// permission, and a same-origin image leaves the canvas readable, so its pixels can become alpha.
const masks = new Map();
export function loadMask(name) {
  if (!masks.has(name)) {
    const p = (async () => {
      const img = new Image();
      img.decoding = 'async';
      img.src = `/ink/stroke-${name}.jpg`;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = img.naturalWidth; c.height = img.naturalHeight;
      const g = c.getContext('2d', { willReadFrequently: true });
      g.drawImage(img, 0, 0);
      const im = g.getImageData(0, 0, c.width, c.height), d = im.data;
      // luminance becomes alpha; the darkest 4% (JPEG ringing around the stroke) is paper
      for (let i = 0; i < d.length; i += 4) { const v = d[i]; d[i] = d[i + 1] = d[i + 2] = 255; d[i + 3] = v <= 10 ? 0 : Math.min(255, Math.round(((v - 10) * 255) / 235)); }
      g.putImageData(im, 0, 0);
      // the grey model is printed light, so its own dry-brush texture would vanish into the paper: a gamma on alpha keeps
      // each mask's grain readable in grey (the ink layers use the true density)
      const gc = document.createElement('canvas'); gc.width = c.width; gc.height = c.height;
      const gx = gc.getContext('2d'), gm = gx.createImageData(c.width, c.height), e = gm.data;
      for (let i = 0; i < d.length; i += 4) { e[i] = e[i + 1] = e[i + 2] = 255; e[i + 3] = Math.round(255 * (d[i + 3] / 255) ** 1.7); }
      gx.putImageData(gm, 0, 0);
      c.grey = gc;
      return c;
    })();
    p.catch(() => masks.delete(name));        // a failed load may be retried by the next stroke that needs it
    masks.set(name, p);
  }
  return masks.get(name);
}
const flipped = new Map();
async function flippedMask(name) {
  const flip = (m) => { const c = document.createElement('canvas'); c.width = m.width; c.height = m.height; const g = c.getContext('2d'); g.translate(0, m.height); g.scale(1, -1); g.drawImage(m, 0, 0); return c; };
  if (!flipped.has(name)) flipped.set(name, loadMask(name).then((m) => { const c = flip(m); c.grey = flip(m.grey); return c; }));
  return flipped.get(name);
}

// ---------- which stroke ----------
const H_IDS = [4100, 4101, 4102, 4103, 4104, 4105, 4106, 4107, 4108, 4109, 4110, 4111];
export function strokeOf(sha256) {
  const b = (i) => parseInt(String(sha256).slice(2 * i, 2 * i + 2), 16) || 0;
  return { key: String(sha256), mask: `h-${H_IDS[b(0) % 12]}`, flip: (b(1) & 1) === 1, weight: 0.7 + (0.42 * b(2)) / 255, arch: b(3) / 127.5 - 1, tilt: b(4) / 127.5 - 1, grain: b(5), span: 0.8 + (0.2 * b(6)) / 255 };
}
// The stroke the five channel checks ink: one fixed stroke, so the first screen can show its grey model before any check
export const CHECKS_STROKE_H = { key: 'checks-h', mask: 'h-4100', flip: false, weight: 1, arch: 0.35, tilt: -0.3, grain: 17 };
export const CHECKS_STROKE_V = { key: 'checks-v', mask: 'v-5103', flip: false, weight: 1, arch: 0.2, tilt: 0.1, grain: 41, vertical: true };

function noise(seed) {
  let a = (seed * 2654435761) >>> 0;
  const r = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const v = Array.from({ length: 33 }, r); v[32] = v[0];
  return (x) => { x = ((x % 32) + 32) % 32; const i = x | 0, f = x - i, s = f * f * (3 - 2 * f); return v[i] + (v[i + 1] - v[i]) * s; };
}

// cubic-bezier(0.22, 1, 0.36, 1): the design system's --ease-out
function easeOut(t) {
  const x1 = 0.22, y1 = 1, x2 = 0.36, y2 = 1;
  const bx = (s) => 3 * x1 * s * (1 - s) ** 2 + 3 * x2 * s * s * (1 - s) + s ** 3;
  const by = (s) => 3 * y1 * s * (1 - s) ** 2 + 3 * y2 * s * s * (1 - s) + s ** 3;
  let lo = 0, hi = 1, s = t;
  for (let i = 0; i < 18; i++) { s = (lo + hi) / 2; if (bx(s) < t) lo = s; else hi = s; }
  return by(s);
}

const BEAT = 280, DRY = 600;
let lazyIO = null;
const lazyWaiting = new Map();
function whenNear(el, fn) {
  if (!('IntersectionObserver' in window)) { fn(); return; }
  if (!lazyIO) lazyIO = new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting) { lazyIO.unobserve(e.target); const f = lazyWaiting.get(e.target); lazyWaiting.delete(e.target); f?.(); } }, { rootMargin: '700px 0px' });
  lazyWaiting.set(el, fn);
  lazyIO.observe(el);
}

/**
 * One stroke on one canvas. The canvas sets the box (CSS size); the stroke is laid out inside it.
 * o: { vertical, blocks, ticks: 'none'|'ticks'|'numbers', seams, fill (0..1 of the band), pad: [start, end] CSS px,
 *      wet: head length in CSS px, lazy, size: 'l'|'s'|'auto' }
 */
export class Stroke {
  constructor(canvas, desc, o = {}) {
    this.cv = canvas; this.d = desc;
    this.o = { vertical: !!desc.vertical, blocks: 1, ticks: 'none', seams: false, fill: 0.86, pad: [0, 0], wet: 40, lazy: false, size: 'auto', ...o };
    // joint k sits at fraction J[k] of the stroke's length: exact block offsets for a file, chosen places for the checks
    this.J = o.joints && o.joints.length === this.o.blocks + 1 ? o.joints : Array.from({ length: this.o.blocks + 1 }, (_, k) => k / this.o.blocks);
    this.target = 0; this.shown = 0; this.wet = 0; this.wetFrom = 0;
    this.checked = 0; this.cutAt = null; this.pending = null; this.marks = new Set();
    this.anim = null; this.dryT0 = null; this.raf = 0; this.ready = false; this.L = null; this.gen = 0;
    this.edge = noise((desc.grain || 7) + 3);
    this.cv.setAttribute('aria-hidden', 'true');
    const start = () => { this.ro = new ResizeObserver(() => this.schedule()); this.ro.observe(this.cv); this.schedule(); };
    if (this.o.lazy) whenNear(this.cv, start); else start();
  }
  destroy() { this.ro?.disconnect(); cancelAnimationFrame(this.raf); this.gen++; lazyWaiting.delete(this.cv); lazyIO?.unobserve(this.cv); }
  schedule() { clearTimeout(this.rt); this.rt = setTimeout(() => this.layout(), this.L ? 90 : 0); }

  // ---------- state, all driven by the caller's checks ----------
  /** blocks checked so far: the ink front moves to that joint in one beat */
  setChecked(k, { animate = true } = {}) { this.active = true; this.checked = Math.max(0, Math.min(this.o.blocks, k)); this.to(this.J[this.checked], animate); }
  /** a check or download has started on this stroke: the next joint to ink is marked */
  setActive(on) { this.active = !!on; this.draw(); }
  setBlocks(n) {
    if (n === this.o.blocks) return;
    this.o.blocks = Math.max(1, n); this.J = Array.from({ length: this.o.blocks + 1 }, (_, k) => k / this.o.blocks);
    this.L = null; this.schedule();
  }
  /** a refused block: the stroke is cut at its start joint, the rest stays grey */
  setCut(k) { this.cutAt = k; this.draw(); }
  /** a refusal being worked around (the lying-node demo): a temporary cut at block k's joint while the next node is asked */
  setPending(k) { this.pending = k ?? null; this.cv.dataset.pending = this.pending ?? ''; this.draw(); }
  /** blocks whose first answer was refused: an amber tick stays under each */
  addMark(i) { this.marks.add(i); this.draw(); }
  reset() { this.checked = 0; this.cutAt = null; this.pending = null; this.marks.clear(); this.anim = null; this.target = this.shown = 0; this.wet = 0; this.active = false; this.draw(); }

  to(f, animate) {
    this.target = f;
    if (!animate || REDUCED || !this.ready) { this.shown = f; this.wet = 0; this.anim = null; this.draw(); return; }
    this.anim = { from: this.shown, to: f, t0: performance.now() };
    this.dryT0 = null;
    this.loop();
  }
  loop() {
    if (this.raf) return;
    const frame = (now) => {
      this.raf = 0;
      if (this.anim) {
        const p = Math.min(1, (now - this.anim.t0) / BEAT);
        this.shown = this.anim.from + (this.anim.to - this.anim.from) * easeOut(p);
        this.wet = 1;
        if (p >= 1) { this.anim = null; this.dryT0 = now; }
      } else if (this.dryT0 != null) {
        this.wet = Math.max(0, 1 - (now - this.dryT0) / DRY);
        if (this.wet === 0) this.dryT0 = null;
      }
      this.draw();
      if (this.anim || this.dryT0 != null) this.raf = requestAnimationFrame(frame);
    };
    this.raf = requestAnimationFrame(frame);
  }

  // ---------- layout: build the coloured layers at the canvas's device size ----------
  async layout() {
    const cv = this.cv, rect = cv.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const dpr = DPR(), W = Math.round(rect.width * dpr), H = Math.round(rect.height * dpr);
    if (this.L && this.L.W === W && this.L.H === H) return;
    const gen = ++this.gen;
    const o = this.o, v = o.vertical;
    const size = o.size === 'auto' ? ((v ? rect.height : rect.width) * dpr > 760 ? 'l' : 's') : o.size;
    const name = this.d.mask + (size === 's' && !v ? '-s' : '');
    let mask;
    try { mask = await (this.d.flip ? flippedMask(name) : loadMask(name)); } catch { return; }
    if (gen !== this.gen) return;
    const along = v ? H : W, across = v ? W : H;
    const tickSpace = o.ticks === 'numbers' ? 30 * dpr : o.ticks === 'ticks' ? 13 * dpr : 0;
    const band = across - tickSpace;
    const p0 = Math.round(o.pad[0] * dpr), p1 = Math.round(along - o.pad[1] * dpr);
    const len = Math.round((p1 - p0) * Math.min(1, this.d.span || 1));
    const A = (this.d.arch || 0) * 0.22, B = (this.d.tilt || 0) * 0.3;
    // the stroke and its bend stay inside the band, so no edge is ever cut off by the canvas
    const T = Math.min(band * o.fill * (this.d.weight || 1), (band * 0.97) / (1 + 2 * (Math.abs(A) + Math.abs(B) / 2)));
    const c0 = band / 2;
    const warp = (u) => (A * Math.sin(Math.PI * u) + B * (u - 0.5)) * T;
    const mAlong = v ? mask.height : mask.width, mAcross = v ? mask.width : mask.height;
    const step = Math.max(1, Math.round(2 * dpr));
    const draw = (src) => {
      const s = document.createElement('canvas'); s.width = W; s.height = H;
      const g = s.getContext('2d');
      g.imageSmoothingQuality = 'high';
      for (let a = 0; a < len; a += step) {
        const u0 = a / len, u1 = Math.min(1, (a + step) / len);
        const s0 = u0 * mAlong, sw = Math.max(0.5, (u1 - u0) * mAlong);
        const off = warp((u0 + u1) / 2), dw = Math.min(step, len - a);
        if (!v) g.drawImage(src, s0, 0, sw, mAcross, p0 + a, c0 - T / 2 + off, dw, T);
        else g.drawImage(src, 0, s0, mAcross, sw, c0 - T / 2 + off, p0 + a, T, dw);
      }
      return s;
    };
    const shape = draw(mask), greyShape = mask.grey ? draw(mask.grey) : shape;
    const joints = o.blocks > 1 && o.seams ? this.J.slice(1, -1).map((f) => p0 + f * len) : [];
    const tint = (k, seamAlpha) => {
      const c = document.createElement('canvas'); c.width = W; c.height = H;
      const x = c.getContext('2d');
      x.drawImage(k === 'model' ? greyShape : shape, 0, 0);
      x.globalCompositeOperation = 'source-in'; x.fillStyle = css(k); x.fillRect(0, 0, W, H);
      if (joints.length && seamAlpha) {
        // a hairline joint per block: a seam, not a cut
        x.globalCompositeOperation = 'destination-out'; x.fillStyle = `rgba(0,0,0,${seamAlpha})`;
        for (const j of joints) { const q = Math.round(j); if (!v) x.fillRect(q, 0, Math.max(1, Math.round(dpr * 0.75)), band); else x.fillRect(0, q, band, Math.max(1, Math.round(dpr * 0.75))); }
      }
      return c;
    };
    const layers = { model: tint('model', 0.55) };
    const lazyLayer = (k, s) => { let c = null; return () => (c ||= tint(k, s)); };
    this.L = { W, H, dpr, v, band, p0, len, T, c0, warp, layers, ink: lazyLayer('ink', 0.18), wet: lazyLayer('wet', 0.18), refuse: lazyLayer('refuse', 0), tickSpace };
    cv.width = W; cv.height = H;
    const first = !this.ready;
    this.ready = true;
    if (first && !REDUCED && !this.cv.dataset.noFade) { cv.style.opacity = '0'; requestAnimationFrame(() => { cv.style.transition = 'opacity 220ms cubic-bezier(.22,1,.36,1)'; cv.style.opacity = '1'; }); }
    this.draw();
  }

  /** the along-axis position (device px) of joint k (0..blocks) */
  at(k) { const L = this.L; return L.p0 + this.J[Math.max(0, Math.min(this.o.blocks, k))] * L.len; }
  /** joint k in CSS px along the canvas, for placing labels beside the stroke */
  cssAt(k) { return this.L ? this.at(k) / this.L.dpr : null; }

  frontPath(g, pos) {
    const L = this.L, b = 0.07 * L.T, lo = L.c0 - L.T * 0.75, hi = L.c0 + L.T * 0.75;
    const n = this.edge, steps = 18;
    const P = (al, ac) => (L.v ? [ac, al] : [al, ac]);
    g.beginPath();
    g.moveTo(...P(-4, -4));
    g.lineTo(...P(pos - b * 0.5, -4));
    for (let i = 0; i <= steps; i++) {
      const t = -1 + (2 * i) / steps, ac = L.c0 + (t * (hi - lo)) / 2;
      const al = pos + b * (0.5 - t * t) + (n(i * 1.3 + pos * 0.01) - 0.5) * 1.6 * L.dpr;
      g.lineTo(...P(al, ac));
    }
    g.lineTo(...P(pos - b * 0.5, (L.v ? L.W : L.H) + 4));
    g.lineTo(...P(-4, (L.v ? L.W : L.H) + 4));
    g.closePath();
  }

  draw() {
    const L = this.L;
    if (!L) return;
    const g = this.cv.getContext('2d'), { W, H, v, dpr } = L;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, W, H);
    g.drawImage(L.layers.model, 0, 0);
    const f = this.shown;
    if (f > 0.0005) {
      const pos = f >= 0.9995 ? Infinity : L.p0 + f * L.len;
      g.save();
      if (pos !== Infinity) { this.frontPath(g, pos); g.clip(); }
      g.clearRect(0, 0, W, H);
      g.drawImage(L.ink(), 0, 0);
      if (this.wet > 0.01 && pos !== Infinity && !REDUCED) {
        const wl = this.o.wet * dpr, a0 = Math.max(0, pos - wl * 1.6), a1 = pos + 0.08 * L.T;
        const s = document.createElement('canvas');
        const sw = Math.ceil(a1 - a0) + 2;
        if (!v) { s.width = sw; s.height = H; } else { s.width = W; s.height = sw; }
        const x = s.getContext('2d');
        if (!v) x.drawImage(L.wet(), a0, 0, sw, H, 0, 0, sw, H); else x.drawImage(L.wet(), 0, a0, W, sw, 0, 0, W, sw);
        x.globalCompositeOperation = 'destination-in';
        const gr = !v ? x.createLinearGradient(0, 0, sw, 0) : x.createLinearGradient(0, 0, 0, sw);
        gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(0.55, 'rgba(0,0,0,.55)'); gr.addColorStop(1, 'rgba(0,0,0,.95)');
        x.fillStyle = gr; x.fillRect(0, 0, s.width, s.height);
        g.globalAlpha = this.wet;
        if (!v) g.drawImage(s, a0, 0); else g.drawImage(s, 0, a0);
        g.globalAlpha = 1;
      }
      g.restore();
    }
    // a cut: a 2 px paper gap, its edge marked in amber; at a refused joint, or at the head while a lie is being refused
    const cutPos = this.cutAt != null ? this.at(this.cutAt) : this.pending != null ? this.at(this.pending) : null;
    if (cutPos != null) {
      const gap = Math.max(2, Math.round(2 * dpr)), edge = Math.max(3, Math.round(3 * dpr));
      if (!v) g.clearRect(cutPos, 0, gap, L.band); else g.clearRect(0, cutPos, L.band, gap);
      g.save(); g.beginPath();
      if (!v) g.rect(cutPos - edge, 0, edge, L.band); else g.rect(0, cutPos - edge, L.band, edge);
      g.clip(); g.clearRect(0, 0, W, H); g.drawImage(L.refuse(), 0, 0); g.restore();
    }
    if (this.o.ticks !== 'none') this.drawTicks(g);
  }

  drawTicks(g) {
    const L = this.L, { dpr, v } = L, n = this.o.blocks, numbers = this.o.ticks === 'numbers';
    const base = L.band + 3 * dpr, th = 6 * dpr, lw = Math.max(1, Math.round(dpr));
    for (let k = 0; k <= n; k++) {
      const a = Math.round(this.at(k)) + (k === n ? -lw : 0);
      const inked = this.shown >= this.J[k] - 1e-6 && (k > 0 || this.shown > 0);
      const isNext = this.active && !inked && k === this.checked + 1 && this.cutAt == null;
      const refused = this.cutAt != null && k === this.cutAt;
      g.fillStyle = refused ? css('refuse') : inked ? css('ink') : isNext ? css('ink3') : css('rule');
      const w = refused ? 2 * lw : lw;
      if (!v) g.fillRect(a, base, w, th); else g.fillRect(base, a, th, w);
    }
    for (const i of this.marks) {
      const a = (this.at(i) + this.at(i + 1)) / 2;
      g.fillStyle = css('refuse');
      if (!v) g.fillRect(Math.round(a - 3 * dpr), base + 1 * dpr, Math.round(6 * dpr), Math.round(3 * dpr));
      else g.fillRect(base + 1 * dpr, Math.round(a - 3 * dpr), Math.round(3 * dpr), Math.round(6 * dpr));
    }
    if (numbers && !v) {
      const seg = L.len / n, every = seg < 22 * dpr ? Math.ceil((22 * dpr) / seg) : 1;
      g.font = `500 ${12 * dpr}px "Alegreya Sans", "Segoe UI", sans-serif`;
      g.textAlign = 'center'; g.textBaseline = 'alphabetic';
      for (let b = 1; b <= n; b++) {
        if (b !== 1 && b !== n && b % every) continue;
        const inked = b <= this.checked || this.shown >= this.J[b] - 1e-6;
        g.fillStyle = this.cutAt === b - 1 ? css('ink') : inked ? css('ink') : css('ink3');
        g.fillText(String(b), (this.at(b - 1) + this.at(b)) / 2, base + th + 14 * dpr);
      }
    }
  }
}
