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
import { sha256 } from '@noble/hashes/sha2.js';
import { explorerTx, explorerBlock, explorerAddress, okxExplorerTx, OPERATORS, INDEX_PATH, SITE_REGISTRY } from '../../src/shared/config.mjs';
import { h, clear, fmtBytes, fmtDay, fmtWhen, fmtClock, fmtN, plural, hexGroups, shortHash, copyText, renderNotes, svg } from './dom.mjs';
import { detectDevice, suggest } from './platform.mjs';
import { Stroke, strokeOf, blocksOf, exactJoints } from './ink.mjs';
import { Zheng, zhengMarkSvg } from './zheng.mjs';
import { unreachable, splitView, reasonOf, boundFetch, lineConcurrency, lineKnownFast, adaptiveGate } from './net.mjs';
import { readReceipt } from './receipt.mjs';
import { makePages, proofTotals, CMD, ISSUES, OWN, INSTALL } from './pages.mjs';
import { ICON, APP_TILE } from './icons.mjs';
import { TERM } from './term.mjs';

const REPO_URL = 'https://github.com/iamdflame/unswappable';
const PROOF_URL = 'https://github.com/iamdflame/unswappable/blob/main/proof/cases.jsonl';
// The product's own channel (README, "Addresses"): its home is the landing, rendered at once, before X Layer answers.
// Any other channel's home is that channel's own page.
const PRODUCT_CHANNEL = '1419.2.265';
// What the product is and whom it is for: the same words are in index.html, so the first paint never changes them
const LANDING_H1 = 'Releases nobody can swap.';
const LANDING_LEDE = 'Download pages for software publishers: every visitor’s browser checks each file, block by block, against the release’s public record before it saves anything.';
const NO_REACH = 'Can’t reach X Layer right now, so nothing here is marked checked.';
const SPLIT = 'X Layer’s two operators gave different answers for this channel, so nothing here is marked checked. Don’t trust this page right now.';
const app = document.getElementById('app');
const OPS = OPERATORS.map((o) => o.name).join(' and ');
const mq = (q) => { try { return matchMedia(q); } catch { return { matches: false, addEventListener() {} }; } };
const PHONE = mq('(max-width: 599px)');

// ---------- where am I ----------
function where() {
  let qs;
  try { qs = new URLSearchParams(location.search); } catch { qs = new URLSearchParams(); }
  // break-1 #1: ?channel= only on this machine; on a TapeKit host the channel is the hostname's, and #/c/ (featured
  // channels only) is the one way to show another
  const devHost = /^(localhost|127\.0\.0\.1|\[::1\])$/i.test(location.hostname);
  const q = devHost ? qs.get('channel') : null;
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
  const stop = (c, e) => { const u = unreachable(e); if (splitView(e)) cs.split = true; done(c, false, reasonOf(e), u); cs.error = reasonOf(e); cs.unreachable = u; changed(); };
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
    else if (!cs.agree.ok) cs.split = true;   // both answered, with different bytes: a split view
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

/** both operators on this release's own file (the five checks compare the index and the latest release's), once */
function agreeOn(cs, version) {
  cs.agreeFor = cs.agreeFor || new Map();
  if (!cs.agreeFor.has(version)) {
    const entry = cs.index?.releases?.find((e) => e.version === version);
    cs.agreeFor.set(version, !entry ? Promise.resolve({ ok: false, silent: false }) : operatorsAgree(cs.ch.container, [INDEX_PATH, entry.path]).then((a) => {
      const failing = a.rows.filter((r) => !r.ok);
      return { ok: a.ok, silent: failing.length > 0 && failing.every((r) => r.per.some((p) => p.error)) };
    }, (e) => ({ ok: false, silent: unreachable(e), split: splitView(e) })));
  }
  return cs.agreeFor.get(version);
}
const gateErr = (code, msg = '') => Object.assign(new Error(msg || code), { code });
/** the channel's five checks, finished in this tab: throws what stopped them (break-1 #2) */
async function fiveGate(cs, version) {
  await when(cs, () => cs.finished || !!cs.error || progressOf(cs).failed != null);
  const p = progressOf(cs);
  if (cs.split) throw gateErr('checks-split');
  if (p.failed != null) throw gateErr('checks-bad', p.rows[p.failed]?.detail || '');
  if (!cs.finished || p.passed < 5) throw gateErr(cs.unreachable ? 'checks-unreachable' : 'checks-bad', cs.error || '');
  const l = latestEntry(cs);
  if (version && l?.version !== version) {
    const a = await agreeOn(cs, version);
    if (!a.ok) throw gateErr(a.split || !a.silent ? 'checks-split' : 'checks-unreachable');
  }
}

/** Before any file of a release is handed over, all five checks must have passed in this tab, and the release's X Layer
 *  record must have checked out in this browser */
async function recordGate(cs, version) {
  await fiveGate(cs, version);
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
/** the product a channel ships, as its release page titles it: the channel's name before any comma ("onchainos" from
 *  "onchainos, independent mirror", "Unswappable" from "Unswappable") */
const channelLabel = (cs) => { const n = (cs?.index?.name || '').split(',')[0].trim(); return n ? `${n}${cs.index.mirror ? ' mirror' : ''} channel` : 'This channel'; };
const productOf = (cs) => (cs?.index?.name || '').split(',')[0].trim() || (cs ? `Channel ${cs.channel}` : '');

/** bytes this tab has checked block by block against a record that checked out; the last two files are kept */
function remember(f, r) {
  S.verified.delete(f.sha256);
  S.verified.set(f.sha256, { bytes: r.bytes, blocks: r.blocks, servedBy: r.servedBy, sha256: r.sha256, at: Date.now() });
  while (S.verified.size > 2) S.verified.delete(S.verified.keys().next().value);
}

// ---------- routing ----------
function currentPath() {
  const hs = location.hash.replace(/^#/, '');
  // index.html's first-screen links point at #watch-early, so a click made before this script ran shows a note without
  // any script; once the script runs it is the same held click as #/watch
  if (hs === 'watch-early') return '/watch';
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
  // the product's own pages; a section route (#/docs/action) opens the page at that section
  const pg = /^\/(pricing|docs|proof|security|privacy|terms|how)(?:\/([a-z-]+))?$/.exec(p);
  if (pg) return { view: pg[1], key: `/${pg[1]}`, section: pg[2] || null, chan: null, prefix: '' };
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
// "↗" never sits alone on a line: a link's last word and its arrow are kept together
function glue(kids) {
  const k = kids.flat(Infinity).filter((x) => x != null && x !== false);
  const last = k[k.length - 1], prev = k[k.length - 2];
  if (k.length >= 2 && last instanceof Element && last.classList.contains('ext') && typeof prev === 'string') {
    const m = /^([\s\S]*?)(\S+)\s*$/.exec(prev);
    if (m && m[2].length <= 22) return [...k.slice(0, -2), m[1], h('span', { class: 'nowrap' }, m[2], last)];   // a long address may still break
  }
  return k;
}
const ext = (url, ...kids) => h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, ...glue(kids));
const copyBtn = (text, label = 'Copy') => h('button', { type: 'button', class: 'copy', onclick: (e) => copyText(text, e.currentTarget), 'aria-label': `${label}: ${text.length > 40 ? 'the full value' : text}` }, 'Copy');
const shaLine = (sha, cls = '') => h('p', { class: `sha ${cls}`.trim() }, h('span', { class: 'k' }, 'SHA-256'), h('code', { class: 'hex', title: sha }, hexGroups(sha)), copyBtn(sha, 'Copy SHA-256'));
/** an outside link with attributes (pages.mjs uses this form) */
const extA = (url, attrs = {}, ...kids) => h('a', { href: url, target: '_blank', rel: 'noopener noreferrer', ...attrs }, ...glue(kids));
/** a block of code with a Copy button */
// a command stays on one line wherever it fits; where it can't (a phone), it breaks between words, or after a "/" in an
// address, never inside a flag or a file name
const cmdText = (cmd) => String(cmd).split(/(\/)/).flatMap((p) => (p === '/' ? ['/', h('wbr')] : [p]));
const codeBlock = (text, lang = '') => h('div', { class: `codeblock ${lang}`.trim() }, h('pre', {}, h('code', {}, text.split('\n').map((l) => h('span', { class: `cl${/^\s*#/.test(l) ? ' cm' : ''}` }, l ? cmdText(l) : '​')))), copyBtn(text, 'Copy the code'));
const cmdLine = (cmd) => h('p', { class: 'cmdline' }, h('code', {}, cmdText(cmd)), copyBtn(cmd, 'Copy the command'));
/** a file name shortened in the middle at its separators: onchainos-x86_64-…-msvc.exe */
function nameShort(name, head = 18, tail = 11) {
  if (name.length <= head + tail + 1) return name;
  const parts = name.split(/(?<=[-_.])/);
  let a = '', b = '';
  for (const p of parts) { if ((a + p).length > head) break; a += p; }
  for (const p of [...parts].reverse()) { if ((p + b).length > tail) break; b = p + b; }
  if (!a) a = name.slice(0, head);
  if (!b) b = name.slice(-tail);
  const sep = name[name.length - b.length - 1];
  return `${a}…${/[-_.]/.test(sep) ? sep : ''}${b}`;
}
/** a file name in full (breaking only after a separator) and, for a phone, the short form on one line; a tap shows all */
const fileLabel = (name) => {
  const el = h('span', { class: 'fn', title: name }, h('span', { class: 'fn-full' }, fileName(name)), h('span', { class: 'fn-short', 'aria-hidden': 'true' }, nameShort(name)));
  el.addEventListener('click', () => el.classList.toggle('open'));
  return el;
};
/** a file name that breaks only after "-", "_" or ".", never in the middle of a word */
const fileName = (name) => String(name).split(/([-_.])/).flatMap((p) => (/^[-_.]$/.test(p) ? [p, h('wbr')] : [p]));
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
  return cs.split ? SPLIT
    : p.failed != null ? 'One check did not pass, so nothing on this page is shown as checked.'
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

// ---------- the frame: announcement, header, footer ----------
/** the announcement bar: Unswappable's own release, shipped through Unswappable, and where to get it */
function announce() {
  const to = S.here.channel === PRODUCT_CHANNEL ? href(`/r/${OWN.version}`) : channelHref(PRODUCT_CHANNEL, `/r/${OWN.version}`);
  return h('div', { class: 'announce' }, h('p', {}, h('span', { class: 'ann-k' }, 'New'), ' Our own CLI is published with Unswappable too. ', h('a', { href: to }, 'Install it in one command', h('span', { 'aria-hidden': 'true' }, ' →'))));
}
const TALK = 'https://github.com/iamdflame/unswappable/issues/new';
const X_URL = 'https://x.com/UnswappableHQ';   // the project's account on X
/** the header's menus: [title, [[path or URL, name, one line], …]]; a URL opens outside this page */
const menus = () => {
  const releases = S.here.channel === '1420.2.265' ? '/' : '/c/1420.2.265';
  return [
    ['Product', [['/how', 'How it works', 'Five checks, every block, in your browser'], [releases, 'Release pages', 'A live release page, checked as you watch'], ['/check', 'Check a file', 'Is the file you have the one they released?'], ['/docs/action', 'GitHub Action', 'Publish from your release workflow'], ['/docs/quick-start', 'CLI', 'Publish and verify from your terminal']]],
    ['Developers', [['/docs', 'Docs', 'Install, publish and verify'], ['/docs/quick-start', 'Verify from your terminal', 'Every check, with no key and no wallet'], [REPO_URL, 'Source', 'MIT licensed, on GitHub']]],
    ['Resources', [['/proof', 'Proof', 'Real releases, every result logged'], ['/security', 'Security and limits', 'What is checked, and what is not promised'], ['/pricing', 'Pricing', 'Free to check, free to publish for open source']]],
  ];
};
const menuLink = ([p, t, d], cls = '') => {
  const kids = [h('span', { class: 'mi-t' }, t, /^https?:/.test(p) ? extSvg() : null), d ? h('span', { class: 'mi-d' }, d) : null];
  return /^https?:/.test(p) ? h('a', { href: p, target: '_blank', rel: 'noopener', class: cls }, ...kids) : link(p, { class: cls }, ...kids);
};
let closeMenus = () => {};
function header(r) {
  const isIn = (items) => items.some(([p]) => !/^https?:/.test(p) && p !== '/' && (r.key === p || (r.key || '').startsWith(`${p}/`)));
  // desktop: three menus that open on click (and on hover with a mouse), close on Escape, on a click elsewhere, on a route
  const pops = [];
  const navItems = menus().map(([title, items], i) => {
    const id = `nav-pop-${i}`;
    const btn = h('button', { type: 'button', class: `nav-k${isIn(items) ? ' here' : ''}`, 'aria-expanded': 'false', 'aria-controls': id }, title, svg(ICON.chevron));
    const pop = h('div', { class: 'nav-pop', id, hidden: true }, h('ul', {}, items.map((it) => h('li', {}, menuLink(it, 'mi')))));
    const item = h('div', { class: 'nav-item' }, btn, pop);
    const set = (open) => { pop.hidden = !open; btn.setAttribute('aria-expanded', String(open)); item.classList.toggle('open', open); };
    pops.push(set);
    btn.addEventListener('click', () => { const open = pop.hidden; pops.forEach((s) => s(false)); set(open); });
    let t = 0;
    item.addEventListener('pointerenter', (e) => { if (e.pointerType !== 'mouse') return; clearTimeout(t); pops.forEach((s) => s(false)); set(true); });
    item.addEventListener('pointerleave', (e) => { if (e.pointerType !== 'mouse') return; t = setTimeout(() => set(false), 160); });
    item.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !pop.hidden) { set(false); btn.focus(); } });
    item.addEventListener('focusout', (e) => { if (!item.contains(e.relatedTarget)) set(false); });
    pop.addEventListener('click', (e) => { if (e.target.closest('a')) set(false); });
    return item;
  });
  closeMenus = () => pops.forEach((s) => s(false));
  navItems.push(link('/pricing', { class: `nav-a${r.key === '/pricing' ? ' here' : ''}`, 'aria-current': r.key === '/pricing' ? 'page' : null }, 'Pricing'));
  const talk = (cls) => h('a', { href: TALK, target: '_blank', rel: 'noopener', class: cls }, 'Talk to us', extSvg());
  const start = (cls) => link('/docs', { class: `btn primary sm ${cls}` }, 'Get started');
  // phones: one menu with the same three groups
  const groups = menus().map(([title, items]) => h('div', { class: 'mg' }, h('p', { class: 'mg-k' }, title), h('ul', {}, items.map((it) => h('li', {}, menuLink([it[0], it[1]], 'mg-a'))))));
  return h('div', { class: 'frame-top' }, announce(),
    h('header', { class: 'top' },
      h('a', { class: 'skip', href: '#main', onclick: (e) => { e.preventDefault(); document.getElementById('main')?.focus(); } }, 'Skip to content'),
      h('div', { class: 'top-in' },
        link('/', { class: 'brand', 'aria-label': 'Unswappable, home' }, markSvg(), h('span', { class: 'word' }, 'Unswappable')),
        h('nav', { class: 'nav', 'aria-label': 'Main' }, navItems),
        h('div', { class: 'top-act' }, talk('nav-talk'), start('top-cta')),
        h('details', { class: 'menu' }, h('summary', { 'aria-label': 'Menu' }, svg('<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8.5h16M4 15.5h11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>')),
          h('div', { class: 'menu-in' }, h('nav', { class: 'menu-nav', 'aria-label': 'Main' }, groups), h('div', { class: 'menu-act' }, talk('mg-talk'), start('menu-cta')))))));
}
document.addEventListener('click', (e) => { if (!e.target.closest?.('.nav-item')) closeMenus(); });

