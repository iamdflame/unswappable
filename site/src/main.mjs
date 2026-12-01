// The release-page viewer. It runs inside a channel's own DeWEB site (served from X Layer by TapeKit) and re-checks
// everything in the visitor's browser: the channel is resolved by TapeKit's kernel with two RPC operators agreeing, each
// release record is matched to the X Layer transaction that wrote it, and every downloaded block is re-hashed before the
// file is handed over. Nothing on screen says "verified" unless this code just checked it, and no stroke inks unless a
// check returned (site/src/ink.mjs draws them).
// Routes live in the hash (#/r/<version>, #/check, #/how): TapeKit serves only the site's root to a first visit, and a
// path such as /r/v4.6.13 reads as a file name there.
import { createClient, downloadBlob, parseManifest } from '@taperelay/client';
import { makeKernel, openChannel, readIndex, readRelease, checkRecord, checkChain, operatorsAgree } from '../../src/shared/channel.mjs';
import { downloadVerified, sha256HexOf } from '../../src/shared/download.mjs';
import { explorerTx, explorerBlock, explorerAddress, OPERATORS, INDEX_PATH } from '../../src/shared/config.mjs';
import { h, clear, fmtBytes, fmtDay, fmtWhen, fmtClock, fmtN, plural, hexGroups, shortHash, copyText, renderNotes, svg } from './dom.mjs';
import { detectDevice, suggest } from './platform.mjs';
import { Stroke, strokeOf, blocksOf, exactJoints, CHECKS_STROKE_H, CHECKS_STROKE_V } from './ink.mjs';

const REPO_URL = 'https://github.com/iamdflame/unswappable';
const app = document.getElementById('app');
const OPS = OPERATORS.map((o) => o.name).join(' and ');
const mq = (q) => { try { return matchMedia(q); } catch { return { matches: false, addEventListener() {} }; } };
const PHONE = mq('(max-width: 599px)');
const WIDE = mq('(min-width: 1024px)');

// ---------- where am I ----------
function where() {
  let qs;
  try { qs = new URLSearchParams(location.search); } catch { qs = new URLSearchParams(); }
  const q = qs.get('channel');
  const m = /^(\d+)-(\d+)-(\d+)(-open)?\.tapekit\.org$/i.exec(location.hostname);
  const channel = q || (m ? `${m[1]}.${m[2]}.${m[3]}` : globalThis.__UNSWAPPABLE_CHANNEL__ || null);
  let controlled = false;
  try { controlled = !!navigator.serviceWorker?.controller; } catch { controlled = false; }   // reading it throws in a sandboxed frame
  let tier = 'other';
  if (m && m[4]) tier = 'gateway';                                         // TapeKit's -open tier: the gateway verifies, not this browser
  else if (m && controlled) tier = 'browser';                              // TapeKit's worker verified this page's files in this browser
  else if (m) tier = 'loading';
  // the product channel's index lists the channels it features; on a local copy, ?feature= stands in until it does
  const local = /^(localhost|127\.0\.0\.1|\[::1\])$/i.test(location.hostname);
  const f = local ? qs.get('feature') : null;
  return { channel, tier, host: m, feature: f && /^\d+\.\d+\.\d+$/.test(f) ? f : null };
}

// ---------- state ----------
const chState = (channel) => ({ channel, kernel: null, ch: null, index: null, indexFile: null, releases: new Map(), records: new Map(), checks: [], error: null, agree: null, chain: null, finished: false, waiters: [] });
const S = { here: where(), device: undefined, own: null, feat: null, featName: null };
S.own = chState(S.here.channel);

let view = null, queued = false;
function changed() {
  if (queued) return;
  queued = true;
  queueMicrotask(() => {
    queued = false;
    for (const cs of [S.own, S.feat]) if (cs) cs.waiters = cs.waiters.filter((w) => !w());
    try { view?.update(); } catch (e) { console.error(e); }
  });
}
const when = (cs, test) => new Promise((resolve) => { if (test()) resolve(); else cs.waiters.push(() => { if (!test()) return false; resolve(); return true; }); });

// The checks, exactly as the CLI's verify runs them: resolve, index, every release file, the hash chain, two operators.
async function runChecks(cs) {
  const add = (id) => { const c = { id, state: 'run', detail: '', at: 0 }; cs.checks.push(c); changed(); return c; };
  const done = (c, ok, detail = '') => { c.state = ok ? 'ok' : 'bad'; c.detail = detail; c.at = Date.now(); changed(); };
  if (!cs.channel) { cs.error = 'This page does not know which channel to show. Open it at a channel address such as https://12-2-265.tapekit.org/.'; changed(); return; }
  cs.kernel = makeKernel();
  const c1 = add('resolve');
  try {
    cs.ch = await openChannel(cs.kernel, cs.channel);
    done(c1, true, `container ${cs.ch.container}, held by ${cs.ch.holder || 'unknown'}, block ${fmtN(cs.ch.block)}`);
  } catch (e) { done(c1, false, e.message); cs.error = e.message; changed(); return; }
  const c2 = add('index');
  try {
    const r = await readIndex(cs.kernel, cs.ch);
    cs.index = r.index; cs.indexFile = r.file;
    done(c2, r.problems.length === 0, r.problems.length ? r.problems.join('; ') : `${plural(cs.index.releases.length, 'release')} in ${INDEX_PATH}`);
  } catch (e) { done(c2, false, e.message); cs.error = e.message; changed(); return; }
  cs.onIndex?.();
  const c3 = add('releases');
  const bad = [];
  for (const entry of cs.index.releases) {
    try { const r = await readRelease(cs.kernel, cs.ch, entry); if (r.problems.length) bad.push(`${entry.version}: ${r.problems.join('; ')}`); else cs.releases.set(entry.version, { entry, release: r.release, file: r.file }); }
    catch (e) { bad.push(`${entry.version}: ${e.message}`); }
    changed();
  }
  done(c3, bad.length === 0, bad.length ? bad.join('; ') : `${cs.releases.size} checked`);
  const c4 = add('chain');
  cs.chain = checkChain(cs.index.releases, new Map([...cs.releases].map(([v, x]) => [v, x.release])));
  done(c4, cs.chain.length === 0, cs.chain.length ? cs.chain.join('; ') : 'each release names the one before it');
  const c5 = add('agree');
  try {
    const latest = latestEntry(cs);
    cs.agree = await operatorsAgree(cs.ch.container, [INDEX_PATH, ...(latest ? [latest.path] : [])]);
    done(c5, cs.agree.ok, cs.agree.ok ? `same SHA-256 from both at block ${fmtN(cs.agree.block)}` : cs.agree.rows.filter((r) => !r.ok).map((r) => r.path).join(', '));
  } catch (e) { done(c5, false, e.message); }
  cs.finished = true;
  changed();
}

const latestEntry = (cs) => (cs?.index?.releases?.length ? [...cs.index.releases].sort((a, b) => b.block - a.block)[0] : null);
const checkOf = (cs, id) => cs?.checks.find((c) => c.id === id) || null;

/** The X Layer transaction a release names: receipt, block, FileSet log and "never rewritten since" (checkRecord) */
function recordOf(cs, version) {
  if (cs.records.has(version)) return cs.records.get(version);
  const x = cs.releases.get(version);
  if (!x) return null;
  const p = checkRecord({ container: cs.ch.container, entry: x.entry, file: x.file }).catch((e) => ({ ok: false, problems: [e.message] }));
  p.then((r) => { p.result = r; changed(); });
  cs.records.set(version, p);
  return p;
}

function startFeatured(channel, name) {
  if (!channel || S.feat || channel === S.own.channel) return;
  S.feat = chState(channel);
  S.featName = name || null;
  runChecks(S.feat).catch((e) => { S.feat.error = e?.message || String(e); changed(); });
  changed();
}
S.own.onIndex = () => { const f = S.own.index?.featured?.[0]; if (f) startFeatured(f.channel, f.name); };

// ---------- routing ----------
function currentPath() {
  const hs = location.hash.replace(/^#/, '');
  let p = hs.startsWith('/') ? hs : location.pathname;
  try { p = decodeURIComponent(p); } catch { /* keep it as it is */ }
  return p.replace(/\/+$/, '') || '/';
}
function route() {
  const p = currentPath();
  const m = /^\/r\/(.+)$/.exec(p);
  if (m) return { view: 'release', version: m[1], key: p };
  if (p === '/check') return { view: 'check', key: p };
  if (p === '/how') return { view: 'how', key: p };
  return { view: 'home', key: '/' };
}
const href = (path) => `#${path.split('/').map((s) => encodeURIComponent(s)).join('/')}`;
const link = (path, attrs, ...kids) => h('a', { href: href(path), ...attrs }, ...kids);
/** another channel's page: its own TapeKit address, or this local copy with ?channel= */
function channelHref(channel, hashPath = '/') {
  const m = S.here.host;
  if (m) return `https://${channel.split('.').join('-')}${m[4] || ''}.tapekit.org/#${hashPath}`;
  let qs;
  try { qs = new URLSearchParams(location.search); } catch { qs = new URLSearchParams(); }
  qs.set('channel', channel); qs.delete('feature');
  return `/?${qs}#${hashPath}`;
}

// ---------- small pieces ----------
const ONE = 'M816 550Q816 550 833 535Q850 520 875.5 497Q901 474 929.5 448.5Q958 423 980 402Q978 394 969.5 390Q961 386 948 386H38L29 418H723Z';
const markSvg = () => svg(`<svg class="mark" viewBox="0 0 40 40" aria-hidden="true"><rect x=".8" y=".8" width="38.4" height="38.4" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M20 1.6v36.8M1.6 20h36.8M1.6 1.6l36.8 36.8M38.4 1.6 1.6 38.4" fill="none" stroke="currentColor" stroke-opacity=".12" stroke-width="1"/><path transform="translate(4.085 34.764) scale(.031546 -.031546)" d="${ONE}" fill="currentColor"/></svg>`);
// the stroke-tip: a loaded brush's point, the moment before it touches the paper
const tipSvg = () => svg('<svg class="tip" viewBox="0 0 14 22" aria-hidden="true"><path d="M7.4.9c2.9.2 4.6 2.8 4.4 6.1-.3 4-2.7 8.4-5.3 14C4.6 15.6 2.3 11.1 2.4 7c.1-3.5 2-6.3 5-6.1z" fill="currentColor"/></svg>');
const extSvg = () => svg('<svg class="ext" viewBox="0 0 12 12" aria-hidden="true"><path d="M4.5 2.5h5v5M9.2 2.8 2.8 9.2" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>');
const ext = (url, ...kids) => h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, ...kids);
const copyBtn = (text, label = 'Copy') => h('button', { type: 'button', class: 'copy', onclick: (e) => copyText(text, e.currentTarget), 'aria-label': `${label}: ${text.length > 40 ? 'the full value' : text}` }, 'Copy');
const shaLine = (sha, cls = '') => h('p', { class: `sha ${cls}`.trim() }, h('span', { class: 'k' }, 'SHA-256'), h('code', { class: 'hex', title: sha }, hexGroups(sha)), copyBtn(sha, 'Copy SHA-256'));
const nodeName = (server) => String(server).split('.')[0];
const servedText = (m) => [...m].map(([s, n]) => `${nodeName(s)} (${plural(n, 'block')})`).join(' and ');

