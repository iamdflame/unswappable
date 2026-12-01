// The stroke. Photographs of sumi ink (FLUX.1 [dev], brand/gen) turned into greyscale masks by scratch/ink-process.py:
// white is ink density, black is paper. Drawn the way an exact copy is made, 双钩填墨 (shuānggōu tiánmò): the record is
// traced as a hollow outline (双钩), and the browser fills it with ink (填墨) as each check returns.
//   the outline: the stroke's own silhouette, traced in a hairline; nothing is filled until a check returns;
//   the ink: the photograph's true density, from the start of the stroke to the checked fraction, with a feathered,
//            bristled front in warm black; a freshly checked block starts lighter and settles darker in 600 ms.
// Ink moves only when the caller reports a check that returned; the only motion of its own is the 280 ms beat that
// carries the ink to the joint a check just reached, and the settling of that ink.
// A file's stroke comes from its SHA-256: mask n = first byte mod 12, mirrored across its length when bit 0 of the second
// byte is set; bytes 3 to 7 set its weight, arch, tilt and length, so only byte-identical files draw the same stroke.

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
const TOK = { paper: [0.975, 0.004, 95], ink: [0.17, 0.01, 60], ink2: [0.38, 0.01, 60], ink3: [0.52, 0.01, 60], model: [0.82, 0.005, 95], rule: [0.88, 0.005, 95], refuse: [0.72, 0.14, 70], trace: [0.55, 0.008, 60] };
export const RGB = Object.fromEntries(Object.entries(TOK).map(([k, v]) => [k, oklchRGB(...v)]));
export const css = (k, alpha = 1) => `rgba(${RGB[k][0]},${RGB[k][1]},${RGB[k][2]},${alpha})`;

export const REDUCED = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
export const DPR = () => Math.min(2.5, Math.max(1, window.devicePixelRatio || 1));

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
      return c;
    })();
    p.catch(() => masks.delete(name));        // a failed load may be retried by the next stroke that needs it
    masks.set(name, p);
  }
  return masks.get(name);
}
/** the mask as a stroke needs it: mirrored across its length, and turned to hang top to bottom for a vertical stroke */
const shaped = new Map();
function maskFor(name, flip, hang) {
  const key = `${name}|${flip ? 1 : 0}|${hang ? 1 : 0}`;
  if (!shaped.has(key)) shaped.set(key, loadMask(name).then((m) => {
    if (!flip && !hang) return m;
    let src = m;
    if (flip) { const c = document.createElement('canvas'); c.width = m.width; c.height = m.height; const g = c.getContext('2d'); g.translate(0, m.height); g.scale(1, -1); g.drawImage(m, 0, 0); src = c; }
    if (!hang) return src;
    // a horizontal stroke turned a quarter clockwise: its pressed head is at the top, as a hanging stroke starts
    const c = document.createElement('canvas'); c.width = src.height; c.height = src.width;
    const g = c.getContext('2d'); g.translate(src.height, 0); g.rotate(Math.PI / 2); g.drawImage(src, 0, 0);
    return c;
  }));
  return shaped.get(key);
}

// ---------- which stroke ----------
const H_IDS = [4100, 4101, 4102, 4103, 4104, 4105, 4106, 4107, 4108, 4109, 4110, 4111];
export function strokeOf(sha256) {
  const b = (i) => parseInt(String(sha256).slice(2 * i, 2 * i + 2), 16) || 0;
  return { key: String(sha256), mask: `h-${H_IDS[b(0) % 12]}`, flip: (b(1) & 1) === 1, weight: 0.7 + (0.42 * b(2)) / 255, arch: b(3) / 127.5 - 1, tilt: b(4) / 127.5 - 1, grain: b(5), span: 0.8 + (0.2 * b(6)) / 255 };
}
// The stroke the five channel checks ink where 正 is not used: one fixed stroke, so its outline shows before any check
export const CHECKS_STROKE_H = { key: 'checks-h', mask: 'h-4100', flip: false, weight: 1, arch: 0.35, tilt: -0.3, grain: 17 };
export const CHECKS_STROKE_V = { key: 'checks-v', mask: 'v-5103', flip: false, weight: 1, arch: 0.2, tilt: 0.1, grain: 41, vertical: true };

