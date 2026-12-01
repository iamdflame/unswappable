// `unswappable publish <dir> --version v`: publish a release to the channel named in .env.
//   1. every file in <dir> is planned as a public TapeRelay file with its whole-file SHA-256 in the manifest;
//   2. with --checksums, each file must equal the SHA-256 its publisher published, or nothing is published;
//   3. files are uploaded to the channel's TapeRelay nodes (stored once 2 of 3 have them);
//   4. releases/<version>.json is written to the channel's DeWEB site on X Layer (its transaction is the release record);
//   5. releases/index.json is rewritten with the new entry (and that transaction's hash and block);
//   6. the viewer is published if the site lacks it or it changed; then the channel is verified from X Layer.
// --dry-run needs no key and sends nothing: it prints the plan and the estimated cost.
import { readdir, readFile, stat } from 'node:fs/promises';
import { join, extname, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient, planPublicFile, uploadToServers, developerKeyAuth, describeDeveloperKey, writeSiteFile, planSitePublish, executeSitePublish, fileInfo } from '@taperelay/client';
import { loadEnv, normalizeKey, taperelayKeyFor, keyVarFor } from './env.mjs';
import { walletChain, publicChain } from './wallet.mjs';
import { makeKernel, openChannel, readIndex, readRelease, channelServers } from '../shared/channel.mjs';
import { makeRelease, makeIndex, encodeJson, releasePath, VERSION_RE } from '../shared/release.mjs';
import { SITE_REGISTRY, INDEX_PATH, gatewayUrl, explorerTx, PRODUCT_CONTAINER } from '../shared/config.mjs';
import { DEFAULT_SERVERS } from './create.mjs';
import { pass, fail, info, head, short, mb } from './out.mjs';

const TYPES = {
  '.exe': 'application/vnd.microsoft.portable-executable', '.msi': 'application/x-msi', '.zip': 'application/zip',
  '.gz': 'application/gzip', '.tgz': 'application/gzip', '.bz2': 'application/x-bzip2', '.xz': 'application/x-xz', '.7z': 'application/x-7z-compressed',
  '.dmg': 'application/x-apple-diskimage', '.pkg': 'application/octet-stream', '.deb': 'application/vnd.debian.binary-package',
  '.rpm': 'application/x-rpm', '.apk': 'application/vnd.android.package-archive', '.appimage': 'application/octet-stream',
  '.txt': 'text/plain', '.asc': 'text/plain', '.sig': 'application/pgp-signature', '.json': 'application/json', '.iso': 'application/x-iso9660-image',
};
const contentTypeFor = (name) => TYPES[extname(name).toLowerCase()] || 'application/octet-stream';
const VIEWER_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../../site/dist');
// Measured on X Layer mainnet, 1 Dec 2026, from the receipts of 18 DeWEB writes of 1 KB to 24 KB:
// gas ≈ 80,400 + 218 × calldata bytes, and calldata is the chunk plus about 230 bytes of call overhead
// (a full 24,000-byte chunk ≈ 5.37M gas). Used only for the dry-run's estimate; the real cost is what the receipts say.
export function writeGas(bytes) {
  let gas = 0n;
  for (let off = 0; off < Math.max(bytes, 1); off += 24000) gas += 80_400n + 218n * BigInt(Math.max(0, Math.min(24000, bytes - off)) + 230);
  return gas;
}

/**
 * Publisher checksums from one source:
 *   https://…              a sha256sum- or BSD-style text file the publisher published (recorded as the outside source)
 *   github:owner/repo@tag  GitHub's release-asset digests (the release page is recorded as the source)
 *   a local file path      the build's own SHA256SUMS: a consistency check only, recorded as an outside source only when
 *                          the caller passes the URL where that same file is published (sourceUrl)
 */