function setTitle(t) { if (document.title !== t) document.title = t; }

// ---------- the five checks: names and proof lines ----------
const CHECK_IDS = ['resolve', 'index', 'releases', 'chain', 'agree'];
const CHECK_NAMES = { resolve: 'Channel resolved on X Layer', index: 'Index matches its hash', releases: 'Release files match', chain: 'History is one chain', agree: `${OPS} agree` };
function proofOf(cs, id) {
  const n = cs.index?.releases?.length ?? 0;
  if (id === 'resolve') return [`block ${fmtN(cs.ch.block)}`, `container ${shortHash(cs.ch.container, 4)}`];
  if (id === 'index') return [`SHA-256 ${shortHash(cs.indexFile.sha256, 4)}`, plural(n, 'release')];
  if (id === 'releases') {
    const l = latestEntry(cs);
    if (!l) return ['nothing recorded yet', ''];
    const rec = cs.records.get(l.version)?.result;
    return [`${cs.releases.size} of ${n} checked`, rec?.ok ? `${l.version}, tx ${shortHash(rec.tx, 4)}` : `latest ${l.version}`];
  }
  if (id === 'chain') {
    const sorted = [...(cs.index?.releases || [])].sort((a, b) => b.block - a.block);
    if (!sorted.length) return ['nothing to link yet', ''];
    if (sorted.length === 1) return [`${sorted[0].version} is the first`, 'nothing before it'];
    return [`${sorted[0].version} names ${cs.releases.get(sorted[0].version)?.release?.prev?.version || sorted[1].version}`, `${plural(sorted.length, 'link')}`];
  }
  if (id === 'agree') return [`identical at block ${fmtN(cs.agree.block)}`, `${plural(cs.agree.rows.length, 'file')} compared`];
  return ['', ''];
}
function progressOf(cs) {
  const rows = CHECK_IDS.map((id) => { const c = checkOf(cs, id); return { id, name: CHECK_NAMES[id], state: c ? c.state : 'wait', detail: c?.detail || '', at: c?.at || 0 }; });
  let passed = 0;
  while (passed < 5 && rows[passed].state === 'ok') passed++;
  const failed = rows.findIndex((r) => r.state === 'bad');
  return { rows, passed, failed: failed >= 0 ? failed : null };
}

/** The check list: five rows with a joint marker, the check's name, and its proof once it passed */
function checkList(getCs, { title = 'Checked in this browser, just now' } = {}) {
  const items = CHECK_IDS.map((id) => {
    const li = h('li', { class: 'ck wait' }, h('span', { class: 'ck-mark', 'aria-hidden': 'true' }), h('span', { class: 'ck-name' }, CHECK_NAMES[id]), h('span', { class: 'ck-state sr' }, ' (waiting)'), h('span', { class: 'ck-proof' }));
    return { id, li };
  });
  const el = h('section', { class: 'cklist', 'aria-live': 'polite' }, h('h2', { class: 'cklist-title' }, title), h('ol', {}, items.map((x) => x.li)));
  const update = () => {
    const cs = getCs();
    const { rows } = progressOf(cs);
    rows.forEach((r, i) => {
      const { li } = items[i];
      li.className = `ck ${r.state}`;
      li.querySelector('.ck-state').textContent = r.state === 'ok' ? ' (passed)' : r.state === 'bad' ? ' (did not pass)' : r.state === 'run' ? ' (checking)' : ' (waiting)';
      const proof = li.querySelector('.ck-proof');
      const want = r.state === 'ok' ? proofOf(cs, r.id).filter(Boolean).join(', ') : r.state === 'bad' ? r.detail : '';
      if (proof.textContent !== want) proof.textContent = want;
    });
  };
  return { el, update };
}

// ---------- the hero: one stroke, five joints, inked as the five checks return ----------
const JH = [0, 0.2, 0.4, 0.6, 0.8, 1];
const JV = [0, 0.4, 0.55, 0.7, 0.85, 1];
function checksHero(getCs, { copy, motto = true, proof = true, label }) {
  const cv = h('canvas', { class: 'hero-cv' });
  const joints = CHECK_IDS.map((id, i) => h('li', { class: 'joint wait', style: `--kh:${JH[i + 1]};--kv:${JV[i + 1]}` },
    h('span', { class: 'jn' }, CHECK_NAMES[id]), h('span', { class: 'jstate sr' }, ' (waiting)'), h('span', { class: 'jp' }, h('span', { class: 'jp1' }), h('span', { class: 'jp2' }))));
  const ink = h('div', { class: 'hero-ink' }, cv, h('ol', { class: 'joints', 'aria-label': label || 'Five checks run in this browser' }, joints));
  const live = proof ? h('p', { class: 'live', 'aria-live': 'polite' }) : null;
  const el = h('section', { class: `hero${motto ? ' has-motto' : ''}` }, ink,
    motto ? h('p', { class: 'motto' }, h('span', { class: 'han', lang: 'zh-Hans' }, '白纸黑字'), h('span', { class: 'gloss' }, 'in black and white')) : null,
    h('div', { class: 'hero-copy' }, copy), live);
  let stroke = null, shown = -1, cut = null, built = '';
  const make = () => {
    const v = PHONE.matches, key = v ? 'v' : WIDE.matches ? 'w' : 't';
    if (key === built && stroke) return;
    built = key;
    stroke?.destroy();
    const cs = getComputedStyle(ink);
    const pad = v ? [0, 0] : [parseFloat(cs.getPropertyValue('--ps')) || 0, parseFloat(cs.getPropertyValue('--pe')) || 0];
    stroke = new Stroke(cv, v ? CHECKS_STROKE_V : CHECKS_STROKE_H, { blocks: 5, joints: v ? JV : JH, seams: true, fill: v ? 0.92 : 0.86, pad, wet: v ? 26 : 46 });
    shown = -1; cut = null;
    apply(false);
  };
  const apply = (animate = true) => {
    if (!stroke) return;
    const cs = getCs();
    const p = progressOf(cs);
    if (p.passed !== shown) { stroke.setChecked(p.passed, { animate: animate && shown >= 0 }); shown = p.passed; }
    // a check's label sits at the end of its segment, so a check that did not pass cuts the stroke there, under its label
    const c = p.failed != null ? Math.min(5, p.failed + 1) : null;
    if (c !== cut) { stroke.setCut(c); cut = c; }
    p.rows.forEach((r, i) => {
      const li = joints[i];
      const cls = `joint ${r.state}${i === p.passed && r.state !== 'bad' ? ' next' : ''}`;
      if (li.className !== cls) li.className = cls;
      li.querySelector('.jstate').textContent = r.state === 'ok' ? ' (passed)' : r.state === 'bad' ? ' (did not pass)' : ' (checking)';
      const [a, b] = r.state === 'ok' ? proofOf(cs, r.id) : r.state === 'bad' ? ['did not pass', ''] : ['', ''];
      const p1 = li.querySelector('.jp1'), p2 = li.querySelector('.jp2');
      if (p1.textContent !== a) p1.textContent = a;
      if (p2.textContent !== b) p2.textContent = b;
    });
    if (live) {
      const want = liveLine(cs, p);
      if (live.textContent !== want.text) { clear(live).append(h('span', { class: 'live-mark', 'aria-hidden': 'true' }), want.text); live.className = `live ${want.kind}`; }
    }
  };
  const onMedia = () => make();
  PHONE.addEventListener?.('change', onMedia); WIDE.addEventListener?.('change', onMedia);
  requestAnimationFrame(make);
  return { el, update: () => { if (!stroke) make(); apply(true); }, destroy: () => { stroke?.destroy(); PHONE.removeEventListener?.('change', onMedia); WIDE.removeEventListener?.('change', onMedia); } };
}
function liveLine(cs, p) {
  if (!cs) return { kind: 'run', text: `Reading X Layer through ${OPS}…` };
  if (p.failed != null) return { kind: 'bad', text: `${p.rows[p.failed].name} did not pass, so nothing here is shown as checked.` };
  if (p.passed === 5 && cs.agree) return { kind: 'ok', text: `Checked in this browser at ${fmtClock(p.rows[4].at)}, against X Layer block ${fmtN(cs.agree.block)}. ${OPS} returned the same bytes.` };
  return { kind: 'run', text: `Checking channel ${cs.channel} on X Layer through ${OPS}…` };
}

