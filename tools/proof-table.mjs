#!/usr/bin/env node
// Writes proof/README.md from the raw logs (proof/cases.jsonl and proof/downloads.jsonl), so the table can never drift from them.
//   node tools/proof-table.mjs
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const rows = async (f) => (await readFile(join(ROOT, 'proof', f), 'utf8').catch(() => '')).split('\n').filter(Boolean).map((l) => JSON.parse(l));
const cases = await rows('cases.jsonl');
const downloads = await rows('downloads.jsonl');
const mb = (b) => `${(b / 1048576).toFixed(1)} MB`;
const day = (iso) => new Date(iso).toISOString().slice(0, 10);
const num = (n) => Number(n).toLocaleString('en-US');

const published = cases.filter((c) => c.result === 'published');
const refused = cases.filter((c) => c.result !== 'published' && c.result !== 'dry-run');
const filesOut = downloads.reduce((a, d) => a + d.files, 0);
const filesOk = downloads.reduce((a, d) => a + d.matched, 0);
const failed = downloads.reduce((a, d) => a + d.failedRequests, 0);
const blocks = downloads.reduce((a, d) => a + d.rows.reduce((x, r) => x + (r.blocks || 0), 0), 0);
const served = downloads.reduce((a, d) => { for (const r of d.rows) for (const [k, v] of Object.entries(r.servedBy || {})) a[k] = (a[k] || 0) + v; return a; }, {});

const md = `# Proof log

Real inputs only. Every release here was produced by someone else (OKX's \`onchainos\` CLI, mirrored as an independent channel, not affiliated with OKX), and every result is checked against something we don't control: the SHA-256 values OKX publishes in its own \`checksums.txt\`, and the digest GitHub computes for each release asset. This page is generated from the raw logs next to it by \`node tools/proof-table.mjs\`.

**So far:** ${published.length} release(s) published, ${refused.length} refused; ${filesOk} of ${filesOut} file(s) downloaded back through TapeRelay byte-identical to GitHub's own SHA-256; ${num(failed)} failed block request(s) out of ${num(blocks)} block(s).

## 1. Publishing: every file must equal the publisher's own SHA-256 before anything is recorded

\`tools/mirror-watch.mjs\` downloads each new upstream release from GitHub and checks every file against a SHA-256 its publisher published: the binaries against OKX's own \`checksums.txt\`, and the files that list does not cover against GitHub's release digest. Only then are the files stored on TapeRelay and the release recorded on X Layer. Each file's record names the source it was checked against. Raw log: [cases.jsonl](cases.jsonl).

| Upstream release | Published upstream | Files | Size | Publisher's SHA-256 checked | Recorded on X Layer | Result |
|---|---|---|---|---|---|---|
${cases.map((c) => `| [${c.repo} ${c.tag}](${c.upstream}) | ${day(c.upstreamPublishedAt)} | ${c.files} | ${mb(c.bytes)} | ${c.publisherChecked ?? '–'} | ${c.block ? `[block ${num(c.block)}](${c.txUrl})` : '–'} | ${c.result}${c.why ? `: ${c.why}` : ''} |`).join('\n')}

## 2. Downloading: what a visitor gets

\`tools/proof-downloads.mjs\` downloads every file of every release the way the release page does: each 1 MiB TapeRelay block is re-hashed on arrival, and the whole file is checked against the X Layer record. It then compares the bytes with the SHA-256 GitHub publishes for that asset, fetched fresh from api.github.com. Raw log: [downloads.jsonl](downloads.jsonl).

| Release | Checked on | Files | Byte-identical to GitHub's SHA-256 | Size | Blocks | Failed block requests | Served by |
|---|---|---|---|---|---|---|---|
${downloads.map((d) => { const s = d.rows.reduce((a, r) => { for (const [k, v] of Object.entries(r.servedBy || {})) a[k] = (a[k] || 0) + v; return a; }, {}); return `| ${d.version} | ${day(d.at)} | ${d.files} | ${d.matched}/${d.files} | ${mb(d.bytes)} | ${num(d.rows.reduce((a, r) => a + (r.blocks || 0), 0))} | ${d.failedRequests} | ${Object.entries(s).map(([k, v]) => `${k} ×${v}`).join(', ') || '–'} |`; }).join('\n')}

## 3. A node that lies

[tamper-demo.txt](tamper-demo.txt) is an unedited run of \`node bin/unswappable.mjs tamper-demo 1420.2.265\`: one storage node is made to serve altered bytes, every altered object is refused because its SHA-256 no longer matches its name, and the genuine file is assembled from the other nodes and matches the X Layer record.

## Misses and limits

- **No misses yet**, in a small sample: ${cases.length} release(s) from one publisher. A refused release, a mismatched file or a failed block request will appear in the tables above as it happens. Nothing is removed from the raw logs.
- **One node did all the serving:** ${Object.entries(served).map(([k, v]) => `${k} ×${num(v)}`).join(', ') || 'none'}. The downloader asks nodes in order and the first one answered every time, so these runs did not exercise the fallback. The tamper demo does.
- **TapeRelay is in its test period:** five nodes, all run by the TapeOut team.
- **A match means the file is the one the publisher published**, not that the software is safe.
`;
await writeFile(join(ROOT, 'proof/README.md'), md);
console.log(md);
