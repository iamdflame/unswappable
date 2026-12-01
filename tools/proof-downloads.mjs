#!/usr/bin/env node
// Download-side proof: what a visitor gets. For every file of every release in a channel, download it the way the release
// page does (each TapeRelay block re-hashed on arrival, the whole file checked against the X Layer record), then compare the
// bytes with the SHA-256 GitHub itself publishes for that release asset, fetched fresh from api.github.com. GitHub's digest
// is the outside check: it is not ours, and it is not read from the channel. Every file is logged, misses beside hits, with
// every failed block request (a refused block or a node that did not answer) counted per node.
//
//   node tools/proof-downloads.mjs --channel 1420.2.265 [--version v4.6.13]
//
// Appends one row per release to proof/downloads.jsonl and prints a summary.
import { appendFile, mkdir } from 'node:fs/promises';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@taperelay/client';
import { parseArgs } from '../src/cli/out.mjs';
import { makeKernel, openChannel, readIndex, readRelease } from '../src/shared/channel.mjs';
import { downloadVerified } from '../src/shared/download.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { opt } = parseArgs(process.argv.slice(2));
const channel = String(opt.channel || '');
if (!/^\d+\.\d+\.\d+$/.test(channel)) { console.error('usage: proof-downloads --channel 1420.2.265 [--version v]'); process.exit(2); }

const gh = async (path) => {
  const r = await fetch(`https://api.github.com/${path}`, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'unswappable-proof' } });
  if (!r.ok) throw new Error(`GitHub ${path}: HTTP ${r.status}`);
  return r.json();
};
// server names look like 'relay1.taperelay.com' or 'relay1.taperelay.com:443' (no scheme), so take the first label
const host = (s) => String(s).replace(/^[a-z]+:\/\//i, '').split(/[.:/]/)[0] || String(s);

const kernel = makeKernel();
const ch = await openChannel(kernel, channel);
const { index } = await readIndex(kernel, ch);
const entries = opt.version ? index.releases.filter((r) => r.version === opt.version) : index.releases;
let total = 0, matched = 0;
for (const entry of entries) {
  const { release, problems } = await readRelease(kernel, ch, entry);
  if (problems.length) { console.log(`${entry.version}: release file did not check out (${problems.join('; ')})`); continue; }
  const m = /github\.com\/([\w.-]+\/[\w.-]+)\/releases\/tag\/([^/?#]+)/.exec(release.source?.url || '');
  const upstream = m ? await gh(`repos/${m[1]}/releases/tags/${decodeURIComponent(m[2])}`).catch((e) => ({ error: e.message })) : null;
  const digestOf = new Map((upstream?.assets || []).map((a) => [a.name, a.digest?.startsWith('sha256:') ? a.digest.slice(7) : null]));
  const rows = [];
  for (const f of release.files) {
    const failedAttempts = [];
    // count every block request that did not return verified bytes, per node, without changing what the download does
    const base = createClient();
    const client = Object.create(base);
    client.getObject = async (server, hash, ...rest) => {
      try { return await base.getObject(server, hash, ...rest); }
      catch (e) { failedAttempts.push({ node: host(server), code: e?.code || e?.name || 'error' }); throw e; }
    };
    const t0 = Date.now();
    const row = { name: f.name, size: f.size };
    try {
      const r = await downloadVerified({ client, servers: f.servers, manifestHash: f.manifest, file: f });
      row.seconds = +((Date.now() - t0) / 1000).toFixed(1);
      row.blocks = r.blocks;
      row.servedBy = Object.fromEntries([...r.servedBy].map(([k, v]) => [host(k), v]));
      row.recordMatch = r.sha256 === f.sha256;
      const gd = digestOf.get(f.name) ?? null;
      row.githubDigest = gd;
      row.githubMatch = gd ? gd === r.sha256 : null;
      row.result = row.recordMatch && row.githubMatch !== false ? (gd ? 'match' : 'match (no GitHub digest to compare)') : 'mismatch';
    } catch (e) {
      row.seconds = +((Date.now() - t0) / 1000).toFixed(1);
      row.result = 'refused';
      row.why = `${e?.code || 'error'}: ${e?.message || e}`;
    }
    row.failedRequests = failedAttempts.length;
    if (failedAttempts.length) row.failedBy = failedAttempts.reduce((a, x) => ((a[`${x.node} ${x.code}`] = (a[`${x.node} ${x.code}`] || 0) + 1), a), {});
    rows.push(row);
    total++; if (row.result === 'match') matched++;
    console.log(`${entry.version} ${f.name}: ${row.result} · ${(f.size / 1048576).toFixed(1)} MB in ${row.seconds} s${row.failedRequests ? ` · ${row.failedRequests} block request(s) failed and were retried elsewhere` : ''}`);
  }
  const out = {
    at: new Date().toISOString(), channel, version: entry.version, upstream: release.source?.url ?? null, recordTx: entry.tx,
    files: rows.length, matched: rows.filter((r) => r.result === 'match').length,
    bytes: rows.reduce((a, r) => a + r.size, 0), seconds: +rows.reduce((a, r) => a + (r.seconds || 0), 0).toFixed(1),
    failedRequests: rows.reduce((a, r) => a + r.failedRequests, 0), githubError: upstream?.error ?? null, rows,
  };
  await mkdir(join(ROOT, 'proof'), { recursive: true });
  await appendFile(join(ROOT, 'proof/downloads.jsonl'), JSON.stringify(out) + '\n');
}
console.log(`\n${matched}/${total} file(s) downloaded through TapeRelay are byte-identical to GitHub's own SHA-256 for that release asset`);
process.exitCode = matched === total ? 0 : 1;