// ---------- layout ----------
function header(r) {
  const landing = r.view === 'home' && !!S.feat;
  const items = [...(landing ? [] : [['/', 'Releases']]), ['/check', 'Check a file'], ['/how', 'How it works']];
  const nav = (cls) => h('nav', { class: cls, 'aria-label': 'Main' }, items.map(([p, t]) => link(p, { 'aria-current': r.key === p ? 'page' : null }, t)), h('a', { href: REPO_URL, target: '_blank', rel: 'noopener', class: 'nav-src' }, 'Source', extSvg()));
  return h('header', { class: 'top' },
    h('a', { class: 'skip', href: '#main', onclick: (e) => { e.preventDefault(); document.getElementById('main')?.focus(); } }, 'Skip to content'),
    h('div', { class: 'top-in' },
      link('/', { class: 'brand', 'aria-label': 'Unswappable, home' }, markSvg(), h('span', { class: 'word' }, 'Unswappable')),
      nav('nav'),
      h('details', { class: 'menu' }, h('summary', { 'aria-label': 'Menu' }, svg('<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8.5h16M4 15.5h11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>')), nav('menu-nav'))));
}

function tierNote() {
  const t = S.here.tier;
  if (t === 'browser') return h('p', { class: 'tier ok' }, 'This page’s own files were also checked against X Layer by TapeKit in your browser before it ran.');
  if (t === 'gateway') return h('p', { class: 'tier warn' }, 'You opened TapeKit’s gateway tier (used by in-app and some private browsers): the page’s own files were checked by the gateway, not by your browser. The checks on this page still ran here, but to rule out the gateway, open this address in a normal browser window, or run the command above.');
  return h('p', { class: 'tier warn' }, 'This copy of the page is not served by TapeKit, so its own code was not checked against X Layer. The checks on this page ran in your browser; to rule out the page itself, run the command above.');
}

function footer() {
  const cmd = `git clone ${REPO_URL} && cd unswappable && npm install && node bin/unswappable.mjs verify ${S.here.channel || '<channel>'}`;
  return h('footer', { class: 'foot' }, h('div', { class: 'foot-in' },
    h('div', { class: 'foot-cli' },
      h('h2', {}, 'Check it without this page'),
      h('p', {}, 'From your own terminal, with no key and no wallet:'),
      h('div', { class: 'cmd' }, h('code', {}, cmd), copyBtn(cmd, 'Copy the command')),
      tierNote()),
    h('div', { class: 'foot-meta' },
      h('p', { class: 'foot-mark' }, markSvg(), h('span', {}, 'Unswappable')),
      h('p', {}, 'Pages live on TapeOut’s DeWEB, as bytes on X Layer served by TapeKit. Files live on TapeRelay, checked block by block. Records live on X Layer.'),
      h('p', {}, ext(REPO_URL, 'Source on GitHub', extSvg()), ' MIT licence.'))));
}

function render() {
  view?.destroy?.();
  const r = route();
  clear(app);
  app.append(header(r));
  const main = h('main', { id: 'main', tabindex: '-1' });
  app.append(main);
  view = makeView(r);
  main.append(view.el);
  app.append(footer());
  view.update();
}
function makeView(r) {
  const make = () => (fatal() ? errorView() : r.view === 'release' ? releaseView(r.version) : r.view === 'check' ? checkView() : r.view === 'how' ? howView() : homeView());
  let inner = make(), wasFatal = fatal();
  const el = h('div', { class: 'view' }, inner.el);
  return {
    el,
    update() { if (fatal() !== wasFatal) { inner.destroy?.(); inner = make(); wasFatal = fatal(); clear(el).append(inner.el); } inner.update(); },
    destroy() { inner.destroy?.(); },
  };
}
const fatal = () => !!(S.own.error && !S.own.index);

// ---------- views ----------
function errorView() {
  const hero = checksHero(() => S.own, {
    motto: false, proof: false, label: 'The checks that ran',
    copy: [h('div', { class: 'hero-text' }, h('h1', {}, 'This channel could not be checked'), h('p', { class: 'lede err-why' })), h('p', { class: 'lede about' }, 'Nothing on this page has been shown as checked. Try again in a minute. If it keeps failing, the channel may not exist, or X Layer’s RPC operators may be unreachable from here.'),
      h('div', { class: 'cta' }, h('button', { type: 'button', class: 'btn primary', onclick: () => location.reload() }, tipSvg(), h('span', {}, 'Check again')), link('/how', { class: 'btn ghost' }, 'How the checks work'))],
  });
  return { el: h('div', { class: 'error-view' }, hero.el), update() { hero.update(); const why = hero.el.querySelector('.err-why'); const e = String(S.own.error || ''); const t = `${e.charAt(0).toUpperCase()}${e.slice(1)}${/[.!?]$/.test(e) ? '' : '.'}`; if (why.textContent !== t) why.textContent = t; setTitle('This channel could not be checked'); }, destroy: hero.destroy };
}

function homeView() {
  let kind = null, inner = null;
  const el = h('div', { class: 'home' });
  const pick = () => (S.feat ? 'landing' : S.own.index ? 'channel' : 'pending');
  return {
    el,
    update() {
      const k = pick();
      if (k !== kind) {
        inner?.destroy?.(); kind = k; inner = k === 'landing' ? landingView() : channelHome(); clear(el).append(inner.el);
        // the index just said whether this channel features others: the header's links follow it
        document.querySelector('.top')?.replaceWith(header(route()));
      }
      inner.update();
    },
    destroy() { inner?.destroy?.(); },
  };
}

// ---------- the product landing ----------
const INCIDENTS = [
  { when: 'May 2026', who: 'JDownloader', what: 'For two days, the download links on its official site pointed to Windows and Linux installers carrying a remote-access trojan.', quote: 'Our genuine installer packages were not modified — only the targets of the download links published here pointed to the wrong files.', by: 'JDownloader’s developers', src: [['Security Affairs', 'https://securityaffairs.com/191920/malware/official-jdownloader-site-served-malware-to-windows-and-linux-users.html']] },
  { when: 'December 2025', who: 'EmEditor', what: 'From 19 to 22 December, someone altered the redirect behind the site’s Download Now button. Visitors were sorted:', quote: 'Authenticated administrators were served the legitimate EmEditor MSI. Unauthenticated public visitors were redirected to a trojanized MSI hosted under /wp-content/uploads/.', by: 'Microsoft, which calls it split-view evasion', src: [['Emurasoft', 'https://www.emeditor.com/general/important-security-incident-notice-regarding-the-emeditor-installer-download-link/'], ['Microsoft', 'https://techcommunity.microsoft.com/t5/microsoft-security-experts-blog/when-trust-becomes-the-attack-vector-analysis-of-the-emeditor/ba-p/4499552']] },
  { when: 'October 2025', who: 'Xubuntu', what: 'For about 48 hours, the torrent on its download page was replaced by xubuntu-safe-download.zip: a Windows program built to steal cryptocurrency.', src: [['Bitdefender', 'https://www.bitdefender.com/en-us/blog/hotforsecurity/xubuntu-hacked-malware-download-iso']] },
  { when: 'May 2025', who: 'RVTools', what: 'A researcher got an installer carrying the Bumblebee loader from the official site, while the page still listed the genuine file’s hash. Dell says it found no sign that its sites were compromised.', src: [['Help Net Security', 'https://www.helpnetsecurity.com/2025/05/19/rvtools-installer-malware/']] },
];

function landingView() {
  const feat = () => S.feat;
  const cta = h('a', { class: 'btn primary', href: channelHref(S.feat.channel) }, tipSvg(), h('span', {}, 'See it on OKX’s onchainos'));
  const sub = h('p', { class: 'cta-note' });
  const hero = checksHero(feat, {
    label: 'Five checks on the onchainos mirror, run in this browser',
    copy: [
      h('div', { class: 'hero-text' },
        h('h1', {}, 'Releases nobody can swap.'),
        h('p', { class: 'lede' }, 'Each release is recorded on X Layer, with the SHA-256 of every file. Your browser checks the record, then every 1 MiB block of the download, before it saves anything. No wallet needed.')),
      h('div', { class: 'cta' }, cta, link('/check', { class: 'btn ghost' }, 'Check a file')),
      sub,
    ],
  });
  const sheet = practiceSheet();
  const el = h('div', { class: 'landing' }, hero.el, problemSection(), sheet.el, publishersSection(), limitsSection(), builtSection());
  return {
    el,
    update() {
      hero.update();
      const cs = S.feat, l = latestEntry(cs);
      const target = channelHref(cs.channel, l ? `/r/${encodeURIComponent(l.version)}` : '/');
      if (cta.getAttribute('href') !== target) cta.setAttribute('href', target);
      const name = S.featName || cs.index?.name || `channel ${cs.channel}`;
      const t = l ? `Opens release ${l.version} on ${name}, the channel the five checks above run on.` : `Opens ${name}, the channel the five checks above run on.`;
      if (sub.textContent !== t) sub.textContent = t;
      if (l && checkOf(cs, 'releases')?.state === 'ok') recordOf(cs, l.version);
      sheet.update();
      setTitle('Unswappable: releases nobody can swap');
    },
    destroy() { hero.destroy(); sheet.destroy(); },
  };
}

