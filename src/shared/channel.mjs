// Read a publisher channel from X Layer and check it. A channel is a TapeOut circuit; its container's DeWEB site holds
// releases/index.json and one releases/<version>.json per release. Reads go through TapeKit's own kernel, which resolves the
// circuit to its container, pins one block, requires two independent RPC operators to agree, refuses a SiteRegistry whose
// implementation changed, and checks each file's bytes against the SHA-256 declared on chain.
import { createKernel, TOPIC } from '@taperelay/client/vendor/tapekit-kernel/index.js';
import { decodeResult } from '@taperelay/client/vendor/tapekit-kernel/abi.js';
import { fileInfo, readSiteFile, parseDiscovery } from '@taperelay/client';
import { OPERATORS, SITE_REGISTRY, INDEX_PATH, DISCOVERY_PATH } from './config.mjs';
import { pinnedChain, blockNumber, getReceipt, getBlock } from './rpc.mjs';
import { checkIndex, checkRelease, parseJson, stripTape } from './release.mjs';
import { sha256HexOf } from './download.mjs';

export class ChannelError extends Error {
  constructor(code, message) { super(message); this.name = 'ChannelError'; this.code = code; }
}

const STATUS = {
  'unpaid': 'the channel’s container is not paid up, so TapeKit will not serve it',
  'not-opened': 'the circuit exists but its container has not been opened',
  'no-such-cpu': 'no such processor',
  'no-such-token': 'no such circuit',
  'not-tapeout': 'the circuit has not been taped out',
  'blocked': 'TapeKit blocks this site',
  'store-changed': 'the SiteRegistry contract changed its implementation; TapeKit refuses to read it until that is reviewed',
};

// X Layer endpoints for the kernel's reads: OKX's two domains and dRPC, the two independent operators TapeKit's own config
// names. Its default list also has 196.rpc.thirdweb.com, which that config itself counts as OKX (it forwards to OKX), so it
// adds no independent operator; its public tier answered bursts from this page with HTTP 429 (measured 1 Dec 2026).
export const XLAYER_RPC_URLS = Object.freeze(['https://rpc.xlayer.tech', 'https://xlayerrpc.okx.com', 'https://xlayer.drpc.org']);
export const makeKernel = (o = {}) => createKernel({ locale: 'en', rpcUrls: { 196: [...XLAYER_RPC_URLS] }, ...o });

export async function openChannel(kernel, channel) {
  const res = await kernel.resolve(stripTape(channel), { fresh: true });
  if (res.status !== 'ok') throw new ChannelError(res.status, `channel ${channel}: ${STATUS[res.status] || res.status}`);
  const man = await kernel.manifest(res);
  return { channel: stripTape(res.name), res, man, container: res.container, holder: res.holder, block: Number(BigInt(res.block)) };
}

/** A file from the channel's site, checked by the kernel against the SHA-256 declared on chain */
export async function readChecked(kernel, ch, path) {
  if (!ch.man.pathSet.has(path)) throw new ChannelError('missing', `${path} is not in the channel’s site`);
  const f = await kernel.getFile(ch.res, ch.man, path);
  if (!f || f.status !== 'ok' || !f.verified) throw new ChannelError('unverified', `${path}: the kernel could not verify it (${f?.status || 'no answer'})`);
  return { path, bytes: f.bytes, sha256: f.sha256.replace(/^0x/, ''), declared: f.declaredSha.replace(/^0x/, ''), updatedAt: f.updatedAt, size: f.size };
}

export async function readIndex(kernel, ch) {
  const f = await readChecked(kernel, ch, INDEX_PATH);
  const index = parseJson(f.bytes);
  const problems = checkIndex(index);
  if (index.channel !== ch.channel) problems.push(`index names channel ${index.channel}, but it was read from ${ch.channel}`);
  return { index, file: f, problems };
}

export async function readRelease(kernel, ch, entry) {
  const f = await readChecked(kernel, ch, entry.path);
  const problems = [];
  if (f.sha256 !== entry.sha256) problems.push('release file’s SHA-256 differs from the one the index lists');
  let release = null;
  try { release = parseJson(f.bytes); } catch { problems.push('release file is not JSON'); }
  if (release) {
    problems.push(...checkRelease(release));
    if (release.channel !== ch.channel) problems.push('release names another channel');
    if (release.version !== entry.version) problems.push('release version differs from the index entry');
  }
  return { release, file: f, problems };
}

