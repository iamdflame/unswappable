// The release-page viewer. It runs inside a channel's own DeWEB site (served from X Layer by TapeKit) and re-checks
// everything in the visitor's browser: the channel is resolved by TapeKit's kernel with two RPC operators agreeing, each
// release record is matched to the X Layer transaction that wrote it, and every downloaded block is re-hashed before the
// file is handed over. Nothing on screen says "verified" unless this code just checked it, and no stroke inks unless a
// check returned. The strokes are drawn 双钩填墨: the record is a traced outline, and checked bytes fill it with ink
// (site/src/ink.mjs); the five channel checks write 正 (site/src/zheng.mjs).
// Routes live in the hash (#/r/<version>, #/check, #/how): TapeKit serves only the site's root to a first visit, and a
// path such as /r/v4.6.13 reads as a file name there.
// Two kinds of failure read differently: a check that could not run (X Layer or TapeRelay out of reach) says "can't
// check right now" and marks nothing checked; only a check that ran and found a mismatch says "did not check out".
import { createClient, downloadBlob, parseManifest } from '@taperelay/client';
import { makeKernel, openChannel, readIndex, readRelease, checkRecord, checkChain, operatorsAgree } from '../../src/shared/channel.mjs';
import { downloadVerified, sha256HexOf } from '../../src/shared/download.mjs';
import { explorerTx, explorerBlock, explorerAddress, okxExplorerTx, OPERATORS, INDEX_PATH, SITE_REGISTRY } from '../../src/shared/config.mjs';
import { h, clear, fmtBytes, fmtDay, fmtWhen, fmtClock, fmtN, plural, hexGroups, shortHash, copyText, renderNotes, svg } from './dom.mjs';
import { detectDevice, suggest } from './platform.mjs';
import { Stroke, strokeOf, blocksOf, exactJoints } from './ink.mjs';
import { Zheng, zhengMarkSvg } from './zheng.mjs';
import { unreachable, reasonOf, boundFetch, lineConcurrency } from './net.mjs';
import { readReceipt } from './receipt.mjs';

const REPO_URL = 'https://github.com/iamdflame/unswappable';
const PROOF_URL = 'https://github.com/iamdflame/unswappable/blob/main/proof/cases.jsonl';
// The product's own channel (README, "Addresses"): its home is the landing, rendered at once, before X Layer answers.
// Any other channel's home is that channel's own page.
const PRODUCT_CHANNEL = '1419.2.265';
// What the product is and whom it is for: the same words are in index.html, so the first paint never changes them
const LANDING_H1 = 'Releases nobody can swap.';
const LANDING_LEDE = 'For software publishers and everyone who downloads their files. Each release is recorded on X Layer, and your browser checks every block against that record before it saves anything. No wallet needed.';
const NO_REACH = 'Can’t reach X Layer right now, so nothing here is marked checked.';
const app = document.getElementById('app');
const OPS = OPERATORS.map((o) => o.name).join(' and ');
const mq = (q) => { try { return matchMedia(q); } catch { return { matches: false, addEventListener() {} }; } };
const PHONE = mq('(max-width: 599px)');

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
const chState = (channel) => ({ channel, kernel: null, ch: null, index: null, indexFile: null, releases: new Map(), records: new Map(), receipts: new Map(), checks: [], error: null, unreachable: false, agree: null, chain: null, finished: false, waiters: [] });
const S = { here: where(), device: undefined, own: null, feat: null, featName: null, others: new Map(), verified: new Map() };
S.own = chState(S.here.channel);
/** the landing is decided by the address alone, so its structure is drawn at once and never swapped while loading */
const isLanding = () => S.here.channel === PRODUCT_CHANNEL || !!S.here.feature;

let view = null, queued = false;
function changed() {
  if (queued) return;
  queued = true;
  queueMicrotask(() => {
    queued = false;
    for (const cs of [S.own, S.feat, ...S.others.values()]) if (cs) cs.waiters = cs.waiters.filter((w) => !w());
    try { view?.update(); } catch (e) { console.error(e); }
  });
}
const when = (cs, test) => new Promise((resolve) => { if (test()) resolve(); else cs.waiters.push(() => { if (!test()) return false; resolve(); return true; }); });

// The checks, exactly as the CLI's verify runs them: resolve, index, every release file, the hash chain, two operators.
async function runChecks(cs) {
  const add = (id) => { const c = { id, state: 'run', detail: '', at: 0 }; cs.checks.push(c); changed(); return c; };
  // 'ok' passed; 'bad' ran and found a mismatch; 'unreach' could not run because X Layer did not answer
  const done = (c, ok, detail = '', stalled = false) => { c.state = ok ? 'ok' : stalled ? 'unreach' : 'bad'; c.detail = detail; c.at = Date.now(); changed(); };
  const stop = (c, e) => { const u = unreachable(e); done(c, false, reasonOf(e), u); cs.error = reasonOf(e); cs.unreachable = u; changed(); };
  if (!cs.channel) { cs.error = 'This page does not know which channel to show. Open it at a channel address such as https://12-2-265.tapekit.org/.'; changed(); return; }
  cs.kernel = makeKernel();
  const c1 = add('resolve');
  try {
    cs.ch = await openChannel(cs.kernel, cs.channel);
    done(c1, true, `container ${cs.ch.container}, held by ${cs.ch.holder || 'unknown'}, block ${fmtN(cs.ch.block)}`);
  } catch (e) { stop(c1, e); return; }
  const c2 = add('index');
  try {
    const r = await readIndex(cs.kernel, cs.ch);
    cs.index = r.index; cs.indexFile = r.file;
    done(c2, r.problems.length === 0, r.problems.length ? r.problems.join('; ') : `${plural(cs.index.releases.length, 'release')} in ${INDEX_PATH}`);
  } catch (e) { stop(c2, e); return; }
  cs.onIndex?.();
  const c3 = add('releases');
  const bad = [], lost = [];
  // the latest first: it is the one the home shows and its button opens; every release is still read and checked
  for (const entry of [...cs.index.releases].sort((a, b) => b.block - a.block)) {
    try { const r = await readRelease(cs.kernel, cs.ch, entry); if (r.problems.length) bad.push(`${entry.version}: ${r.problems.join('; ')}`); else cs.releases.set(entry.version, { entry, release: r.release, file: r.file }); }
    catch (e) { (unreachable(e) ? lost : bad).push(`${entry.version}: ${reasonOf(e)}`); }
    changed();
  }
  // a record that could not be read is not a record that failed: the checks stop there, and nothing after is claimed
  if (!bad.length && lost.length) { done(c3, false, lost.join('; '), true); cs.error = lost.join('; '); cs.unreachable = true; changed(); return; }
  done(c3, bad.length === 0, bad.length ? [...bad, ...lost].join('; ') : `${cs.releases.size} checked`);
  const c4 = add('chain');
  cs.chain = checkChain(cs.index.releases, new Map([...cs.releases].map(([v, x]) => [v, x.release])));
  done(c4, cs.chain.length === 0, cs.chain.length ? cs.chain.join('; ') : 'each release names the one before it');
  const c5 = add('agree');
  try {
    const latest = latestEntry(cs);
    cs.agree = await operatorsAgree(cs.ch.container, [INDEX_PATH, ...(latest ? [latest.path] : [])]);
    // an operator that did not answer is "can't check right now"; two answers that differ is a real disagreement
    const failing = cs.agree.rows.filter((r) => !r.ok);
    const silent = failing.length > 0 && failing.every((r) => r.per.some((p) => p.error));
    if (silent) { cs.unreachable = true; cs.error = failing.flatMap((r) => r.per.filter((p) => p.error).map((p) => `${p.operator}: ${p.error}`)).join('; '); }
    done(c5, cs.agree.ok, cs.agree.ok ? `same SHA-256 from both at block ${fmtN(cs.agree.block)}` : silent ? cs.error : failing.map((r) => r.path).join(', '), silent);
  } catch (e) { stop(c5, e); return; }
  cs.finished = true;
  changed();
}

const latestEntry = (cs) => (cs?.index?.releases?.length ? [...cs.index.releases].sort((a, b) => b.block - a.block)[0] : null);
const checkOf = (cs, id) => cs?.checks.find((c) => c.id === id) || null;

/**
 * The X Layer transaction a release names: receipt, block, FileSet log and "never rewritten since" (checkRecord).
 * A check that returned problems did not check out; a check that threw could not run (no answer from X Layer), and is
 * kept apart as `unreachable` so the page says "can't check right now" and asks again before any download.
 */
function recordOf(cs, version, { fresh = false } = {}) {
  if (fresh && cs.records.get(version)?.result?.unreachable) cs.records.delete(version);
  if (cs.records.has(version)) return cs.records.get(version);
  const x = cs.releases.get(version);
  if (!x || !cs.ch) return null;
  const p = checkRecord({ container: cs.ch.container, entry: x.entry, file: x.file })
    .then((r) => ({ ...r, at: Date.now() }), (e) => ({ ok: false, unreachable: true, problems: [reasonOf(e)], at: Date.now() }));
  p.then((r) => {
    p.result = r; changed();
    // the same receipt, decoded for display only, once the check has passed
    if (r.ok && !cs.receipts.has(version)) {
      const q = readReceipt({ tx: r.tx }).catch((e) => ({ error: reasonOf(e) }));
      q.then((v) => { q.result = v; changed(); });
      cs.receipts.set(version, q);
    }
  });
  cs.records.set(version, p);
  return p;
}

/** Before any file of a release is handed over, its X Layer record must have checked out in this browser */
async function recordGate(cs, version) {
  let p = recordOf(cs, version);
  if (!p) throw Object.assign(new Error('this release’s record was not read'), { code: 'record-unreachable' });
  let r = await p;
  if (r.unreachable) { p = recordOf(cs, version, { fresh: true }); r = await p; }   // ask X Layer once more
  if (r.ok) return r;
  throw Object.assign(new Error((r.problems || []).join('; ')), { code: r.unreachable ? 'record-unreachable' : 'record-bad' });
}

function startFeatured(channel, name) {
  if (!channel || S.feat || channel === S.own.channel) return;
  S.feat = chState(channel);
  S.featName = name || null;
  runChecks(S.feat).catch((e) => { S.feat.error = e?.message || String(e); changed(); });
  changed();
}
S.own.onIndex = () => { const f = S.own.index?.featured?.[0]; if (f) startFeatured(f.channel, f.name); };

/**
 * The channel a #/c/<channel>/… route shows inside this page. Only a channel this page's own index features (or the
 * local ?feature= stand-in): the product's origin vouches for the channels it features, not for any circuit a link may
 * name. Returns that channel's state (its checks run once in this tab and are reused by every view), null while this
 * page's own index is still being read, or false when the channel is not featured here.
 */
function featuredState(ch) {
  if (S.feat?.channel === ch) return S.feat;
  if (S.others.has(ch)) return S.others.get(ch);
  if (S.here.feature === ch) { startFeatured(ch, null); return S.feat; }
  const ix = S.own.index;
  if (!ix) return null;
  const fe = (ix.featured || []).find((x) => x.channel === ch);
  if (!fe) return false;
  if (!S.feat) { startFeatured(fe.channel, fe.name); return S.feat; }
  const cs = chState(ch);
  cs.name = fe.name;
  S.others.set(ch, cs);
  runChecks(cs).catch((e) => { cs.error = e?.message || String(e); changed(); });
  return cs;
}
/** a channel's name: from its own checked index, else the name this page features it under */
const channelName = (cs) => cs?.index?.name || (cs === S.feat ? S.featName : cs?.name) || '';

/** bytes this tab has checked block by block against a record that checked out; the last two files are kept */
function remember(f, r) {
  S.verified.delete(f.sha256);
  S.verified.set(f.sha256, { bytes: r.bytes, blocks: r.blocks, servedBy: r.servedBy, sha256: r.sha256, at: Date.now() });
  while (S.verified.size > 2) S.verified.delete(S.verified.keys().next().value);
}