function section(cls, kicker, title, ...kids) {
  return h('section', { class: `band ${cls}` }, h('div', { class: 'band-head' }, kicker ? h('p', { class: 'kicker' }, kicker) : null, h('h2', {}, title)), ...kids);
}

function problemSection() {
  const em = INCIDENTS[1];
  const srcs = (x) => h('p', { class: 'src' }, 'Source: ', x.src.map(([t, u], i) => [i ? ', ' : '', ext(u, t)]));
  return h('section', { class: 'problem' },
    h('div', { class: 'problem-head' }, h('p', { class: 'kicker' }, 'The problem'), h('h2', {}, 'Download pages get swapped.'),
      h('p', { class: 'band-lede' }, 'Signing and audits protect the code. The page that hands it out is a website, and a website can be changed by anyone holding one password, and changed for some visitors and not others.')),
    // EmEditor, December 2025: one address, two files, sorted by who was asking (Microsoft's own sentences, split in two)
    h('figure', { class: 'split' },
      h('div', { class: 'split-half' }, h('p', { class: 'who' }, 'Signed-in administrators were served'), h('p', { class: 'what-big' }, 'the legitimate EmEditor MSI.')),
      h('div', { class: 'split-half other' }, h('p', { class: 'who' }, 'Every other visitor was redirected to'), h('p', { class: 'what-big' }, 'a trojanized MSI.')),
      h('figcaption', {}, h('strong', {}, 'EmEditor, ', em.when, '. '), em.what.replace(/ Visitors were sorted:$/, ''), ' Microsoft: “', em.quote, '” It calls this split-view evasion. ', srcs(em))),
    h('ol', { class: 'incidents' }, INCIDENTS.filter((x) => x !== em).map((x) => h('li', { class: 'incident' },
      h('p', { class: 'when' }, x.when), h('h3', {}, x.who), h('p', { class: 'what' }, x.what),
      x.quote ? h('blockquote', {}, h('p', {}, `“${x.quote}”`), h('footer', {}, x.by)) : null,
      srcs(x)))),
    h('p', { class: 'band-close' }, 'None of these attacks touched the publisher’s own build. They changed what a visitor was handed, at the one moment nothing checked it. Here the page and the record are the same bytes for everyone, read from X Layer through two operators, and every block is checked before it is saved.'));
}

/** How it works, as a practice sheet: the record is the grey model, the browser inks over it */
function practiceSheet() {
  const model = h('div', { class: 'sheet-model' });
  let stroke = null, shownFor = null;
  const el = section('practice', null, 'The record is the model. Your browser inks over it.',
    h('div', { class: 'miaohong' },
      h('p', { class: 'mh-han', lang: 'zh-Hans' }, '描红'),
      h('p', { class: 'mh-gloss' }, h('em', {}, 'miáohóng'), ', tracing over a printed model: how calligraphy is learned. The teacher prints the character in grey, and the student inks over it, stroke by stroke, until no grey is left.')),
    h('ol', { class: 'steps' },
      h('li', {}, h('h3', {}, 'Recorded once'), h('p', {}, 'The publisher’s circuit writes each release to X Layer: every file’s name, size and SHA-256, and the hash of the release before it. That record is the grey model, and it is never rewritten.')),
      h('li', {}, h('h3', {}, 'Checked here'), h('p', {}, `Your browser reads the record through ${OPS} at one block and compares the two. Then it fetches the file from TapeRelay in 1 MiB blocks and re-hashes each one as it arrives. Each check inks one joint.`)),
      h('li', {}, h('h3', {}, 'No grey left'), h('p', {}, h('span', {}, 'When the last block matches and the whole file equals the record, no grey is left: '), h('span', { lang: 'zh-Hans', class: 'han-inline' }, '白纸黑字'), ', in black and white. Only then is the file saved. A block that doesn’t match is refused, the stroke is cut there, and nothing is saved.'))),
    model);
  const update = () => {
    const cs = S.feat, l = latestEntry(cs), x = l && cs.releases.get(l.version);
    if (!x || shownFor === l.version) return;
    shownFor = l.version;
    const f = [...x.release.files].sort((a, b) => b.size - a.size)[0];
    const n = blocksOf(f.size), J = exactJoints(f.size);
    const cv = h('canvas', { class: 'model-cv' });
    // one practice cell per 1 MiB block, the last as narrow as the file's tail: the grey model is written across them
    const cells = h('div', { class: 'cells', style: `grid-template-columns:${J.slice(1).map((j, k) => `${((j - J[k]) * 100).toFixed(3)}fr`).join(' ')}` },
      Array.from({ length: n }, (_, k) => h('span', { class: 'cell' }, h('span', { class: 'cell-n' }, String(k + 1)))));
    clear(model).append(h('div', { class: 'cells-wrap' }, cells, cv), h('p', { class: 'model-cap' },
      h('strong', {}, f.name), ` in ${x.release.title}: ${fmtBytes(f.size)}, ${plural(n, 'block')}, each named by its SHA-256 in the TapeRelay manifest the record points to. Grey, because this page has not downloaded it. `,
      h('a', { href: channelHref(cs.channel, `/r/${encodeURIComponent(l.version)}`) }, 'Download it and watch it ink'), '.'));
    stroke?.destroy();
    stroke = new Stroke(cv, { ...strokeOf(f.sha256), span: 1 }, { blocks: n, joints: J, ticks: 'none', seams: true, fill: 0.74, lazy: true });
  };
  return { el, update, destroy: () => stroke?.destroy() };
}

function publishersSection() {
  const block = (cmd) => h('div', { class: 'cmd' }, h('code', {}, cmd), copyBtn(cmd, 'Copy the command'));
  const yaml = `- uses: iamdflame/unswappable@v1
  with:
    dir: dist
    channel: \${{ vars.UNSWAPPABLE_CHANNEL }}
    checksums: github:\${{ github.repository }}@\${{ github.ref_name }}
  env:
    DEPLOYER_PRIVATE_KEY: \${{ secrets.UNSWAPPABLE_HOLDER_KEY }}
    TAPERELAY_KEY: \${{ secrets.UNSWAPPABLE_TAPERELAY_KEY }}`;
  return h('section', { class: 'publishers' },
    h('div', { class: 'pub-head' }, h('p', { class: 'kicker' }, 'For publishers'), h('h2', {}, 'Keep your build. Add a record nobody can quietly change.')),
    h('ol', { class: 'pub-steps' },
      h('li', {}, h('h3', {}, 'Open a channel, once'), h('p', {}, 'A TapeOut circuit with its own container and DeWEB site on X Layer. The site gets this page, and your releases get a fixed address.'), block('node bin/unswappable.mjs create-channel --name "My Tool"')),
      h('li', {}, h('h3', {}, 'Publish each release'), h('p', {}, 'Nothing is published unless every file equals the SHA-256 you already publish. Add ', h('code', {}, '--dry-run'), ' to print the transactions and the cost first.'), block('node bin/unswappable.mjs publish ./dist --version v1.2.3 --checksums ./dist/SHA256SUMS')),
      h('li', {}, h('h3', {}, 'Or let your release workflow do it'), h('p', {}, 'The GitHub Action runs the same command, with your release’s own digests as the checksums.'), h('pre', { class: 'yaml' }, h('code', {}, yaml)))),
    h('p', { class: 'band-close' }, 'Use a wallet that holds only the channel’s circuit and a little OKB. Every publish is a public, dated record, so a misuse would be visible. ', ext(`${REPO_URL}#publish-your-own-releases`, 'The guide', extSvg())));
}

function limitsSection() {
  return section('limits', 'What it does not promise', 'Exactly what is checked, and no more.',
    h('ul', { class: 'limits-list' },
      h('li', {}, h('strong', {}, 'The publisher’s file, not a safe one. '), 'It proves the file is the one this channel published. If the publisher ships something bad, it is recorded faithfully.'),
      h('li', {}, h('strong', {}, 'A hijacked site can still link elsewhere. '), 'A visitor who follows a swapped link never reaches this page. Bookmark the channel, or use Check a file on whatever you downloaded.'),
      h('li', {}, h('strong', {}, 'The first load trusts TapeKit’s loader. '), 'It comes from tapekit.org. In-app browsers and some private windows get TapeKit’s gateway tier, where the gateway, not your browser, checks the page. The page says which tier you are in; the command-line check needs neither.'),
      h('li', {}, h('strong', {}, 'TapeRelay is in its test period. '), 'Five nodes, all run by the TapeOut team. Each record lists the nodes that hold each file.')));
}

function builtSection() {
  return section('built', 'Built on TapeOut', 'Every piece is already on X Layer.',
    h('dl', { class: 'built-list' },
      h('div', {}, h('dt', {}, 'Circuits and containers'), h('dd', {}, 'The channel is a TapeOut circuit. Its ERC-6551 container holds the site, the records and the history.')),
      h('div', {}, h('dt', {}, 'DeWEB and TapeKit'), h('dd', {}, 'This page and every record are files on X Layer. TapeKit serves them, and its kernel does every chain read on this page.')),
      h('div', {}, h('dt', {}, 'TapeRelay'), h('dd', {}, 'Files are stored as 1 MiB objects named by their SHA-256, so any node can serve them and none can change them unseen.'))),
    h('p', { class: 'band-close' }, 'Prior work this builds on: TapeTape already ships its own app through TapeRelay share links, and signet seals dApp website releases on X Layer. Unswappable is for software publishers’ installers and binaries, checked in an ordinary browser with no extension.'));
}