function noise(seed) {
  let a = (seed * 2654435761) >>> 0;
  const r = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const v = Array.from({ length: 65 }, r); v[64] = v[0];
  return (x) => { x = ((x % 64) + 64) % 64; const i = x | 0, f = x - i, s = f * f * (3 - 2 * f); return v[i] + (v[i + 1] - v[i]) * s; };
}

// cubic-bezier(0.22, 1, 0.36, 1): the design system's --ease-out
export function easeOut(t) {
  const x1 = 0.22, y1 = 1, x2 = 0.36, y2 = 1;
  const bx = (s) => 3 * x1 * s * (1 - s) ** 2 + 3 * x2 * s * s * (1 - s) + s ** 3;
  const by = (s) => 3 * y1 * s * (1 - s) ** 2 + 3 * y2 * s * s * (1 - s) + s ** 3;
  let lo = 0, hi = 1, s = t;
  for (let i = 0; i < 18; i++) { s = (lo + hi) / 2; if (bx(s) < t) lo = s; else hi = s; }
  return by(s);
}

/** separable box blur of an alpha plane, twice (close to a gaussian) */
function blur(a, W, H, r) {
  if (r < 1) return a;
  const t = new Float32Array(a.length), o = new Float32Array(a.length), k = 2 * r + 1;
  for (let pass = 0; pass < 2; pass++) {
    const src = pass === 0 ? a : o;
    for (let y = 0; y < H; y++) { let s = 0; const row = y * W; for (let x = -r; x <= r; x++) s += src[row + Math.min(W - 1, Math.max(0, x))]; for (let x = 0; x < W; x++) { t[row + x] = s / k; s += src[row + Math.min(W - 1, x + r + 1)] - src[row + Math.max(0, x - r)]; } }
    for (let x = 0; x < W; x++) { let s = 0; for (let y = -r; y <= r; y++) s += t[Math.min(H - 1, Math.max(0, y)) * W + x]; for (let y = 0; y < H; y++) { o[y * W + x] = s / k; s += t[Math.min(H - 1, y + r + 1) * W + x] - t[Math.max(0, y - r) * W + x]; } }
  }
  return o;
}