/** The history as a hash chain: each release's prev must name the release before it, by version and file hash */
export function checkChain(entries, releases) {
  const problems = [];
  const byVersion = new Map(entries.map((e) => [e.version, e]));
  const sorted = [...entries].sort((a, b) => a.block - b.block);
  for (let i = 0; i < sorted.length; i++) {
    const r = releases.get(sorted[i].version);
    if (!r) continue;
    const want = i === 0 ? null : sorted[i - 1];
    if (want === null && r.prev !== null) problems.push(`${r.version}: names a previous release, but it is the first`);
    if (want && (!r.prev || r.prev.version !== want.version || r.prev.sha256 !== byVersion.get(want.version).sha256)) problems.push(`${r.version}: prev does not name ${want.version} by its file hash`);
  }
  return problems;
}

const pad32 = (a) => '0x' + a.toLowerCase().replace(/^0x/, '').padStart(64, '0');

/**
 * Check the X Layer transaction a release entry names: it must have succeeded, at the stated block, and contain a FileSet
 * log from the SiteRegistry for this container and path, declaring the release file's SHA-256 at its full size.
 * Also checks that the file was not written again later (its on-chain updatedAt is that block's time).
 */
export async function checkRecord({ url = OPERATORS[0].url, container, entry, file }) {
  const problems = [];
  const rc = await getReceipt(url, entry.tx);
  if (!rc) return { ok: false, problems: ['transaction not found'] };
  if (rc.status !== '0x1') problems.push('transaction failed');
  const block = parseInt(rc.blockNumber, 16);
  if (block !== entry.block) problems.push(`transaction is in block ${block}, the index says ${entry.block}`);
  const logs = rc.logs.filter((l) => l.address.toLowerCase() === SITE_REGISTRY.toLowerCase() && l.topics[0] === TOPIC.FileSet && l.topics[1] === pad32(container));
  const hit = logs.map((l) => { const [path, size, sha, contentType] = decodeResult(['string', 'uint', 'bytes32', 'string'], l.data); return { path, size: Number(size), sha: sha.slice(2), contentType }; })
    .find((x) => x.path === entry.path);
  if (!hit) problems.push('the transaction did not write this release file');
  else {
    if (hit.sha !== entry.sha256) problems.push('the transaction declared a different SHA-256');
    if (hit.size !== file.size) problems.push('the transaction wrote a different size');
  }
  const b = await getBlock(url, block);
  const ts = parseInt(b.timestamp, 16);
  if (file.updatedAt !== ts) problems.push(`the release file was written again after its record (on-chain time ${new Date(file.updatedAt * 1000).toISOString()})`);
  return { ok: problems.length === 0, block, time: ts, tx: entry.tx, problems };
}

/**
 * No split view: read the same paths through each operator at one pinned block and compare the bytes with each other and with
 * the SHA-256 declared on chain. Independent of the kernel, so a reader can see each operator's answer.
 */
export async function operatorsAgree(container, paths, { operators = OPERATORS, lag = 5 } = {}) {
  const head = await blockNumber(operators[0].url);
  const block = head - BigInt(lag);
  const rows = [];
  for (const path of paths) {
    const per = [];
    for (const op of operators) {
      const chain = pinnedChain(op.url, block);
      try {
        const info = await fileInfo(chain, SITE_REGISTRY, container, path);
        const bytes = info.chunkCount ? await readSiteFile(chain, SITE_REGISTRY, container, path, info.size) : new Uint8Array();
        per.push({ operator: op.name, size: bytes.length, sha256: sha256HexOf(bytes), declared: info.sha256 });
      } catch (e) { per.push({ operator: op.name, error: String(e?.message || e).slice(0, 160) }); }
    }
    const ok = per.every((p) => p.sha256) && new Set(per.map((p) => p.sha256)).size === 1 && per[0].sha256 === per[0].declared && per[0].size > 0;
    rows.push({ path, ok, per });
  }
  return { block: Number(block), operators: operators.map((o) => o.name), rows, ok: rows.every((r) => r.ok) };
}

/** The TapeRelay nodes the channel lists in its own discovery file on X Layer (TapeRelay §4) */
export async function channelServers(kernel, ch) {
  if (!ch.man.pathSet.has(DISCOVERY_PATH)) return [];
  const f = await readChecked(kernel, ch, DISCOVERY_PATH);
  // a discovery file lists each node's :443 fallback too; keep one name per host (the first, normally :4246)
  const seen = new Set();
  return parseDiscovery(f.bytes, ch.channel).serverNames.filter((s) => { const host = s.split(':')[0]; if (seen.has(host)) return false; seen.add(host); return true; });
}