// ---------- a channel's own home: the mirror ----------
function channelHome() {
  const title = h('h1', {}, 'Reading this channel on X Layer');
  const about = h('p', { class: 'lede' }, 'Each release is recorded on X Layer by this channel’s own circuit, and every download is checked block by block in your browser before it is saved. No wallet needed.');
  const mirror = h('div', { class: 'mirror-slot' });
  const latestSlot = h('div', { class: 'cta latest-cta' });
  about.classList.add('about');
  const hero = checksHero(() => S.own, { motto: true, copy: [h('div', { class: 'hero-text' }, title, mirror), about, latestSlot] });
  const hist = h('ol', { class: 'history' });
  const histBand = h('section', { class: 'band history-band', hidden: true }, h('div', { class: 'band-head' }, h('p', { class: 'kicker' }, 'Every release'), h('h2', {}, 'The history, as a practice sheet')), h('p', { class: 'band-lede' }, 'Each stroke is drawn from its release record’s SHA-256. It inks once this browser has checked that record against the hash X Layer declares for it, and each release names the one before it.'), hist);
  const rows = new Map();
  let shape = '';
  return {
    el: h('div', { class: 'channel-home' }, hero.el, histBand),
    update() {
      hero.update();
      const cs = S.own, ix = cs.index;
      setTitle(ix ? `${ix.name} on Unswappable` : 'Checking a channel on Unswappable');
      if (!ix) return;
      if (title.textContent !== ix.name) title.textContent = ix.name;
      if (ix.about && about.textContent !== ix.about) about.textContent = ix.about;
      const m = mirrorNote(ix);
      if (m && !mirror.firstChild) mirror.append(m);
      const sorted = [...ix.releases].sort((a, b) => b.block - a.block);
      const l = sorted[0];
      const sig = `${l?.version}|${!!(l && cs.releases.get(l.version))}`;
      if (sig !== shape) {
        shape = sig;
        clear(latestSlot);
        if (!l) latestSlot.append(h('p', { class: 'cta-note' }, 'No releases recorded yet. Publish one with ', h('code', {}, 'unswappable publish'), '.'));
        else {
          const x = cs.releases.get(l.version);
          latestSlot.append(link(`/r/${l.version}`, { class: 'btn primary' }, tipSvg(), h('span', {}, `Open ${l.version}`)),
            h('p', { class: 'cta-note' }, x ? `Latest release: ${x.release.title}, ${plural(x.release.files.length, 'file')}, recorded in block ${fmtN(l.block)}.` : `Latest release: ${l.version}, recorded in block ${fmtN(l.block)}. Checking its record…`));
        }
      }
      histBand.hidden = sorted.length === 0;
      for (const e of sorted) {
        let r = rows.get(e.version);
        if (!r) {
          const cv = h('canvas', { class: 'hist-cv' });
          const state = h('span', { class: 'hstate' }, 'checking');
          const li = h('li', { class: 'hist' }, cv, h('div', { class: 'hist-meta' }, h('h3', {}, link(`/r/${e.version}`, {}, e.version)), h('p', {}, `Recorded ${fmtDay(e.publishedAt)}, in block ${fmtN(e.block)}.`, ' ', state), h('p', { class: 'sha mini' }, h('span', { class: 'k' }, 'record'), h('code', { title: e.sha256 }, shortHash(e.sha256, 8)))));
          const stroke = new Stroke(cv, strokeOf(e.sha256), { blocks: 1, ticks: 'none', fill: 0.82, lazy: true });
          r = { li, stroke, state, inked: false };
          rows.set(e.version, r);
          hist.append(li);
        }
        const ok = cs.releases.has(e.version);
        const c3 = checkOf(cs, 'releases');
        if (ok && !r.inked) { r.inked = true; r.stroke.setChecked(1); r.state.textContent = 'Record checked in this browser.'; r.li.classList.add('ok'); }
        if (!ok && c3?.state === 'bad' && !r.bad) { r.bad = true; r.state.textContent = 'This record did not check out.'; r.li.classList.add('bad'); r.stroke.setCut(0); }
      }
    },
    destroy() { hero.destroy(); for (const r of rows.values()) r.stroke.destroy(); },
  };
}

function mirrorNote(ix) {
  if (!ix?.mirror) return null;
  const note = String(ix.mirror.note || '');
  const m = /^independent mirror\b[,.]?\s*/i.exec(note);
  return h('p', { class: 'mirror' }, h('span', { class: 'mirror-k' }, 'Independent mirror'), h('span', { class: 'mirror-v' }, m ? note.slice(m[0].length).replace(/^./, (c) => c.toUpperCase()) : note));
}

// ---------- the release page ----------
const GROUPS = [
  ['Windows', /(windows|[-_.]win(32|64)?[-_.]|pc-windows|\.exe$|\.msi$|\.msix$)/i],
  ['macOS', /(apple-darwin|darwin|macos|[-_.]mac[-_.]|osx|\.dmg$|\.pkg$)/i],
  ['Linux', /(linux|\.deb$|\.rpm$|\.appimage$)/i],
  ['Android', /(android|\.apk$)/i],
];
function groupFiles(files) {
  const out = GROUPS.map(([name]) => ({ name, files: [] })).concat([{ name: 'Checksums and other files', files: [] }]);
  for (const f of files) { const i = GROUPS.findIndex(([, re]) => re.test(f.name)); out[i >= 0 ? i : out.length - 1].files.push(f); }
  // byte-identical builds sit side by side, so their shared stroke reads at a glance
  for (const g of out) {
    const seen = new Map(), ordered = [];
    for (const f of g.files) { if (seen.has(f.sha256)) continue; const twins = g.files.filter((x) => x.sha256 === f.sha256); seen.set(f.sha256, true); ordered.push(...twins); }
    g.files = ordered;
  }
  return out.filter((g) => g.files.length);
}

function releaseView(version) {
  const el = h('div', { class: 'release' });
  let built = null, strokes = [];
  const placeholder = h('section', { class: 'rel-wait' }, h('p', { class: 'crumb' }, link('/', {}, 'All releases')), h('h1', {}, version), h('p', { class: 'lede' }));
  el.append(placeholder);
  let devicePending = true;
  const deviceReady = Promise.race([detected, new Promise((r) => setTimeout(r, 400))]).then(() => { devicePending = false; changed(); });
  void deviceReady;
  return {
    el,
    update() {
      const cs = S.own, x = cs.releases.get(version);
      if (!built) {
        const listed = cs.index?.releases?.some((e) => e.version === version);
        const msg = !cs.index ? 'Checking the channel on X Layer…' : listed ? (checkOf(cs, 'releases')?.state === 'bad' && !x ? 'This release’s record did not check out, so nothing from it is shown here.' : 'Checking this release’s record…') : 'This channel has no release with that version.';
        const lede = placeholder.querySelector('.lede');
        if (lede.textContent !== msg) lede.textContent = msg;
        setTitle(`${version} on Unswappable`);
        if (!x || devicePending) return;
        built = buildRelease(cs, x, strokes);
        clear(el).append(built.el);
      }
      built.update();
      setTitle(`${x.release.title} on Unswappable`);
    },
    destroy() { for (const s of strokes) s.destroy(); built?.destroy?.(); },
  };
}