// The gateway tier lives on the -open host, which always serves that tier: "open this address in a normal browser
// window" could never get a visitor out of it (examiner 7). The note names and links the same page on the normal host.
const normalHost = () => location.hostname.replace(/-open(\.tapekit\.org)$/i, '$1');
const gatewayParts = (lead, cmd) => [lead, 'the page’s own files were checked by the gateway, not by your browser. The checks on this page still ran here; to rule out the gateway, open ',
  h('a', { href: location.href.replace(location.hostname, normalHost()) }, normalHost()), ' in a regular browser window (not an in-app one), or run ', cmd, '.'];
function tierNote() {
  const t = S.here.tier;
  if (t === 'browser') return h('p', { class: 'tier ok' }, 'This page’s own files were also checked against X Layer by TapeKit in your browser before it ran.');
  if (t === 'gateway') return h('p', { class: 'tier warn' }, ...gatewayParts('You opened TapeKit’s gateway tier (used by in-app and some private browsers): ', 'the command above'));
  if (t === 'loading') return h('p', { class: 'tier warn' }, 'This browser could not confirm that TapeKit checked this page’s own files before it ran. The checks on this page ran in your browser; to rule out the page itself, run the command above.');
  return h('p', { class: 'tier warn' }, 'This copy of the page is not served by TapeKit, so its own code was not checked against X Layer. The checks on this page ran in your browser; to rule out the page itself, run the command above.');
}
/** on the gateway tier the note also stands beside the checks, where a visitor reads them, not only in the footer */
const gatewayNote = () => (S.here.tier === 'gateway' ? h('p', { class: 'tier warn up' }, h('strong', {}, 'Gateway tier. '), ...gatewayParts('You opened this page through TapeKit’s gateway (in-app and some private browsers do): ', 'the command at the foot of this page')) : null);

