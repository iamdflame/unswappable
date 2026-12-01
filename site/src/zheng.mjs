// 正 (zhèng): five strokes. It is the Chinese tally mark for five, and the 正 of 正版, a genuine copy. The five channel
// checks write it in stroke order (横 竖 横 竖 横): each stroke is a hollow traced outline (双钩) until its check returns,
// then it fills with ink (填墨). A check that does not pass leaves its stroke outlined in amber.
// The outlines are Noto Serif SC Black's own contours for 正 (the face the page ships), in font units (1000 to the em).
import { css, DPR, REDUCED, easeOut } from './ink.mjs';

export const ZHENG = [
  { d: 'M82 749H706L787 852Q787 852 802 841Q816 829 839 812Q862 794 887 774Q912 754 933 737Q929 721 904 721H90Z', box: [82, 721, 933, 852], axis: 'x' },
  { d: 'M442 749H600V-19H442Z', box: [442, -19, 600, 749], axis: 'y' },
  { d: 'M512 396H683L761 497Q761 497 776 486Q790 475 812 458Q834 440 858 421Q882 401 902 384Q898 368 872 368H512Z', box: [512, 368, 902, 497], axis: 'x' },
  { d: 'M164 520 357 504Q356 494 349 487Q341 479 320 475V-19H164Z', box: [164, -19, 357, 520], axis: 'y' },
  { d: 'M25 -10H742L825 95Q825 95 840 84Q855 72 879 54Q902 36 928 16Q953 -4 974 -22Q970 -38 944 -38H33Z', box: [25, -38, 974, 95], axis: 'x' },
];
const GX = [25, 974], GY = [-38, 852];

/** the mark: 正 with four strokes inked and the last still a traced outline, 双钩填墨 one stroke from done */
export function zhengMarkSvg({ cls = 'mark', hollow = 34 } = {}) {
  const s = 54 / (GX[1] - GX[0]), tx = 32 - ((GX[0] + GX[1]) / 2) * s, ty = 32 + ((GY[0] + GY[1]) / 2) * s;
  const parts = ZHENG.map((z, i) => (i < 4 ? `<path d="${z.d}" fill="currentColor"/>` : `<path d="${z.d}" fill="none" stroke="currentColor" stroke-width="${hollow}" stroke-linejoin="round"/>`)).join('');
  return `<svg class="${cls}" viewBox="0 0 64 64" aria-hidden="true"><g transform="translate(${tx.toFixed(2)} ${ty.toFixed(2)}) scale(${s.toFixed(5)} ${(-s).toFixed(5)})">${parts}</g></svg>`;
}

const BEAT = 280, DRY = 600;

export class Zheng {
  constructor(canvas) {
    this.cv = canvas;
    this.cv.setAttribute('aria-hidden', 'true');
    this.paths = ZHENG.map((z) => new Path2D(z.d));
    this.fill = [0, 0, 0, 0, 0]; this.wetAt = [0, 0, 0, 0, 0];
    this.target = 0; this.failed = null; this.raf = 0;
    this.ro = new ResizeObserver(() => this.layout()); this.ro.observe(canvas);
  }
  destroy() { this.ro.disconnect(); cancelAnimationFrame(this.raf); }
  layout() {
    const r = this.cv.getBoundingClientRect();
    if (!r.width) return;
    const dpr = DPR();
    this.cv.width = Math.round(r.width * dpr); this.cv.height = Math.round(r.height * dpr);
    this.dpr = dpr; this.draw();
  }
  /**
   * passed: how many strokes, in stroke order, have their check returned; failed: the stroke whose check did not pass;
   * stalled: the stroke whose check could not run (X Layer out of reach), drawn as a broken outline, not as a refusal
   */
  set(passed, failed = null, { animate = true, stalled = null } = {}) {
    if (failed !== this.failed) this.failed = failed;
    this.stalled = stalled;
    if (passed !== this.target) {
      this.target = passed;
      for (let j = passed; j < 5; j++) this.fill[j] = 0;
      if (!animate || REDUCED) { for (let j = 0; j < passed; j++) this.fill[j] = 1; this.draw(); return; }
      this.loop();
    } else this.draw();
  }
  loop() {
    if (this.raf) return;
    let last = performance.now();
    const frame = (now) => {
      this.raf = 0;
      const dt = now - last; last = now;
      // one stroke at a time, in stroke order, each in one beat
      const j = this.fill.findIndex((f, k) => k < this.target && f < 1);
      if (j >= 0) { this.fill[j] = Math.min(1, this.fill[j] + dt / BEAT); if (this.fill[j] === 1) this.wetAt[j] = now; }
      this.draw(now);
      const drying = this.wetAt.some((t) => t && now - t < DRY);
      if (j >= 0 || drying) this.raf = requestAnimationFrame(frame);
    };
    this.raf = requestAnimationFrame(frame);
  }
  draw(now = performance.now()) {
    const g = this.cv.getContext('2d'), W = this.cv.width, H = this.cv.height, dpr = this.dpr || 1;
    if (!W) return;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, W, H);
    const pad = 0.04 * Math.min(W, H);
    const s = Math.min((W - 2 * pad) / (GX[1] - GX[0]), (H - 2 * pad) / (GY[1] - GY[0]));
    const ox = W / 2 - ((GX[0] + GX[1]) / 2) * s, oy = H / 2 + ((GY[0] + GY[1]) / 2) * s;
    ZHENG.forEach((z, j) => {
      const p = this.paths[j], f = this.fill[j];
      g.setTransform(s, 0, 0, -s, ox, oy);
      if (f > 0) {
        g.save();
        g.clip(p);
        const [x0, y0, x1, y1] = z.box, feather = 0.16;
        // horizontal strokes fill left to right, vertical ones top to bottom (font y runs up)
        const e = easeOut(Math.min(1, f));
        const wet = this.wetAt[j] ? Math.max(0, 1 - (now - this.wetAt[j]) / DRY) : f < 1 ? 1 : 0;
        const a = REDUCED ? 1 : 1 - 0.3 * wet;
        if (f >= 1) g.fillStyle = css('ink', a);
        else {
          // the wet front: the ink fades out over the last part of the stroke it has reached
          const gr = z.axis === 'x' ? g.createLinearGradient(x0, 0, x1, 0) : g.createLinearGradient(0, y1, 0, y0);
          const stop = Math.min(1, e * (1 + feather));
          gr.addColorStop(0, css('ink', a));
          gr.addColorStop(Math.max(0, stop - feather), css('ink', a));
          gr.addColorStop(stop, css('ink', 0));
          if (stop < 1) gr.addColorStop(1, css('ink', 0));
          g.fillStyle = gr;
        }
        g.fillRect(x0 - 10, y0 - 10, x1 - x0 + 20, y1 - y0 + 20);
        g.restore();
      }
      // 双钩: the traced outline stays, hairline grey until inked, amber where a check did not pass
      g.lineJoin = 'round';
      g.lineWidth = ((this.failed === j ? 2 : this.stalled === j ? 1.6 : 1.15) * dpr) / s;
      g.strokeStyle = this.failed === j ? css('refuse') : this.stalled === j ? css('ink2') : f >= 1 ? css('ink') : css('trace');
      if (this.stalled === j) g.setLineDash([(7 * dpr) / s, (5 * dpr) / s]);
      g.stroke(p);
      g.setLineDash([]);
    });
    g.setTransform(1, 0, 0, 1, 0, 0);
  }
}