// ---------- routing ----------
function currentPath() {
  const hs = location.hash.replace(/^#/, '');
  let p = hs.startsWith('/') ? hs : location.pathname;
  try { p = decodeURIComponent(p); } catch { /* keep it as it is */ }
  return p.replace(/\/+$/, '') || '/';
}
function route() {
  let p = currentPath(), chan = null;
  // #/c/<channel>/…: a channel this page features, shown inside this page (the host's own channel keeps its plain routes)
  const c = /^\/c\/(\d+\.\d+\.\d+)(\/.*)?$/.exec(p);
  if (c) { if (c[1] !== S.here.channel) chan = c[1]; p = c[2] || '/'; }
  const prefix = chan ? `/c/${chan}` : '';
  const at = (o) => ({ chan, prefix, ...o });
  // /r/<version>/download opens a release with its download button focused; /r/<version>/watch also starts the checked
  // download of its suggested file, without saving it unless asked (versions cannot contain a slash)
  const m = /^\/r\/([^/]+)(?:\/(download|watch))?$/.exec(p);
  if (m) return at({ view: 'release', version: m[1], focus: m[2] || null, key: `${prefix}/r/${m[1]}` });
  if (p === '/check') return at({ view: 'check', key: `${prefix}/check` });
  if (p === '/how') return { view: 'how', key: p, chan: null, prefix: '' };
  // /watch: the home's primary action, taken before X Layer had named the release (index.html links here, so a click
  // made before this script ran is kept); the home opens the latest release as soon as it is known
  if (p === '/watch') return at({ view: 'home', key: prefix || '/', watch: true });
  return at({ view: 'home', key: prefix || '/' });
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
/** the routes of a channel shown inside this page: none for the host's own channel, #/c/<channel> for one it features */
const prefixOf = (cs) => (!cs || cs === S.own ? '' : `/c/${cs.channel}`);
/**
 * a release page; focus: null, 'download' (its download button focused) or 'watch' (its check starts on arrival).
 * A featured channel's release opens inside this page, on this origin, with the checks this tab already ran for it;
 * its own site (another TapeKit boot) is the "Open on the channel's own site" link on that page.
 */
const releaseHref = (cs, v, focus = null) => {
  const tail = focus === true || focus === 'download' ? '/download' : focus === 'watch' ? '/watch' : '';
  return href(`${prefixOf(cs)}/r/${v}${tail}`);
};
/** where the publisher's page lives: the channel's own container and site, one TapeKit address per channel */
const ownSiteLink = (channel, path = '/') => ext(channelHref(channel, path), 'Open on the channel’s own site', extSvg());

// ---------- small pieces ----------
const markSvg = (cls = 'mark') => svg(zhengMarkSvg({ cls }));
// the stroke-tip: a loaded brush's point, the moment before it touches the paper
const tipSvg = () => svg('<svg class="tip" viewBox="0 0 14 22" aria-hidden="true"><path d="M7.4.9c2.9.2 4.6 2.8 4.4 6.1-.3 4-2.7 8.4-5.3 14C4.6 15.6 2.3 11.1 2.4 7c.1-3.5 2-6.3 5-6.1z" fill="currentColor"/></svg>');
const extSvg = () => svg('<svg class="ext" viewBox="0 0 12 12" aria-hidden="true"><path d="M4.5 2.5h5v5M9.2 2.8 2.8 9.2" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>');
const ext = (url, ...kids) => h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, ...kids);
const copyBtn = (text, label = 'Copy') => h('button', { type: 'button', class: 'copy', onclick: (e) => copyText(text, e.currentTarget), 'aria-label': `${label}: ${text.length > 40 ? 'the full value' : text}` }, 'Copy');
const shaLine = (sha, cls = '') => h('p', { class: `sha ${cls}`.trim() }, h('span', { class: 'k' }, 'SHA-256'), h('code', { class: 'hex', title: sha }, hexGroups(sha)), copyBtn(sha, 'Copy SHA-256'));
const cmdLine = (cmd) => h('p', { class: 'cmdline' }, h('code', {}, cmd), copyBtn(cmd, 'Copy the command'));
const nodeName = (server) => String(server).split('.')[0];
const servedText = (m) => [...m].map(([s, n]) => `${nodeName(s)} (${plural(n, 'block')})`).join(' and ');
function setTitle(t) { if (document.title !== t) document.title = t; }

// ---------- the five checks, written as 正 ----------
const CHECK_IDS = ['resolve', 'index', 'releases', 'chain', 'agree'];
const CHECK_NAMES = { resolve: 'Channel resolved on X Layer', index: 'Index matches its hash', releases: 'Release files match', chain: 'History is one chain', agree: `${OPS} agree` };
function proofOf(cs, id) {
  const n = cs.index?.releases?.length ?? 0;
  if (id === 'resolve') return `block ${fmtN(cs.ch.block)}, container ${shortHash(cs.ch.container, 4)}`;
  if (id === 'index') return `SHA-256 ${shortHash(cs.indexFile.sha256, 4)}, ${plural(n, 'release')}`;
  if (id === 'releases') {
    const l = latestEntry(cs);
    if (!l) return 'nothing recorded yet';
    const rec = cs.records.get(l.version)?.result;
    return rec?.ok ? `${cs.releases.size} of ${n}; ${l.version} by tx ${shortHash(rec.tx, 4)}` : `${cs.releases.size} of ${n} checked`;
  }
  if (id === 'chain') {
    const sorted = [...(cs.index?.releases || [])].sort((a, b) => b.block - a.block);
    if (!sorted.length) return 'nothing to link yet';
    if (sorted.length === 1) return `${sorted[0].version} is the first`;
    return `${sorted[0].version} names ${cs.releases.get(sorted[0].version)?.release?.prev?.version || sorted[1].version}`;
  }
  if (id === 'agree') return `identical at block ${fmtN(cs.agree.block)}`;
  return '';
}
function progressOf(cs) {
  const rows = CHECK_IDS.map((id) => { const c = checkOf(cs, id); return { id, name: CHECK_NAMES[id], state: c ? c.state : 'wait', detail: c?.detail || '', at: c?.at || 0 }; });
  let passed = 0;
  while (passed < 5 && rows[passed].state === 'ok') passed++;
  const failed = rows.findIndex((r) => r.state === 'bad');
  const stalled = rows.findIndex((r) => r.state === 'unreach');
  return { rows, passed, failed: failed >= 0 ? failed : null, stalled: stalled >= 0 ? stalled : null, unreachable: !!cs?.unreachable };
}

/** the line under the checks: when they ran and against which block, or why they stopped */
function whenText(cs, p) {
  if (!cs) return 'Reading the channel on X Layer…';
  p = p || progressOf(cs);
  return p.failed != null ? 'One check did not pass, so nothing on this page is shown as checked.'
    : p.stalled != null || (cs.error && cs.unreachable) ? NO_REACH
    : cs.error ? `The checks stopped: ${cs.error}`
    : p.passed === 5 && cs.agree ? `All five at ${fmtClock(p.rows[4].at)}, against X Layer block ${fmtN(cs.agree.block)}.`
    : `Checking channel ${cs.channel} through ${OPS}…`;
}

/** 正 and its five checks: each check writes one stroke, in stroke order, once it has returned */
function zhengBlock(getCs, { size = 'm', title = 'Checked in this browser', gloss = true, tier = true } = {}) {
  const cv = h('canvas', { class: 'zheng-cv' });
  const items = CHECK_IDS.map((id, i) => h('li', { class: 'zk wait' }, h('span', { class: 'zn', 'aria-hidden': 'true' }, String(i + 1)), h('span', { class: 'zt' }, CHECK_NAMES[id]), h('span', { class: 'zs sr' }, ' (waiting)'), h('span', { class: 'zp' })));
  const when = h('p', { class: 'zwhen' });
  const el = h('section', { class: `zheng zheng-${size}`, 'aria-live': 'polite' },
    h('div', { class: 'zg' }, cv, h('span', { class: 'sr' }, '正')),
    h('div', { class: 'zb' }, title ? h('h2', { class: 'ztitle' }, title) : null, h('ol', { class: 'zl' }, items), when,
      tier ? gatewayNote() : null,
      gloss ? h('p', { class: 'zgloss' }, h('span', { lang: 'zh-Hans', class: 'han-inline' }, '正'), ' (zhèng) is written in five strokes, one per check: the Chinese tally of five, and the first character of ', h('span', { lang: 'zh-Hans', class: 'han-inline nowrap' }, '正版'), ', a genuine copy.') : null));
  const z = new Zheng(cv);
  let shown = -1;
  const update = () => {
    const cs = getCs(), p = progressOf(cs);
    z.set(p.passed, p.failed, { animate: shown >= 0, stalled: p.stalled });
    shown = p.passed;
    p.rows.forEach((r, i) => {
      const li = items[i], cls = `zk ${r.state}${i === p.passed && r.state !== 'bad' && r.state !== 'unreach' ? ' next' : ''}`;
      if (li.className !== cls) li.className = cls;
      li.querySelector('.zs').textContent = r.state === 'ok' ? ' (passed)' : r.state === 'bad' ? ' (did not pass)' : r.state === 'unreach' ? ' (could not check right now)' : ' (waiting)';
      const want = r.state === 'ok' ? proofOf(cs, r.id) : r.state === 'bad' ? `did not pass: ${r.detail}` : r.state === 'unreach' ? `X Layer did not answer: ${r.detail}` : '';
      const zp = li.querySelector('.zp');
      if (zp.textContent !== want) zp.textContent = want;
    });
    const t = whenText(cs, p);
    if (when.textContent !== t) when.textContent = t;
  };
  return { el, update, destroy: () => z.destroy() };
}

// ---------- layout ----------
function header(r) {
  const landing = r.view === 'home' && !r.chan && isLanding(), P = r.prefix || '';
  const items = [...(landing ? [] : [[P || '/', 'Releases']]), [`${P}/check`, 'Check a file'], ['/how', 'How it works']];
  const nav = (cls) => h('nav', { class: cls, 'aria-label': 'Main' }, items.map(([p, t]) => link(p, { 'aria-current': r.key === p ? 'page' : null }, t)), h('a', { href: REPO_URL, target: '_blank', rel: 'noopener', class: 'nav-src' }, 'Source', extSvg()));
  return h('header', { class: 'top' },
    h('a', { class: 'skip', href: '#main', onclick: (e) => { e.preventDefault(); document.getElementById('main')?.focus(); } }, 'Skip to content'),
    h('div', { class: 'top-in' },
      link('/', { class: 'brand', 'aria-label': 'Unswappable, home' }, markSvg(), h('span', { class: 'word' }, 'Unswappable')),
      nav('nav'),
      h('details', { class: 'menu' }, h('summary', { 'aria-label': 'Menu' }, svg('<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8.5h16M4 15.5h11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>')), nav('menu-nav'))));
}

const GATEWAY_TEXT = 'You opened TapeKit’s gateway tier (used by in-app and some private browsers): the page’s own files were checked by the gateway, not by your browser. The checks on this page still ran here; to rule out the gateway, open this address in a normal browser window, or run the command at the foot of this page.';
function tierNote() {
  const t = S.here.tier;
  if (t === 'browser') return h('p', { class: 'tier ok' }, 'This page’s own files were also checked against X Layer by TapeKit in your browser before it ran.');
  if (t === 'gateway') return h('p', { class: 'tier warn' }, GATEWAY_TEXT.replace('the command at the foot of this page', 'the command above'));
  if (t === 'loading') return h('p', { class: 'tier warn' }, 'This browser could not confirm that TapeKit checked this page’s own files before it ran. The checks on this page ran in your browser; to rule out the page itself, run the command above.');
  return h('p', { class: 'tier warn' }, 'This copy of the page is not served by TapeKit, so its own code was not checked against X Layer. The checks on this page ran in your browser; to rule out the page itself, run the command above.');
}
/** on the gateway tier the note also stands beside the checks, where a visitor reads them, not only in the footer */
const gatewayNote = () => (S.here.tier === 'gateway' ? h('p', { class: 'tier warn up' }, h('strong', {}, 'Gateway tier. '), GATEWAY_TEXT.replace(/^You opened TapeKit’s gateway tier \(used by in-app and some private browsers\): /, 'You opened this page through TapeKit’s gateway (in-app and some private browsers do): ')) : null);

function footer(r = {}) {
  const cmd = `git clone ${REPO_URL} && cd unswappable && npm install && node bin/unswappable.mjs verify ${r.chan || S.here.channel || '<channel>'}`;
  return h('footer', { class: 'foot' }, h('div', { class: 'foot-in' },
    h('div', { class: 'foot-cli' }, h('h2', {}, 'Check it without this page'), h('p', {}, 'From your own terminal, with no key and no wallet:'), cmdLine(cmd), tierNote()),
    h('div', { class: 'foot-meta' },
      h('p', { class: 'foot-mark' }, markSvg(), h('span', {}, 'Unswappable')),
      h('p', {}, 'Pages and records are bytes on X Layer, served by TapeKit. Files are on TapeRelay, checked block by block.'),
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
  app.append(footer(r));
  view.update();
}
/** the channel a view shows: this page's own, or one it features (#/c/<channel>), whose checks this tab runs once */
function viewChannel(r) {
  if (!r.chan) return { own: true, prefix: '', channel: S.own.channel, cs: () => S.own };
  return { own: false, prefix: r.prefix, channel: r.chan, cs: () => featuredState(r.chan) };
}
function makeView(r) {
  const vc = viewChannel(r);
  // the landing keeps its structure whatever X Layer answers: its hero says what went wrong in place
  const state = () => {
    if (fatal() && !(r.view === 'home' && !r.chan && isLanding())) return 'host';
    if (!r.chan || r.view === 'how') return 'ok';
    const cs = vc.cs();
    return cs === false ? 'stranger' : cs && cs.error && !cs.index ? 'chan' : 'ok';
  };
  const make = (st) => (st === 'host' ? errorView(() => S.own) : st === 'chan' ? errorView(vc.cs) : st === 'stranger' ? strangerView(r)
    : r.view === 'release' ? releaseView(r.version, r.focus, vc) : r.view === 'check' ? checkView(vc) : r.view === 'how' ? howView() : homeView(r, vc));
  let was = state(), inner = make(was);
  const el = h('div', { class: 'view' }, inner.el);
  return {
    el,
    update() { const st = state(); if (st !== was) { inner.destroy?.(); inner = make(st); was = st; clear(el).append(inner.el); } inner.update(); },
    destroy() { inner.destroy?.(); },
  };
}

/** a #/c/ link to a channel this page does not feature: it is not shown here, only on its own site */
function strangerView(r) {
  const el = h('section', { class: 'error-view' }, h('div', { class: 'err-copy' },
    h('h1', {}, 'This page shows only the channels it features.'),
    h('p', { class: 'err-why' }, `Channel ${r.chan} is not one of them, so nothing from it is shown here.`),
    h('p', { class: 'lede' }, 'Every channel has its own site, read from its own container on X Layer. ', ownSiteLink(r.chan, (r.key || '').replace(r.prefix, '') || '/'), '.'),
    h('div', { class: 'cta' }, link('/', { class: 'btn ghost' }, 'Back to Unswappable'))));
  return { el, update() { setTitle('Not shown here'); } };
}
const fatal = () => !!(S.own.error && !S.own.index);

// ---------- the error state: 正 stops at the check that did not pass ----------
function errorView(getCs = () => S.own) {
  const z = zhengBlock(getCs, { size: 'l', title: 'The checks that ran', gloss: false });
  const h1 = h('h1', {}), why = h('p', { class: 'err-why' }), lede = h('p', { class: 'lede' });
  const el = h('section', { class: 'error-view' },
    h('div', { class: 'err-copy' }, h1, why, lede,
      h('div', { class: 'cta' }, h('button', { type: 'button', class: 'btn primary', onclick: () => location.reload() }, tipSvg(), h('span', {}, 'Check again')), link('/how', { class: 'btn ghost' }, 'How the checks work'))),
    z.el);
  const put = (node, t) => { if (node.textContent !== t) node.textContent = t; };
  return {
    el,
    update() {
      z.update();
      const cs = getCs() || S.own, e = String(cs.error || ''), sentence = `${e.charAt(0).toUpperCase()}${e.slice(1)}${/[.!?]$/.test(e) ? '' : '.'}`;
      if (cs.unreachable) {
        // nothing failed to match: the page simply could not ask X Layer, so it claims nothing
        put(h1, 'Can’t reach X Layer right now.');
        put(why, 'So nothing here is marked checked: this page can’t check the channel until X Layer answers.');
        put(lede, `The last answer was: ${sentence} Try again in a minute. If it keeps failing, X Layer’s operators may be out of reach from this network.`);
        setTitle('Can’t reach X Layer right now');
      } else {
        put(h1, 'This channel could not be checked.');
        put(why, sentence);
        put(lede, 'Nothing on this page is shown as checked. Try again in a minute. If it keeps failing, the channel may not exist, or it no longer matches its record on X Layer.');
        setTitle('This channel could not be checked');
      }
    },
    destroy: z.destroy,
  };
}

function homeView(r = {}, vc = viewChannel(r)) {
  // decided by the address, never by what X Layer answers later, so the first paint is the final structure
  const inner = !r.chan && isLanding() ? landingView(r) : channelHome(r, vc);
  return { el: h('div', { class: 'home' }, inner.el), update: () => inner.update(), destroy: () => inner.destroy?.() };
}

// ---------- the live hero: a real release, checked in place, block by block ----------
/** the file a channel's latest release offers this device, or its largest file */
function heroFile(cs) {
  const l = latestEntry(cs), x = l && cs.releases.get(l.version);
  if (!x) return null;
  const { pick } = suggest(x.release.files, S.device);
  return { entry: l, x, f: pick || [...x.release.files].sort((a, b) => b.size - a.size)[0], suggested: !!pick };
}

/** fan one download out to several strokes (the hero and the practice strip ink together) */
function fan(...ss) {
  const all = () => ss.filter(Boolean);
  const each = (m) => (...a) => all().forEach((s) => s[m](...a));
  return { get o() { return all()[0].o; }, setChecked: each('setChecked'), setBlocks: each('setBlocks'), reset: each('reset'), setActive: each('setActive'), setPending: each('setPending'), setCut: each('setCut'), addWrong: each('addWrong'), addMark: each('addMark') };
}

/** the hero fills itself only where that costs the visitor nothing they would notice: a wide screen on a fast line */
function autoFillAllowed() {
  try {
    if (!matchMedia('(min-width: 900px)').matches) return false;
    const c = navigator.connection;
    return !c || (c.effectiveType === '4g' && !c.saveData);
  } catch { return false; }
}

/**
 * The five checks as one compact strip under the hero: each check a short ink mark that fills once it has returned,
 * dashed when X Layer could not be asked, amber when it did not pass. The proof each check produced is its tooltip here,
 * and in full on the release page and on How it works.
 */
function checkStrip(getCs, { label }) {
  const items = CHECK_IDS.map((id, i) => h('li', { class: 'zk wait' }, h('span', { class: 'cs-m', 'aria-hidden': 'true' }), h('span', { class: 'zn', 'aria-hidden': 'true' }, String(i + 1)), h('span', { class: 'zt' }, CHECK_NAMES[id]), h('span', { class: 'zs sr' }, ' (waiting)')));
  const when = h('span', { class: 'zwhen' }, whenText(null, null));
  const el = h('section', { class: 'cstrip', 'aria-live': 'polite' },
    h('p', { class: 'cs-head' }, h('strong', { class: 'cs-title' }, label), ' ', when),
    h('ol', { class: 'cs-list' }, items), gatewayNote());
  return {
    el,
    passed: () => progressOf(getCs()).passed === 5,
    update() {
      const cs = getCs(), p = progressOf(cs);
      p.rows.forEach((r, i) => {
        const li = items[i], cls = `zk ${r.state}${i === p.passed && r.state !== 'bad' && r.state !== 'unreach' ? ' next' : ''}`;
        if (li.className !== cls) li.className = cls;
        const zs = li.querySelector('.zs'), s = r.state === 'ok' ? ' (passed)' : r.state === 'bad' ? ' (did not pass)' : r.state === 'unreach' ? ' (could not check right now)' : ' (waiting)';
        if (zs.textContent !== s) zs.textContent = s;
        const tip = r.state === 'ok' ? proofOf(cs, r.id) : r.state === 'bad' ? `did not pass: ${r.detail}` : r.state === 'unreach' ? `X Layer did not answer: ${r.detail}` : '';
        if ((li.getAttribute('title') || '') !== tip) { if (tip) li.setAttribute('title', tip); else li.removeAttribute('title'); }
      });
      const t = whenText(cs, p);
      if (when.textContent !== t) when.textContent = t;
    },
  };
}

/**
 * The hero, composed like the link card: the headline first, then the latest release's file as one stroke across the
 * page with its blocks under it, one line saying what that stroke is and what is happening to it, the lede, the two
 * actions, and the five checks as a strip. Its words and layout are drawn at once (index.html holds the same), and
 * only the live parts change. Until X Layer has named the release the primary waits, visibly, and a click is held
 * until it can go to the release; it never goes anywhere else.
 * auto: on a wide screen and a fast line the stroke fills itself with checked bytes once the five checks have passed
 * (nothing is saved); elsewhere it waits for "Fill it now", which says what it costs.
 */
function liveHero(getCs, { label, head, body, hold = false, auto = false }) {
  const strip = checkStrip(getCs, { label });
  const cap = h('p', { class: 'hl-cap' });
  const wrap = h('div', { class: 'hl-file' });
  const status = h('div', { class: 'dl-status hl-status', 'aria-live': 'polite' });
  const fillBtn = h('button', { type: 'button', class: 'hl-fill', hidden: true }, tipSvg(), h('span', { class: 'hl-fill-k' }, 'Fill it now'), h('span', { class: 'hl-fill-v' }));
  const cancel = h('button', { type: 'button', class: 'hl-cancel', hidden: true }, 'Cancel');
  const HOLD = 'Opening the release as soon as X Layer names it…';
  const wait = h('p', { class: 'hl-wait', id: 'hl-wait', 'aria-live': 'polite' }, hold ? HOLD : 'Reading the release on X Layer…');
  // a real link from the first paint: before this script has a destination it points at #/watch, which this home
  // honours as soon as the release is known (so even a click made before the script ran is kept, never lost)
  const primary = h('a', { class: 'btn primary waiting', href: '#/watch', 'aria-describedby': 'hl-wait' }, tipSvg(), h('span', {}, 'Watch a release check itself'));
  const retry = h('button', { type: 'button', class: 'btn ghost sm', hidden: true, onclick: () => location.reload() }, 'Check again');
  const el = h('section', { class: 'hero-live' },
    h('div', { class: 'hl-head' }, head),
    wrap,
    h('div', { class: 'hl-line' }, cap, h('div', { class: 'hl-state' }, fillBtn, status, cancel)),
    h('div', { class: 'hl-body' }, body),
    h('div', { class: 'hl-act' }, h('div', { class: 'cta' }, primary, link('/check', { class: 'btn ghost' }, 'Check a file')), wait, retry),
    strip.el);
  const self = { el, file: null, stroke: null, extra: null, ui: null, onFile: null };
  const put = (node, t) => { if (node.textContent !== t) node.textContent = t; };
  // decided once, when the file is drawn: the line's promise (it fills by itself, or Fill it now) never changes after
  let target = null, held = hold, autoTried = false, autoMode = false;
  primary.addEventListener('click', (e) => {
    if (target) return;                         // the release's own address by now: the browser follows it
    e.preventDefault();                         // hold the click here instead of changing the route
    if (getCs()?.error || S.own.error) return;  // nothing to open; the line under the button says why
    held = true;
    put(wait, HOLD);
  });
  // a held click arrived through the address (#/watch): it becomes the plain home again, so Back does not re-open it
  if (hold) { try { history.replaceState(null, '', `${location.pathname}${location.search}#/`); } catch { /* sandboxed frame */ } }
  const build = (hf, cs) => {
    const { f, x, entry } = hf, n = blocksOf(f.size), narrow = PHONE.matches;
    const cv = h('canvas', { class: 'hl-cv' });
    clear(wrap).append(cv);
    // the waiting stroke is a deliberate drawing, not a placeholder: a darker, firmer trace of the record's outline
    self.stroke = new Stroke(cv, strokeOf(f.sha256), { blocks: n, joints: exactJoints(f.size), ticks: narrow ? 'ticks' : 'numbers', seams: true, fill: narrow ? 0.9 : 0.86, wet: narrow ? 26 : 48, pad: [0, 0], wrongBand: 0, trace: 'ink2', line: 1.9, tone: 30 });
    clear(cap).append(h('strong', {}, f.name), ' ', h('span', { class: 'hl-meta' }, `${fmtBytes(f.size)} in ${plural(n, 'block')}, from `, h('a', { href: releaseHref(cs, entry.version, 'download') }, x.release.title), `, recorded in block ${fmtN(entry.block)}.`));
    put(fillBtn.querySelector('.hl-fill-v'), ` · ${fmtBytes(f.size)}, nothing is saved`);
    fillBtn.setAttribute('aria-label', `Fill it now: download and check ${f.name}, ${fmtBytes(f.size)}, in this browser. Nothing is saved.`);
    const strokes = () => fan(self.stroke, self.extra);
    // checked in place: the same download as the release page's, gated on the release's record, never saved unasked
    self.ui = downloadUI(f, { get o() { return self.stroke.o; }, ...Object.fromEntries(['setChecked', 'setBlocks', 'reset', 'setActive', 'setPending', 'setCut', 'addWrong', 'addMark'].map((k) => [k, (...a) => strokes()[k](...a)])) }, status, [fillBtn], cancel, {
      autoSave: false,
      note: 'nothing is saved',
      gate: () => recordGate(cs, entry.version),
      after: () => [h('a', { class: 'btn ghost sm', href: releaseHref(cs, entry.version, 'download') }, 'Open the release')],
      onEnd: (ok) => { fillBtn.hidden = ok; },
    });
    fillBtn.onclick = () => self.ui.run('real');
    autoMode = auto && autoFillAllowed();
    fillBtn.hidden = autoMode;
    // on a wide screen and a fast line the stroke fills by itself: the line says when, and that nothing is saved
    if (!fillBtn.hidden) return self.onFile?.(hf);
    clear(status).append(h('p', { class: 'st hint' }, 'It fills in this browser, block by block, once the five checks below have passed. Nothing is saved.'));
    self.onFile?.(hf);
  };
  self.update = () => {
    strip.update();
    const cs = getCs(), l = latestEntry(cs);
    // ready once X Layer has named the release (its index checked out) and its record file has been read and checked,
    // so the release page it opens can draw at once; until then a click is held, never sent anywhere else
    if (!target && l && checkOf(cs, 'index')?.state === 'ok' && cs.releases.has(l.version)) {
      // X Layer has named the release (its index checked out): the button now opens it, and starts its check there
      target = releaseHref(cs, l.version, 'watch');
      primary.href = target;
      primary.removeAttribute('aria-describedby');
      primary.classList.remove('waiting');
      put(wait, '');
      if (held) { held = false; location.assign(target); }
    }
    if (!target) {
      const bad = cs?.error ? cs : S.own.error ? S.own : null;
      if (bad) { held = false; put(wait, bad.unreachable ? NO_REACH : `The release could not be read: ${bad.error}`); retry.hidden = false; }
      else if (cs?.index && !l) put(wait, 'No release is recorded here yet.');
      else if (l && checkOf(cs, 'releases')?.state === 'bad' && !cs.releases.has(l.version)) put(wait, 'The latest release’s record did not check out, so it is not opened from here.');
      else if (!cs && S.own.index && !S.own.index.featured?.length) put(wait, 'No release is featured here yet.');
    }
    // the record the button's release page shows is checked here already, so that page opens with it
    if (cs && l && cs.releases.has(l.version)) recordOf(cs, l.version);
    if (!self.file && cs && l && cs.releases.has(l.version) && S.device !== undefined) {
      const hf = heroFile(cs);
      if (hf) { self.file = hf; build(hf, cs); }
    }
    // the hero ends in ink: once the five checks have passed, a wide screen on a fast line fills it with checked bytes
    if (autoMode && !autoTried && self.ui && strip.passed()) { autoTried = true; self.ui.run('real'); }
  };
  self.destroy = () => { self.ui?.stop(); self.stroke?.destroy(); self.extra?.destroy?.(); };
  self.run = () => { self.ui?.run('real'); };
  return self;
}

// ---------- the product landing: four movements ----------
// EmEditor, December 2025: the SHA-256 Emurasoft published for the genuine emed64_25.4.3.msi, and one trojanized
// emed64_25.4.3.msi from ReversingLabs' indicators. Both are quoted from their sources, not computed here.
const EMED = {
  genuine: 'e5f9c1e9b586b59712cefa834b67f829ccbed183c6855040e6d42f0c0c3fcb3e',
  trojan: '4bea333d3d2f2a32018cd6afe742c3b25bfcc6bfe8963179dad3940305b13c98',
  src: { emurasoft: 'https://www.emeditor.com/general/important-security-incident-notice-regarding-the-emeditor-installer-download-link/', ms: 'https://techcommunity.microsoft.com/t5/microsoft-security-experts-blog/when-trust-becomes-the-attack-vector-analysis-of-the-emeditor/ba-p/4499552', rl: 'https://www.reversinglabs.com/blog/emeditor-supply-chain-compromise' },
};
const ALSO = [
  ['JDownloader', 'May 2026', 'https://securityaffairs.com/191920/malware/official-jdownloader-site-served-malware-to-windows-and-linux-users.html'],
  ['Xubuntu', 'October 2025', 'https://www.bitdefender.com/en-us/blog/hotforsecurity/xubuntu-hacked-malware-download-iso'],
  ['RVTools', 'May 2025', 'https://www.helpnetsecurity.com/2025/05/19/rvtools-installer-malware/'],
];

function landingView(r = {}) {
  // before the product channel has named the channel it features, 正 shows the product channel's own checks, so a
  // failure there (X Layer out of reach) is visible in the hero instead of a blank
  const hero = liveHero(() => S.feat || (S.own.error ? S.own : null), { label: 'The mirror, checked in this browser', hold: !!r.watch, auto: true, head: [h('h1', {}, LANDING_H1)], body: [h('p', { class: 'lede' }, LANDING_LEDE)] });
  const split = splitMovement();
  const strip = stripMovement(hero);
  const pub = publishMovement();
  hero.onFile = (hf) => strip.attach(hf);
  const el = h('div', { class: 'landing' }, hero.el, split.el, strip.el, pub.el);
  return {
    el,
    update() { hero.update(); strip.update(); pub.update(); setTitle('Unswappable: releases nobody can swap'); },
    destroy() { hero.destroy(); split.destroy(); strip.destroy(); },
  };
}

/** One download button, two files: the genuine MSI fills the record's outline, the trojanized one draws another stroke */
function splitMovement() {
  const a = h('canvas', { class: 'pair-cv' }), b = h('canvas', { class: 'pair-cv' });
  const record = strokeOf(EMED.genuine);
  const sa = new Stroke(a, record, { blocks: 1, fill: 0.78, lazy: true, wet: 40 });
  const sb = new Stroke(b, record, { blocks: 1, fill: 0.78, lazy: true });
  // the administrators' file is the genuine one, and its SHA-256 equals the published one, so it fills the outline
  if (EMED.genuine === record.key) sa.setChecked(1, { animate: false });
  // everyone else's file has another SHA-256: its own stroke lies over the outline, refused
  if (EMED.trojan !== record.key) sb.setForeign(strokeOf(EMED.trojan));
  const el = h('section', { class: 'mv mv-split' },
    h('h2', {}, 'One download button. Two files.'),
    h('p', { class: 'mv-lede' }, 'EmEditor’s site, 19 to 22 December 2025. Microsoft: “Authenticated administrators were served the legitimate EmEditor MSI. Unauthenticated public visitors were redirected to a trojanized MSI.”'),
    h('div', { class: 'pair' },
      h('figure', { class: 'pair-a' }, a, h('figcaption', {}, h('strong', {}, 'Signed-in administrators'), ' got the legitimate MSI. Its SHA-256 is the one Emurasoft published, so it fills the outline.', h('code', { class: 'pair-sha', title: EMED.genuine }, shortHash(EMED.genuine, 8)))),
      h('figure', { class: 'pair-b' }, b, h('figcaption', {}, h('strong', {}, 'Everyone else'), ' got a trojanized MSI with the same name. Its bytes draw another stroke, so it can’t fill the outline.', h('code', { class: 'pair-sha', title: EMED.trojan }, shortHash(EMED.trojan, 8))))),
    h('p', { class: 'mv-close' }, 'Here every visitor reads one record from X Layer, and the browser refuses any block that doesn’t match it.'),
    h('p', { class: 'src' }, 'Sources: ', ext(EMED.src.emurasoft, 'Emurasoft'), ', ', ext(EMED.src.ms, 'Microsoft'), ', ', ext(EMED.src.rl, 'ReversingLabs'), '. The same thing happened to ', ALSO.map(([n, when, u], i) => [i ? (i === ALSO.length - 1 ? ' and ' : ', ') : '', ext(u, n), ` (${when})`]), '.'));
  return { el, destroy() { sa.destroy(); sb.destroy(); } };
}

/** 双钩填墨, the live strip: one practice cell per block of the hero's file, filling as the hero's check runs */
function stripMovement(hero) {
  const slot = h('div', { class: 'strip-slot' });
  const cap = h('p', { class: 'strip-cap' });
  const fillBtn = h('button', { type: 'button', class: 'linkish', hidden: true, onclick: () => { hero.el.scrollIntoView?.({ behavior: 'smooth', block: 'start' }); hero.run(); } }, 'Fill it now');
  let stroke = null;
  const el = h('section', { class: 'mv mv-strip' },
    h('div', { class: 'strip-head' }, h('p', { class: 'han-big', lang: 'zh-Hans' }, '双钩填墨'), h('h2', {}, 'Trace the outline. Then fill it with ink.')),
    h('p', { class: 'mv-lede' }, h('em', {}, 'Shuānggōu tiánmò'), ' is how an exact copy of a master’s writing is made. Here the outline is the record on X Layer, and your browser fills it one checked block at a time. When no grey is left, the file is the one recorded: ', h('span', { lang: 'zh-Hans', class: 'han-inline' }, '白纸黑字'), ', in black and white.'),
    slot, h('p', { class: 'strip-foot' }, cap, ' ', fillBtn));
  return {
    el,
    attach(hf) {
      const { f } = hf, n = blocksOf(f.size), J = exactJoints(f.size);
      const cv = h('canvas', { class: 'strip-cv' });
      const cells = h('div', { class: 'cells', style: `grid-template-columns:${J.slice(1).map((j, k) => `${((j - J[k]) * 100).toFixed(3)}fr`).join(' ')}` }, Array.from({ length: n }, (_, k) => h('span', { class: 'cell' }, h('span', { class: 'cell-n' }, String(k + 1)))));
      clear(slot).append(h('div', { class: 'cells-wrap' }, cells, cv));
      stroke = new Stroke(cv, { ...strokeOf(f.sha256), span: 1 }, { blocks: n, joints: J, seams: true, fill: 0.72, wet: 28 });
      hero.extra = stroke;
      clear(cap).append(`${f.name}: one cell per 1 MiB block, the last as short as the file’s tail.`);
      fillBtn.hidden = false;
    },
    update() {},
    destroy() { stroke?.destroy(); },
  };
}

/** For publishers: one line, one command; and the mirror's own record as the proof of use */
function publishMovement() {
  const proof = h('p', { class: 'proof' });
  const el = h('section', { class: 'mv mv-pub' },
    h('p', { class: 'eyebrow' }, 'For publishers'),
    h('h2', {}, 'Publish your own releases with one command.'),
    cmdLine('node bin/unswappable.mjs publish ./dist --version v1.2.3 --checksums https://example.org/my-tool/v1.2.3/SHA256SUMS'),
    h('p', { class: 'mv-lede' }, 'Nothing is published unless every file equals the checksums you already publish. ', link('/how', {}, 'A dry run with no key, opening a channel, the GitHub Action and the limits'), ' are on How it works.'),
    proof);
  return {
    el,
    update() {
      const cs = S.feat;
      if (!cs || checkOf(cs, 'releases')?.state !== 'ok') return;
      const rels = [...cs.releases.values()];
      const files = rels.flatMap((x) => x.release.files);
      const equal = files.filter((f) => f.publisherSha256 && f.publisherSha256.value === f.sha256).length;
      const t = `In use: ${S.featName || cs.index.name} holds ${plural(rels.length, 'release')} and ${plural(files.length, 'file')} on X Layer, ${equal === files.length ? 'every one' : `${equal} of them`} equal to the SHA-256 its publisher published. `;
      if (!proof.dataset.t || proof.dataset.t !== t) { proof.dataset.t = t; clear(proof).append(t, ext(PROOF_URL, 'The proof log', extSvg()), '.'); }
    },
  };
}

// ---------- a channel's own home: the mirror ----------
function channelHome(r = {}, vc = viewChannel(r)) {
  // the channel's own name comes from its record: its line is held empty (not a placeholder sentence) until X Layer answers
  const title = h('h1', { class: 'ch-title', 'aria-busy': 'true' });
  const about = h('p', { class: 'lede ch-about' });
  const mirror = h('div', { class: 'mirror-slot' });
  const via = vc.own ? null : h('p', { class: 'via' }, `Shown inside Unswappable’s page, checked in this browser. `, ownSiteLink(vc.channel, '/'));
  const hero = liveHero(() => vc.cs() || null, { label: 'This channel, checked in this browser', hold: !!r.watch, head: [h('p', { class: 'eyebrow' }, `Channel ${vc.channel || ''}`), title], body: [via, mirror, about] });
  const hist = h('ol', { class: 'history' });
  const histBand = h('section', { class: 'mv history-band', hidden: true }, h('h2', {}, 'Every release, in order'), h('p', { class: 'mv-lede' }, 'Each record is an outline drawn from its SHA-256. It fills once this browser has checked it against X Layer, and each release names the one before it.'), hist);
  const rows = new Map();
  return {
    el: h('div', { class: 'channel-home' }, hero.el, histBand),
    update() {
      hero.update();
      const cs = vc.cs(), ix = cs?.index;
      setTitle(ix ? `${ix.name}${vc.own ? '' : ` (channel ${vc.channel})`} on Unswappable` : 'Checking a channel on Unswappable');
      if (!ix) return;
      if (title.textContent !== ix.name) { title.textContent = ix.name; title.removeAttribute('aria-busy'); }
      if (ix.about && about.textContent !== ix.about) about.textContent = ix.about;
      const m = mirrorNote(ix);
      if (m && !mirror.firstChild) mirror.append(m);
      const sorted = [...ix.releases].sort((a, b) => b.block - a.block);
      histBand.hidden = sorted.length === 0;
      for (const e of sorted) {
        let r = rows.get(e.version);
        if (!r) {
          const cv = h('canvas', { class: 'hist-cv' });
          const state = h('span', { class: 'hstate' }, 'checking');
          const li = h('li', { class: 'hist' }, cv, h('div', { class: 'hist-meta' }, h('h3', {}, link(`${vc.prefix}/r/${e.version}`, {}, e.version)), h('p', {}, `Recorded ${fmtDay(e.publishedAt)} in block ${fmtN(e.block)}. `, state)));
          const stroke = new Stroke(cv, strokeOf(e.sha256), { blocks: 1, ticks: 'none', fill: 0.82, lazy: true });
          r = { li, stroke, state, inked: false };
          rows.set(e.version, r);
          hist.append(li);
        }
        const ok = cs.releases.has(e.version), c3 = checkOf(cs, 'releases');
        if (ok && !r.inked) { r.inked = true; r.stroke.setChecked(1); r.state.textContent = 'Record checked in this browser.'; r.li.classList.add('ok'); }
        if (!ok && c3?.state === 'bad' && !r.bad) { r.bad = true; r.state.textContent = 'This record did not check out.'; r.li.classList.add('bad'); r.stroke.setCut(0); }
        if (!ok && (c3?.state === 'unreach' || (cs.unreachable && !c3)) && !r.lost) { r.lost = true; r.state.textContent = 'Not checked: X Layer did not answer just now.'; }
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

const detected = detectDevice().then((d) => { S.device = d; }).catch(() => { S.device = null; });

/**
 * A release page. Its head is drawn at once from the address (the version is the headline and never changes); the
 * channel's name, the record and the files fill in as X Layer answers. focus: 'download' focuses the suggested file's
 * button; 'watch' starts that file's checked download on arrival, without saving it unless asked.
 */
function releaseView(version, focus, vc = viewChannel({})) {
  const strokes = [];
  const put = (node, t) => { if (node.textContent !== t) node.textContent = t; };
  const crumb = link(vc.prefix || '/', {}, 'All releases');
  // shown inside this page: say which channel it is, and where its own site is
  const viaName = h('span', {}, '');
  const via = vc.own ? null : h('p', { class: 'via' }, h('strong', {}, `Channel ${vc.channel}`), viaName, '. Shown inside Unswappable’s page, checked in this browser. ', ownSiteLink(vc.channel, `/r/${version}`));
  const mirrorSlot = h('div', { class: 'mirror-slot' });
  const sub = h('p', { class: 'rel-sub' }, 'Reading this release’s record on X Layer…');
  const rec = h('div', { class: 'record', 'aria-live': 'polite' }, h('p', { class: 'rk' }, 'The X Layer record'), h('p', { class: 'rv wait' }, 'Reading the transaction that wrote this release…'));
  const pubSlot = h('div', { class: 'pub-slot' });
  const leadSlot = h('div', { class: 'rel-lead' });
  const head = h('section', { class: 'rel-head' },
    h('div', { class: 'rel-title' }, h('p', { class: 'crumb' }, crumb), via, h('h1', {}, version), mirrorSlot, sub, leadSlot),
    h('aside', { class: 'rel-side' }, rec, pubSlot, gatewayNote()));
  const body = h('div', { class: 'rel-body' });
  const el = h('div', { class: 'release' }, h('div', { class: 'release-in' }, head, body));
  let built = null, recKey = '', devicePending = true, watched = false;
  Promise.race([detected, new Promise((r) => setTimeout(r, 400))]).then(() => { devicePending = false; changed(); });
  const card = recordCard(version, rec);
  return {
    el,
    update() {
      const cs = vc.cs() || null, ix = cs?.index, x = cs?.releases.get(version);
      if (!vc.own && cs) put(viaName, channelName(cs) ? `, ${channelName(cs)}` : '');
      if (!cs) { setTitle(`${version} on Unswappable`); return; }
      if (ix) { put(crumb, ix.name); if (!mirrorSlot.firstChild) { const m = mirrorNote(ix); if (m) mirrorSlot.append(m); } }
      if (!built) {
        const listed = ix?.releases?.some((e) => e.version === version), c3 = checkOf(cs, 'releases');
        const msg = !ix ? (cs.error ? (cs.unreachable ? NO_REACH : `This channel could not be checked: ${cs.error}`) : 'Reading the channel on X Layer…')
          : !listed ? 'This channel has no release with that version.'
          : !x && c3?.state === 'bad' ? 'This release’s record did not check out, so nothing from it is shown here.'
          : !x && (c3?.state === 'unreach' || cs.unreachable) ? NO_REACH
          : 'Reading this release’s record on X Layer…';
        put(sub, msg);
        if (!x) { if (listed === false || (ix && !x && (c3?.state === 'bad' || c3?.state === 'unreach' || cs.unreachable))) card.none(msg); }
        setTitle(`${version} on Unswappable`);
        if (!x || devicePending) return;
        const { release } = x, up = release.source?.url ? upstreamLink(release.source.url) : null;
        clear(sub).append(...[`${release.title}, published to this channel on ${fmtDay(release.publishedAt)}.`, up ? [' Upstream: ', up, '.'] : []].flat());
        const pb = publisherBlock(release);
        if (pb) pubSlot.append(pb);
        built = buildRelease(cs, x, strokes);
        if (built.top) leadSlot.append(built.top);
        body.append(built.el);
        if (focus) requestAnimationFrame(() => {
          const b = built.lead?.button;
          if (b) { const q = b.getBoundingClientRect(); if (q.top < 0 || q.bottom > innerHeight) b.scrollIntoView({ block: 'center' }); b.focus({ preventScroll: true }); }   // scroll only when the button is out of sight, so the page's head stays in view
        });
      }
      built.update();
      card.update(cs, x);
      if (focus === 'watch' && !watched && built.lead) { watched = true; built.lead.ui.run('real', { save: false }); }
      setTitle(`${x.release.title}${vc.own ? '' : ` · channel ${vc.channel}`} on Unswappable`);
    },
    destroy() { for (const s of strokes) s.destroy(); built?.destroy?.(); },
  };
}

/**
 * The X Layer record card: what checkRecord found, then the receipt itself, decoded, as X Layer returned it to this
 * browser (the proof does not depend on an explorer), then the explorers as second witnesses. If X Layer could not be
 * asked, it says so and claims nothing; only a record that was read and differs "did not check out".
 */
function recordCard(version, rec) {
  let key = '', rx = null, rxBody = null;
  const put = (...kids) => clear(rec).append(h('p', { class: 'rk' }, 'The X Layer record'), ...kids);
  const self = {
    none(msg) { if (key !== 'none:' + msg) { key = 'none:' + msg; put(h('p', { class: 'rv wait' }, msg)); } },
    update(cs, x) {
      const p = recordOf(cs, version), r = p?.result;
      const k = !r ? 'wait' : r.ok ? 'ok' : r.unreachable ? `lost:${r.at}` : 'bad';
      if (k !== key) {
        key = k;
        if (!r) put(h('p', { class: 'rv wait' }, 'Reading the transaction that wrote this release…'));
        else if (r.ok) {
          rxBody = h('div', { class: 'rx-body' }, h('p', { class: 'rx-wait' }, 'Reading the receipt from X Layer…'));
          rx = h('details', { class: 'receipt' }, h('summary', {}, 'The receipt, as X Layer returned it to this browser'), rxBody);
          put(
            h('p', { class: 'rv' }, 'Recorded in block ', ext(explorerBlock(r.block), fmtN(r.block)), ' by transaction ', ext(okxExplorerTx(r.tx), h('code', {}, shortHash(r.tx, 6))), '.'),
            h('p', { class: 'rt' }, `${fmtWhen(r.time)}, and never rewritten since. Checked in this browser at ${fmtClock(r.at)}.`),
            h('p', { class: 'rmeta' }, `Channel ${cs.ch.channel}, container `, ext(explorerAddress(cs.ch.container), h('code', {}, shortHash(cs.ch.container, 4))), '. ', x.release.prev ? `It names the release before it, ${x.release.prev.version}, by its hash.` : 'The first release in this channel.'),
            rx,
            h('p', { class: 'rx-also' }, 'Open it in ', ext(okxExplorerTx(r.tx), 'OKX Explorer', extSvg())));
        } else if (r.unreachable) {
          put(h('p', { class: 'rv lost' }, NO_REACH),
            h('p', { class: 'rt' }, `This release’s record couldn’t be read from X Layer at ${fmtClock(r.at)} (${r.problems.join('; ')}). No file from it is saved until it can be read and checked.`),
            h('p', { class: 'rx-also' }, h('button', { type: 'button', class: 'btn ghost sm', onclick: () => { recordOf(cs, version, { fresh: true }); changed(); } }, 'Check again')));
        } else {
          put(h('p', { class: 'rv bad' }, 'The X Layer record did not check out: ' + (r.problems || ['unknown']).join('; ') + '.'), h('p', { class: 'rt' }, 'Don’t download from this release until its publisher fixes it.'));
        }
      }
      // the decoded receipt, once it has been read again for display
      const q = cs.receipts.get(version), v = q?.result;
      if (r?.ok && v && rxBody && !rxBody.dataset.done) { rxBody.dataset.done = '1'; clear(rxBody).append(...[receiptRows(v, cs, x)].flat(Infinity)); }
    },
  };
  return self;
}

function receiptRows(v, cs, x) {
  if (v.error) return h('p', {}, `The receipt couldn’t be read again just now (${v.error}). The check above had read it and found it matching.`);
  if (!v.found) return h('p', {}, 'X Layer returned no receipt for this transaction just now.');
  const row = (k, ...val) => h('div', { class: 'rx-row' }, h('dt', {}, k), h('dd', {}, ...val));
  const hit = v.fileSets.find((l) => l.path === x.entry.path && l.container.toLowerCase() === String(cs.ch.container).toLowerCase());
  const isReg = String(v.to).toLowerCase() === SITE_REGISTRY.toLowerCase();
  return [
    h('dl', { class: 'rx' },
      row('Block', fmtN(v.block)),
      row('Transaction', h('code', { class: 'hex' }, v.tx), copyBtn(v.tx, 'Copy the transaction hash')),
      row('Status', v.status === '0x1' ? 'Succeeded (0x1)' : `Failed (${v.status})`),
      row('From', h('code', { class: 'hex' }, v.from)),
      row('To', h('code', { class: 'hex' }, v.to), isReg ? h('span', { class: 'rx-note' }, ' TapeKit’s SiteRegistry, where DeWEB sites live') : null),
      hit ? [
        row('Log', `FileSet, from the SiteRegistry (${plural(v.logCount, 'log')} in this receipt)`),
        row('Container', h('code', { class: 'hex' }, hit.container)),
        row('Path', h('code', {}, hit.path)),
        row('SHA-256', h('code', { class: 'hex groups' }, hexGroups(hit.sha256))),
        row('Size', `${fmtN(hit.size)} bytes, ${hit.contentType}`),
      ] : row('Log', 'No FileSet for this release’s path in this receipt.')),
    h('p', { class: 'rx-src' }, `Read from ${v.operator} (${new URL(v.url).host}) at ${fmtClock(v.at)}. These are the values the check compared: this block, this path, this SHA-256 and this size.`),
  ];
}

function buildRelease(cs, x, strokes) {
  const { entry, release } = x;
  const { pick, label } = suggest(release.files, S.device);
  const z = zhengBlock(() => cs, { size: 's', title: 'This channel, checked in this browser', gloss: false, tier: false });
  const parts = [], uis = [];
  let recStroke = null, lead = null, top = null;
  if (pick) {
    lead = fileBlock(pick, { big: true, strokes, cs, version: release.version, uis });
    top = h('section', { class: 'yours' }, h('h2', {}, `For this device: ${label}`), lead.el);
  } else {
    // no build fits this device: the release's own record leads, and it fills only when its X Layer record checks out
    const vertical = PHONE.matches;
    const cv = h('canvas', { class: 'big-cv rec-cv' });
    recStroke = new Stroke(cv, strokeOf(entry.sha256), { vertical, blocks: 1, ticks: 'none', fill: 0.74, wet: 34 });
    strokes.push(recStroke);
    top = (h('section', { class: 'yours none' }, h('h2', {}, 'This release’s record'),
      h('div', { class: `file big${vertical ? ' hang' : ''}` }, h('div', { class: 'fstroke' }, cv),
        h('div', { class: 'fbody' }, h('div', { class: 'fmeta' },
          h('p', { class: 'fname' }, h('code', { title: entry.sha256 }, entry.path)),
          h('p', { class: 'fsize' }, `SHA-256 ${shortHash(entry.sha256, 6)}. It fills once this browser has matched it to the X Layer transaction that wrote it.`),
          h('p', { class: 'fnote' }, 'No build here fits this device, so none is suggested. Every file is below, each checked the same way.'))))));
  }
  const groups = groupFiles(pick ? release.files.filter((f) => f !== pick) : release.files);
  const total = release.files.length;
  const twinsOf = (f) => release.files.filter((y) => y !== f && y.sha256 === f.sha256);
  const lists = groups.map((g) => h('section', { class: 'fgroup' }, h('h3', {}, g.name), h('ul', { class: 'files' }, g.files.map((f) => fileBlock(f, { twins: twinsOf(f), strokes, cs, version: release.version, uis }).el))));
  parts.push(h('section', { class: 'all' },
    h('div', { class: 'all-head' }, h('h2', {}, pick ? `All ${total} files` : `${total} files`), h('p', {}, 'Each outline is drawn from its file’s SHA-256, so byte-identical builds share one. Your browser fills it as each block is checked.')),
    lists));
  if (!pick) {
    // the largest file, at full size, as the command-line demo picks: checked the ordinary way, or with a lying node
    const big = [...release.files].sort((a, b) => b.size - a.size)[0];
    lead = fileBlock(big, { big: true, strokes, cs, version: release.version, uis });
    parts.push(h('section', { class: 'yours demo-only' }, h('h2', {}, 'The largest file, block by block'), lead.el));
  }
  parts.push(h('section', { class: 'rel-foot' }, z.el, release.notes ? h('div', { class: 'notes-wrap' }, h('h2', {}, 'Release notes'), renderNotes(release.notes)) : null));
  const el = h('div', { class: 'rel-files' }, parts);
  let recInked = false;
  return {
    el, lead, top,
    update() {
      z.update();
      const r = recordOf(cs, release.version)?.result;
      if (recStroke && r && !recInked && !r.unreachable) { recInked = true; if (r.ok) recStroke.setChecked(1); else recStroke.setCut(0); }
    },
    destroy() { z.destroy(); for (const u of uis) u.stop(); },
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
function fileBlock(f, { big = false, twins = [], strokes, cs, version, uis = null }) {
  const n = blocksOf(f.size), vertical = big && PHONE.matches;
  const cv = h('canvas', { class: big ? 'big-cv' : 'row-cv' });
  const stroke = new Stroke(cv, strokeOf(f.sha256), { vertical, blocks: n, joints: exactJoints(f.size), ticks: big && !vertical ? 'numbers' : 'ticks', seams: big, fill: big ? 0.8 : 0.78, wet: big ? 36 : 20, lazy: !big, wrongBand: big ? 36 : 0, ...(big ? { trace: 'ink2', line: 1.8, tone: 30 } : {}) });
  strokes.push(stroke);
  const status = h('div', { class: 'dl-status', 'aria-live': 'polite' });
  const dlBtn = h('button', { type: 'button', class: big ? 'btn primary' : 'btn ghost sm', 'aria-label': big ? null : `Download and check ${f.name}` }, big ? tipSvg() : null, h('span', {}, 'Download and check'));
  const lieBtn = big ? h('button', { type: 'button', class: 'btn ghost' }, 'Try it with a lying node') : null;
  const cancel = h('button', { type: 'button', class: 'btn ghost sm cancel', hidden: true }, 'Cancel');
  // no file of a release is handed over before that release's X Layer record has checked out in this browser
  const ui = downloadUI(f, stroke, status, [dlBtn, lieBtn].filter(Boolean), cancel, { gate: () => recordGate(cs, version), keep: dlBtn });
  uis?.push(ui);
  dlBtn.onclick = () => ui.run('real');
  if (lieBtn) lieBtn.onclick = () => ui.run('lying');
  const facts = h('div', { class: 'fmeta' },
    h(big ? 'h3' : 'p', { class: 'fname' }, f.name),
    h('p', { class: 'fsize' }, `${fmtBytes(f.size)} in ${plural(n, 'block')}`, twins.length ? h('span', { class: 'twin' }, `Same bytes as ${twins.map((t) => t.name).join(', ')}`) : null),
    shaLine(f.sha256));
  const actions = h('div', { class: 'factions' }, h('div', { class: 'btns' }, dlBtn, lieBtn, cancel), status);
  const el = big ? h('div', { class: `file big${vertical ? ' hang' : ''}` }, h('div', { class: 'fstroke' }, cv), h('div', { class: 'fbody' }, facts, actions))
    : h('li', { class: `file${twins.length ? ' has-twin' : ''}` }, h('div', { class: 'fstroke' }, cv), facts, actions);
  return { el, stroke, ui, button: dlBtn };
}

function failText(e) {
  const code = e?.code, msg = String(e?.message || e);
  const m = /block (\d+) of (\d+)/.exec(msg), b = /block (\d+) has/.exec(msg);
  if (code === 'aborted') return { main: 'Cancelled. Nothing was saved.', sub: '' };
  if (code === 'record-unreachable') return { kind: 'lost', main: 'Can’t reach X Layer right now, so nothing was downloaded.', sub: 'This release’s record has to check out in this browser before any file from it is saved, and X Layer did not answer. Nothing was saved. Try again in a minute.' };
  if (code === 'record-bad') return { main: 'This release’s X Layer record did not check out, so nothing was downloaded.', sub: 'Nothing was saved. Don’t download from this release until its publisher fixes it.' };
  if (code === 'unavailable' && m) return /hash-mismatch/.test(msg)
    ? { main: `Block ${m[1]} didn’t match its fingerprint, so it was refused. Nothing was saved.`, sub: 'No node returned a copy whose SHA-256 matched its name.', block: Number(m[1]) - 1 }
    : { kind: 'lost', main: `Block ${m[1]} couldn’t be fetched from any node. Nothing was saved.`, sub: 'Try again in a minute; TapeRelay may be out of reach from here.', block: Number(m[1]) - 1 };
  if (code === 'bad-block' && b) return { main: `Block ${b[1]} had the wrong length, so it was refused. Nothing was saved.`, sub: '', block: Number(b[1]) - 1 };
  if (code === 'whole-mismatch') return { main: 'The assembled file doesn’t match the SHA-256 in the record, so it was refused. Nothing was saved.', sub: '' };
  if (code === 'manifest-mismatch') return { main: 'TapeRelay’s manifest doesn’t describe the file in the record, so nothing was downloaded.', sub: msg };
  if (code === 'bad-index') return { main: 'TapeRelay’s block list for this file is malformed, so nothing was downloaded.', sub: msg };
  return { kind: 'lost', main: 'TapeRelay couldn’t be reached, so nothing was saved.', sub: `Try again in a minute. (${code || msg})` };
}

/**
 * A checked download on one stroke.
 *  - gate: runs first; the download starts only once the release's X Layer record has checked out in this browser.
 *  - While it runs, the line says which block is being fetched from which node, how much has arrived and for how long,
 *    so a slow line never looks frozen. Cancel takes effect at once: the line says so, every later callback of that
 *    run is ignored, and the client's requests are aborted, which frees their sockets.
 *  - autoSave: hand the file over when it matches (a Download click); otherwise offer it. A run started with
 *    { save: false } (a release opened to watch its check) keeps Download visible: pressing it saves the file as soon
 *    as every block is checked.
 */
function downloadUI(f, stroke, status, buttons, cancel, { autoSave = true, after = null, gate = null, keep = null, note = null, onEnd = null } = {}) {
  let ctl = null, kept = null, runId = 0, saveAsked = false, watching = false, clock = 0;
  const say = (main, sub, kind = 'run', ...extra) => { clear(status).append(h('p', { class: `st ${kind}` }, h('strong', {}, main), sub ? h('span', { class: 'st-sub' }, sub) : null), ...extra.filter(Boolean)); };
  // the running line: its main text is announced when it changes; the ticking details beside it are not
  const live = (main, sub) => {
    let p = status.querySelector('p.st.live');
    if (!p) { p = h('p', { class: 'st run live' }, h('strong', {}), h('span', { class: 'st-sub', 'aria-hidden': 'true' })); clear(status).append(p); }
    const [m, s] = p.children;
    if (m.textContent !== main) m.textContent = main;
    if (s.textContent !== sub) s.textContent = sub;
  };
  const busy = (on) => { for (const b of buttons) b.hidden = on && !(watching && b === keep); cancel.hidden = !on; };
  const stopClock = () => { clearInterval(clock); clock = 0; };
  const end = () => { ctl = null; watching = false; saveAsked = false; stopClock(); busy(false); };
  cancel.onclick = () => {
    if (!ctl) return;
    const c = ctl;
    runId++;                                   // the run's later callbacks, progress and errors are ignored from here on
    end();
    c.abort();
    stroke.setPending?.(null);
    stroke.reset();
    say('Cancelled. Nothing was saved.', 'The download stopped; no file was handed over.', 'run');
    onEnd?.(false);
  };
  const n0 = blocksOf(f.size);
  const save = (r) => downloadBlob(new Blob([r.bytes], { type: f.contentType || 'application/octet-stream' }), f.name);
  const saveBtn = (r) => h('button', { type: 'button', class: 'btn ghost sm', onclick: () => save(r) }, 'Save this file');

  /** the running line for one run: the block being fetched, from which node, bytes received, seconds */
  function tracker(id) {
    const t0 = performance.now(), fly = new Map();
    let total = n0, done = 0, bytes = 0, phase = 'start';
    const show = () => {
      if (id !== runId) return;
      const secs = `${Math.floor((performance.now() - t0) / 1000)} s`;
      const first = [...fly].sort((a, b) => a[0] - b[0])[0];
      const fetching = first ? `Fetching block ${first[0] + 1} of ${total} from ${nodeName(first[1])}…`
        : phase === 'gate' ? 'Checking this release’s X Layer record first…'
        : 'Fetching the file’s manifest from TapeRelay…';
      const got = bytes ? `${fmtBytes(bytes)} received` : '';
      if (done) live(`Block ${done} of ${total} checked`, [first ? fetching : '', got, secs, note].filter(Boolean).join(' · '));
      else live(fetching, [got, secs, note || 'nothing is saved until every block matches'].filter(Boolean).join(' · '));
    };
    stopClock();
    clock = setInterval(show, 1000);
    return {
      show,
      phase(p) { phase = p; show(); },
      onStart: ({ index, total: n, server }) => { if (id !== runId) return; total = n; fly.set(index, server); show(); },
      onProgress: ({ done: d, index, total: n }) => {
        if (id !== runId) return;
        total = n; done = d; fly.delete(index);
        if (n !== stroke.o.blocks) stroke.setBlocks(n);
        stroke.setChecked(d);
        show();
      },
      onBytes: (k) => { if (id === runId) bytes += k; },
      secs: () => (performance.now() - t0) / 1000,
    };
  }

  async function real(id, signal, t, saveNow) {
    if (gate) { t.phase('gate'); await gate(); if (id !== runId) return; }
    t.phase('manifest');
    // these exact bytes were already checked block by block in this tab (the landing's hero, an earlier run): the
    // record above has just checked out again, so the same bytes are handed over without fetching them twice
    const seen = S.verified.get(f.sha256);
    if (seen && seen.blocks === blocksOf(f.size)) {
      stopClock();
      stroke.setBlocks(seen.blocks); stroke.setChecked(seen.blocks);
      kept = seen;
      const head = `All ${plural(seen.blocks, 'block')} checked. This is the file the publisher released.`;
      const when = `checked block by block in this browser at ${fmtClock(seen.at)}, from ${servedText(seen.servedBy)}; its SHA-256 equals the X Layer record, which this browser checked.`;
      if (saveNow || saveAsked) { say(head, `Saved as ${f.name}: ${fmtBytes(f.size)}, ${when}`, 'ok'); save(seen); }
      else say(head, `${fmtBytes(f.size)}, ${when}${note ? ' Nothing was saved.' : ''}`, 'ok', h('div', { class: 'after' }, saveBtn(seen), ...(after ? after() : [])));
      return;
    }
    const client = createClient({ fetch: boundFetch(signal, t.onBytes) });
    const r = await downloadVerified({ client, servers: f.servers, manifestHash: f.manifest, file: f, signal, concurrency: lineConcurrency(), onStart: t.onStart, onProgress: t.onProgress });
    if (id !== runId) return;
    remember(f, r);
    stopClock();
    stroke.setChecked(r.blocks);
    kept = r;
    const secs = t.secs().toFixed(1), head = `All ${plural(r.blocks, 'block')} checked. This is the file the publisher released.`;
    if (saveNow || saveAsked) {
      say(head, `Saved as ${f.name}: ${fmtBytes(f.size)} in ${secs} s, from ${servedText(r.servedBy)}. Its SHA-256 equals the X Layer record, which this browser checked.`, 'ok');
      save(r);
    } else {
      say(head, `${fmtBytes(f.size)} from ${servedText(r.servedBy)} in ${secs} s; its SHA-256 equals the X Layer record, which this browser checked.${note ? ' Nothing was saved.' : ''}`, 'ok', h('div', { class: 'after' }, saveBtn(r), ...(after ? after() : [])));
    }
  }

  // The same verified download, through a TapeRelay client whose fetch alters every object one node returns, in this page
  // only, as the command-line tamper demo does (src/cli/tamper.mjs). The checks themselves are untouched.
  async function lying(id, signal, t) {
    if (gate) { t.phase('gate'); await gate(); if (id !== runId) return; }
    stopClock();                               // the demonstration writes its own lines
    const bad = String(f.servers[0]), badHost = bad.split(':')[0], liar = nodeName(badHost);
    const servers = [f.servers.find((s) => s.startsWith(badHost)) || bad, ...f.servers.filter((s) => !s.startsWith(badHost))];
    let altered = 0, refused = 0, indexHash = null, blockOf = null, pendingBlock = null, doneN = 0;
    let main = `Asking ${liar} first, for every object`, sub = `This page alters each answer ${liar} sends before your browser checks it.`, note = '';
    const show = (kind = 'run') => { if (id === runId) say(main, sub, kind, note ? h('p', { class: 'st-note' }, h('span', { class: 'cut-mark', 'aria-hidden': 'true' }), note) : null, demoNote()); };
    const lied = new Map(), seen = new Set();
    // Labels only: the honest manifest and block list say which block a refused object was, and the altered bytes' own
    // SHA-256 draws the wrong stroke under it. Nothing here decides anything; a label that can't be learned is left out.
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
      if (id !== runId) return;
      const i = blockOf?.get(sha);
      if (sha === f.manifest) note = `${liar}’s copy of the manifest didn’t match its fingerprint, so it was refused.`;
      else if (sha === indexHash) note = `${liar}’s copy of the block list didn’t match its fingerprint, so it was refused.`;
      else if (i != null) {
        stroke.addWrong(i, lied.get(sha));
        if (pendingBlock == null || i > pendingBlock) { pendingBlock = i; stroke.setPending(i); }
        note = `${liar}’s answer for block ${i + 1} didn’t match its fingerprint. Its bytes draw the struck-through stroke under that block. Asking ${nodeName(toHost)} instead.`;
      } else note = `${liar} sent an altered object, and it was refused.`;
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
      if (buf.length) { buf[Math.floor(buf.length / 2)] ^= 0xff; altered++; if (sha) lied.set(sha, sha256HexOf(buf)); }
      return new Response(buf, { status: 200, headers: res.headers });
    };
    const t0 = performance.now();
    show('run');
    const r = await downloadVerified({ client: createClient({ fetch: boundFetch(signal, null, lyingFetch) }), servers, manifestHash: f.manifest, file: f, concurrency: Math.min(2, lineConcurrency()), signal,
      onStart: ({ index, total, server }) => { if (id !== runId) return; if (!doneN) { main = `Fetching block ${index + 1} of ${total} from ${nodeName(server)}`; show('run'); } },
      onProgress: ({ done, total, server }) => {
        if (id !== runId) return;
        if (total !== stroke.o.blocks) stroke.setBlocks(total);
        // the cut stays at a refused block until the checked count is a block past it: the genuine copy has landed by then
        if (pendingBlock != null && done > pendingBlock + 1) { pendingBlock = null; stroke.setPending(null); }
        stroke.setChecked(done);
        doneN = done;
        main = `Block ${done} of ${total} checked, from ${nodeName(server)}`;
        show('run');
      } });
    if (id !== runId) return;
    const fromBad = r.servedBy.get(servers[0]) || 0;
    stroke.setPending(null);
    if (!(altered > 0 && fromBad === 0)) throw Object.assign(new Error(`${altered} altered, ${fromBad} accepted from ${liar}`), { code: 'demo' });
    stroke.setChecked(r.blocks);
    kept = r;
    say(`All ${plural(r.blocks, 'block')} checked. This is the file the publisher released.`,
      `${liar} sent ${plural(altered, 'altered answer')}, and every one was refused, so none of its bytes are in this file. Assembled from ${servedText(r.servedBy)} in ${((performance.now() - t0) / 1000).toFixed(1)} s.`, 'ok', demoNote(), h('div', { class: 'after' }, saveBtn(kept)));
  }
  const demoNote = () => h('p', { class: 'demo-note' }, `A demonstration: this page changed ${nodeName(String(f.servers[0]).split(':')[0])}’s answers on purpose.`);

  return {
    stop() { if (!ctl) return; const c = ctl; runId++; end(); c.abort(); },
    run(mode, { save: saveNow = autoSave } = {}) {
      if (ctl) {
        // Download pressed while a watched check runs: keep the run, and save the file the moment it is complete
        if (mode === 'real' && watching && !saveAsked) {
          saveAsked = true;
          if (!status.querySelector('.st-save')) status.append(h('p', { class: 'st-note st-save' }, 'It will be saved as soon as every block is checked.'));
        }
        return;
      }
      const c = new AbortController(), id = ++runId;
      kept = null;
      ctl = c; watching = mode === 'real' && !saveNow; saveAsked = false;
      busy(true);
      stroke.reset();
      if (stroke.o.blocks !== n0) stroke.setBlocks(n0);
      stroke.setActive(true);
      const t = tracker(id);
      if (mode === 'lying') say('Starting the demonstration…', 'Nothing is saved until every block matches.', 'run'); else t.show();
      // when the run ends, it is over at once: runId moves on, so callbacks from workers still in flight (a failed
      // download leaves its other blocks running) can no longer write the line or ink the stroke, and its requests stop
      const over = () => { if (id !== runId) return false; runId++; c.abort(); stopClock(); return true; };
      (mode === 'lying' ? lying(id, c.signal, t) : real(id, c.signal, t, saveNow)).then(() => {
        if (!over()) return;                   // cancelled meanwhile: the line already says so
        const ok = !!kept; end(); onEnd?.(ok);
      }, (e) => {
        if (!over()) return;                   // cancelled: the line already says so
        const x = e?.code === 'demo' ? { main: `The demonstration didn’t go as expected: ${e.message}.`, sub: 'Nothing was saved.' } : failText(e);
        if (/^record-/.test(e?.code || '')) stroke.reset();
        if (x.block != null) stroke.setCut(x.block);
        say(x.main, x.sub, e?.code === 'aborted' ? 'run' : x.kind || 'refuse', mode === 'lying' ? demoNote() : null);
        end(); onEnd?.(false);
      });
    },
  };
}

// ---------- Check a file ----------
function checkView(vc = viewChannel({})) {
  const viaName = h('span', {}, '');
  const input = h('input', { type: 'file', id: 'pick', class: 'sr-file', tabindex: '-1' });
  const chooser = h('button', { type: 'button', class: 'btn primary', onclick: () => input.click() }, tipSvg(), h('span', {}, 'Choose a file'));
  const cvWrap = h('div', { class: 'check-ink' });
  const prompt = h('div', { class: 'drop-prompt' }, h('p', { class: 'drop-big' }, 'Drop a file anywhere on this sheet'), h('p', { class: 'drop-small' }, 'Its stroke appears here, drawn from its SHA-256. If a release recorded those bytes, it fills that record’s outline.'), h('div', { class: 'drop-act' }, chooser, h('span', { class: 'drop-small' }, 'It never leaves this device.')));
  const out = h('div', { class: 'result', 'aria-live': 'polite' });
  const again = h('div', { class: 'again', hidden: true }, h('button', { type: 'button', class: 'btn ghost sm', onclick: () => input.click() }, 'Check another file'), h('span', { class: 'drop-small' }, 'or drop one on this sheet'));
  const zone = h('div', { class: 'drop' }, cvWrap, out, prompt, again);
  let stroke = null, runId = 0;
  const pools = () => (vc.own ? [S.own, S.feat] : [vc.cs() || null]).filter(Boolean);
  const over = (on) => zone.classList.toggle('over', on);
  zone.addEventListener('dragover', (e) => { e.preventDefault(); over(true); });
  zone.addEventListener('dragleave', () => over(false));
  zone.addEventListener('drop', (e) => { e.preventDefault(); over(false); const file = e.dataTransfer?.files?.[0]; if (file) run(file); });
  input.addEventListener('change', () => { if (input.files[0]) run(input.files[0]); input.value = ''; });
  const nameOf = (cs) => channelName(cs);

  async function run(file) {
    const id = ++runId;
    zone.classList.add('has-file');
    prompt.hidden = true; again.hidden = true;
    zone.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    clear(cvWrap);
    clear(out).append(h('p', { class: 'st run' }, h('strong', {}, `Computing the SHA-256 of ${file.name} in this browser…`), h('span', { class: 'st-sub' }, fmtBytes(file.size))));
    await new Promise((r) => setTimeout(r, 30));
    const bytes = new Uint8Array(await file.arrayBuffer());
    const sha = sha256HexOf(bytes);
    if (id !== runId) return;
    clear(out).append(h('p', { class: 'st run' }, h('strong', {}, 'Looking for it in every release this channel recorded…'), h('span', { class: 'st-sub' }, 'The records are checked on X Layer first.')));
    await Promise.all(pools().map((cs) => when(cs, () => !!cs.error || ['ok', 'bad', 'unreach'].includes(checkOf(cs, 'releases')?.state))));
    if (id !== runId) return;
    const n = blocksOf(file.size);
    const draw = (desc, opts) => { stroke?.destroy(); const cv = h('canvas', { class: 'check-cv' }); clear(cvWrap).append(cv); stroke = new Stroke(cv, desc, { blocks: n, joints: exactJoints(file.size), ticks: 'ticks', fill: 0.8, wet: 34, ...opts }); return stroke; };
    for (const cs of pools()) {
      for (const [v, x] of cs.releases) {
        const hit = x.release.files.find((f) => f.sha256 === sha);
        if (!hit) continue;
        // the record's outline, filled by the file in hand: the same SHA-256 draws the same stroke
        draw(strokeOf(hit.sha256)).setChecked(n);
        const relLink = h('a', { href: releaseHref(cs, v) }, x.release.title);
        clear(out).append(h('div', { class: 'verdict ok' },
          h('h2', {}, 'This is the file they released.'),
          h('p', { class: 'v-main' }, h('strong', {}, hit.name), ' from ', nameOf(cs), ', release ', relLink, x.release.title.includes(v) ? '' : ` (${v})`, ', recorded on X Layer in block ', ext(explorerBlock(x.entry.block), fmtN(x.entry.block)), '.'),
          h('p', {}, `Its SHA-256 equals that record, which this browser checked against X Layer just now. ${fmtBytes(file.size)}, ${plural(n, 'block')}.`),
          shaLine(sha)));
        again.hidden = false;
        return;
      }
    }
    // X Layer did not answer for some records: a file missing from the ones read is not a file that matches nothing
    const lost = pools().filter((cs) => cs.unreachable && checkOf(cs, 'releases')?.state !== 'ok');
    if (lost.length) {
      draw(strokeOf(sha));
      clear(out).append(h('div', { class: 'verdict lost' },
        h('h2', {}, 'Can’t check this file right now.'),
        h('p', { class: 'v-main' }, `${NO_REACH} This page couldn’t read every release record from X Layer, so it can’t say whether this file is one of them.`),
        h('p', {}, 'Try again in a minute, or run the command-line check at the foot of this page.'),
        shaLine(sha)));
      again.hidden = false;
      return;
    }
    // no record has this SHA-256: lay the file's own stroke over the record it most resembles, so the mismatch shows
    const all = pools().flatMap((cs) => [...cs.releases.values()].flatMap((x) => x.release.files.map((f) => ({ cs, x, f })))).sort((a, b) => b.x.entry.block - a.x.entry.block);   // the latest release first
    const near = all.find((c) => c.f.name === file.name) || all.find((c) => c.f.size === file.size) || null;
    if (near) draw(strokeOf(near.f.sha256), { joints: exactJoints(near.f.size), blocks: blocksOf(near.f.size) }).setForeign(strokeOf(sha));
    else draw(strokeOf(sha));
    const names = pools().filter((cs) => cs.index).map(nameOf);
    clear(out).append(h('div', { class: 'verdict none' },
      h('h2', {}, 'Don’t run this file.'),
      h('p', { class: 'v-main' }, `No release in ${names.join(' or ') || 'this channel'} has a file with its SHA-256. It isn’t a file this channel published: it came from somewhere else, or it was changed, even by one byte.`),
      near ? h('p', {}, 'The outline is ', h('strong', {}, near.f.name), ` from ${near.x.release.title}, the record with the same ${near.f.name === file.name ? 'name' : 'size'}. Your file draws the struck-through stroke over it.`) : null,
      h('p', {}, 'Download it again from ', near ? h('a', { href: releaseHref(near.cs, near.x.entry.version, 'download') }, 'its release page') : 'the release page', ', then drop the new copy here.'),
      shaLine(sha)));
    again.hidden = false;
  }
  const z = zhengBlock(() => (vc.own ? S.feat || S.own : vc.cs() || null), { size: 's', title: vc.own && isLanding() ? 'The mirror, checked in this browser' : 'This channel, checked in this browser', gloss: false });
  const el = h('section', { class: 'checkfile' },
    h('div', { class: 'cf-head' }, h('h1', {}, 'Is this the file they released?'),
      h('p', { class: 'lede' }, 'Drop a file you already have. Your browser computes its SHA-256 and looks for it in every release this channel recorded. The file never leaves your device.'),
      vc.own ? null : h('p', { class: 'via' }, h('strong', {}, `Channel ${vc.channel}`), viaName, '. Shown inside Unswappable’s page, checked in this browser. ', ownSiteLink(vc.channel, '/check'))),
    zone, input, z.el);
  return { el, update() { z.update(); const cs = vc.own ? null : vc.cs(); if (cs && viaName.textContent !== (channelName(cs) ? `, ${channelName(cs)}` : '')) viaName.textContent = channelName(cs) ? `, ${channelName(cs)}` : ''; setTitle(vc.own ? 'Check a file on Unswappable' : `Check a file · channel ${vc.channel} on Unswappable`); }, destroy() { stroke?.destroy(); z.destroy(); } };
}

// ---------- How it works: the guarantees, each with its live proof, then the limits and the publisher's path ----------
function howView() {
  const pool = () => S.feat || S.own;
  const z = zhengBlock(pool, { size: 'm', title: 'The same checks, run in this browser just now' });
  const proofs = {};
  const item = (n, t, p, id) => {
    const pe = id ? h('p', { class: 'how-proof wait' }, h('span', { class: 'pm', 'aria-hidden': 'true' }), h('span', { class: 'pt' }, 'Checking now…')) : null;
    if (id) proofs[id] = pe;
    return h('li', {}, h('span', { class: 'n', 'aria-hidden': 'true' }, String(n)), h('h3', {}, t), h('p', {}, p), pe);
  };
  const dl = h('p', { class: 'how-proof static' }, h('span', { class: 'pm', 'aria-hidden': 'true' }), h('span', { class: 'pt' }, 'Checked on every download, one block at a time. '));
  // the README's own workflow step, word for word
  const yaml = `- uses: iamdflame/unswappable@v1
  with:
    dir: dist
    channel: 12.2.265        # your channel's circuit name, from create-channel
    checksums: github:\${{ github.repository }}@\${{ github.ref_name }}
  env:
    DEPLOYER_PRIVATE_KEY: \${{ secrets.UNSWAPPABLE_HOLDER_KEY }}   # a dedicated wallet that holds only the channel circuit
    TAPERELAY_KEY: \${{ secrets.UNSWAPPABLE_TAPERELAY_KEY }}`;
  const el = h('article', { class: 'how' },
    h('header', { class: 'how-head' }, h('h1', {}, 'What is checked, and what is not promised.'),
      h('p', { class: 'lede' }, 'Every claim on these pages comes from a check that ran in your browser, or from a record on X Layer. Here is each one, the proof it just produced, and where it stops.')),
    h('aside', { class: 'how-mh' }, h('p', { class: 'han-big', lang: 'zh-Hans' }, '双钩填墨'), h('p', { class: 'mh-gloss' }, h('em', {}, 'Shuānggōu tiánmò'), ': trace the outline, then fill it with ink, the classical way to make an exact copy. The outline is the record on X Layer; your browser is the brush.')),
    h('section', { class: 'how-col' }, h('h2', {}, 'What is guaranteed'), h('ol', { class: 'how-list' },
      item(1, 'The page and the records are on X Layer.', 'This page and the release records are files in the channel’s DeWEB site, stored on X Layer. Changing them needs the channel’s circuit, and every change is a public, dated transaction.', 'index'),
      item(2, 'Every visitor gets the same bytes.', `Your browser reads the records through two independent RPC operators, ${OPS}, at one block and compares them, so nobody can show you a different release from the one everyone else sees: the split view used against EmEditor in 2025.`, 'agree'),
      h('li', {}, h('span', { class: 'n', 'aria-hidden': 'true' }, '3'), h('h3', {}, 'Every block is checked before it counts.'), h('p', {}, 'Files are stored on TapeRelay as blocks named by their SHA-256. Your browser re-hashes every block as it arrives, refuses any block that doesn’t match, and checks the whole file against the X Layer record before saving it.'), dl),
      item(4, 'The history can’t be quietly rewritten.', 'Each release names the previous one by its hash, so changing an old release breaks the chain for every release after it.', 'chain'))),
    z.el,
    h('section', { class: 'how-col' }, h('h2', {}, 'What it does not promise'), h('ol', { class: 'how-list' },
      item(1, 'It proves the file is the publisher’s, not that it is safe.', 'If the publisher ships something bad, it is recorded faithfully.'),
      item(2, 'A hijacked website can still link elsewhere.', 'A visitor who follows a swapped link on a publisher’s own site never reaches this page. Bookmark the channel address, or use Check a file on whatever you downloaded.'),
      item(3, 'The first load trusts TapeKit’s loader.', 'It comes from tapekit.org. In-app browsers and some private windows get TapeKit’s gateway tier, where the gateway, not your browser, checks the page. This page says which tier you are in; the command-line check needs neither.'),
      item(4, 'TapeRelay is in its test period.', 'Five nodes, all run by the TapeOut team. Each record lists the nodes that hold each file.'))),
    h('section', { class: 'how-col how-pub' }, h('h2', {}, 'For publishers'),
      h('p', {}, 'See the plan and its cost first, with no key: your own folder and checksums file, planned against the live mirror channel.'), cmdLine('node bin/unswappable.mjs publish ./dist --channel 1420.2.265 --version v1.2.3 --checksums ./dist/SHA256SUMS --dry-run'),
      h('p', {}, 'Open a channel once: a TapeOut circuit with its own container and DeWEB site on X Layer, which gets this page.'), cmdLine('node bin/unswappable.mjs create-channel --name "My Tool"'),
      h('p', {}, 'Publish each release. Nothing is published unless every file equals the SHA-256 you already publish, from a URL, ', h('code', {}, 'github:owner/repo@tag'), ' or a local file.'), cmdLine('node bin/unswappable.mjs publish ./dist --version v1.2.3 --checksums https://example.org/my-tool/v1.2.3/SHA256SUMS'),
      h('p', {}, 'Or let your release workflow do it, with your release’s own digests as the checksums:'), h('pre', { class: 'yaml' }, h('code', {}, yaml)),
      h('p', {}, 'Use a wallet that holds only the channel’s circuit and a little OKB: every publish is a public, dated record, so a misuse would be visible. ', ext(`${REPO_URL}#publish-your-own-releases`, 'The guide', extSvg()), '.')),
    h('section', { class: 'how-col how-built' }, h('h2', {}, 'Built on TapeOut'),
      h('p', {}, 'The channel is a TapeOut circuit, and its ERC-6551 container holds the site, the records and the history. DeWEB and TapeKit keep this page and every record on X Layer, and TapeKit’s kernel does every chain read here. TapeRelay stores files as 1 MiB objects named by their SHA-256, so any node can serve them and none can change them unseen.'),
      h('p', {}, 'Prior work this builds on: TapeTape already ships its own app through TapeRelay share links, and signet seals dApp website releases on X Layer. Unswappable is for software publishers’ installers and binaries, checked in an ordinary browser with no extension.')));
  let dlLinked = false;
  return {
    el,
    update() {
      z.update();
      const cs = pool();
      for (const [id, pe] of Object.entries(proofs)) {
        const c = checkOf(cs, id);
        let t = 'Checking now…', k = 'wait';
        if (c?.state === 'bad') { t = `Did not pass in this browser: ${c.detail}`; k = 'bad'; }
        else if (c?.state === 'unreach' || (!c && cs?.unreachable)) { t = `Not checked just now: X Layer did not answer${c?.detail ? ` (${c.detail})` : ''}.`; k = 'lost'; }
        else if (c?.state === 'ok') {
          k = 'ok';
          if (id === 'index') t = `Checked just now: ${cs.index.name}’s index, SHA-256 ${shortHash(cs.indexFile.sha256, 6)}, equals the hash X Layer declares for it.`;
          if (id === 'agree') t = `Checked just now: ${OPS} returned identical bytes at block ${fmtN(cs.agree.block)}.`;
          if (id === 'chain') { const a = proofOf(cs, 'chain'); t = `Checked just now: ${a}${/names/.test(a) ? ' by its hash' : ''}.`; }
        }
        pe.className = `how-proof ${k}`;
        const pt = pe.querySelector('.pt');
        if (pt.textContent !== t) pt.textContent = t;
      }
      const l = latestEntry(cs);
      if (l && !dlLinked) { dlLinked = true; dl.querySelector('.pt').append(h('a', { href: releaseHref(cs, l.version, 'watch') }, `Watch it on ${l.version}`), ', or try it there with a lying node.'); }
      setTitle('How Unswappable works');
    },
    destroy() { z.destroy(); },
  };
}

// ---------- boot ----------
// a local copy may be opened at a path (/r/v4.6.13); TapeKit only ever serves the root, so the route moves into the hash
if (!location.hash.startsWith('#/') && /^\/(r\/.+|check|how)\/?$/.test(location.pathname)) {
  try { history.replaceState(null, '', `/${location.search}#${location.pathname.replace(/\/+$/, '')}`); } catch { /* a sandboxed frame: keep the path */ }
}
detected.then(() => changed());
window.addEventListener('hashchange', () => { render(); window.scrollTo(0, 0); document.getElementById('main')?.focus({ preventScroll: true }); });
if (S.here.feature) startFeatured(S.here.feature, null);
render();
runChecks(S.own).catch((e) => { S.own.error = e?.message || String(e); changed(); });
document.fonts?.ready?.then(() => changed());
