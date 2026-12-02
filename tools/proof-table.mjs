#!/usr/bin/env node
// Writes proof/README.md from the raw logs (proof/cases.jsonl and proof/downloads.jsonl), so the table can never drift from them.
//   node tools/proof-table.mjs
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REPO = 'https://github.com/iamdflame/unswappable';
const rows = async (f) => (await readFile(join(ROOT, 'proof', f), 'utf8').catch(() => '')).split('\n').filter(Boolean).map((l) => JSON.parse(l));
const cases = await rows('cases.jsonl');
const downloads = await rows('downloads.jsonl');
const mb = (b) => `${(b / 1048576).toFixed(1)} MB`;
const day = (iso) => new Date(iso).toISOString().slice(0, 10);
const when = (iso) => new Date(iso).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
const num = (n) => Number(n).toLocaleString('en-US');
const servedOf = (list) => list.reduce((a, d) => { for (const r of d.rows) for (const [k, v] of Object.entries(r.servedBy || {})) a[k] = (a[k] || 0) + v; return a; }, {});
const blocksOf = (list) => list.reduce((a, d) => a + d.rows.reduce((x, r) => x + (r.blocks || 0), 0), 0);

const published = cases.filter((c) => c.result === 'published');
const refused = cases.filter((c) => c.result !== 'published' && c.result !== 'dry-run');
const full = downloads.filter((d) => (d.kind ?? 'full') === 'full');
// the workflow's runs: on its schedule, or started by hand (logged as 'manual' from 2 Dec 2026)
const sched = downloads.filter((d) => d.kind === 'scheduled' || d.kind === 'manual');
const fileRows = downloads.flatMap((d) => d.rows.map((r) => ({ ...r, at: d.at, version: d.version, kind: d.kind ?? 'full' })));
const filesOk = fileRows.filter((r) => r.result === 'match').length;
const failed = downloads.reduce((a, d) => a + (d.failedRequests || 0), 0);
const blocks = blocksOf(downloads);
const misses = [
  ...downloads.filter((d) => d.result === 'channel-unreadable' || d.result === 'release-unreadable').map((d) => ({ at: d.at, what: d.version ? `release ${d.version}` : 'the channel', result: d.result, why: d.why })),
  ...fileRows.filter((r) => r.result !== 'match').map((r) => ({ at: r.at, what: `${r.version} ${r.name}`, result: r.result, why: r.why || (r.githubMatch === false ? "differs from GitHub's SHA-256" : '') })),
  ...refused.map((c) => ({ at: c.at, what: `publishing ${c.repo} ${c.tag}`, result: c.result, why: c.why })),
].sort((a, b) => a.at.localeCompare(b.at));
const served = servedOf(downloads);
// Runs whose check finished but whose row never reached the log: named here so a gap is shown, never hidden. Their
// results are in the public Actions logs.
const UNLOGGED = [
  { at: '2026-12-02T06:47Z', run: 46827358720 }, { at: '2026-12-02T12:41Z', run: 46883589890 }, { at: '2026-12-02T18:38Z', run: 46942596839 },
];
const schedRuns = [...new Set(sched.map((d) => d.at.slice(0, 16)))].length;