/** 双钩: the stroke's silhouette traced as a hairline (and a breath of tone inside), from its own alpha */
function traceOutline(shape, W, H, dpr, line, tone, ink = 'trace') {
  const d = shape.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data;
  const n = W * H, a = new Float32Array(n);
  for (let i = 0; i < n; i++) a[i] = d[i * 4 + 3];
  const r = Math.max(1, Math.round(1.6 * dpr));
  const b = blur(a, W, H, r);
  const T = 118, D = Math.max(18, (255 * line * dpr) / (2 * (2 * r + 1)) * 1.15);
  const out = new ImageData(W, H), o = out.data, [cr, cg, cb] = RGB[ink] || RGB.trace, [mr, mg, mb] = RGB.model;
  for (let i = 0; i < n; i++) {
    const v = b[i], e = 1 - Math.abs(v - T) / D;
    if (e > 0) { o[i * 4] = cr; o[i * 4 + 1] = cg; o[i * 4 + 2] = cb; o[i * 4 + 3] = Math.round(255 * Math.min(1, e * 1.6)); }
    else if (v > T && tone) { o[i * 4] = mr; o[i * 4 + 1] = mg; o[i * 4 + 2] = mb; o[i * 4 + 3] = tone; }
  }
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  c.getContext('2d').putImageData(out, 0, 0);
  return c;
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
 * o: { vertical, blocks, joints, ticks: 'none'|'ticks'|'numbers', seams, fill (0..1 of the band), pad: [start, end] CSS px,
 *      wet: feather length in CSS px, lazy, size: 'l'|'s'|'auto', wrongBand: CSS px for refused answers, tone: 0..255 }
 */
export class Stroke {
  constructor(canvas, desc, o = {}) {
    this.cv = canvas; this.d = desc;
    this.o = { vertical: !!desc.vertical, blocks: 1, ticks: 'none', seams: false, fill: 0.86, pad: [0, 0], wet: 40, lazy: false, size: 'auto', wrongBand: 0, tone: 24, line: 1.45, trace: 'trace', ...o };
    // joint k sits at fraction J[k] of the stroke's length: exact block offsets for a file, chosen places for the checks
    this.J = o.joints && o.joints.length === this.o.blocks + 1 ? o.joints : Array.from({ length: this.o.blocks + 1 }, (_, k) => k / this.o.blocks);
    this.shown = 0; this.settled = 0; this.wet = 0; this.checked = 0; this.cutAt = null; this.pending = null;
    this.marks = new Set(); this.wrongs = new Map();
    this.anim = null; this.dryT0 = null; this.raf = 0; this.ready = false; this.L = null; this.gen = 0; this.active = false;
    this.edge = noise((desc.grain || 7) + 3);
    this.cv.setAttribute('aria-hidden', 'true');
    const start = () => { this.ro = new ResizeObserver(() => this.schedule()); this.ro.observe(this.cv); this.schedule(); };
    if (this.o.lazy) whenNear(this.cv, start); else start();
  }
  destroy() { this.ro?.disconnect(); cancelAnimationFrame(this.raf); this.gen++; lazyWaiting.delete(this.cv); lazyIO?.unobserve(this.cv); }
  schedule() { clearTimeout(this.rt); this.rt = setTimeout(() => this.layout(), this.L ? 90 : 0); }

  // ---------- state, all driven by the caller's checks ----------
  /** blocks checked so far: the ink moves to that joint in one beat */
  setChecked(k, { animate = true } = {}) { this.active = true; this.checked = Math.max(0, Math.min(this.o.blocks, k)); this.to(this.J[this.checked], animate); }
  setActive(on) { this.active = !!on; this.draw(); }
  setBlocks(n) {
    if (n === this.o.blocks) return;
    this.o.blocks = Math.max(1, n); this.J = Array.from({ length: this.o.blocks + 1 }, (_, k) => k / this.o.blocks);
    this.L = null; this.schedule();
  }
  /** a refused block: the stroke is cut at its start joint, the rest stays an outline */
  setCut(k) { this.cutAt = k; this.draw(); }
  /** a refusal being worked around (the lying-node demo): a temporary cut at block k's joint while the next node is asked */
  setPending(k) { this.pending = k ?? null; this.cv.dataset.pending = this.pending ?? ''; this.draw(); }
  addMark(i) { this.marks.add(i); this.draw(); }
  /** a refused answer for block i: the stroke its wrong bytes would draw, struck through, under the block */
  addWrong(i, sha) {
    if (this.wrongs.has(i)) return;
    const w = { desc: strokeOf(sha), img: null };
    this.wrongs.set(i, w);
    maskFor(w.desc.mask + '-s', w.desc.flip, false).then((m) => { w.img = m; this.draw(); }).catch(() => {});
  }
  reset() { this.checked = 0; this.cutAt = null; this.pending = null; this.marks.clear(); this.wrongs.clear(); this.anim = null; this.shown = this.settled = 0; this.wet = 0; this.active = false; this.draw(); }
  /** another file's stroke laid over this record's outline: bytes in hand that are not the record, struck through */
  setForeign(desc) { this.foreign = desc; this.L = null; this.schedule(); }

  to(f, animate) {
    if (!animate || REDUCED || !this.ready) { this.shown = this.settled = f; this.wet = 0; this.anim = null; this.dryT0 = null; this.draw(); return; }
    // ink that was still settling settles now; the new stretch starts wet
    this.settled = Math.min(this.shown, f);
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
        if (this.wet === 0) { this.dryT0 = null; this.settled = this.shown; }
      }
      this.draw();
      if (this.anim || this.dryT0 != null) this.raf = requestAnimationFrame(frame);
    };
    this.raf = requestAnimationFrame(frame);
  }

  // ---------- layout: build the layers at the canvas's device size ----------
  async layout() {
    const cv = this.cv, rect = cv.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const dpr = DPR(), W = Math.round(rect.width * dpr), H = Math.round(rect.height * dpr);
    if (this.L && this.L.W === W && this.L.H === H) return;
    const gen = ++this.gen;
    const o = this.o, v = o.vertical, nativeV = this.d.mask.startsWith('v-');
    const size = o.size === 'auto' ? ((v ? rect.height : rect.width) * dpr > 760 ? 'l' : 's') : o.size;
    const name = this.d.mask + (size === 's' && !nativeV ? '-s' : '');
    let mask;
    try { mask = await maskFor(name, this.d.flip, v && !nativeV); } catch { return; }
    if (gen !== this.gen) return;
    const along = v ? H : W, across = v ? W : H;
    const tickSpace = (o.ticks === 'numbers' ? 34 : o.ticks === 'ticks' ? 13 : 0) * dpr + o.wrongBand * dpr;
    const band = across - tickSpace;
    const p0 = Math.round(o.pad[0] * dpr), p1 = Math.round(along - o.pad[1] * dpr);
    const len = Math.round((p1 - p0) * Math.min(1, this.d.span || 1));
    const c0 = band / 2;
    const step = Math.max(1, Math.round(2 * dpr));
    // a stroke laid into the band: the mask stretched along its length, bent by its own arch and tilt
    const build = (m, d, length) => {
      const A = (d.arch || 0) * 0.22, B = (d.tilt || 0) * 0.3;
      // the stroke and its bend stay inside the band, so no edge is ever cut off by the canvas
      const T = Math.min(band * o.fill * (d.weight || 1), (band * 0.97) / (1 + 2 * (Math.abs(A) + Math.abs(B) / 2)));
      const warp = (u) => (A * Math.sin(Math.PI * u) + B * (u - 0.5)) * T;
      const mAlong = v ? m.height : m.width, mAcross = v ? m.width : m.height;
      const c = document.createElement('canvas'); c.width = W; c.height = H;
      const x = c.getContext('2d');
      x.imageSmoothingQuality = 'high';
      for (let a = 0; a < length; a += step) {
        const u0 = a / length, u1 = Math.min(1, (a + step) / length);
        const s0 = u0 * mAlong, sw = Math.max(0.5, (u1 - u0) * mAlong);
        const off = warp((u0 + u1) / 2), dw = Math.min(step, length - a);
        if (!v) x.drawImage(m, s0, 0, sw, mAcross, p0 + a, c0 - T / 2 + off, dw, T);
        else x.drawImage(m, 0, s0, mAcross, sw, c0 - T / 2 + off, p0 + a, T, dw);
      }
      return { c, T };
    };
    const { c: shape, T } = build(mask, this.d, len);
    let foreign = null;
    if (this.foreign) {
      const fd = this.foreign, fn = fd.mask + (size === 's' && !fd.mask.startsWith('v-') ? '-s' : '');
      try {
        const fm = await maskFor(fn, fd.flip, v && !fd.mask.startsWith('v-'));
        if (gen !== this.gen) return;
        const fl = Math.round((p1 - p0) * Math.min(1, fd.span || 1));
        const { c } = build(fm, fd, fl);
        const fx = c.getContext('2d');
        fx.globalCompositeOperation = 'source-in'; fx.fillStyle = css('ink2', 0.88); fx.fillRect(0, 0, W, H);
        foreign = { c, len: fl };
      } catch { foreign = null; }
    }
    const joints = o.blocks > 1 && o.seams ? this.J.slice(1, -1).map((f) => p0 + f * len) : [];
    const tint = (k, seamAlpha) => {
      const c = document.createElement('canvas'); c.width = W; c.height = H;
      const x = c.getContext('2d');
      x.drawImage(shape, 0, 0);
      x.globalCompositeOperation = 'source-in'; x.fillStyle = css(k); x.fillRect(0, 0, W, H);
      if (joints.length && seamAlpha) {
        // a hairline joint per block: a seam, not a cut
        x.globalCompositeOperation = 'destination-out'; x.fillStyle = `rgba(0,0,0,${seamAlpha})`;
        for (const j of joints) { const q = Math.round(j); if (!v) x.fillRect(q, 0, Math.max(1, Math.round(dpr * 0.75)), band); else x.fillRect(0, q, band, Math.max(1, Math.round(dpr * 0.75))); }
      }
      return c;
    };
    const model = traceOutline(shape, W, H, dpr, o.line, o.tone, o.trace);
    const F = Math.max(10, o.wet) * dpr;
    this.L = { W, H, dpr, v, band, p0, len, T, c0, model, ink: tint('ink', 0.16), refuse: null, tint, F, feather: this.featherMask(W, H, v, F, band), tickSpace, foreign };
    cv.width = W; cv.height = H;
    const first = !this.ready;
    this.ready = true;
    if (first && !REDUCED && !this.cv.dataset.noFade) { cv.style.opacity = '0'; requestAnimationFrame(() => { cv.style.transition = 'opacity 220ms cubic-bezier(.22,1,.36,1)'; cv.style.opacity = '1'; }); }
    this.draw();
  }

  /** the wet front: alpha falls off over F, unevenly from bristle to bristle, so the edge reads as a brush, not a clip */
  featherMask(W, H, v, F, band) {
    const n1 = this.edge, n2 = noise((this.d.grain || 7) * 7 + 11), J = F * 0.55, FW = Math.ceil(F + J);
    const rows = v ? W : H;
    const im = v ? new ImageData(W, FW) : new ImageData(FW, H), d = im.data;
    for (let r = 0; r < rows; r++) {
      const q = r / Math.max(1, band);
      const reach = F * (0.45 + 0.4 * n1(q * 48)) + J * Math.pow(n2(q * 90), 3);
      for (let x = 0; x < FW; x++) {
        const t = Math.min(1, Math.max(0, x / reach));
        const a = 1 - t * t * (3 - 2 * t);
        const idx = v ? (x * W + r) * 4 : (r * FW + x) * 4;
        d[idx] = d[idx + 1] = d[idx + 2] = 0; d[idx + 3] = Math.round(255 * a);
      }
    }
    const c = document.createElement('canvas'); c.width = im.width; c.height = im.height;
    c.getContext('2d').putImageData(im, 0, 0);
    return { c, FW };
  }

  /** the along-axis position (device px) of joint k (0..blocks) */
  at(k) { const L = this.L; return L.p0 + this.J[Math.max(0, Math.min(this.o.blocks, k))] * L.len; }
  /** joint k in CSS px along the canvas, for placing labels beside the stroke */
  cssAt(k) { return this.L ? this.at(k) / this.L.dpr : null; }

  /** ink from a to b (device px along the stroke) at an opacity; b may run into the feather */
  inkSpan(g, a, b, alpha) {
    const L = this.L;
    if (b <= a) return;
    g.save();
    g.beginPath();
    if (!L.v) g.rect(a, 0, b - a, L.H); else g.rect(0, a, L.W, b - a);
    g.clip();
    g.globalAlpha = alpha;
    g.drawImage(L.ink, 0, 0);
    g.restore();
  }

  draw() {
    const L = this.L;
    if (!L) return;
    const g = this.cv.getContext('2d'), { W, H, v, dpr } = L;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalAlpha = 1;
    g.clearRect(0, 0, W, H);
    g.drawImage(L.model, 0, 0);
    const f = this.shown;
    if (f > 0.0005) {
      const end = L.p0 + L.len, full = f >= 0.9995;
      const pos = full ? end + L.F : L.p0 + f * L.len;
      const set = L.p0 + Math.min(this.settled, f) * L.len;
      const fresh = REDUCED ? 1 : 1 - 0.32 * this.wet;             // fresh ink is lighter, and settles darker
      const solidTo = full ? W + H : pos - L.F;
      this.inkSpan(g, -2, Math.min(set, solidTo), 1);
      this.inkSpan(g, Math.max(set, -2), solidTo, fresh);
      if (!full) {
        // the feathered front: the ink's last F px, masked so each bristle reaches its own distance
        const { c: fm, FW } = L.feather, a0 = pos - L.F, sx = Math.max(0, Math.round(a0)), off = sx - a0, span = Math.ceil(FW - off);
        if (span > 0) {
          const s = document.createElement('canvas');
          if (!v) { s.width = span; s.height = H; } else { s.width = W; s.height = span; }
          const x = s.getContext('2d');
          if (!v) x.drawImage(L.ink, sx, 0, span, H, 0, 0, span, H); else x.drawImage(L.ink, 0, sx, W, span, 0, 0, W, span);
          x.globalCompositeOperation = 'destination-in';
          if (!v) x.drawImage(fm, -off, 0); else x.drawImage(fm, 0, -off);
          g.globalAlpha = a0 < set ? 1 : fresh;
          if (!v) g.drawImage(s, sx, 0); else g.drawImage(s, 0, sx);
          g.globalAlpha = 1;
        }
      }
    }
    // a cut: a 2 px paper gap, its edge marked in amber; at a refused joint, or at a block whose answer is being refused
    const cutPos = this.cutAt != null ? this.at(this.cutAt) : this.pending != null ? this.at(this.pending) : null;
    if (cutPos != null) {
      L.refuse ||= L.tint('refuse', 0);
      const gap = Math.max(2, Math.round(2 * dpr)), edge = Math.max(3, Math.round(3 * dpr));
      if (!v) g.clearRect(cutPos, 0, gap, L.band); else g.clearRect(0, cutPos, L.band, gap);
      g.save(); g.beginPath();
      if (!v) g.rect(cutPos - edge, 0, edge, L.band); else g.rect(0, cutPos - edge, L.band, edge);
      g.clip(); g.clearRect(0, 0, W, H); g.drawImage(L.refuse, 0, 0); g.restore();
    }
    if (L.foreign) {
      // the file in hand, over the record it does not match: struck through along its length
      g.drawImage(L.foreign.c, 0, 0);
      g.save();
      g.strokeStyle = css('refuse'); g.lineWidth = Math.max(2, 2.2 * dpr); g.lineCap = 'round';
      g.beginPath();
      const a0 = L.p0 + 0.04 * L.foreign.len, a1 = L.p0 + 0.96 * L.foreign.len;
      if (!v) { g.moveTo(a0, L.c0 + L.T * 0.34); g.lineTo(a1, L.c0 - L.T * 0.3); } else { g.moveTo(L.c0 - L.T * 0.34, a0); g.lineTo(L.c0 + L.T * 0.3, a1); }
      g.stroke();
      g.restore();
    }
    if (this.o.ticks !== 'none') this.drawTicks(g);
    if (this.wrongs.size && this.o.wrongBand) this.drawWrongs(g);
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
      const seg = L.len / n, every = seg < 24 * dpr ? Math.ceil((24 * dpr) / seg) : 1;
      g.font = `500 ${15 * dpr}px "Alegreya Sans", "Segoe UI", sans-serif`;
      g.textAlign = 'center'; g.textBaseline = 'alphabetic';
      for (let b = 1; b <= n; b++) {
        if (b !== 1 && b !== n && b % every) continue;
        const inked = b <= this.checked || this.shown >= this.J[b] - 1e-6;
        g.fillStyle = inked || this.cutAt === b - 1 ? css('ink') : css('ink2');
        g.fillText(String(b), (this.at(b - 1) + this.at(b)) / 2, base + th + 17 * dpr);
      }
    }
  }

  /** under each refused block: a fragment of the stroke the wrong bytes draw, struck through in amber */
  drawWrongs(g) {
    const L = this.L, { dpr, v } = L;
    const top = L.band + ((this.o.ticks === 'numbers' ? 34 : this.o.ticks === 'ticks' ? 13 : 0) + 8) * dpr;
    const bh = (this.o.wrongBand - 16) * dpr;
    for (const [i, w] of this.wrongs) {
      if (!w.img) continue;
      const a0 = this.at(i), a1 = this.at(i + 1), span = Math.max(8 * dpr, a1 - a0 - 6 * dpr);
      // a piece of the wrong stroke's own body and dry tail, so it reads as a brush mark that does not belong
      const m = w.img, u0 = 0.34 + 0.18 * (w.desc.arch + 1) / 2, sw = m.width * 0.52;
      const fx = document.createElement('canvas');
      if (!v) { fx.width = Math.ceil(span); fx.height = Math.ceil(bh); } else { fx.width = Math.ceil(bh); fx.height = Math.ceil(span); }
      const x = fx.getContext('2d');
      if (!v) x.drawImage(m, u0 * m.width, 0, sw, m.height, 0, 0, fx.width, fx.height);
      else { x.translate(fx.width, 0); x.rotate(Math.PI / 2); x.drawImage(m, u0 * m.width, 0, sw, m.height, 0, 0, fx.height, fx.width); }
      x.setTransform(1, 0, 0, 1, 0, 0);
      x.globalCompositeOperation = 'source-in'; x.fillStyle = css('ink2', 0.85); x.fillRect(0, 0, fx.width, fx.height);
      const px = v ? top : a0 + 2 * dpr, py = v ? a0 + 2 * dpr : top;
      g.drawImage(fx, px, py);
      // struck through: refused, and nothing of it was kept
      g.save();
      g.strokeStyle = css('refuse'); g.lineWidth = Math.max(1.5, 1.6 * dpr); g.lineCap = 'round';
      g.beginPath();
      if (!v) { g.moveTo(px - 1 * dpr, py + fx.height * 0.72); g.lineTo(px + fx.width + 1 * dpr, py + fx.height * 0.28); }
      else { g.moveTo(px + fx.width * 0.2, py - 1 * dpr); g.lineTo(px + fx.width * 0.8, py + fx.height + 1 * dpr); }
      g.stroke();
      g.restore();
    }
  }
}
