// Build the release-page viewer into site/dist: index.html, app.js (one ES module bundle), app.css, icon.svg, the fonts,
// and the ink masks in dist/ink/ (greyscale JPEGs the page loads only when a stroke needs one). These are the bytes
// publish writes into each channel's DeWEB site on X Layer (src/cli/publish.mjs viewerFiles walks dist with its web
// types), so the build is deterministic and starts from an empty dist.
import { build } from 'esbuild';
import { mkdir, copyFile, writeFile, readFile, readdir, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
// The proof page and the landing's proof strip are baked from the raw proof logs at build time (proof/*.jsonl and the
// unedited tamper-demo run), so every figure on them is one a reader can trace to a line in the repo.
function proofData() {
  return {
    name: 'proof-data',
    setup(b) {
      b.onResolve({ filter: /^virtual:proof$/ }, () => ({ path: 'proof', namespace: 'proof' }));
      b.onLoad({ filter: /.*/, namespace: 'proof' }, async () => {
        const dir = join(root, '..', 'proof');
        const rows = async (f) => (await readFile(join(dir, f), 'utf8')).split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
        const cases = await rows('cases.jsonl'), downloads = await rows('downloads.jsonl');
        const tamper = await readFile(join(dir, 'tamper-demo.txt'), 'utf8');
        const m = /(\d+) altered object\(s\) sent by ([^:\s]+): every one refused/.exec(tamper);
        const t = /genuine file assembled from (\S+) \((\d+) blocks\)/.exec(tamper);
        const data = { cases, downloads, tamper: { altered: m ? Number(m[1]) : null, liar: m ? m[2] : null, from: t ? t[1] : null, blocks: t ? Number(t[2]) : null, text: tamper.trim() } };
        return { contents: `export default ${JSON.stringify(data)};`, loader: 'js', watchFiles: ['cases.jsonl', 'downloads.jsonl', 'tamper-demo.txt'].map((f) => join(dir, f)) };
      });
    },
  };
}
const dist = join(root, 'dist');
await rm(dist, { recursive: true, force: true });
await mkdir(dist, { recursive: true });
const r = await build({
  entryPoints: [join(root, 'src/main.mjs')], bundle: true, format: 'esm', platform: 'browser', target: 'es2022',
  minify: true, legalComments: 'none', outfile: join(dist, 'app.js'), metafile: true, logLevel: 'warning',
  // the kernel imports Node built-ins only inside Node-only branches (file cache, hashing fallback); browsers never reach them
  external: ['node:*'],
  plugins: [proofData()],
});
// the mark: 正 (Noto Serif SC Black's own five contours), four strokes inked and the last a traced outline
const { zhengMarkSvg } = await import(new URL('./src/zheng.mjs', import.meta.url));
// the announcement bar: Unswappable's own release, shipped through Unswappable, exactly as app.js draws it at runtime
const announce = '<div class="announce"><p><span class="ann-k">New</span> Unswappable now ships its own CLI through Unswappable · <a href="#/r/v0.1.0">install it in one command<span aria-hidden="true"> →</span></a></p></div>';
// the static header and hero icons are the same markup app.js draws (src/icons.mjs)
const { ICON } = await import(new URL('./src/icons.mjs', import.meta.url));
await writeFile(join(dist, 'index.html'), (await readFile(join(root, 'index.html'), 'utf8')).replace('<!--MARK-->', zhengMarkSvg({ cls: 'mark' })).replace('<!--ANNOUNCE-->', announce).replaceAll('<!--CHEV-->', ICON.chevron).replace('<!--EXT-->', '<svg class="ext" viewBox="0 0 12 12" aria-hidden="true"><path d="M4.5 2.5h5v5M9.2 2.8 2.8 9.2" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>'));
// break-1 #11: a channel's own site should not first paint the product's landing. index.channel.html holds the same
// frame with a neutral first screen; publishViewer and deploy-viewer write it as index.html on every channel but 1419.
{
  const land = await readFile(join(dist, 'index.html'), 'utf8');
  const m0 = land.indexOf('<main id="main" tabindex="-1">'), m1 = land.indexOf('</main>', m0);
  if (m0 < 0 || m1 < 0) throw new Error('index.html: no <main> to replace');
  const neutral = '<main id="main" tabindex="-1"><div class="view"><section class="first-wait"><p class="eyebrow">Release channel</p><h1 class="first-h">Checking this channel on X Layer…</h1><p class="lede">Every release here is checked in your browser, block by block, before anything is saved.</p><noscript><p class="lede">This page checks releases in your browser and needs JavaScript. Without it, nothing here is checked.</p></noscript></section></div>';
  await writeFile(join(dist, 'index.channel.html'), land.slice(0, m0) + neutral + land.slice(m1).replace('<title>Unswappable: releases nobody can swap</title>', '<title>Checking a channel on Unswappable</title>'));
}
await copyFile(join(root, 'src/app.css'), join(dist, 'app.css'));
// the link-preview card (index.html's og:image), rendered from scratch/og/og.html; crawlers read it from the gateway tier
await copyFile(join(root, 'og.jpg'), join(dist, 'og.jpg'));
// the landing hero's window: a real screenshot of a finished release page, at 1x and 2x (site/hero, see NOTES round 7)
for (const f of (await readdir(join(root, 'hero')).catch(() => [])).filter((x) => x.endsWith('.webp'))) await copyFile(join(root, 'hero', f), join(dist, f));

function oklchHex(L, C, hue) {
  const t = (hue * Math.PI) / 180, a = C * Math.cos(t), b = C * Math.sin(t);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const lin = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
  return '#' + lin.map((x) => { x = Math.min(1, Math.max(0, x)); return Math.round(255 * (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055)).toString(16).padStart(2, '0'); }).join('');
}
const PAPER = oklchHex(0.975, 0.004, 95), INK = oklchHex(0.17, 0.01, 60);
// the favicon: the same 正 on a paper tile, its hollow stroke drawn heavier so it survives 16 px
const fav = zhengMarkSvg({ cls: 'f', hollow: 64 }).replace('<svg class="f" viewBox="0 0 64 64" aria-hidden="true">', `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="12" fill="${PAPER}"/>`).replaceAll('currentColor', INK);
await writeFile(join(dist, 'icon.svg'), `${fav}\n`);

// fonts: Alegreya Sans 500 and 800 (latin) and Noto Serif SC 900 cut to the seven Han glyphs the pages use (OFL 1.1)
for (const f of await readdir(join(root, 'fonts'))) if (f.endsWith('.woff2')) await copyFile(join(root, 'fonts', f), join(dist, f));

// the ink: every horizontal mask at both sizes (any file's hash can land on any of them), and the vertical one the phone's
// hero hangs; site/ink holds the sources, written by scratch/ink-process.py
const inkDir = join(root, 'ink');
await mkdir(join(dist, 'ink'), { recursive: true });
const wanted = (await readdir(inkDir)).filter((f) => /^stroke-h-41(0\d|1[01])(-s)?\.jpg$/.test(f) || f === 'stroke-v-5103.jpg').sort();
for (const f of wanted) await copyFile(join(inkDir, f), join(dist, 'ink', f));

const rows = [];
for (const f of (await readdir(dist)).sort()) {
  if (f === 'ink') continue;
  const b = await readFile(join(dist, f));
  rows.push({ f, n: b.length, sha: createHash('sha256').update(b).digest('hex').slice(0, 16) });
}
for (const f of wanted) { const b = await readFile(join(dist, 'ink', f)); rows.push({ f: `ink/${f}`, n: b.length, ink: true }); }
for (const { f, n, sha } of rows.filter((x) => !x.ink)) console.log(`${f.padEnd(24)} ${String(n).padStart(8)} B  sha256 ${sha}…  ${Math.ceil(n / 24000)} chunk(s)`);
const inks = rows.filter((x) => x.ink);
const sum = (xs) => xs.reduce((a, x) => a + x.n, 0);
const page = sum(rows.filter((x) => !x.ink && x.f !== 'og.jpg'));   // og.jpg is for link previews; the page never loads it
console.log(`ink/*.jpg                ${String(sum(inks)).padStart(8)} B  in ${inks.length} files, loaded only when a stroke needs one`);
console.log(`page without masks ${(page / 1024).toFixed(1)} KB (budget ~300 KB); all files ${(sum(rows) / 1024).toFixed(1)} KB (budget ~1.2 MB); ${rows.reduce((a, x) => a + Math.ceil(x.n / 24000), 0)} chunks on X Layer`);
const inputs = Object.entries(r.metafile.inputs).sort((a, b) => b[1].bytes - a[1].bytes).slice(0, 6).map(([k, v]) => `${k.replace(/^.*node_modules\//, '')} ${(v.bytes / 1024).toFixed(0)}KB`);
console.log('largest inputs:', inputs.join(', '));