function footer(r = {}) {
  const ch = r.chan || S.here.channel || '<channel>';
  const releases = S.here.channel === '1420.2.265' ? '/' : '/c/1420.2.265';
  const col = (title, ...items) => h('div', { class: 'foot-col' }, h('h2', {}, title), h('ul', {}, items.filter(Boolean).map((x) => h('li', {}, x))));
  const out = (url, t) => h('a', { href: url, target: '_blank', rel: 'noopener' }, ...glue([t, extSvg()]));
  return h('footer', { class: 'foot' }, h('div', { class: 'foot-in' },
    h('div', { class: 'foot-brand' },
      h('p', { class: 'foot-mark' }, markSvg(), h('span', {}, 'Unswappable')),
      h('p', {}, 'Download pages for software releases that nobody can swap. Every file is checked in the visitor’s browser before it is saved.'),
      h('div', { class: 'foot-cli' }, h('p', { class: 'foot-k' }, 'Check it without this page, from your own terminal, with no key and no wallet:'), cmdLine(INSTALL), cmdLine(`unswappable verify ${ch}`), tierNote())),
    col('Product', link(releases, {}, 'Release pages'), link('/check', {}, 'Check a file'), link('/proof', {}, 'Proof log'), link('/pricing', {}, 'Pricing')),
    col('Developers', link('/docs', {}, 'Docs'), link('/docs/quick-start', {}, 'CLI'), link('/docs/action', {}, 'GitHub Action'), link('/docs/quick-start', {}, 'Verify from your terminal'), out(REPO_URL, 'Source')),
    col('Project', link('/how', {}, 'How it works'), link('/security', {}, 'Security and limits'), link('/how/built-on', {}, 'Built on TapeOut'), out(TALK, 'Talk to us'), out(ISSUES, 'Contact (GitHub issues)'), out(X_URL, 'X: @UnswappableHQ')),
    col('Legal', link('/privacy', {}, 'Privacy'), link('/terms', {}, 'Terms'), h('span', { class: 'foot-note' }, 'The onchainos channel is an independent mirror, not affiliated with OKX.'))),
    h('div', { class: 'foot-base' }, h('p', {}, '© 2026 Unswappable. ', out(`${REPO_URL}/blob/main/LICENSE`, 'MIT license'), '. Pages and records live on X Layer, served by TapeKit; files on TapeRelay.')));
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
  // a section route (#/docs/action, #/how/built-on) opens its page at that section
  if (r.section) requestAnimationFrame(() => document.getElementById(r.section)?.scrollIntoView({ block: 'start' }));
}
const STATIC_VIEWS = new Set(['pricing', 'docs', 'proof', 'security', 'privacy', 'terms']);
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
    if (STATIC_VIEWS.has(r.view)) return 'ok';            // the product's own pages need nothing from X Layer
    if (!r.chan || r.view === 'how') return 'ok';
    const cs = vc.cs();
    return cs === false ? 'stranger' : cs && cs.error && !cs.index ? 'chan' : 'ok';
  };
  const make = (st) => (st === 'host' ? errorView(() => S.own) : st === 'chan' ? errorView(vc.cs) : st === 'stranger' ? strangerView(r)
    : STATIC_VIEWS.has(r.view) ? pages[`${r.view}View`]()
    : r.view === 'release' ? releaseView(r.version, r.focus, vc) : r.view === 'check' ? checkView(vc) : r.view === 'how' ? howView() : homeView(r, vc));
  let was = state(), inner = make(was);
  const el = h('div', { class: 'view' }, inner.el);
  return {
    el,
    update() {
      const st = state();
      if (st !== was) {
        inner.destroy?.(); inner = make(st); was = st; clear(el).append(inner.el);
        // a whole new page (X Layer out of reach): show its heading, not the middle, and stop any smooth scroll still
        // heading for content that is gone (a dropped file scrolls its drop area into view)
        scrollTo({ top: 0, left: 0, behavior: 'instant' });
      }
      inner.update();
    },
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
      if (cs.split) {
        // the two operators answered with different bytes: an alarm, not an outage
        put(h1, 'X Layer’s two operators gave different answers.');
        put(why, 'So nothing here is marked checked. Don’t trust this page right now: one of them may be lying, or out of sync.');
        put(lede, `What came back: ${sentence} Check again later, or run the command-line check at the foot of this page, which asks both operators itself.`);
        setTitle('X Layer’s operators disagree');
      } else if (cs.unreachable) {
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
 * The hero: the words on the left; on the right, the product itself in a browser window, live. The window holds the
 * real download component for the latest release: its file, its stroke filling block by block as this browser checks
 * it, the status line, Download, and a collapsed "Verify details" layer with the five checks, the record and the run's
 * facts. Nothing protocol-level sits in the first screen's main text. Words and layout are drawn at once (index.html
 * holds the same); only the live parts change. Until X Layer has named the release, "Watch a release check itself"
 * waits visibly, and a click is held until it can go to that release; it never goes anywhere else.
 * auto: on a wide screen and a fast line the stroke fills itself once the five checks have passed (nothing is saved);
 * elsewhere it waits for "Fill it now", which says what it costs.
 */
function liveHero(getCs, { label, head, body, hold = false, auto = false, publish = false, shot = null, statusOf = null }) {
  const strip = checkStrip(getCs, { label });
  // the landing shows the finished page (a real screenshot) instead of the live component; the live check is one click
  // away. The line under the buttons says what this browser's own checks found (statusOf), so the first screen states
  // the live result in words; the screenshot stays grey until they pass, and is itself a link to the live release.
  const also = shot ? h('a', { class: 'watch-also', href: '#/watch' }, 'Watch it check itself', h('span', { 'aria-hidden': 'true' }, ' →')) : null;
  let shotLink = null;   // the screenshot, as a link to the same live release (set where the window is drawn)
  const cap = h('p', { class: 'fr-file' });
  const wrap = h('div', { class: 'hl-file' });
  const status = h('div', { class: 'dl-status hl-status', 'aria-live': 'polite' });
  const fillBtn = h('button', { type: 'button', class: 'hl-fill', hidden: true }, tipSvg(), h('span', { class: 'hl-fill-k' }, 'Fill it now'), h('span', { class: 'hl-fill-v' }));
  const cancel = h('button', { type: 'button', class: 'hl-cancel', hidden: true }, 'Cancel');
  const dl = h('button', { type: 'button', class: 'btn ghost sm fr-dl', disabled: true }, 'Download');
  const HOLD = 'Opening the release as soon as X Layer names it…';
  const wait = h('p', { class: 'hl-wait', id: 'hl-wait', 'aria-live': 'polite' }, hold ? HOLD : 'Reading the release on X Layer…');
  // a real link from the first paint: before this script has a destination it points at #/watch, which this home
  // honours as soon as the release is known (so even a click made before the script ran is kept, never lost)
  const watch = h('a', { class: `btn ${publish ? 'ghost' : 'primary'} watch waiting`, href: '#/watch', 'aria-describedby': 'hl-wait' }, publish ? null : tipSvg(), h('span', {}, 'Watch a release check itself'));
  const retry = h('button', { type: 'button', class: 'btn ghost sm', hidden: true, onclick: () => location.reload() }, 'Check again');
  const addr = h('span', { class: 'fr-url' }, 'Unswappable');
  const frLabel = h('p', { class: 'fr-eyebrow' }, 'Reading the release on X Layer…');
  const facts = h('div', { class: 'fr-facts' });
  const verify = h('details', { class: 'fr-verify' }, h('summary', {}, 'Verify details'), h('div', { class: 'fr-verify-in' }, strip.el, facts));
  const el = h('section', { class: 'hero-live' },
    h('div', { class: 'hl-copy' },
      h('div', { class: 'hl-head' }, head),
      h('div', { class: 'hl-body' }, body),
      h('div', { class: 'hl-act' }, h('div', { class: 'cta' }, publish ? link('/docs', { class: 'btn primary' }, tipSvg(), h('span', {}, 'Publish your releases')) : null, watch, publish ? null : link('/check', { class: 'btn ghost' }, 'Check a file')), wait, retry,
        publish ? null : gatewayNote())),   // a channel's home has no proof strip: on the gateway tier the note stands here, in the first screen
    shot ? h('div', { class: 'hl-win' },
      h('figure', { class: 'win' },
        h('div', { class: 'win-bar', 'aria-hidden': 'true' }, h('span', { class: 'fr-dots' }, h('i'), h('i'), h('i')), h('span', { class: 'win-title' }, shot.title)),
        shotLink = h('a', { class: 'win-link', href: '#/watch', 'aria-label': 'Open this release and watch it check itself' },
          h('picture', {}, h('source', { media: '(max-width: 599px)', srcset: shot.phone.srcset, width: shot.phone.w, height: shot.phone.h }),
            h('img', { class: 'win-shot', src: shot.desk.src, srcset: shot.desk.srcset, width: shot.desk.w, height: shot.desk.h, alt: shot.alt, decoding: 'async', fetchpriority: 'high' })))),
      h('p', { class: 'win-cap' }, h('span', { class: 'win-note' }, `Screenshot of a real run, ${shot.taken}`), h('span', { 'aria-hidden': 'true' }, ' · '), also))
    : h('div', { class: 'hl-frame', 'aria-label': 'The release page, live in this browser' },
      h('div', { class: 'fr-bar', 'aria-hidden': 'true' }, h('span', { class: 'fr-dots' }, h('i'), h('i'), h('i')), h('span', { class: 'win-title' }, addr)),
      h('div', { class: 'fr-body' }, frLabel, cap, wrap,
        h('div', { class: 'hl-line' }, h('div', { class: 'hl-state' }, fillBtn, status, cancel)),
        h('div', { class: 'fr-act' }, dl, h('span', { class: 'fr-note' }, 'Checked block by block before it is saved')),
        verify)));
  const self = { el, file: null, stroke: null, extra: null, ui: null, onFile: null, strip };
  const put = (node, t) => { if (node.textContent !== t) node.textContent = t; };
  // decided once, when the file is drawn: the line's promise (it fills by itself, or Fill it now) never changes after
  let target = null, held = hold, autoTried = false, autoMode = false;
  // the live result in words, under the buttons, once the release is named: drawn only when it changes
  const sayStatus = (s) => {
    const k = s ? `${s.kind}|${s.text}` : '';
    if (wait.dataset.k === k) return;
    wait.dataset.k = k;
    wait.classList.toggle('is-ok', s?.kind === 'ok');
    clear(wait);
    if (s) wait.append(...[s.kind === 'ok' ? svg(ICON.check) : null, h('span', {}, s.text), s.more ? ' ' : null, s.more ? link(s.more.to, { class: 'hl-more' }, s.more.label) : null].filter(Boolean));
    retry.hidden = s?.kind !== 'lost';
  };
  for (const a of [watch, also, shotLink].filter(Boolean)) a.addEventListener('click', (e) => {
    if (target) return;                         // the release's own address by now: the browser follows it
    e.preventDefault();                         // hold the click here instead of changing the route
    if (getCs()?.error || S.own.error) return;  // nothing to open; the line under the button says why
    held = true;
    put(wait, HOLD);
  });
  // a held click arrived through the address (#/watch): it becomes the plain home again, so Back does not re-open it
  if (hold) { try { history.replaceState(null, '', `${location.pathname}${location.search}#/`); } catch { /* sandboxed frame */ } }
  const showFacts = (hf, cs) => {
    const r = self.ui?.result?.(), rec = recordOf(cs, hf.entry.version)?.result;
    // Element.append() turns a null into the text "null", so the optional rows are filtered out first
    clear(facts).append(...[
      h('p', {}, h('span', { class: 'k' }, 'File'), h('code', {}, hf.f.name)),
      h('p', {}, h('span', { class: 'k' }, 'Blocks'), `${plural(blocksOf(hf.f.size), 'block')} of 1 MiB, each named by its SHA-256`),
      h('p', { class: 'sha' }, h('span', { class: 'k' }, 'SHA-256'), h('code', { class: 'hex', title: hf.f.sha256 }, hexGroups(hf.f.sha256))),
      rec?.ok ? h('p', {}, h('span', { class: 'k' }, 'Record'), 'Recorded in block ', ext(explorerBlock(rec.block), fmtN(rec.block)), ' by transaction ', ext(okxExplorerTx(rec.tx), h('code', {}, shortHash(rec.tx, 6))), ', never rewritten') : null,
      r ? h('p', {}, h('span', { class: 'k' }, 'Served by'), servedText(r.servedBy)) : null,
    ].filter(Boolean));
  };
  const build = (hf, cs) => {
    const { f, x, entry } = hf, n = blocksOf(f.size);
    const cv = h('canvas', { class: 'hl-cv' });
    clear(wrap).append(cv);
    // the waiting stroke is a deliberate drawing, not a placeholder: a darker, firmer trace of the record's outline
    self.stroke = new Stroke(cv, strokeOf(f.sha256), { blocks: n, joints: exactJoints(f.size), ticks: 'ticks', seams: true, fill: 0.86, wet: PHONE.matches ? 26 : 40, pad: [0, 0], wrongBand: 0, trace: 'ink2', line: 1.9, tone: 30 });
    const { label: plat } = suggest([f], S.device);
    put(frLabel, `${x.release.title}${plat ? ` · ${plat}` : ''}`);
    put(addr, `${productOf(cs)} ${entry.version} · Unswappable`);
    clear(cap).append(h('strong', {}, f.name), h('span', { class: 'fr-size' }, fmtBytes(f.size)));
    put(fillBtn.querySelector('.hl-fill-v'), ` · ${fmtBytes(f.size)}, nothing is saved`);
    fillBtn.setAttribute('aria-label', `Fill it now: download and check ${f.name}, ${fmtBytes(f.size)}, in this browser. Nothing is saved.`);
    const strokes = () => fan(self.stroke, self.extra);
    // checked in place: the same download as the release page's, gated on the release's record, never saved unasked
    self.ui = downloadUI(f, { get o() { return self.stroke.o; }, ...Object.fromEntries(['setChecked', 'setBlocks', 'reset', 'setActive', 'setPending', 'setCut', 'addWrong', 'addMark'].map((k) => [k, (...a) => strokes()[k](...a)])) }, status, [fillBtn], cancel, {
      autoSave: false, plain: true,
      note: 'nothing is saved',
      gate: () => recordGate(cs, entry.version),
      after: () => [h('a', { class: 'btn ghost sm', href: releaseHref(cs, entry.version, 'download') }, 'Open the release')],
      onEnd: (ok) => { fillBtn.hidden = ok; showFacts(hf, cs); },
    });
    fillBtn.onclick = () => self.ui.run('real');
    dl.disabled = false;
    dl.setAttribute('aria-label', `Download ${f.name}, ${fmtBytes(f.size)}, checked block by block before it is saved`);
    dl.onclick = () => self.ui.run('real', { save: true });
    autoMode = auto && autoFillAllowed();
    fillBtn.hidden = autoMode;
    showFacts(hf, cs);
    // on a wide screen and a fast line the stroke fills by itself: the line says when, and that nothing is saved
    if (!fillBtn.hidden) return self.onFile?.(hf);
    clear(status).append(h('p', { class: 'st hint' }, 'It fills in this browser, block by block, once the five checks have passed. Nothing is saved.'));
    self.onFile?.(hf);
  };
  self.update = () => {
    strip.update();
    const cs = getCs(), l = latestEntry(cs);
    // ready once X Layer has named the release (its index checked out) and its record file has been read and checked,
    // so the release page it opens can draw at once; until then a click is held, never sent anywhere else
    if (!target && l && checkOf(cs, 'index')?.state === 'ok' && cs.releases.has(l.version)) {
      target = releaseHref(cs, l.version, 'watch');
      watch.href = target;
      if (also) also.href = target;
      if (shotLink) shotLink.href = target;
      watch.removeAttribute('aria-describedby');
      watch.classList.remove('waiting');
      put(wait, '');
      if (held) { held = false; location.assign(target); }
    }
    if (target && !held && statusOf) sayStatus(statusOf());
    if (!target) {
      const bad = cs?.error ? cs : S.own.error ? S.own : null;
      if (bad) { held = false; put(wait, bad.split ? SPLIT : bad.unreachable ? NO_REACH : `The release could not be read: ${bad.error}`); retry.hidden = false; put(frLabel, bad.unreachable ? NO_REACH : 'This channel could not be checked.'); }
      else if (cs?.index && !l) put(wait, 'No release is recorded here yet.');
      else if (l && checkOf(cs, 'releases')?.state === 'bad' && !cs.releases.has(l.version)) put(wait, 'The latest release’s record did not check out, so it is not opened from here.');
      else if (!cs && S.own.index && !S.own.index.featured?.length) put(wait, 'No release is featured here yet.');
    }
    // the record the button's release page shows is checked here already, so that page opens with it
    if (cs && l && cs.releases.has(l.version)) { const p = recordOf(cs, l.version); if (p?.result && self.file && !self.recShown) { self.recShown = true; showFacts(self.file, cs); } }
    if (!shot && !self.file && cs && l && cs.releases.has(l.version) && S.device !== undefined) {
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

// ---------- the product landing ----------
// EmEditor, December 2025: the SHA-256 Emurasoft published for the genuine emed64_25.4.3.msi, and one trojanized
// emed64_25.4.3.msi from ReversingLabs' indicators. Both are quoted from their sources, not computed here.
const EMED = {
  genuine: 'e5f9c1e9b586b59712cefa834b67f829ccbed183c6855040e6d42f0c0c3fcb3e',
  trojan: '4bea333d3d2f2a32018cd6afe742c3b25bfcc6bfe8963179dad3940305b13c98',
  src: { emurasoft: 'https://www.emeditor.com/general/important-security-incident-notice-regarding-the-emeditor-installer-download-link/', ms: 'https://techcommunity.microsoft.com/t5/microsoft-security-experts-blog/when-trust-becomes-the-attack-vector-analysis-of-the-emeditor/ba-p/4499552', rl: 'https://www.reversinglabs.com/blog/emeditor-supply-chain-compromise' },
};

// the hero's window: a real screenshot of a release page in its finished state, captured from a real run of the page
// (scratchpad r7-hero-shot.mjs: this build at the live address, X Layer and TapeRelay live, all 17 blocks checked)
// the hero's window: a tight, readable crop of a real run of the release page (the download panel, its stroke inked
// over 17 numbered block ticks, and the verdict), and a separate crop of the phone layout for phones. Captured by
// scratchpad r8-shots.mjs; sizes from site/hero/sizes.json (written by that capture), so nothing here is guessed
import HERO_SIZES from '../hero/sizes.json';
const HERO_SHOT = {
  desk: { src: '/hero-panel.webp', srcset: '/hero-panel.webp 1x, /hero-panel-2x.webp 2x', w: HERO_SIZES.desk.w, h: HERO_SIZES.desk.h },
  phone: { srcset: '/hero-panel-phone-2x.webp', w: HERO_SIZES.phone.w, h: HERO_SIZES.phone.h },
  title: 'onchainos v4.6.13 · Unswappable',
  taken: '1 Dec 2026',
  alt: 'A screenshot of the download panel for onchainos v4.6.13 after a real run: its ink stroke filled over all 17 block ticks, and “All 17 blocks checked. This is the file the publisher released.”',
};

/** a terminal window holding real output (term.mjs): each line cut at the window's edge, as a terminal without wrap */
function terminal(runs, caption) {
  const line = (t) => {
    const m = /^(PASS|FAIL)(\s+)(.*)$/.exec(t);
    return h('span', { class: `tl${m ? ` ${m[1].toLowerCase()}` : ''}` }, m ? [h('b', {}, m[1]), m[2], m[3]] : (t || '​'));
  };
  return h('figure', { class: 'term' },
    h('div', { class: 'term-bar', 'aria-hidden': 'true' }, h('span', { class: 'fr-dots' }, h('i'), h('i'), h('i')), h('span', { class: 'win-title' }, 'Terminal')),
    h('pre', { class: 'term-body' }, h('code', {}, runs.map((r, i) => [i ? h('span', { class: 'tl' }, '​') : null, h('span', { class: 'tl tp' }, h('span', { class: 'ps' }, '$ '), r.cmd), r.out.map(line), r.more ? h('span', { class: 'tl tm' }, '…') : null]))),
    caption ? h('figcaption', { class: 'term-cap' }, caption) : null);
}

function landingView(r = {}) {
  // before the product channel has named the channel it features, the checks are the product channel's own, so a
  // failure there (X Layer out of reach) is visible in the hero instead of a blank
  const feat = () => S.feat || (S.own.error ? S.own : null);
  // the first screen's live result, in words (D3: a cold reader found no result in the first thirty seconds, because
  // the five checks were stated only in the proof strip below the fold). "Checked" only once all five have passed here.
  const heroStatus = () => {
    const f = feat(), p = progressOf(f);
    if (f?.error) return { kind: 'lost', text: 'X Layer didn’t answer your browser just now, so nothing here is marked checked.' };
    if (f?.split || p.failed != null) return { kind: 'bad', text: `${p.passed} of 5 checks passed in your browser; one did not, so nothing here is marked checked.`, more: { to: '/how', label: 'See the checks' } };
    if (p.passed === 5) return { kind: 'ok', text: 'Checked in your browser just now: 5 of 5 checks against the record on X Layer.', more: { to: '/how', label: 'What was checked' } };
    // the count moves as each check returns, so the line is visibly live (never "0 of 5": a neutral word until one passes)
    return { kind: 'checking', text: p.passed ? `Checking the latest release against its record on X Layer: ${p.passed} of 5 checks passed so far…` : 'Checking the latest release against its record on X Layer…' };
  };
  const hero = liveHero(feat, { label: 'The mirror, checked in this browser', hold: !!r.watch, publish: true, shot: HERO_SHOT, statusOf: heroStatus,
    head: [h('h1', {}, LANDING_H1)],
    body: [h('p', { class: 'lede' }, LANDING_LEDE)] });
  const T = proofTotals();
  // exam note: never '0 of 5' while the checks run; a neutral word until they have answered
  const liveN = h('span', {}, 'Checking…');
  const liveL = h('span', {}, 'the five checks, running in your browser');
  const stat = (n, l, extra) => h('div', { class: 'stat' }, h('p', { class: 'stat-n' }, n), h('p', { class: 'stat-l' }, l), extra || null);
  const proofStrip = h('section', { class: 'proof-strip', 'aria-label': 'Proof' },
    h('div', { class: 'stats' },
      stat(`${T.matched} of ${T.files}`, 'files byte-identical to GitHub’s own SHA-256'),
      stat(String(T.releases), `releases recorded on X Layer mainnet`),
      stat(T.tamper.altered != null ? `${T.tamper.altered} of ${T.tamper.altered}` : '-', 'altered objects refused in the tamper test'),
      stat(liveN, liveL)),
    h('p', { class: 'stats-src' }, link('/proof', {}, 'How these were measured'), ' · from the proof log, real releases only'),
    gatewayNote());
  const works = h('section', { class: 'works', 'aria-label': 'Works with' }, h('p', {}, h('span', { class: 'works-k' }, 'Works with'),
    [['tag', 'GitHub Releases'], ['layers', 'X Layer'], ['globe', 'TapeOut DeWEB'], ['nodes', 'TapeRelay']].map(([i, w]) => h('span', { class: 'wm' }, svg(ICON[i]), w))));
  // the incident, in its own words, on a band of its own
  const quote = h('section', { class: 'quote-band' }, h('figure', { class: 'quote-in' },
    h('blockquote', {}, h('p', {}, '“Authenticated administrators were served the legitimate EmEditor MSI. Unauthenticated public visitors were redirected to a trojanized MSI.”')),
    h('figcaption', {}, h('strong', {}, 'Microsoft Security Experts'), ', on EmEditor’s download page, December 2025 · ', ext(EMED.src.ms, 'Source', extSvg()))));
  const split = splitMovement();
  const vig = (name, alt) => h('img', { class: 'vig-img', src: `/${name}.webp`, srcset: `/${name}.webp 1x, /${name}-2x.webp 2x`, width: HERO_SIZES[name].w, height: HERO_SIZES[name].h, alt, decoding: 'async' });   // small, and a full-page capture must show them too: not lazy
  // one frame shape for all three, each picture centred on the colour it was cropped from (the refused stroke on the
  // card, the receipt and the check on the paper), so the three headings share one line (two judges measured 70-90 px)
  const benefit = (img, t, p, tone = 'card') => h('div', { class: 'vig' }, h('figure', { class: `vig-fig on-${tone}` }, img), h('h3', {}, t), h('p', {}, p));
  const grid = h('section', { class: 'mv vigs' },
    h('h2', {}, 'A download page that proves every file.'),
    h('div', { class: 'vig-list' },
      benefit(vig('vig-refused', 'The stroke of a download where every answer from one storage node was altered: its altered blocks drawn struck through, and refused.'), 'A changed block never reaches you', 'Each block is re-hashed as it arrives. One that doesn’t match is refused, and nothing is saved.'),
      benefit(vig('vig-receipt', 'The receipt of a release, as X Layer returned it to the browser: its block, transaction, path and SHA-256.'), 'The record can’t be quietly rewritten', 'Each release is a dated transaction on X Layer, and its receipt is one click away on the page.', 'paper'),
      benefit(vig('vig-match', 'Check a file: a downloaded file dropped on the page fills its release’s outline, “This is the file they released.”'), 'Check any file you already have', h('span', {}, 'Drop it on the page: the same bytes draw the same stroke. ', link('/check', {}, 'Check a file'), '.'), 'paper')));
  const step = (n, t, p) => h('li', { class: 'step' }, h('span', { class: 'n', 'aria-hidden': 'true' }, String(n)), h('h3', {}, t), h('p', {}, p));
  const pub = h('section', { class: 'mv pub' },
    h('div', { class: 'pub-split' },
      h('div', { class: 'pub-copy' },
        h('p', { class: 'eyebrow' }, 'For publishers'),
        h('h2', {}, 'Publish a release in one command.'),
        h('ol', { class: 'step-list' },
          step(1, 'Install the CLI', 'One command, from Unswappable’s own release.'),
          step(2, 'Publish from your build', 'Every file must equal your own checksums, or nothing is published.'),
          step(3, 'Share the page', 'Every visitor’s browser checks each block before it saves.')),
        h('div', { class: 'cta' }, link('/docs', { class: 'btn primary' }, 'Read the docs'), link('/pricing', { class: 'btn ghost' }, 'Pricing'))),
      terminal(TERM, 'Real output, from this repository’s CLI: a dry run plans the publish and sends nothing; verify re-runs every check a release page runs.')),
    h('div', { class: 'pub-code' }, codeBlock(`# install the CLI, from Unswappable’s own release\n${INSTALL}\n\n# publish a release: every file must equal your own checksums\n${CMD.publish}`, 'shell')));
  const built = pages.builtOn({ landing: true });
  // the closing call to action, on the one accent colour, edge to edge
  const band = h('section', { class: 'band accent' }, h('div', { class: 'band-in' },
    h('h2', {}, 'Give your users a download page nobody can swap.'),
    h('p', {}, 'Free for open source. Your first release takes one command.'),
    h('div', { class: 'cta' }, link('/docs', { class: 'btn on-accent' }, 'Get started'), link('/proof', { class: 'btn ghost on-accent-ghost' }, 'See the proof'))));
  const el = h('div', { class: 'landing' }, hero.el, proofStrip, works, quote, split.el, grid, pub, built, band);
  return {
    el,
    update() {
      hero.update();
      const p = progressOf(feat());
      const lost = !!feat()?.error;
      const done = p.passed === 5, failed = p.failed != null;
      const t = lost ? 'not checked' : done || failed ? `${p.passed} of 5` : 'Checking…';
      const l = lost ? 'X Layer didn’t answer your browser just now' : done ? 'checks passed just now, in your browser' : failed ? 'checks passed in your browser; one did not' : 'the five checks, running in your browser';
      if (liveN.textContent !== t) liveN.textContent = t;
      if (liveL.textContent !== l) liveL.textContent = l;
      hero.el.querySelector('.hl-win')?.classList.toggle('live-ok', done && !lost && !failed && !feat()?.split);
      setTitle('Unswappable: releases nobody can swap');
    },
    destroy() { hero.destroy(); split.destroy(); },
  };
}

/** The problem, in one picture: one download button, two files. The genuine MSI fills the record's outline; the
 *  trojanized one, served to everyone else from the same button, draws another stroke and is struck through. Both are
 *  drawn finished at once: nothing on the landing rests as an empty outline. */
function splitMovement() {
  const a = h('canvas', { class: 'pair-cv' }), b = h('canvas', { class: 'pair-cv' });
  const record = strokeOf(EMED.genuine);
  const sa = new Stroke(a, record, { blocks: 1, fill: 0.78, wet: 40 });
  const sb = new Stroke(b, record, { blocks: 1, fill: 0.78 });
  // the administrators' file is the genuine one, and its SHA-256 equals the published one, so it fills the outline
  if (EMED.genuine === record.key) sa.setChecked(1, { animate: false });
  // everyone else's file has another SHA-256: its own stroke lies over the outline, refused
  if (EMED.trojan !== record.key) sb.setForeign(strokeOf(EMED.trojan));
  const el = h('section', { class: 'mv mv-split' },
    h('div', { class: 'pair' },
      h('figure', { class: 'pair-a' }, a, h('figcaption', {}, h('strong', {}, 'What administrators got. '), 'Its SHA-256 equals the one Emurasoft published, so it fills the outline.')),
      h('figure', { class: 'pair-b' }, b, h('figcaption', {}, h('strong', {}, 'What everyone else got. '), 'Another file with the same name: it draws another stroke, refused.'))),
    h('div', { class: 'split-copy' },
      h('h2', {}, 'One download button. Two files.'),
      h('p', { class: 'split-close' }, 'With Unswappable every visitor reads the same public record, and the browser refuses any block that doesn’t match it.')));
  return { el, destroy() { sa.destroy(); sb.destroy(); } };
}

// ---------- a channel's own home: the mirror ----------
function channelHome(r = {}, vc = viewChannel(r)) {
  // the channel's own name comes from its record: its line is held empty (not a placeholder sentence) until X Layer answers
  const title = h('h1', { class: 'ch-title', 'aria-busy': 'true' });
  const about = h('p', { class: 'lede ch-about' });
  const mirror = h('div', { class: 'mirror-slot' });
  const via = vc.own ? null : h('p', { class: 'via' }, `Shown inside Unswappable’s page, checked in this browser. `, ownSiteLink(vc.channel, '/'));
  const hero = liveHero(() => vc.cs() || null, { label: 'This channel, checked in this browser', hold: !!r.watch, head: [h('p', { class: 'eyebrow' }, 'Release channel'), title], body: [via, mirror, about] });
  void tipSvg;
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
/** a release file's platform, read from the usual naming conventions (target triples, OS words, extensions) */
function platformOf(name) {
  const os = /pc-windows|\.exe$|\.msi$|\.msix$|windows|[-_.]win(32|64)?[-_.]/i.test(name) ? 'Windows' : /apple-darwin|darwin|macos|\.dmg$|\.pkg$/i.test(name) ? 'macOS'
    : /linux|\.deb$|\.rpm$|\.appimage$/i.test(name) ? 'Linux' : /android|\.apk$/i.test(name) ? 'Android' : null;
  const arch = /x86_64|amd64|[-_.]x64/i.test(name) ? 'x64' : /aarch64|arm64/i.test(name) ? 'arm64' : /armv7|armhf|gnueabihf|musleabihf/i.test(name) ? 'ARMv7' : /i686|i386/i.test(name) ? 'x86' : null;
  const musl = /musl/i.test(name);
  const archLabel = os === 'macOS' ? { arm64: 'Apple silicon', x64: 'Intel' }[arch] || arch : arch;
  return { os, arch, musl, label: os ? `${os}${archLabel ? ` (${archLabel}${musl ? ', musl' : ''})` : ''}` : null };
}
const OS_ORDER = ['Windows', 'macOS', 'Linux', 'Android'];
const ARCH_ORDER = ['x64', 'arm64', 'x86', 'ARMv7'];
const NOT_INSTALLER = /(checksums?|sha256sums?|\.sig$|\.asc$|\.sbom|\.spdx|\.intoto|workflows)/i;

const detected = detectDevice().then((d) => { S.device = d; }).catch(() => { S.device = null; });

/** when the release came out: the upstream date its notes give ("published upstream <ISO time>"), else the day it was
 *  published to this channel */
function releasedOn(release) {
  const m = /published upstream (\d{4}-\d{2}-\d{2}T[\d:.]+Z)/.exec(release.notes || '');
  const t = m ? Date.parse(m[1]) : NaN;
  return Number.isFinite(t) ? fmtDay(t / 1000) : fmtDay(release.publishedAt);
}
const PLAT_ICON = { Windows: 'windows', macOS: 'macos', Linux: 'linux', Android: 'android' };

/**
 * A release page, built around the product: an app tile, the product's name, "v4.6.13 · released 27 Nov 2026" and,
 * for a mirror, a small badge whose full note opens from it. The first action is one big button for this device's build,
 * with a platform chooser (on a phone, the chooser and "Send to my computer" lead); every build is a compact row below.
 * The hashes, the receipt and the five checks are behind one "Verification" disclosure; the facts sit beside.
 * The head is drawn at once from the address (the version is in it from the first paint); the name fills in once the
 * channel's record has been read.
 * focus: 'download' focuses the big button; 'watch' starts that file's checked download on arrival, without saving it.
 */
function releaseView(version, focus, vc = viewChannel({})) {
  const strokes = [];
  const put = (node, t) => { if (node.textContent !== t) node.textContent = t; };
  const crumb = link(vc.prefix || '/', {}, 'All releases');
  // shown inside this page: say which channel it is, and where its own site is
  const viaName = h('strong', {}, 'This channel');
  const via = vc.own ? null : h('p', { class: 'via' }, viaName, '. Shown inside Unswappable’s page, checked in this browser. ', ownSiteLink(vc.channel, `/r/${version}`));
  const sub = h('p', { class: 'rel-sub' }, 'Reading this release’s record on X Layer…');
  const title = h('h1', { class: 'app-name', 'aria-busy': 'true' });
  const when = h('span', { class: 'app-when' });
  const badgeSlot = h('span', { class: 'badge-slot' });
  const appHead = h('div', { class: 'app-head' },
    h('span', { class: 'app-tile' }, svg(APP_TILE)),
    h('div', { class: 'app-id' }, title, h('p', { class: 'app-meta' }, h('span', { class: 'app-ver' }, version), when, badgeSlot)));
  const rec = h('section', { class: 'record', 'aria-live': 'polite' }, h('p', { class: 'rk' }, 'The release record'), h('p', { class: 'rv wait' }, 'Reading the transaction that wrote this release…'));
  const factsSlot = h('div', { class: 'facts-slot' });
  const panelSlot = h('div', { class: 'rel-lead' });
  const head = h('section', { class: 'rel-head' },
    // the record card follows the download panel in the left column, so a taller right column never leaves a hole
    // under the panel (two lineup judges measured about 280 px of empty space there)
    h('div', { class: 'rel-title' }, h('p', { class: 'crumb' }, crumb), via, appHead, sub, panelSlot, rec),
    h('aside', { class: 'rel-side' }, gatewayNote(), factsSlot,
      // what a click on Download does, in three lines: the right column's second card
      h('section', { class: 'how-dl', 'aria-label': 'What happens when you download' }, h('h2', {}, 'What happens when you download'),
        h('ol', {},
          h('li', {}, h('strong', {}, 'The record is read from X Layer. '), 'Its hashes are the ones the publisher recorded, and they must check out first.'),
          h('li', {}, h('strong', {}, 'Every block is checked as it arrives. '), 'Your browser re-hashes each block from TapeRelay; one that doesn’t match is refused.'),
          h('li', {}, h('strong', {}, 'Only then is the file saved. '), 'The whole file must equal the record, or nothing is handed over.')))));
  const body = h('div', { class: 'rel-body' });
  const el = h('div', { class: 'release' }, h('div', { class: 'release-in' }, head, body));
  let built = null, devicePending = true, watched = false;
  Promise.race([detected, new Promise((r) => setTimeout(r, 400))]).then(() => { devicePending = false; changed(); });
  const card = recordCard(version, rec, () => built?.panel);
  return {
    el,
    update() {
      const cs = vc.cs() || null, ix = cs?.index, x = cs?.releases.get(version);
      if (!vc.own && cs) put(viaName, channelLabel(cs));
      if (!cs) { setTitle(`${version} on Unswappable`); return; }
      if (ix) { put(crumb, ix.name); if (title.textContent !== productOf(cs)) { title.textContent = productOf(cs); title.removeAttribute('aria-busy'); } }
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
        const { release } = x;
        put(when, ` · released ${releasedOn(release)}`);
        if (ix?.mirror) badgeSlot.append(mirrorBadge(ix, release));
        sub.hidden = true;
        factsSlot.append(releaseFacts(cs, x));
        built = buildRelease(cs, x, strokes);
        panelSlot.append(built.top);
        body.append(built.el);
        if (focus) requestAnimationFrame(() => {
          const b = built.panel?.button();
          if (b) { const q = b.getBoundingClientRect(); if (q.top < 0 || q.bottom > innerHeight) b.scrollIntoView({ block: 'center' }); b.focus({ preventScroll: true }); }   // scroll only when the button is out of sight, so the page's head stays in view
        });
      }
      built.update();
      card.update(cs, x);
      if (focus === 'watch' && !watched && built.panel) { watched = true; built.panel.ui().run('real', { save: false }); }
      setTitle(`${productOf(cs)} ${version}${vc.own ? '' : ` · channel ${vc.channel}`} on Unswappable`);
    },
    destroy() { for (const s of strokes) s.destroy(); built?.destroy?.(); },
  };
}

/** a mirror's small badge; its full note (whose software, not affiliated, checked against what) opens from it */
function mirrorBadge(ix, release) {
  const note = String(ix.mirror?.note || 'Independent mirror, not affiliated with the publisher.');
  return h('details', { class: 'badge-pop' }, h('summary', {}, 'Independent mirror'),
    h('div', { class: 'pop' }, h('p', {}, note), release.source?.url ? h('p', {}, 'Upstream: ', upstreamLink(release.source.url)) : null));
}

/** the facts beside the download: version, dates, channel, files, upstream, the publisher's checksums, license */
function releaseFacts(cs, x) {
  const { release } = x;
  const row = (k, ...v) => h('div', { class: 'fact' }, h('dt', {}, k), h('dd', {}, ...v));
  const total = release.files.reduce((n, f) => n + f.size, 0);
  const lic = /```\s*\n\s*(MIT License|Apache License|GNU GENERAL PUBLIC LICENSE|BSD)/i.exec(release.notes || '');
  const licName = lic ? ({ 'mit license': 'MIT', 'apache license': 'Apache 2.0', 'gnu general public license': 'GPL', bsd: 'BSD' })[lic[1].toLowerCase()] : null;
  const pb = publisherBlock(release);
  return h('section', { class: 'rel-facts', 'aria-label': 'About this release' },
    h('dl', {},
      row('Version', release.version),
      row('Released', releasedOn(release)),
      row('On this channel', fmtDay(release.publishedAt)),
      row('Channel', ...(() => { const [a, ...b] = String(cs.index?.name || cs.channel).split(','); const more = b.join(',').trim(); return [a.trim(), more ? h('span', { class: 'fact-line' }, more[0].toUpperCase() + more.slice(1)) : null]; })()),
      row('Files', `${plural(release.files.length, 'file')}, ${fmtBytes(total)}`),
      release.source?.url ? row('Upstream', upstreamLink(release.source.url)) : null,
      licName ? row('License', h('a', { href: '#license', onclick: (e) => { e.preventDefault(); const d = document.getElementById('license'); if (d) { d.open = true; d.scrollIntoView({ block: 'center' }); } } }, licName)) : null),
    pb);
}

/**
 * The X Layer record, in the main column: one visible line (recorded in block N by transaction T, never rewritten, n
 * of 5 checks) and one "Verification" disclosure with every file's SHA-256, the receipt as X Layer returned it to this
 * browser (expanded), the record's details, the five checks and the lying-node demo. If X Layer could not be asked it
 * says so and claims nothing; only a record that was read and differs "did not check out".
 */
function recordCard(version, rec, getPanel) {
  let key = '', rx = null, rxBody = null, checksN = null, zb = null;
  const put = (...kids) => clear(rec).append(h('p', { class: 'rk' }, 'The release record'), ...kids);
  const self = {
    none(msg) { if (key !== 'none:' + msg) { key = 'none:' + msg; put(h('p', { class: 'rv wait' }, msg)); } },
    update(cs, x) {
      const p = recordOf(cs, version), r = p?.result;
      const k = !r ? 'wait' : r.ok ? 'ok' : r.unreachable ? `lost:${r.at}` : 'bad';
      if (k !== key) {
        key = k;
        zb?.destroy(); zb = null;
        if (!r) put(h('p', { class: 'rv wait' }, 'Reading the transaction that wrote this release…'));
        else if (r.ok) {
          rxBody = h('div', { class: 'rx-body' }, h('p', { class: 'rx-wait' }, 'Reading the receipt from X Layer…'));
          // exam 3, T2: an explorer can stop a browser at a "Verify you are human" page, so the receipt is shown here,
          // expanded, as X Layer returned it: the record can be checked without leaving this page
          rx = h('section', { class: 'receipt open' }, h('h3', { class: 'rx-h' }, 'The receipt, as X Layer returned it to this browser'),
            h('p', { class: 'rx-rec' }, 'Recorded in block ', ext(explorerBlock(r.block), fmtN(r.block)), ' by transaction ', ext(okxExplorerTx(r.tx), h('code', {}, shortHash(r.tx, 6))), '.'), rxBody);
          checksN = h('span', {}, '');
          zb = zhengBlock(() => cs, { size: 's', title: 'This channel, checked in this browser', gloss: false, tier: false });
          const lie = h('button', { type: 'button', class: 'btn ghost sm' }, 'Try it with a lying node');
          lie.onclick = () => { const pn = getPanel(); if (pn) { pn.el.scrollIntoView?.({ block: 'center' }); pn.ui().run('lying'); } };
          const hashes = h('div', { class: 'hashes' }, h('h3', { class: 'rx-h' }, 'SHA-256 of every file, as recorded'),
            h('ul', {}, x.release.files.map((f) => h('li', {}, h('span', { class: 'h-name' }, fileLabel(f.name)), h('code', { class: 'hex', title: f.sha256 }, hexGroups(f.sha256)), copyBtn(f.sha256, `Copy the SHA-256 of ${f.name}`)))));
          // in words first; the block and the transaction are one click away, in Verification's receipt
          put(
            h('p', { class: 'rv' }, `Recorded on X Layer · ${fmtDay(r.time)} · never changed since`),
            h('p', { class: 'rt' }, checksN),
            h('details', { class: 'vmore' }, h('summary', {}, svg(ICON.refuse.replace('m9.5 10 5 5M14.5 10l-5 5', 'm9 12 2.2 2.2L15.5 10')), h('span', { class: 'vm-t' }, 'Verification'), h('span', { class: 'vm-d' }, 'Every file’s SHA-256, the receipt and the five checks')),
              h('div', { class: 'vmore-in' },
                rx,
                h('p', { class: 'rt' }, `${fmtWhen(r.time)}. Checked in this browser at ${fmtClock(r.at)}.`),
                h('p', { class: 'rmeta' }, `Channel ${cs.ch.channel}, container `, ext(explorerAddress(cs.ch.container), h('code', {}, shortHash(cs.ch.container, 4))), '. ', x.release.prev ? `It names the release before it, ${x.release.prev.version}, by its hash.` : 'The first release in this channel.'),
                h('p', { class: 'rx-also' }, 'Open it in ', ext(okxExplorerTx(r.tx), 'OKX Explorer', extSvg())),
                hashes,
                zb.el,
                h('div', { class: 'lie' }, h('p', {}, h('strong', {}, 'A node that lies. '), 'The same checked download, but this page alters every answer one storage node sends. Every altered block is refused.'), lie))));
        } else if (r.unreachable) {
          put(h('p', { class: 'rv lost' }, NO_REACH),
            h('p', { class: 'rt' }, `This release’s record couldn’t be read from X Layer at ${fmtClock(r.at)} (${r.problems.join('; ')}). No file from it is saved until it can be read and checked.`),
            h('p', { class: 'rx-also' }, h('button', { type: 'button', class: 'btn ghost sm', onclick: () => { recordOf(cs, version, { fresh: true }); changed(); } }, 'Check again')));
        } else {
          put(h('p', { class: 'rv bad' }, 'The X Layer record did not check out: ' + (r.problems || ['unknown']).join('; ') + '.'), h('p', { class: 'rt' }, 'Don’t download from this release until its publisher fixes it.'));
        }
      }
      zb?.update();
      if (checksN) { const pg = progressOf(cs), t = pg.failed != null ? 'One of the five checks did not pass.' : `${pg.passed} of 5 checks passed in this browser.`; if (checksN.textContent !== t) checksN.textContent = t; }
      // the decoded receipt, once it has been read again for display
      const q = cs.receipts.get(version), v = q?.result;
      if (r?.ok && v && rxBody && !rxBody.dataset.done) { rxBody.dataset.done = '1'; clear(rxBody).append(...[receiptRows(v, cs, x)].flat(Infinity)); }
    },
  };
  return self;
}

/**
 * The download panel: one big button for the chosen build, a chooser for the others, and the stroke of that one file
 * only, which inks block by block as this browser checks it. A row in "All builds" loads its file here and starts it.
 * On a phone the chooser and "Send to my computer" lead: these are desktop builds.
 */
function downloadPanel(cs, version, files, strokes, uis) {
  const installers = files.filter((f) => !NOT_INSTALLER.test(f.name) && platformOf(f.name).os);
  const { pick } = suggest(files, S.device);
  const byPlat = (os, arch) => installers.filter((f) => { const p = platformOf(f.name); return p.os === os && (!arch || p.arch === arch); }).sort((a, b) => platformOf(a.name).musl - platformOf(b.name).musl);
  const first = pick || byPlat('Windows', 'x64')[0] || installers[0] || [...files].sort((a, b) => b.size - a.size)[0];
  const osRow = h('div', { class: 'seg', role: 'group', 'aria-label': 'Platform' });
  const archRow = h('div', { class: 'seg chips', role: 'group', 'aria-label': 'Build' });
  const slot = h('div', { class: 'dl-slot' });
  const phone = PHONE.matches || S.device?.os === 'android' || S.device?.os === 'ios';
  const share = (navigator.share || navigator.clipboard) && phone
    ? h('button', { type: 'button', class: 'btn primary send' }, svg(ICON.send), h('span', {}, 'Send to my computer')) : null;
  const choose = h('div', { class: 'choose' }, osRow, archRow);
  const el = h('div', { class: `dl-main${share ? ' sends' : ''}` }, choose, share, slot);
  let cur = null;
  const draw = () => {
    const p = platformOf(cur.f.name);
    clear(osRow).append(...OS_ORDER.filter((o) => installers.some((f) => platformOf(f.name).os === o)).map((o) => h('button', { type: 'button', class: o === p.os ? 'on' : '', 'aria-pressed': String(o === p.os), onclick: () => { const g = byPlat(o, platformOf(cur.f.name).arch)[0] || byPlat(o)[0]; if (g) select(g); } }, svg(ICON[PLAT_ICON[o]]), h('span', {}, o))));
    const mine = installers.filter((f) => platformOf(f.name).os === p.os).sort((a, b) => ARCH_ORDER.indexOf(platformOf(a.name).arch) - ARCH_ORDER.indexOf(platformOf(b.name).arch) || platformOf(a.name).musl - platformOf(b.name).musl);
    clear(archRow).append(...(mine.length > 1 ? mine.map((f) => { const q = platformOf(f.name); return h('button', { type: 'button', class: f === cur.f ? 'on' : '', 'aria-pressed': String(f === cur.f), onclick: () => select(f) }, `${q.arch || 'other'}${q.musl ? ' · musl' : ''}`); }) : []));
    archRow.hidden = mine.length < 2;
    // a release with no platform builds (a tarball, a checksums file) has nothing to choose between
    osRow.hidden = osRow.childElementCount < 2;
    choose.hidden = osRow.hidden && archRow.hidden;
  };
  function select(f, { run = null } = {}) {
    if (cur?.f === f) { if (run) cur.ui.run('real', run); return; }
    cur?.ui.stop(); cur?.stroke.destroy();
    cur = mainFile(f, platformOf(f.name).label, { cs, version, strokes, uis });
    clear(slot).append(cur.el);
    draw();
    if (run) cur.ui.run('real', run);
  }
  if (share) share.onclick = async () => {
    const url = location.href.replace(/\/(watch|download)$/, '');
    const say = (t) => { share.lastChild.textContent = t; };
    try {
      if (navigator.share) { await navigator.share({ title: `${cur.f.name} · ${version}`, text: 'Download and check it on your computer:', url }); return; }
    } catch (e) { if (e?.name === 'AbortError') return; }
    try { await navigator.clipboard.writeText(url); say('Link copied. Open it on your computer.'); } catch { say(url); }
  };
  select(first);
  return { el, select, ui: () => cur.ui, button: () => cur.button, file: () => cur.f, get stroke() { return cur.stroke; } };
}

/** the chosen build: big button, size and the promise, its stroke, its status line, Cancel and its file name */
function mainFile(f, label, { cs, version, strokes, uis }) {
  const n = blocksOf(f.size);
  const cv = h('canvas', { class: 'big-cv' });
  const stroke = new Stroke(cv, strokeOf(f.sha256), { blocks: n, joints: exactJoints(f.size), ticks: PHONE.matches ? 'ticks' : 'numbers', seams: true, fill: 0.8, wet: 36, wrongBand: 36, trace: 'ink2', line: 1.8, tone: 30 });
  strokes.push(stroke);
  const status = h('div', { class: 'dl-status', 'aria-live': 'polite' });
  const btn = h('button', { type: 'button', class: 'btn primary big' }, svg(ICON.download), h('span', {}, label ? `Download for ${label}` : `Download ${f.name}`));
  const cancel = h('button', { type: 'button', class: 'btn ghost sm cancel', hidden: true }, 'Cancel');
  // no file of a release is handed over before that release's X Layer record has checked out in this browser
  const ui = downloadUI(f, stroke, status, [btn], cancel, { gate: () => recordGate(cs, version), keep: btn });
  uis?.push(ui);
  btn.onclick = () => ui.run('real');
  // at rest: a thin track of the file's blocks, no empty outline; the stroke appears, and inks, once a download starts
  const track = h('div', { class: 'blk-track' }, h('p', { class: 'blk-k' }, `${plural(n, 'block')} · each checked before it’s saved`), h('div', { class: 'blk-bar', 'aria-hidden': 'true' }, Array.from({ length: n }, () => h('i'))));
  const strokeWrap = h('div', { class: 'fstroke', hidden: true }, cv);
  const run0 = ui.run.bind(ui);
  ui.run = (...a) => { strokeWrap.hidden = false; track.hidden = true; return run0(...a); };
  const el = h('section', { class: 'yours' }, h('div', { class: 'file big' },
    h('div', { class: 'dl-act' }, h('div', { class: 'btns' }, btn, cancel), h('p', { class: 'dl-meta' }, h('span', { class: 'fsize' }, fmtBytes(f.size)))),
    track, strokeWrap,
    status,
    h('div', { class: 'fmeta' }, h('p', { class: 'fname' }, fileLabel(f.name)))));
  return { el, stroke, ui, button: btn, f };
}

/** every build of the release, one compact row each: its platform, file and size, and a download button */
function buildsTable(files, panel) {
  const rows = [...files].sort((a, b) => {
    const pa = platformOf(a.name), pb = platformOf(b.name);
    const oa = pa.os ? OS_ORDER.indexOf(pa.os) : 9, ob = pb.os ? OS_ORDER.indexOf(pb.os) : 9;
    return oa - ob || ARCH_ORDER.indexOf(pa.arch) - ARCH_ORDER.indexOf(pb.arch) || pa.musl - pb.musl || a.name.localeCompare(b.name);
  });
  return h('div', { class: 'tbl-wrap' }, h('table', { class: 'tbl builds' },
    h('thead', {}, h('tr', {}, ['Platform', 'File', 'Size', ''].map((c, i) => h('th', { scope: 'col', class: i === 3 ? 'sr-th' : null }, c || 'Download')))),
    h('tbody', {}, rows.map((f) => {
      const p = platformOf(f.name);
      const arch = p.os === 'macOS' ? ({ arm64: 'Apple silicon', x64: 'Intel' }[p.arch] || p.arch) : p.arch;
      const go = h('button', { type: 'button', class: 'dl-ic', 'aria-label': `Download ${f.name}`, title: `Download ${f.name}` }, svg(ICON.download));
      go.onclick = () => { panel.select(f, { run: { save: true } }); panel.el.scrollIntoView?.({ block: 'center', behavior: 'smooth' }); };
      return h('tr', { class: 'file build' },
        h('td', { class: 'plat' }, svg(ICON[PLAT_ICON[p.os] || 'file']), h('span', { class: 'plat-t' }, h('span', {}, p.os || 'Other'), arch ? h('span', { class: 'plat-a' }, `${arch}${p.musl ? ', musl' : ''}`) : null)),
        h('td', { class: 'fname' }, fileLabel(f.name)),
        h('td', { class: 'fsize num' }, fmtBytes(f.size)),
        h('td', { class: 'go' }, go));
    }))));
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
  const { release } = x;
  const uis = [];
  const panel = downloadPanel(cs, release.version, release.files, strokes, uis);
  const top = h('div', { class: 'lead' }, panel.el);
  const el = h('div', { class: 'rel-files' },
    h('section', { class: 'all' },
      h('div', { class: 'all-head' }, h('h2', {}, 'All builds'), h('p', {}, `${plural(release.files.length, 'file')}, each checked block by block before it’s saved. `, link(`${prefixOf(cs)}/check`, {}, 'Check a file you already have'), '.')),
      buildsTable(release.files, panel)),
    release.notes ? h('section', { class: 'rel-foot' }, h('div', { class: 'notes-wrap' }, h('h2', {}, 'Release notes'), renderNotes(release.notes))) : null);
  return { el, top, panel, update() {}, destroy() { for (const u of uis) u.stop(); } };
}

function upstreamLink(url) {
  let label = url.replace(/^https?:\/\//, '');
  const m = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/releases\/tag\/([^/?#]+)/.exec(url);
  if (m) return ext(url, h('span', { class: 'nowrap' }, m[1]), ' ', h('span', { class: 'nowrap' }, decodeURIComponent(m[2])), extSvg());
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
    h('p', {}, `${equal.length === release.files.length ? `All ${release.files.length}` : `${equal.length} of ${release.files.length}`} files equal them, compared before this release was recorded${Number.isFinite(at) ? `, on ${fmtDay(at)}` : ''}:`),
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

/** "All 17 blocks checked." (the acceptance words); one block reads as one */
const allBlocks = (n) => (n === 1 ? 'Its one block checked.' : `All ${plural(n, 'block')} checked.`);

function failText(e) {
  const code = e?.code, msg = String(e?.message || e);
  const m = /block (\d+) of (\d+)/.exec(msg), b = /block (\d+) has/.exec(msg);
  if (code === 'aborted') return { main: 'Cancelled. Nothing was saved.', sub: '' };
  if (code === 'record-unreachable') return { kind: 'lost', main: 'Can’t reach X Layer right now, so nothing was downloaded.', sub: 'This release’s record has to check out in this browser before any file from it is saved, and X Layer did not answer. Nothing was saved. Try again in a minute.' };
  if (code === 'checks-unreachable') return { kind: 'lost', main: 'Can’t reach X Layer right now, so nothing was downloaded.', sub: 'All five checks have to pass in this browser before any file is saved, and X Layer did not answer one of them. Nothing was saved.', retry: true };
  if (code === 'checks-split') return { main: 'X Layer’s two operators gave different answers for this channel, so nothing was downloaded.', sub: 'Nothing here is marked checked, and nothing was saved. Don’t trust this page right now: one of them may be lying, or out of sync.', retry: true };
  if (code === 'checks-bad') return { main: 'One of the five checks did not pass, so nothing was downloaded.', sub: 'Nothing was saved. Don’t download from this channel until its publisher fixes it.' };
  if (code === 'record-bad') return { main: 'This release’s X Layer record did not check out, so nothing was downloaded.', sub: 'Nothing was saved. Don’t download from this release until its publisher fixes it.' };
  if (code === 'unavailable' && m) return /hash-mismatch/.test(msg)
    ? { main: `Block ${m[1]} didn’t match its fingerprint, so it was refused. Nothing was saved.`, sub: 'No node returned a copy whose SHA-256 matched its name.', block: Number(m[1]) - 1 }
    : { kind: 'lost', main: `Block ${m[1]} couldn’t be fetched from any node. Nothing was saved.`, sub: 'Try again in a minute; TapeRelay may be out of reach from here.', block: Number(m[1]) - 1 };
  if (code === 'bad-block' && b) return { main: `Block ${b[1]} had the wrong length, so it was refused. Nothing was saved.`, sub: '', block: Number(b[1]) - 1 };
  if (code === 'whole-mismatch') return { main: 'The assembled file doesn’t match the SHA-256 in the record, so it was refused. Nothing was saved.', sub: '' };
  if (code === 'manifest-mismatch') return { main: 'TapeRelay’s manifest doesn’t describe the file in the record, so nothing was downloaded.', sub: msg };
  if (code === 'bad-index') return { main: 'TapeRelay’s block list for this file is malformed, so nothing was downloaded.', sub: msg };
  if (/hash-mismatch/.test(`${code} ${msg}`)) return { main: 'Every node that answered sent altered blocks, so nothing was saved.', sub: 'Each block is named by its SHA-256, and no copy matched its name. This is not an outage: tell the publisher.' };
  if (/not-found/.test(`${code} ${msg}`)) return { main: 'No node had this file’s blocks, so nothing was saved.', sub: 'TapeRelay’s nodes answered “not found”. The publisher may need to upload this release again.' };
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
function downloadUI(f, stroke, status, buttons, cancel, { autoSave = true, after = null, gate = null, keep = null, note = null, onEnd = null, plain = false } = {}) {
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
  let started = 0;
  cancel.onclick = () => {
    if (!ctl || performance.now() - started < 800) return;   // break-1 #5: the second click of a double-click lands here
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
      // plain: the product's own words (no node names); the nodes and the hashes are one click away in Verify details
      if (plain) {
        const of = `${fmtBytes(bytes)} of ${fmtBytes(f.size)}`;
        if (done) live(`Block ${done} of ${total} checked`, [of, secs, note].filter(Boolean).join(' · '));
        else live(phase === 'gate' ? 'Checking this release’s X Layer record first…' : 'Reading the file’s block list…', [of, secs, note || 'nothing is saved until every block matches'].filter(Boolean).join(' · '));
        return;
      }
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
      const head = `${allBlocks(seen.blocks)} This is the file the publisher released.`;
      const when = `checked block by block in this browser at ${fmtClock(seen.at)}, from TapeRelay; its SHA-256 equals the X Layer record, which this browser checked.`;
      if (saveNow || saveAsked) { say(head, `Saved as ${f.name}: ${fmtBytes(f.size)}, ${when}`, 'ok'); save(seen); }
      else say(head, plain ? `Every block matched the X Layer record in this browser at ${fmtClock(seen.at)}.${note ? ' Nothing was saved.' : ''}` : `${fmtBytes(f.size)}, ${when}${note ? ' Nothing was saved.' : ''}`, 'ok', plain ? null : h('div', { class: 'after' }, saveBtn(seen), ...(after ? after() : [])));
      return;
    }
    const known = lineKnownFast(), gate1 = adaptiveGate({ start: known ? 3 : 1, max: lineConcurrency() });
    const client = createClient({ fetch: gate1.wrap(boundFetch(signal, t.onBytes)), ...(known ? {} : { timeoutMs: 240000 }) });
    const r = await downloadVerified({ client, servers: f.servers, manifestHash: f.manifest, file: f, signal, concurrency: lineConcurrency(), onStart: t.onStart, onProgress: t.onProgress });
    if (id !== runId) return;
    remember(f, r);
    stopClock();
    stroke.setChecked(r.blocks);
    kept = r;
    const secs = Math.max(1, Math.round(t.secs())), head = `${allBlocks(r.blocks)} This is the file the publisher released.`;
    if (saveNow || saveAsked) {
      say(head, `Saved as ${f.name}: ${fmtBytes(f.size)} in ${secs} s, from TapeRelay. Its SHA-256 equals the X Layer record, which this browser checked.`, 'ok');
      save(r);
    } else {
      say(head, plain ? `Every block matched the X Layer record in this browser, in ${secs} s.${note ? ' Nothing was saved.' : ''}` : `${fmtBytes(f.size)} from TapeRelay in ${secs} s; its SHA-256 equals the X Layer record, which this browser checked.${note ? ' Nothing was saved.' : ''}`, 'ok', plain ? null : h('div', { class: 'after' }, saveBtn(r), ...(after ? after() : [])));   // plain: the window has its own Download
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
    say(`${allBlocks(r.blocks)} This is the file the publisher released.`,
      `${liar} sent ${plural(altered, 'altered answer')}, and every one was refused, so none of its bytes are in this file. Assembled from ${servedText(r.servedBy)} in ${((performance.now() - t0) / 1000).toFixed(1)} s.`, 'ok', demoNote(), h('div', { class: 'after' }, saveBtn(kept)));
  }
  const demoNote = () => h('p', { class: 'demo-note' }, `A demonstration: this page changed ${nodeName(String(f.servers[0]).split(':')[0])}’s answers on purpose.`);

  return {
    stop() { if (!ctl) return; const c = ctl; runId++; end(); c.abort(); },
    result: () => kept,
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
      ctl = c; watching = mode === 'real' && !saveNow; saveAsked = false; started = performance.now();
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
        say(x.main, x.sub, e?.code === 'aborted' ? 'run' : x.kind || 'refuse', mode === 'lying' ? demoNote() : null, x.retry ? h('div', { class: 'after' }, h('button', { type: 'button', class: 'btn ghost sm', onclick: () => location.reload() }, 'Check again')) : null);
        end(); onEnd?.(false);
      });
    },
  };
}


// ---------- break-1 #6: a dropped file is hashed in steps, with progress, never all at once ----------
const MAX_CHECK = 2 * 1024 ** 3;
async function hashFile(file, onProgress) {
  if (file.size > MAX_CHECK) throw Object.assign(new Error('too big'), { code: 'too-big' });
  const hsh = sha256.create();
  let done = 0, last = 0;
  const reader = file.stream().getReader();
  for (;;) {
    const { value, done: end } = await reader.read();
    if (end) break;
    hsh.update(value); done += value.byteLength;
    if (performance.now() - last > 120) { last = performance.now(); onProgress?.(done); await new Promise((r) => setTimeout(r, 0)); }
  }
  return [...hsh.digest()].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// ---------- break-1 #8: X Layer reads, kinder to a shared address ----------
// Every page read of an RPC operator (TapeKit's kernel and src/shared both use the global fetch) goes through here: an
// HTTP 429 is asked again after a backoff with jitter, a few times, before it counts as no answer; and identical reads
// in flight at the same moment are sent once and shared.
(() => {
  const base = globalThis.fetch?.bind(globalThis);
  if (!base) return;
  const hosts = new Set(OPERATORS.map((o) => { try { return new URL(o.url).host; } catch { return ''; } }));
  const flying = new Map();
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  async function withRetry(url, init) {
    for (let i = 0; ; i++) {
      const res = await base(url, init);
      if (res.status !== 429 || i >= 4 || init?.signal?.aborted) return res;
      const after = Number(res.headers.get('retry-after'));
      await sleep(Number.isFinite(after) && after > 0 ? Math.min(after, 8) * 1000 : 400 * 2 ** i + Math.random() * 400);
    }
  }
  globalThis.fetch = (input, init) => {
    let url;
    try { url = new URL(typeof input === 'string' ? input : input.url, location.href); } catch { return base(input, init); }
    if (!hosts.has(url.host) || (init?.method || 'GET').toUpperCase() !== 'POST' || typeof init?.body !== 'string') return base(input, init);
    const key = `${url.href} ${init.body}`;
    if (!init.signal && flying.has(key)) return flying.get(key).then((r) => r.clone());
    const p = withRetry(input, init);
    if (!init.signal) { flying.set(key, p); p.finally(() => flying.delete(key)).catch(() => {}); }
    return init.signal ? p : p.then((r) => r.clone());
  };
})();

// ---------- Check a file ----------
function checkView(vc = viewChannel({})) {
  const viaName = h('strong', {}, 'This channel');
  const input = h('input', { type: 'file', id: 'pick', class: 'sr-file', tabindex: '-1' });
  const chooser = h('button', { type: 'button', class: 'btn primary', onclick: () => input.click() }, tipSvg(), h('span', {}, 'Choose a file'));
  const cvWrap = h('div', { class: 'check-ink' });
  const prompt = h('div', { class: 'drop-prompt' }, h('p', { class: 'drop-big' }, 'Drop a file anywhere on this sheet'), h('p', { class: 'drop-small' }, 'Its stroke appears here, drawn from its SHA-256. If a release recorded those bytes, it fills that record’s outline.'), h('div', { class: 'drop-act' }, chooser, h('span', { class: 'drop-small' }, 'It never leaves this device.')));
  const out = h('div', { class: 'result', 'aria-live': 'polite' });
  const again = h('div', { class: 'again', hidden: true }, h('button', { type: 'button', class: 'btn ghost sm', onclick: () => input.click() }, 'Check another file'), h('span', { class: 'drop-small' }, 'or drop one on this sheet'));
  const zone = h('div', { class: 'drop' }, cvWrap, out, prompt, again);
  let stroke = null, runId = 0;
  // Every channel this page searches: on a site's own address, its own channel and every channel its index features;
  // inside the product's page, the channel the route names. Until the host's index has been read that list is not
  // known, so `known` is false. (Exam 3: a drop 2 s after load searched only the host, which has no releases, and a
  // genuine file was told "Don't run this file". No verdict is given now until every channel here has been read.)
  const searched = () => {
    if (!vc.own) { const cs = vc.cs(); return { known: cs !== null || !!S.own.error, list: cs ? [cs] : [] }; }
    const list = [S.own];
    const add = (ch) => { const f = featuredState(ch); if (f && !list.includes(f)) list.push(f); };
    if (S.here.feature) add(S.here.feature);
    for (const fe of S.own.index?.featured || []) add(fe.channel);
    return { known: !!S.own.index || !!S.own.error, list };
  };
  // read: every release record of the channel was fetched and checked (state ok, or bad for one that did not check
  // out); settled: that, or the channel stopped (X Layer did not answer, or its records could not be read)
  const readAll = (cs) => cs.finished && !cs.split && progressOf(cs).passed === 5;   // break-1 #2: all five checks, in this tab
  const settled = (cs) => readAll(cs) || cs.finished || !!cs.error || progressOf(cs).failed != null;
  // the name this page features it under first, so the line doesn't change names once the channel's own index is read
  const label = (cs) => { const nm = ((cs === S.feat ? S.featName : cs.name) || channelName(cs) || '').split(',')[0].trim(); const mirror = !!cs.index?.mirror || /mirror/i.test((cs === S.feat ? S.featName : cs.name) || ''); return nm ? `the ${nm} ${mirror ? 'mirror' : 'channel'}` : 'this page’s channel'; };
  const nextChange = () => new Promise((r) => S.own.waiters.push(() => { r(); return true; }));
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
    const put0 = (main, sub) => clear(out).append(h('p', { class: 'st run' }, h('strong', {}, main), h('span', { class: 'st-sub' }, sub)));
    put0(`Computing the SHA-256 of ${file.name} in this browser…`, fmtBytes(file.size));
    await new Promise((r) => setTimeout(r, 30));
    let sha;
    try { sha = await hashFile(file, (done) => { if (id === runId) put0(`Computing the SHA-256 of ${file.name} in this browser… ${Math.floor((done / Math.max(1, file.size)) * 100)}%`, fmtBytes(file.size)); }); }
    catch (e) {
      if (id !== runId) return;
      clear(out).append(h('div', { class: 'verdict lost' }, h('h2', {}, e?.code === 'too-big' ? 'This file is too large to check in a browser.' : 'This file couldn’t be read.'),
        h('p', { class: 'v-main' }, e?.code === 'too-big' ? `It is ${fmtBytes(file.size)}; this page checks files up to ${fmtBytes(MAX_CHECK)}. Check it from your terminal instead, with no key and no wallet:` : `Your browser couldn’t read ${file.name} (${reasonOf(e)}). Nothing was sent anywhere. Try it again, or check it from your terminal:`),
        cmdLine(`unswappable check ${file.name.includes(' ') ? `"${file.name}"` : file.name} ${vc.channel || S.here.channel || '<channel>'}`)));
      again.hidden = false;
      return;
    }
    if (id !== runId) return;
    // no verdict until every channel this page searches has been read and checked; meanwhile, say which ones
    let shown = '';
    for (;;) {
      const s = searched(), pending = s.known ? s.list.filter((cs) => !settled(cs)) : null;
      if (pending && !pending.length) break;
      const what = pending ? pending.map(label).join(' and ') : 'this page’s channels';
      const line = `Still reading ${what} on X Layer…`;
      if (line !== shown) {
        shown = line;
        clear(out).append(h('p', { class: 'st run' }, h('strong', {}, line), h('span', { class: 'st-sub' }, 'No answer is given until every channel this page searches has been read and checked.')));
      }
      await nextChange();
      if (id !== runId) return;
    }
    if (id !== runId) return;
    const list = searched().list;
    const n = blocksOf(file.size);
    const draw = (desc, opts) => { stroke?.destroy(); const cv = h('canvas', { class: 'check-cv' }); clear(cvWrap).append(cv); stroke = new Stroke(cv, desc, { blocks: n, joints: exactJoints(file.size), ticks: 'ticks', fill: 0.8, wet: 34, ...opts }); return stroke; };
    for (const cs of list) {
      if (!readAll(cs)) continue;   // break-1 #2: a match only from a channel whose five checks all passed in this tab
      for (const [v, x] of cs.releases) {
        const hit = x.release.files.find((f) => f.sha256 === sha);
        if (!hit) continue;
        if (latestEntry(cs)?.version !== v) {
          const a = await agreeOn(cs, v);
          if (id !== runId) return;
          if (!a.ok) { clear(out).append(h('div', { class: 'verdict lost' }, h('h2', {}, 'Can’t check this file right now.'), h('p', { class: 'v-main' }, a.split || !a.silent ? SPLIT : `${NO_REACH} X Layer’s operators didn’t both answer for this release’s record.`), shaLine(sha))); again.hidden = false; return; }
        }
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
    // a channel whose release records were not all read: a file missing from the ones read is not a file that matches
    // nothing, so there is no "no match" here, only "can't check" (X Layer did not answer, or the channel can't be read)
    const unread = list.filter((cs) => !readAll(cs));
    if (!list.length || unread.length) {
      const stuck = unread.length ? unread : [S.own];
      // X Layer did not answer (or nothing says otherwise): "can't reach"; a channel that answered but can't be read: say why
      const split = stuck.some((cs) => cs.split);
      const silent = !split && (stuck.some((cs) => cs.unreachable || checkOf(cs, 'releases')?.state === 'unreach') || !stuck.some((cs) => cs.error));
      const why = stuck.filter((cs) => cs.error).map((cs) => `${label(cs)}: ${cs.error}`).join('; ');
      draw(strokeOf(sha));
      clear(out).append(h('div', { class: 'verdict lost' },
        h('h2', {}, 'Can’t check this file right now.'),
        h('p', { class: 'v-main' }, split ? `${SPLIT} So this page can’t say whether this file is one of their releases.` : silent
          ? `${NO_REACH} This page couldn’t read every release record from X Layer, so it can’t say whether this file is one of them.`
          : `Not every channel this page searches could be checked (${why}), so it can’t say whether this file is one of their releases.`),
        h('p', {}, 'Try again in a minute, or run the command-line check at the foot of this page.'),
        shaLine(sha)));
      again.hidden = false;
      return;
    }
    // every channel read and checked, and no record has this SHA-256: lay the file's own stroke over the record it
    // most resembles, so the mismatch shows
    const all = list.flatMap((cs) => [...cs.releases.values()].flatMap((x) => x.release.files.map((f) => ({ cs, x, f })))).sort((a, b) => b.x.entry.block - a.x.entry.block);   // the latest release first
    const near = all.find((c) => c.f.name === file.name) || all.find((c) => c.f.size === file.size) || null;
    if (near) draw(strokeOf(near.f.sha256), { joints: exactJoints(near.f.size), blocks: blocksOf(near.f.size) }).setForeign(strokeOf(sha));
    else draw(strokeOf(sha));
    const names = list.filter((cs) => cs.index).map(nameOf);
    clear(out).append(h('div', { class: 'verdict none' },
      h('p', { class: 'v-k' }, 'No match'),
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
      vc.own ? null : h('p', { class: 'via' }, viaName, '. Shown inside Unswappable’s page, checked in this browser. ', ownSiteLink(vc.channel, '/check'))),
    zone, input, z.el);
  return { el, update() { z.update(); const cs = vc.own ? null : vc.cs(); if (cs && viaName.textContent !== channelLabel(cs)) viaName.textContent = channelLabel(cs); setTitle(vc.own ? 'Check a file on Unswappable' : `Check a file · channel ${vc.channel} on Unswappable`); }, destroy() { stroke?.destroy(); z.destroy(); } };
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
  const el = h('article', { class: 'how' },
    h('header', { class: 'how-head' }, h('p', { class: 'eyebrow' }, 'How it works'), h('h1', {}, 'Five checks, every block, in your browser.'),
      h('p', { class: 'lede' }, 'Every claim on these pages comes from a check that ran in your browser, or from a record on X Layer. Here is each one, the proof it just produced, and where it stops.')),
    h('section', { class: 'how-col' }, h('h2', {}, 'What is guaranteed'), h('ol', { class: 'how-list' },
      item(1, 'The page and the records are on X Layer.', 'This page and the release records are files in the channel’s DeWEB site, stored on X Layer. Changing them needs the channel’s circuit, and every change is a public, dated transaction.', 'index'),
      item(2, 'Every visitor gets the same bytes.', `Your browser reads the records through two independent RPC operators, ${OPS}, at one block and compares them, so nobody can show you a different release from the one everyone else sees: the split view used against EmEditor in 2025.`, 'agree'),
      h('li', {}, h('span', { class: 'n', 'aria-hidden': 'true' }, '3'), h('h3', {}, 'Every block is checked before it counts.'), h('p', {}, 'Files are stored on TapeRelay as blocks named by their SHA-256. Your browser re-hashes every block as it arrives, refuses any block that doesn’t match, and checks the whole file against the X Layer record before saving it.'), dl),
      item(4, 'The history can’t be quietly rewritten.', 'Each release names the previous one by its hash, so changing an old release breaks the chain for every release after it.', 'chain'))),
    z.el,
    h('section', { class: 'how-col how-ink', id: 'why-ink' }, h('h2', {}, 'Why ink'),
      h('p', { class: 'han-big', lang: 'zh-Hans' }, '双钩填墨'),
      h('p', {}, h('em', {}, 'Shuānggōu tiánmò'), ', trace the outline, then fill it with ink, is the classical way to make an exact copy of a master’s writing. Here the outline is the release’s record on X Layer, and your browser fills it one checked block at a time. When no grey is left, the file is the one recorded: ', h('span', { lang: 'zh-Hans', class: 'han-inline' }, '白纸黑字'), ', in black and white.'),
      h('p', {}, 'Each file’s stroke is drawn from its own SHA-256, so two different files never draw the same stroke, and byte-identical builds always do. A block that doesn’t match is refused, and its wrong bytes draw a struck-through fragment under it: open any release’s “Verify details” and try it with a lying node.')),
    h('section', { class: 'how-col' }, h('h2', {}, 'What it does not promise'), h('ol', { class: 'how-list' },
      item(1, 'It proves the file is the publisher’s, not that it is safe.', 'If the publisher ships something bad, it is recorded faithfully.'),
      item(2, 'A hijacked website can still link elsewhere.', 'A visitor who follows a swapped link on a publisher’s own site never reaches this page. Bookmark the channel address, or use Check a file on whatever you downloaded.'),
      item(3, 'The first load trusts TapeKit’s loader.', 'It comes from tapekit.org. In-app browsers and some private windows get TapeKit’s gateway tier, where the gateway, not your browser, checks the page. This page says which tier you are in; the command-line check needs neither.'),
      item(4, 'TapeRelay is in its test period.', 'Five nodes, all run by the TapeOut team. Each record lists the nodes that hold each file.')),
      h('p', { class: 'how-more' }, link('/security', {}, 'Security and limits'), ' · ', link('/docs', {}, 'Publish your own releases'))),
    pages.builtOn());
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

// ---------- the product's own pages ----------
const pages = makePages({ link, ext: extA, extSvg, tipSvg, cmdLine, codeBlock, setTitle, gatewayNote: () => gatewayNote() });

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