export async function publisherChecksums(src, { sourceUrl = null } = {}) {
  const map = new Map();
  if (!/^https?:\/\//i.test(src) && !src.startsWith('github:')) {
    let text;
    try { text = await readFile(resolve(src), 'utf8'); } catch { throw new Error(`checksums file ${src} could not be read`); }
    parseSums(text, map, sourceUrl);
    return { map, source: sourceUrl, local: resolve(src) };
  }
  const gh = /^github:([\w.-]+)\/([\w.-]+)@(.+)$/.exec(src);
  if (gh) {
    const url = `https://api.github.com/repos/${gh[1]}/${gh[2]}/releases/tags/${encodeURIComponent(gh[3])}`;
    const r = await getUrl(url, { accept: 'application/vnd.github+json', 'user-agent': 'unswappable-cli' });
    if (!r.ok) throw new Error(`GitHub release ${gh[1]}/${gh[2]}@${gh[3]}: HTTP ${r.status}`);
    const rel = await r.json();
    // the release page shows each asset's sha256 digest, so it is the source a reader can open
    for (const a of rel.assets || []) { const m = /^sha256:([0-9a-f]{64})$/.exec(a.digest || ''); if (m) map.set(a.name, { value: m[1], source: rel.html_url }); }
    return { map, source: rel.html_url };
  }
  const r = await getUrl(src, { 'user-agent': 'unswappable-cli' });
  if (!r.ok) throw new Error(`checksums ${src}: HTTP ${r.status}`);
  parseSums(await r.text(), map, src);
  return { map, source: src };
}

/** fetch with a plain error when the network itself fails (Node says only "fetch failed") */
async function getUrl(url, headers) {
  try { return await fetch(url, { headers }); }
  catch (e) { throw new Error(`couldn't reach ${new URL(url).host} to download ${url} (${e?.cause?.code || e?.cause?.message || e?.message || 'network error'})`); }
}