function buildRelease(cs, x, strokes) {
  const { entry, release } = x;
  const ix = cs.index;
  const { pick, label } = suggest(release.files, S.device);
  const rec = h('div', { class: 'record' }, h('p', { class: 'rk' }, 'The X Layer record'), h('p', { class: 'rv wait' }, 'Checking the transaction that wrote this release…'));
  const pub = publisherBlock(release);
  const checks = checkList(() => cs, { title: 'This channel, checked in this browser' });
  const sum = checkSummary(() => cs, () => checks.el.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  const up = release.source?.url ? upstreamLink(release.source.url) : null;
  const head = h('section', { class: 'rel-head' },
    h('div', { class: 'rel-title' },
      h('p', { class: 'crumb' }, link('/', {}, ix.name)),
      h('h1', {}, release.title),
      mirrorNote(ix),
      h('p', { class: 'rel-sub' }, `Version ${release.version}, published to this channel on ${fmtDay(release.publishedAt)}.`, up ? [' Upstream: ', up, '.'] : null),
      sum.el),
    h('aside', { class: 'rel-side' }, rec, pub));
  const parts = [head];
  let yours = null, recStroke = null;
  if (pick) { yours = fileBlock(pick, { big: true, label, strokes }); parts.push(h('section', { class: 'yours' }, h('h2', {}, `For this device: ${label}`), yours.el)); }
  else {
    // no build fits this device: the release's own record leads instead, and it inks only when its X Layer record checks out
    const cv = h('canvas', { class: 'big-cv rec-cv' });
    recStroke = new Stroke(cv, strokeOf(entry.sha256), { blocks: 1, ticks: 'none', fill: 0.72, wet: 34 });
    strokes.push(recStroke);
    parts.push(h('section', { class: 'yours none' }, h('h2', {}, 'This release’s record'), h('div', { class: 'fstroke' }, cv),
      h('p', { class: 'rec-cap' }, h('code', { title: entry.sha256 }, entry.path), ` SHA-256 ${shortHash(entry.sha256, 6)}. It inks once this browser has matched it to the X Layer transaction that wrote it.`),
      h('p', { class: 'lede' }, 'This page couldn’t tell which build fits this device, so it suggests none. Every file is below, and each is checked the same way when you download it.')));
  }
  const groups = groupFiles(pick ? release.files.filter((f) => f !== pick) : release.files);
  const total = release.files.length;
  const twinsOf = (f) => release.files.filter((y) => y !== f && y.sha256 === f.sha256);
  const lists = groups.map((g) => h('section', { class: 'fgroup' }, h('h3', {}, g.name), h('ul', { class: 'files' }, g.files.map((f) => fileBlock(f, { twins: twinsOf(f), strokes }).el))));
  parts.push(h('section', { class: 'all' },
    h('div', { class: 'all-head' }, h('h2', {}, pick ? `All ${total} files` : `${total} files`), h('p', {}, 'Each stroke is drawn from its file’s SHA-256, so the same bytes always draw the same stroke: byte-identical builds share one. The grey is the record; your browser inks it as each block is checked.')),
    lists));
  if (!pick) {
    // the lying-node demo still needs a file: the largest, as the command-line demo picks
    const big = [...release.files].sort((a, b) => b.size - a.size)[0];
    const demo = fileBlock(big, { big: true, demoOnly: true, strokes });
    parts.push(h('section', { class: 'yours demo-only' }, h('h2', {}, 'Try it with a lying node'), demo.el));
  }
  parts.push(h('section', { class: 'rel-foot' }, checks.el, release.notes ? h('div', { class: 'notes-wrap' }, h('h2', {}, 'Release notes'), renderNotes(release.notes)) : null));
  const el = h('div', { class: 'release-in' }, parts);
  let recShown = false;
  return {
    el,
    update() {
      checks.update();
      sum.update();
      const p = recordOf(cs, release.version);
      const r = p?.result;
      if (r && !recShown) {
        recShown = true;
        if (recStroke) { if (r.ok) recStroke.setChecked(1); else recStroke.setCut(0); }
        clear(rec).append(h('p', { class: 'rk' }, 'The X Layer record'));
        if (r.ok) rec.append(
          h('p', { class: 'rv' }, 'Recorded in block ', ext(explorerBlock(r.block), fmtN(r.block)), ' by transaction ', ext(explorerTx(r.tx), h('code', {}, shortHash(r.tx, 6))), '.'),
          h('p', { class: 'rt' }, `${fmtWhen(r.time)}, and never rewritten since.`),
          h('p', { class: 'rmeta' }, `Channel ${cs.ch.channel}, container `, ext(explorerAddress(cs.ch.container), h('code', {}, shortHash(cs.ch.container, 4))), '. ', release.prev ? `Names the release before it, ${release.prev.version}, by its hash ${shortHash(release.prev.sha256, 4)}.` : 'The first release in this channel.'));
        else rec.append(h('p', { class: 'rv bad' }, 'The X Layer record did not check out: ' + (r.problems || ['unknown']).join('; ') + '.'), h('p', { class: 'rt' }, 'Don’t download from this release until its publisher fixes it.'));
      }
    },
  };
}

/** one line on the first screen: how many of the channel's five checks have passed here, with a way to the list */
function checkSummary(getCs, open) {
  const ticks = h('span', { class: 'sum-ticks', 'aria-hidden': 'true' }, Array.from({ length: 5 }, () => h('i', {})));
  const text = h('span', { class: 'sum-text' });
  const el = h('p', { class: 'cksum' }, ticks, text, h('button', { type: 'button', class: 'linkish', onclick: open }, 'See the checks'));
  return {
    el,
    update() {
      const p = progressOf(getCs());
      [...ticks.children].forEach((t, i) => { t.className = p.rows[i].state; });
      const t = p.failed != null ? `${p.rows[p.failed].name} did not pass.` : p.passed === 5 ? `This channel passed all five checks in this browser, at ${fmtClock(p.rows[4].at)}.` : `Checking this channel on X Layer: ${p.passed} of 5 so far.`;
      if (text.textContent !== t) text.textContent = t;
    },
  };
}

function upstreamLink(url) {
  let label = url.replace(/^https?:\/\//, '');
  const m = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/releases\/tag\/([^/?#]+)/.exec(url);
  if (m) label = `${m[1]}, ${decodeURIComponent(m[2])}`;
  return ext(url, label, extSvg());
}

function publisherBlock(release) {
  const withPub = release.files.filter((f) => f.publisherSha256);
  if (!withPub.length) return null;
  const equal = withPub.filter((f) => f.publisherSha256.value === f.sha256);
  const bySource = new Map();
  for (const f of equal) bySource.set(f.publisherSha256.source, (bySource.get(f.publisherSha256.source) || 0) + 1);
  const at = Math.max(...equal.map((f) => f.publisherSha256.checkedAt));
  const nameOf = (u) => { try { const x = new URL(u); if (/\/releases\/tag\//.test(x.pathname)) return 'GitHub release digests'; return x.pathname.split('/').filter(Boolean).pop() || x.host; } catch { return u; } };
  return h('div', { class: 'publisher' },
    h('p', { class: 'rk' }, 'The publisher’s own checksums'),
    h('p', {}, `${equal.length === release.files.length ? `All ${release.files.length}` : `${equal.length} of ${release.files.length}`} files equal the SHA-256 their publisher published, compared before this release was recorded${Number.isFinite(at) ? `, on ${fmtDay(at)}` : ''}:`),
    h('ul', {}, [...bySource].map(([u, n]) => h('li', {}, ext(u, nameOf(u), extSvg()), h('span', {}, ` ${plural(n, 'file')}`)))));
}

// ---------- one file: its stroke, its facts, and a checked download ----------
function fileBlock(f, { big = false, label = '', twins = [], strokes, demoOnly = false }) {
  const n = blocksOf(f.size);
  const cv = h('canvas', { class: big ? 'big-cv' : 'row-cv' });
  const stroke = new Stroke(cv, strokeOf(f.sha256), { blocks: n, joints: exactJoints(f.size), ticks: big ? 'numbers' : 'ticks', seams: big, fill: big ? 0.8 : 0.78, wet: big ? 34 : 18, lazy: !big });
  strokes.push(stroke);
  const status = h('div', { class: 'dl-status', 'aria-live': 'polite' });
  const dlBtn = demoOnly ? null : h('button', { type: 'button', class: big ? 'btn primary' : 'btn ghost sm', 'aria-label': big ? null : `Download and check ${f.name}` }, big ? tipSvg() : null, h('span', {}, 'Download and check'));
  const lieBtn = big ? h('button', { type: 'button', class: 'btn ghost' }, 'Try it with a lying node') : null;
  const cancel = h('button', { type: 'button', class: 'btn ghost sm cancel', hidden: true }, 'Cancel');
  const ui = downloadUI(f, stroke, status, [dlBtn, lieBtn].filter(Boolean), cancel);
  if (dlBtn) dlBtn.onclick = () => ui.run('real');
  if (lieBtn) lieBtn.onclick = () => ui.run('lying');
  const facts = h('div', { class: 'fmeta' },
    h(big ? 'h3' : 'p', { class: 'fname' }, f.name),
    h('p', { class: 'fsize' }, `${fmtBytes(f.size)} in ${plural(n, 'block')}`, twins.length ? h('span', { class: 'twin' }, `Same bytes as ${twins.map((t) => t.name).join(', ')}`) : null),
    shaLine(f.sha256));
  const actions = h('div', { class: 'factions' }, h('div', { class: 'btns' }, dlBtn, lieBtn, cancel),
    big ? h('p', { class: 'fnote' }, demoOnly ? 'Runs the same checked download, but this page alters every answer relay1 sends before your browser checks it. Nothing changes on relay1 itself.' : 'Your browser inks this stroke one block at a time as it checks them. Nothing is saved until no grey is left.') : null,
    status);
  const el = big ? h('div', { class: 'file big' }, h('div', { class: 'fstroke' }, cv), h('div', { class: 'fbody' }, facts, actions))
    : h('li', { class: `file${twins.length ? ' has-twin' : ''}` }, h('div', { class: 'fstroke' }, cv), facts, actions);
  return { el, stroke };
}

function failText(e) {
  const code = e?.code, msg = String(e?.message || e);
  const m = /block (\d+) of (\d+)/.exec(msg), b = /block (\d+) has/.exec(msg);
  if (code === 'aborted') return { main: 'Cancelled. Nothing was saved.', sub: '' };
  if (code === 'unavailable' && m) return /hash-mismatch/.test(msg)
    ? { main: `Block ${m[1]} didn’t match its fingerprint, so it was refused. Nothing was saved.`, sub: 'No node returned a copy whose SHA-256 matched its name.', block: Number(m[1]) - 1 }
    : { main: `Block ${m[1]} couldn’t be fetched from any node. Nothing was saved.`, sub: 'Try again in a minute; TapeRelay may be unreachable from here.', block: Number(m[1]) - 1 };
  if (code === 'bad-block' && b) return { main: `Block ${b[1]} had the wrong length, so it was refused. Nothing was saved.`, sub: '', block: Number(b[1]) - 1 };
  if (code === 'whole-mismatch') return { main: 'The assembled file doesn’t match the SHA-256 in the record, so it was refused. Nothing was saved.', sub: '' };
  if (code === 'manifest-mismatch') return { main: 'TapeRelay’s manifest doesn’t describe the file in the record, so nothing was downloaded.', sub: msg };
  if (code === 'bad-index') return { main: 'TapeRelay’s block list for this file is malformed, so nothing was downloaded.', sub: msg };
  return { main: 'TapeRelay couldn’t be reached, so nothing was saved.', sub: `Try again in a minute. (${code || msg})` };
}

function downloadUI(f, stroke, status, buttons, cancel) {
  let ctl = null, kept = null;
  const say = (main, sub, kind = 'run', ...extra) => { clear(status).append(h('p', { class: `st ${kind}` }, h('strong', {}, main), sub ? h('span', { class: 'st-sub' }, sub) : null), ...extra.filter(Boolean)); };
  // while a download runs only Cancel is offered: a greyed-out primary would read as the grey of an unchecked stroke
  const busy = (on) => { for (const b of buttons) b.hidden = on; cancel.hidden = !on; };
  cancel.onclick = () => ctl?.abort();
  const n0 = blocksOf(f.size);
  const progress = ({ done, total, server }, extraSub = '') => {
    if (total !== stroke.o.blocks) stroke.setBlocks(total);
    stroke.setChecked(done);
    say(`Block ${done} of ${total} checked`, `from ${nodeName(server)}${extraSub}`, 'run');
  };

  async function real() {
    const t0 = performance.now();
    const r = await downloadVerified({ client: createClient(), servers: f.servers, manifestHash: f.manifest, file: f, signal: ctl.signal, onProgress: (p) => progress(p) });
    const secs = (performance.now() - t0) / 1000;
    stroke.setChecked(r.blocks);
    say(`All ${plural(r.blocks, 'block')} checked. This is the file the publisher released.`, `Saved as ${f.name}: ${fmtBytes(f.size)} in ${secs.toFixed(1)} s, from ${servedText(r.servedBy)}. Its SHA-256 equals the X Layer record.`, 'ok');
    downloadBlob(new Blob([r.bytes], { type: f.contentType || 'application/octet-stream' }), f.name);
  }

  // The same verified download, through a TapeRelay client whose fetch alters every object one node returns, in this page
  // only, as the command-line tamper demo does (src/cli/tamper.mjs). The checks themselves are untouched.
  async function lying() {
    const bad = String(f.servers[0]), badHost = bad.split(':')[0], liar = nodeName(badHost);
    const servers = [f.servers.find((s) => s.startsWith(badHost)) || bad, ...f.servers.filter((s) => !s.startsWith(badHost))];
    let altered = 0, refused = 0, indexHash = null, blockOf = null, pendingBlock = null;
    let main = `Asking ${liar} first, for every object`, sub = `This page alters each answer ${liar} sends before your browser checks it.`, note = '';
    const show = (kind = 'run') => say(main, sub, kind, note ? h('p', { class: 'st-note' }, h('span', { class: 'cut-mark', 'aria-hidden': 'true' }), note) : null, demoNote());
    const lied = new Set(), seen = new Set();
    // Labels only: the honest manifest and block list say which block a refused object was. Nothing here decides anything,
    // and a label that can't be learned in time is simply left out.
    const later = (ms) => new Promise((r) => setTimeout(r, ms));
    let manifestDone, indexDone;
    const manifestKnown = Promise.race([new Promise((r) => { manifestDone = r; }), later(15000)]);
    const indexKnown = Promise.race([new Promise((r) => { indexDone = r; }), later(15000)]);
    const learn = async (sha, copy) => {
      try {
        if (sha === f.manifest) indexHash = parseManifest(await copy.text()).index;
        else if (sha === indexHash) { const b = new Uint8Array(await copy.arrayBuffer()); blockOf = new Map(); for (let i = 0; i * 32 < b.length; i++) blockOf.set(Array.from(b.subarray(i * 32, i * 32 + 32), (v) => v.toString(16).padStart(2, '0')).join(''), i); }
      } catch { /* a label is lost, never a check */ }
      if (sha === f.manifest) manifestDone(); else indexDone();
    };
    const noteRefusal = async (sha, toHost) => {
      refused++;
      if (sha !== f.manifest && sha !== indexHash) await indexKnown;
      const i = blockOf?.get(sha);
      if (sha === f.manifest) note = `${liar}’s copy of the manifest didn’t match its fingerprint, so it was refused.`;
      else if (sha === indexHash) note = `${liar}’s copy of the block list didn’t match its fingerprint, so it was refused.`;
      else if (i != null) { stroke.addMark(i); if (pendingBlock == null || i > pendingBlock) { pendingBlock = i; stroke.setPending(i); } note = `${liar}’s answer for block ${i + 1} didn’t match its fingerprint, so it was refused. Asking ${nodeName(toHost)} instead.`; }
      else note = `${liar} sent an altered object, and it was refused.`;
      sub = `${plural(refused, 'altered answer')} from ${liar} refused so far.`;
      show('run');
    };
    const lyingFetch = async (url, init) => {
      const u = String(url), m = /\/v1\/objects\/([0-9a-f]{64})/.exec(u), sha = m?.[1];
      if (sha && sha !== f.manifest) await manifestKnown;
      // the client only asks another node for an object after the first answer failed its check
      if (sha && !u.includes(badHost) && lied.has(sha) && !seen.has(sha)) { seen.add(sha); await noteRefusal(sha, new URL(u).hostname); }
      const res = await fetch(url, init);
      if (sha && !u.includes(badHost) && res.status === 200 && (sha === f.manifest || sha === indexHash)) learn(sha, res.clone());
      if (!u.includes(badHost) || !u.includes('/v1/objects/') || res.status !== 200) return res;
      const buf = new Uint8Array(await res.arrayBuffer());
      if (buf.length) { buf[Math.floor(buf.length / 2)] ^= 0xff; altered++; if (sha) lied.add(sha); }
      return new Response(buf, { status: 200, headers: res.headers });
    };
    const t0 = performance.now();
    show('run');
    const r = await downloadVerified({ client: createClient({ fetch: lyingFetch }), servers, manifestHash: f.manifest, file: f, concurrency: 2, signal: ctl.signal,
      onProgress: ({ done, total, server }) => {
        if (total !== stroke.o.blocks) stroke.setBlocks(total);
        // the cut stays at a refused block until the checked count is a block past it: the genuine copy has landed by then,
        // so the ink is seen to resume beyond the cut before it heals
        if (pendingBlock != null && done > pendingBlock + 1) { pendingBlock = null; stroke.setPending(null); }
        stroke.setChecked(done);
        main = `Block ${done} of ${total} checked, from ${nodeName(server)}`;
        show('run');
      } });
    const fromBad = r.servedBy.get(servers[0]) || 0;
    stroke.setPending(null);
    if (!(altered > 0 && fromBad === 0)) throw Object.assign(new Error(`${altered} altered, ${fromBad} accepted from ${liar}`), { code: 'demo' });
    stroke.setChecked(r.blocks);
    kept = r;
    const save = h('button', { type: 'button', class: 'btn ghost sm', onclick: () => downloadBlob(new Blob([kept.bytes], { type: f.contentType || 'application/octet-stream' }), f.name) }, 'Save the checked file');
    say(`All ${plural(r.blocks, 'block')} checked. This is the file the publisher released.`,
      `${liar} sent ${plural(altered, 'altered answer')}, and every one was refused, so none of its bytes are in this file. Assembled from ${servedText(r.servedBy)} in ${((performance.now() - t0) / 1000).toFixed(1)} s.`, 'ok', demoNote(), h('div', { class: 'after' }, save));
  }
  const demoNote = () => h('p', { class: 'demo-note' }, `A demonstration: this page changed ${nodeName(String(f.servers[0]).split(':')[0])}’s answers on purpose.`);

  return {
    run(mode) {
      if (ctl) return;
      ctl = new AbortController();
      busy(true);
      stroke.reset();
      if (stroke.o.blocks !== n0) stroke.setBlocks(n0);
      stroke.setActive(true);
      say(mode === 'lying' ? 'Starting the demonstration…' : 'Fetching the file’s manifest from TapeRelay…', 'Nothing is saved until every block matches.', 'run');
      (mode === 'lying' ? lying() : real()).catch((e) => {
        const t = e?.code === 'demo' ? { main: `The demonstration didn’t go as expected: ${e.message}.`, sub: 'Nothing was saved.' } : failText(e);
        if (t.block != null) stroke.setCut(t.block);
        say(t.main, t.sub, e?.code === 'aborted' ? 'run' : 'refuse', mode === 'lying' ? demoNote() : null);
      }).finally(() => { ctl = null; busy(false); });
    },
  };
}

// ---------- Check a file ----------
function checkView() {
  const input = h('input', { type: 'file', id: 'pick', class: 'sr-file', tabindex: '-1' });
  const chooser = h('button', { type: 'button', class: 'btn primary', onclick: () => input.click() }, tipSvg(), h('span', {}, 'Choose a file'));
  const cvWrap = h('div', { class: 'check-ink' });
  const prompt = h('div', { class: 'drop-prompt' }, h('p', { class: 'drop-big' }, 'Drop a file here'), h('p', { class: 'drop-small' }, 'or'), chooser, h('p', { class: 'drop-small' }, 'It never leaves this device.'));
  const out = h('div', { class: 'result', 'aria-live': 'polite' });
  const again = h('div', { class: 'again', hidden: true }, h('button', { type: 'button', class: 'btn ghost sm', onclick: () => input.click() }, 'Check another file'), h('span', { class: 'drop-small' }, 'or drop one on this sheet'));
  const zone = h('div', { class: 'drop' }, cvWrap, prompt, out, again);
  let stroke = null, runId = 0;
  const pools = () => [S.own, S.feat].filter(Boolean);
  const over = (on) => zone.classList.toggle('over', on);
  zone.addEventListener('dragover', (e) => { e.preventDefault(); over(true); });
  zone.addEventListener('dragleave', () => over(false));
  zone.addEventListener('drop', (e) => { e.preventDefault(); over(false); const file = e.dataTransfer?.files?.[0]; if (file) run(file); });
  input.addEventListener('change', () => { if (input.files[0]) run(input.files[0]); input.value = ''; });

  async function run(file) {
    const id = ++runId;
    zone.classList.add('has-file');
    prompt.hidden = true; again.hidden = true;
    zone.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    clear(out).append(h('p', { class: 'st run' }, h('strong', {}, `Computing the SHA-256 of ${file.name} in this browser…`), h('span', { class: 'st-sub' }, fmtBytes(file.size))));
    await new Promise((r) => setTimeout(r, 30));
    const bytes = new Uint8Array(await file.arrayBuffer());
    const sha = sha256HexOf(bytes);
    if (id !== runId) return;
    const n = blocksOf(file.size);
    stroke?.destroy();
    const cv = h('canvas', { class: 'check-cv' });
    clear(cvWrap).append(cv);
    stroke = new Stroke(cv, strokeOf(sha), { blocks: n, joints: exactJoints(file.size), ticks: 'ticks', fill: 0.8, wet: 34 });
    clear(out).append(h('p', { class: 'st run' }, h('strong', {}, 'Looking for it in every release this channel recorded…'), h('span', { class: 'st-sub' }, 'The records are being checked on X Layer first.')));
    await Promise.all(pools().map((cs) => when(cs, () => !!cs.error || ['ok', 'bad'].includes(checkOf(cs, 'releases')?.state))));
    if (id !== runId) return;
    for (const cs of pools()) {
      for (const [v, x] of cs.releases) {
        const hit = x.release.files.find((f) => f.sha256 === sha);
        if (!hit) continue;
        stroke.setChecked(n);
        const name = cs === S.feat ? (S.featName || cs.index.name) : cs.index.name;
        const relLink = cs === S.own ? link(`/r/${v}`, {}, x.release.title) : h('a', { href: channelHref(cs.channel, `/r/${encodeURIComponent(v)}`) }, x.release.title);
        clear(out).append(h('div', { class: 'verdict ok' },
          h('h2', {}, 'Match'),
          h('p', { class: 'v-main' }, 'This is ', h('strong', {}, hit.name), ' from ', name, ', release ', relLink, x.release.title.includes(v) ? '' : ` (${v})`, ', recorded on X Layer in block ', ext(explorerBlock(x.entry.block), fmtN(x.entry.block)), '.'),
          h('p', {}, `Your file’s SHA-256 equals the one in that record, which this browser checked against X Layer just now. ${fmtBytes(file.size)}, ${plural(n, 'block')}.`),
          shaLine(sha)));
        again.hidden = false;
        return;
      }
    }
    const names = pools().filter((cs) => cs.index).map((cs) => (cs === S.feat ? S.featName || cs.index.name : cs.index.name));
    clear(out).append(h('div', { class: 'verdict none' },
      h('h2', {}, 'No match'),
      h('p', { class: 'v-main' }, `No release in ${names.join(' or ') || 'this channel'} has a file with this SHA-256. It isn’t a file this channel published: it may come from somewhere else, or it was changed, even by one byte.`),
      h('p', {}, 'If you expected a match, don’t run it. Download it again from the release page, and drop the new copy here.'),
      shaLine(sha)));
    again.hidden = false;
  }
  const el = h('section', { class: 'checkfile' },
    h('div', { class: 'cf-head' }, h('p', { class: 'kicker' }, 'Check a file'), h('h1', {}, 'Is this the file they released?'),
      h('p', { class: 'lede' }, 'Drop a file you already have. This browser computes its SHA-256 and looks for it in every release this channel recorded on X Layer. If it matches, its stroke inks. The file never leaves your device.')),
    zone, input);
  const checks = checkList(() => S.feat || S.own, { title: S.feat ? 'The onchainos mirror, checked in this browser' : 'This channel, checked in this browser' });
  el.append(checks.el);
  return { el, update() { checks.update(); setTitle('Check a file on Unswappable'); }, destroy() { stroke?.destroy(); } };
}

// ---------- How it works ----------
function howView() {
  const pool = () => S.feat || S.own;
  const checks = checkList(pool, { title: 'The same checks, run in this browser just now' });
  const proofs = {};
  const item = (n, t, p, id) => {
    const pe = id ? h('p', { class: 'how-proof wait' }, h('span', { class: 'pm', 'aria-hidden': 'true' }), h('span', { class: 'pt' }, 'Checking now…')) : null;
    if (id) proofs[id] = pe;
    return h('li', {}, h('span', { class: 'n', 'aria-hidden': 'true' }, String(n)), h('h3', {}, t), h('p', {}, p), pe);
  };
  const dl = h('p', { class: 'how-proof static' }, h('span', { class: 'pm', 'aria-hidden': 'true' }), h('span', { class: 'pt' }, 'Checked on every download, one block at a time. '));
  const el = h('article', { class: 'how' },
    h('header', { class: 'how-head' }, h('p', { class: 'kicker' }, 'How it works'), h('h1', {}, 'What is checked, and what is not promised'),
      h('p', { class: 'lede' }, 'Every claim on these pages comes from a check that ran in your browser, or from a record on X Layer. Here is each one, the proof it just produced, and where it stops.')),
    h('aside', { class: 'how-mh' }, h('p', { class: 'mh-han', lang: 'zh-Hans' }, '描红'), h('p', { class: 'mh-gloss' }, h('em', {}, 'miáohóng'), ', tracing over a printed model, the way calligraphy is learned. Here the model is the record on X Layer, printed in grey, and your browser is the brush.')),
    h('section', { class: 'how-col' }, h('h2', {}, 'What is guaranteed'), h('ol', { class: 'how-list' },
      item(1, 'The page and the records are on X Layer.', 'This page and the release records are files in the channel’s DeWEB site, stored on X Layer. Changing them needs the channel’s circuit, and every change is a public, dated transaction.', 'index'),
      item(2, 'Every visitor gets the same bytes.', `Your browser reads the records through two independent RPC operators, ${OPS}, at one block and compares them, so nobody can show you a different release from the one everyone else sees: the split view used against EmEditor in 2025.`, 'agree'),
      h('li', {}, h('span', { class: 'n', 'aria-hidden': 'true' }, '3'), h('h3', {}, 'Every block is checked before it counts.'), h('p', {}, 'Files are stored on TapeRelay as blocks named by their SHA-256. Your browser re-hashes every block as it arrives, refuses any block that doesn’t match, and checks the whole file against the X Layer record before saving it.'), dl),
      item(4, 'The history can’t be quietly rewritten.', 'Each release names the previous one by its hash, so changing an old release breaks the chain for every release after it.', 'chain'))),
    checks.el,
    h('section', { class: 'how-col limits-col' }, h('h2', {}, 'What it does not promise'), h('ol', { class: 'how-list' },
      item(1, 'It proves the file is the publisher’s, not that it is safe.', 'If the publisher ships something bad, it is recorded faithfully.'),
      item(2, 'A hijacked website can still link elsewhere.', 'If someone hijacks a publisher’s own website and links elsewhere, a visitor who follows that link never reaches this page. Bookmark the channel address, or use Check a file on whatever you downloaded.'),
      item(3, 'The first load trusts TapeKit’s loader.', 'It comes from tapekit.org. In-app browsers and some private windows get TapeKit’s gateway tier, where the gateway, not your browser, checks the page. This page tells you which tier you are in. The command-line check needs neither.'),
      item(4, 'TapeRelay is in its test period.', 'Five nodes, all run by the TapeOut team. Each record lists the nodes that hold each file.'))),
    h('section', { class: 'how-built' }, h('h2', {}, 'Built on'),
      h('p', {}, 'TapeOut circuits and containers (the channel), DeWEB and TapeKit (pages and records on X Layer), TapeRelay (files), and TapeKit’s own kernel (the checks). TapeTape already ships its own app through TapeRelay share links; signet seals dApp website releases on X Layer. This product is for software publishers’ installers and binaries, checked in an ordinary browser with no extension.')));
  let dlLinked = false;
  return {
    el,
    update() {
      checks.update();
      const cs = pool();
      for (const [id, pe] of Object.entries(proofs)) {
        const c = checkOf(cs, id);
        let t = 'Checking now…', k = 'wait';
        if (c?.state === 'bad') { t = `Did not pass in this browser: ${c.detail}`; k = 'bad'; }
        else if (c?.state === 'ok') {
          k = 'ok';
          if (id === 'index') t = `Checked just now: ${cs.index.name}’s index, SHA-256 ${shortHash(cs.indexFile.sha256, 6)}, equals the hash X Layer declares for it.`;
          if (id === 'agree') t = `Checked just now: ${OPS} returned identical bytes at block ${fmtN(cs.agree.block)}.`;
          if (id === 'chain') { const [a] = proofOf(cs, 'chain'); t = `Checked just now: ${a}${/names/.test(a) ? ' by its hash' : ''}.`; }
        }
        pe.className = `how-proof ${k}`;
        const pt = pe.querySelector('.pt');
        if (pt.textContent !== t) pt.textContent = t;
      }
      const l = latestEntry(cs);
      if (l && !dlLinked) { dlLinked = true; dl.querySelector('.pt').append(h('a', { href: cs === S.own ? href(`/r/${l.version}`) : channelHref(cs.channel, `/r/${encodeURIComponent(l.version)}`) }, `Watch it on ${l.version}`), ', or try it with a lying node there.'); }
      setTitle('How Unswappable works');
    },
  };
}

// ---------- boot ----------
// a local copy may be opened at a path (/r/v4.6.13); TapeKit only ever serves the root, so the route moves into the hash
if (!location.hash.startsWith('#/') && /^\/(r\/.+|check|how)\/?$/.test(location.pathname)) {
  try { history.replaceState(null, '', `/${location.search}#${location.pathname.replace(/\/+$/, '')}`); } catch { /* a sandboxed frame: keep the path */ }
}
const detected = detectDevice().then((d) => { S.device = d; }).catch(() => { S.device = null; });
window.addEventListener('hashchange', () => { render(); window.scrollTo(0, 0); document.getElementById('main')?.focus({ preventScroll: true }); });
if (S.here.feature) startFeatured(S.here.feature, null);
render();
runChecks(S.own).catch((e) => { S.own.error = e?.message || String(e); changed(); });
document.fonts?.ready?.then(() => changed());