const md = `# Proof log

Real inputs only. Every release here was produced by someone else (OKX's \`onchainos\` CLI, mirrored as an independent channel, not affiliated with OKX), and every result is checked against something we don't control: the SHA-256 values OKX publishes in its own \`checksums.txt\`, and the digest GitHub computes for each release asset. This page is generated from the raw logs next to it by \`node tools/proof-table.mjs\`.

**So far:** ${published.length} release(s) published, ${refused.length} refused. ${filesOk} of ${fileRows.length} file download(s) through TapeRelay came back byte-identical to GitHub's own SHA-256. ${num(failed)} failed block request(s) in ${num(blocks)} block(s). ${misses.length} miss(es), all listed below.

## 1. Publishing: every file must equal the publisher's own SHA-256 before anything is recorded

\`tools/mirror-watch.mjs\` downloads each new upstream release from GitHub and checks every file against a SHA-256 its publisher published: the binaries against OKX's own \`checksums.txt\`, and the files that list does not cover against GitHub's release digest. Only then are the files stored on TapeRelay and the release recorded on X Layer. Each file's record names the source it was checked against. Raw log: [cases.jsonl](cases.jsonl).

| Upstream release | Published upstream | Files | Size | Publisher's SHA-256 checked | Recorded on X Layer | Result |
|---|---|---|---|---|---|---|
${cases.map((c) => `| [${c.repo} ${c.tag}](${c.upstream}) | ${day(c.upstreamPublishedAt)} | ${c.files} | ${mb(c.bytes)} | ${c.publisherChecked ?? '–'} | ${c.block ? `[block ${num(c.block)}](${c.txUrl})` : '–'} | ${c.result}${c.why ? `: ${c.why}` : ''} |`).join('\n')}

## 2. Downloading: what a visitor gets

\`tools/proof-downloads.mjs\` downloads files the way the release page does: each 1 MiB TapeRelay block is re-hashed on arrival, and the whole file is checked against the X Layer record. It then compares the bytes with the SHA-256 GitHub publishes for that asset, fetched fresh from api.github.com. Raw log: [downloads.jsonl](downloads.jsonl).

**Every file of every release:**

| Release | Checked on | Files | Byte-identical to GitHub's SHA-256 | Size | Blocks | Failed block requests | Served by |
|---|---|---|---|---|---|---|---|
${full.filter((d) => d.rows.length).map((d) => `| ${d.version} | ${day(d.at)} | ${d.files} | ${d.matched}/${d.files} | ${mb(d.bytes)} | ${num(blocksOf([d]))} | ${d.failedRequests} | ${Object.entries(servedOf([d])).map(([k, v]) => `${k} ×${v}`).join(', ') || '–'} |`).join('\n')}

${sched.length ? `**Every six hours since, from GitHub's servers:** the [proof-log workflow](${REPO}/actions/workflows/proof-log.yml) downloads two files, rotating through every file of every release, and commits the result to the [proof-log branch](${REPO}/blob/proof-log/proof/README.md). ${schedRuns} run(s) of the workflow so far (scheduled, or started by hand), ${when(sched[0].at)} to ${when(sched[sched.length - 1].at)}: ${sched.reduce((a, d) => a + d.matched, 0)} of ${sched.reduce((a, d) => a + d.files, 0)} file(s) matched.
` : ''}${sched.length ? `
| Run | Release | File | Result | Time | Failed block requests |
|---|---|---|---|---|---|
${fileRows.filter((r) => r.kind === 'scheduled' || r.kind === 'manual').slice(-12).reverse().map((r) => `| ${when(r.at)} | ${r.version} | ${r.name} | ${r.result} | ${r.seconds} s | ${r.failedRequests} |`).join('\n')}
` : ''}
## 3. A node that lies

[tamper-demo.txt](tamper-demo.txt) is an unedited run of \`node bin/unswappable.mjs tamper-demo 1420.2.265\`: the downloader alters every answer from one storage node before checking it, as a node that lies would send it (no node is changed; the alteration happens inside the downloader). Every altered object is refused because its SHA-256 no longer matches its name, and the genuine file is assembled from the other nodes and matches the X Layer record.

## Misses and limits

${misses.length ? `| When | What | Result | Why |\n|---|---|---|---|\n${misses.map((m) => `| ${when(m.at)} | ${m.what} | ${m.result} | ${String(m.why || '').replace(/\|/g, '/').slice(0, 200)} |`).join('\n')}\n` : `- **No misses yet**, in a small sample: ${cases.length} release(s) from one publisher. A refused release, a mismatched file, an unreadable channel or a failed block request will appear here as it happens. Nothing is removed from the raw logs.\n`}- **Who served the blocks:** ${Object.entries(served).map(([k, v]) => `${k} ×${num(v)}`).join(', ') || 'none'}. The downloader asks nodes in order and moves on only when one fails, so the fallback shows up here only when a node is down. The tamper demo exercises it on purpose.
${UNLOGGED.length ? `- **${UNLOGGED.length} workflow runs are not in this log:** ${UNLOGGED.map((u) => `[${u.at.slice(11, 16)} UTC on ${u.at.slice(8, 10)} Dec](${REPO}/actions/runs/${u.run})`).join(', ')}. Each run's own log reports "2/2 file(s) downloaded through TapeRelay are byte-identical to GitHub's own SHA-256", but a workflow bug (copying proof/ without -r, after a folder was added to it) stopped it committing its row. Fixed on 2 Dec 2026.
` : ''}- **TapeRelay is in its test period:** five nodes, all run by the TapeOut team.
- **A match means the file is the one the publisher published**, not that the software is safe.
`;
await writeFile(join(ROOT, 'proof/README.md'), md);
console.log(md);