function parseSums(text, map, source) {
  for (const line of text.split(/\r?\n/)) {
    let m = /^([0-9a-fA-F]{64})\s+\*?(.+?)\s*$/.exec(line);
    if (m) { map.set(m[2].replace(/^\.\//, ''), { value: m[1].toLowerCase(), source }); continue; }
    m = /^SHA256 \((.+)\) = ([0-9a-fA-F]{64})\s*$/.exec(line);
    if (m) map.set(m[1], { value: m[2].toLowerCase(), source });
  }
}

async function listFiles(dir) {
  const out = [];
  for (const name of (await readdir(dir)).sort()) {
    if (name.startsWith('.')) continue;
    const p = join(dir, name);
    if ((await stat(p)).isFile()) out.push({ name, path: p });
  }
  return out;
}

const SITE_TYPES = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.json': 'application/json', '.txt': 'text/plain', '.webmanifest': 'application/manifest+json',
};

/** Is there a built viewer in this copy? (site/dist is a build output: a fresh clone has none until `npm run build:site`) */
export async function viewerBuilt() {
  try { return (await stat(join(VIEWER_DIR, 'index.html'))).isFile(); } catch { return false; }
}

/**
 * Every file in site/dist (recursively) with a known web type, as { path (relative, forward slashes), contentType, bytes }.
 * The build writes two first screens: index.html (the product landing) and index.channel.html (a neutral "checking this
 * channel" screen). Every channel but the product's own gets the second one as its index.html, so a publisher's page
 * never opens on the product's landing.
 */
async function viewerFiles({ container = null } = {}) {
  if (!(await viewerBuilt())) throw new Error('the viewer is not built: run `npm run build:site` first');
  const files = [];
  const walk = async (dir, rel) => {
    for (const name of (await readdir(dir)).sort()) {
      if (name.startsWith('.')) continue;
      const abs = join(dir, name), path = rel ? `${rel}/${name}` : name;
      if ((await stat(abs)).isDirectory()) { await walk(abs, path); continue; }
      const ct = SITE_TYPES[extname(name).toLowerCase()];
      if (ct) files.push({ path, contentType: ct, bytes: new Uint8Array(await readFile(abs)) });
    }
  };
  await walk(VIEWER_DIR, '');
  const channelIndex = files.find((f) => f.path === 'index.channel.html');
  const out = files.filter((f) => f.path !== 'index.channel.html');
  if (channelIndex && container && container.toLowerCase() !== PRODUCT_CONTAINER) {
    const i = out.findIndex((f) => f.path === 'index.html');
    out[i] = { ...out[i], bytes: channelIndex.bytes };
  }
  if (!out.some((f) => f.path === 'index.html')) throw new Error('site/dist has no index.html');
  return out;
}
export const viewerFilesForPlan = viewerFiles;

/** Publish (or bring up to date) the release-page viewer in a channel's site; returns the number of transactions sent */
export async function publishViewer(w, container) {
  const files = await viewerFiles({ container });
  let total = 0;
  // TapeRelay's writer reads each file back after writing it; an RPC node one block behind can answer with the old state.
  // The plan is resumable (files already on chain cost nothing), so re-plan and continue a few times before giving up.
  for (let attempt = 1; ; attempt++) {
    const plan = await planSitePublish({ chain: w, registry: SITE_REGISTRY, container, files, fallback: 'index.html' });
    if (!plan.txs) { pass(total ? `viewer published (${total} transaction(s))` : 'viewer already up to date on chain'); return total; }
    info(`publishing the viewer${attempt > 1 ? ` (resuming, attempt ${attempt})` : ''}: ${plan.files.filter((f) => f.txs).map((f) => `${f.path} (${f.txs} tx)`).join(', ')}${plan.fallback.txs ? ', fallback index.html' : ''}`);
    try {
      const { sent } = await executeSitePublish({ chain: w, plan, files });
      total += sent;
    } catch (e) {
      const stale = /写完后|读回/.test(String(e?.message));
      if (!stale || attempt >= 4) throw e;
      info(`read-back did not match yet (an RPC node may be a block behind); waiting and resuming`);
      await new Promise((r) => setTimeout(r, 4000 * attempt));
    }
  }
}

export async function publish(dir, opt) {
  // a flag given without a value parses as `true`; never let that become a release named "true"
  const str = (v) => (typeof v === 'string' ? v.trim() : '');
  const version = str(opt.version);
  if (!VERSION_RE.test(version)) { fail(`--version needs a value such as v1.2.3 (letters, digits and . _ + -)${opt.version === true ? '; it was given with nothing after it' : ''}`); return 1; }
  if (opt.channel !== undefined && !str(opt.channel)) { fail('--channel needs a channel name such as 12.2.265'); return 1; }
  // the publisher's own checksums are what every file is held to; without them there is nothing outside to match
  if (!str(opt.checksums)) { fail('--checksums is required: every file must equal a SHA-256 you published (a checksums file URL, github:owner/repo@tag, or a local SHA256SUMS file), or nothing is published'); return 1; }
  const dry = !!opt['dry-run'];
  const env = loadEnv();
  const channel = str(opt.channel) || String(env.channel || '');
  const st = await stat(resolve(dir)).catch(() => null);
  if (!st) { fail(`no such folder: ${dir}`); return 1; }
  if (!st.isDirectory()) { fail(`${dir} is a file; publish takes the folder that holds the release files`); return 1; }
  const files = await listFiles(resolve(dir));
  if (!files.length) { fail(`no files in ${dir}`); return 1; }
  const empty = [];
  for (const f of files) if ((await stat(f.path)).size === 0) empty.push(f.name);
  if (empty.length) { fail(`${empty.join(', ')}: empty (0 bytes); there is nothing to publish in ${empty.length === 1 ? 'it' : 'them'}`); return 1; }
  head(`${dry ? 'Dry run: ' : ''}publish ${version} from ${dir} to ${channel || '(no channel yet)'}`);

  // 1. plan every file (hashing happens here, locally)
  const planned = [];
  for (const f of files) {
    const bytes = new Uint8Array(await readFile(f.path));
    const contentType = contentTypeFor(f.name);
    const plan = await planPublicFile(bytes, { name: f.name, contentType, wholeSha256: true, withManifest: true });
    planned.push({ ...f, bytes, contentType, plan, size: bytes.length, sha256: plan.manifest.sha256, manifest: plan.manifestObject.sha256, blocks: plan.chunkHashes.length });
    info(`${f.name}: ${mb(bytes.length)}, ${plan.chunkHashes.length} block(s), SHA-256 ${plan.manifest.sha256}`);
  }

  // 2. the publisher's own checksums (the outside check). --checksums takes one or more sources, comma-separated:
  //    a sha256sum-style file URL and/or github:<owner>/<repo>@<tag>. Every file must be listed by at least one source,
  //    every source that lists a file must agree with it, and the publisher's own file is preferred as the recorded source.
  let checksumsUrl = null;
  if (opt.checksums) {
    const sources = [];
    const sourceUrl = opt['checksums-url'] ? String(opt['checksums-url']) : null;
    for (const src of String(opt.checksums).split(',').map((s) => s.trim()).filter(Boolean)) sources.push({ src, ...(await publisherChecksums(src, { sourceUrl })) });
    // the publisher's own file first, GitHub's digests next, an unpublished local file last
    const rank = (s) => (s.local && !s.source ? 2 : s.src.startsWith('github:') ? 1 : 0);
    sources.sort((a, b) => rank(a) - rank(b));
    checksumsUrl = sources.find((s) => s.source && !s.src.startsWith('github:'))?.source ?? null;
    const localFiles = new Set(sources.filter((s) => s.local).map((s) => s.local));
    for (const p of planned) {
      if (localFiles.has(resolve(p.path))) { info(`${p.name}: this is the checksums file itself; it is published as it is`); continue; }
      const listed = sources.map((s) => ({ s, want: s.map.get(p.name) })).filter((x) => x.want);
      if (!listed.length) { fail(`${p.name}: no checksum source lists this file (${sources.map((s) => s.src).join(', ')})`); return 1; }
      const wrong = listed.find((x) => x.want.value !== p.sha256);
      if (wrong) { fail(`${p.name}: SHA-256 differs from ${wrong.s.source || wrong.s.src} (${wrong.want.value}); nothing was published`); return 1; }
      const outside = listed.find((x) => x.want.source);
      if (outside) {
        p.publisherSha256 = { value: outside.want.value, source: outside.want.source, checkedAt: Math.floor(Date.now() / 1000) };
        pass(`${p.name}: equals the SHA-256 its publisher published (${listed.filter((x) => x.want.source).map((x) => (x.s.src.startsWith('github:') ? 'GitHub release digest' : x.s.source)).join(' and ')})`);
      } else {
        pass(`${p.name}: equals the build's own checksums file (${listed[0].s.src}); not recorded as an outside source until --checksums-url says where it is published`);
      }
    }
  }

  // 3. the channel as it is now
  const kernel = makeKernel();
  let ch = null, index = null, servers = DEFAULT_SERVERS, prev = null;
  if (channel) {
    ch = await openChannel(kernel, channel);
    ({ index } = await readIndex(kernel, ch));
    if (index.releases.some((r) => r.version === version)) { fail(`${version} is already published in this channel; releases are never rewritten`); return 1; }
    const listed = await channelServers(kernel, ch);
    if (listed.length) servers = listed;
    const last = [...index.releases].sort((a, b) => b.block - a.block)[0];
    if (last) prev = { version: last.version, sha256: last.sha256 };
  }
  info(`TapeRelay nodes: ${servers.join(', ')} (stored once 2 have every object)`);

  const notes = opt.notes ? await readFile(resolve(String(opt.notes)), 'utf8') : '';
  const source = opt.source ? { url: String(opt.source), checksums: checksumsUrl, publisher: opt.publisher ? String(opt.publisher) : null } : null;
  const now = Math.floor(Date.now() / 1000);
  const draft = makeRelease({
    channel: channel || '0.2.265', version, title: opt.title ? String(opt.title) : `${index?.name ? index.name + ' ' : ''}${version}`, notes, publishedAt: now, prev, source,
    files: planned.map((p) => ({ name: p.name, size: p.size, sha256: p.sha256, contentType: p.contentType, manifest: p.manifest, servers, publisherSha256: p.publisherSha256 ?? null })),
  });
  const releaseBytes = encodeJson(draft);
  const indexBytes = JSON.stringify(index ?? {}).length + 600;   // the index grows by one entry
  const siteChunks = Math.ceil(releaseBytes.length / 24000) + Math.ceil(indexBytes / 24000);
  const { pub } = publicChain();
  const gasPrice = await pub.getGasPrice();
  const est = (writeGas(releaseBytes.length) + writeGas(indexBytes)) * gasPrice;
  info(`X Layer writes: ${releasePath(version)} (${releaseBytes.length} B) and ${INDEX_PATH}: ${siteChunks} transaction(s), about ${Number(est) / 1e18} OKB at ${Number(gasPrice) / 1e9} gwei (estimate)`);
  info(`TapeRelay storage: ${mb(planned.reduce((a, p) => a + p.size, 0))} on ${servers.length} nodes (free during TapeRelay's test period: 5 GiB per circuit per node)`);
  // After the release is recorded, the channel's page is brought up to date with this CLI's built viewer (files already on
  // chain cost nothing). The plan counts those writes too, so the estimate is the whole publish; --no-viewer skips them.
  const withViewer = !opt['no-viewer'] && (await viewerBuilt());
  if (ch && !opt['no-viewer'] && !withViewer) info('Channel page: not part of this publish, because this copy has no built viewer (run `npm run build:site` first to include the page update)');
  if (ch && withViewer) {
    const vplan = await planSitePublish({ chain: publicChain(), registry: SITE_REGISTRY, container: ch.container, files: await viewerFiles({ container: ch.container }), fallback: 'index.html' });
    const changed = vplan.files.filter((f) => f.txs);
    const vgas = changed.reduce((a, f) => a + writeGas(f.size), 0n) + (vplan.fallback?.txs ? writeGas((changed.find((f) => f.path === 'index.html') || vplan.files.find((f) => f.path === 'index.html'))?.size || 0) : 0n);
    if (vplan.txs) info(`Channel page update (this CLI's release-page viewer): ${changed.map((f) => `${f.path} (${f.txs} tx)`).join(', ')}${vplan.fallback?.txs ? ', fallback index.html' : ''}: ${vplan.txs} transaction(s), about ${Number(vgas * gasPrice) / 1e18} OKB (skip with --no-viewer)`);
    else info('Channel page: already up to date with this CLI\'s viewer (no transactions)');
    info(`Total estimate: ${siteChunks + vplan.txs} transaction(s), about ${Number(est + vgas * gasPrice) / 1e18} OKB`);
  }
  if (dry) { pass('dry run complete: nothing was sent'); return 0; }

  // 4. real publish
  const pk = normalizeKey(env.privateKey);
  const trKey = taperelayKeyFor(channel);
  if (!pk || !trKey || !channel) { fail(`publishing needs DEPLOYER_PRIVATE_KEY, ${keyVarFor(channel || '<channel>')} (or TAPERELAY_KEY) and a channel (--channel or CHANNEL) in .env; run create-channel first`); return 1; }
  const desc = describeDeveloperKey(trKey);
  if (desc.account.replace(/\.tape$/, '') !== channel) { fail(`the TapeRelay key found belongs to ${desc.account}, not ${channel}; set ${keyVarFor(channel)} in .env`); return 1; }
  const w = walletChain(pk);
  if (ch.holder && ch.holder.toLowerCase() !== w.address.toLowerCase()) { fail(`the wallet in .env (${w.address}) does not hold channel ${channel} (holder ${ch.holder})`); return 1; }
  const client = createClient();
  const auth = developerKeyAuth(trKey);
  for (const p of planned) {
    const t0 = Date.now();
    const up = await uploadToServers(client, servers, auth, p.bytes, { plan: p.plan, fileName: p.name, contentType: p.contentType });
    if (!up.stored) { fail(`${p.name}: ${up.message}`); return 1; }
    const settled = await Promise.race([up.settled, new Promise((r) => setTimeout(() => r(null), 120_000))]);
    const okOn = (settled ?? up).ok;
    pass(`${p.name}: stored on ${okOn.join(', ')} in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  }
  const container = ch.container;
  const before = w.sent.length;
  await writeSiteFile({ chain: w, registry: SITE_REGISTRY, container, path: releasePath(version), contentType: 'application/json', bytes: releaseBytes });
  const recTx = w.sent[w.sent.length - 1];
  if (w.sent.length - before !== 1) info(`note: the release file took ${w.sent.length - before} transactions; the last one is recorded`);
  pass(`${releasePath(version)} written to X Layer in block ${recTx.block}: ${explorerTx(recTx.hash)}`);
  const info2 = await fileInfo(w, SITE_REGISTRY, container, releasePath(version));
  const entry = { version, path: releasePath(version), sha256: info2.sha256, publishedAt: now, tx: recTx.hash, block: recTx.block };
  const nextIndex = makeIndex({ ...index, releases: [...index.releases, entry], updatedAt: Math.floor(Date.now() / 1000) });
  await writeSiteFile({ chain: w, registry: SITE_REGISTRY, container, path: INDEX_PATH, contentType: 'application/json', bytes: encodeJson(nextIndex) });
  pass(`${INDEX_PATH} updated (${nextIndex.releases.length} release(s))`);
  if (withViewer) await publishViewer(w, container);
  // the release's address is a hash route: on a first visit TapeKit serves only the site's root, and a path such as
  // /r/v1.2.3 never loads (a fresh browser showed a blank page for 90 s), so the shareable link is <site>/#/r/<version>
  pass(`published ${version}: ${gatewayUrl(channel)}#/r/${encodeURIComponent(version)} (spent ${w.fmt(w.spent())})`);
  const { verify } = await import('./verify.mjs');
  return verify(channel, { version });
}
