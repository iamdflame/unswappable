#!/usr/bin/env node
// Mirror watcher: keeps an "independent mirror" channel in step with an upstream GitHub project's releases, and logs every
// release it handles as a real case in proof/cases.jsonl, hits and misses alike. A release is published only when every file
// equals the SHA-256 its publisher published (their checksum file and/or GitHub's release-asset digest).
//
//   node tools/mirror-watch.mjs --repo okx/onchainos-skills --channel 13.2.265 [--max 1] [--dry-run] [--every 360]
//
// Without --every it handles what is new once and exits. With --every N it checks every N minutes until stopped.
import { mkdir, writeFile, appendFile, readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from '../src/cli/out.mjs';
import { makeKernel, openChannel, readIndex } from '../src/shared/channel.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { opt } = parseArgs(process.argv.slice(2));
const repo = String(opt.repo || ''), channel = String(opt.channel || '');
if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !/^\d+\.\d+\.\d+$/.test(channel)) { console.error('usage: mirror-watch --repo owner/name --channel 13.2.265 [--max 1] [--dry-run] [--every minutes]'); process.exit(2); }
const MAX_BYTES = Number(opt['max-bytes'] || 1.5e9);
const gh = async (path) => {
  const r = await fetch(`https://api.github.com/${path}`, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'unswappable-mirror-watch' } });
  if (!r.ok) throw new Error(`GitHub ${path}: HTTP ${r.status}`);
  return r.json();
};
const logCase = async (row) => {
  await mkdir(join(ROOT, 'proof'), { recursive: true });
  await appendFile(join(ROOT, 'proof/cases.jsonl'), JSON.stringify(row) + '\n');
};
const run = (args) => new Promise((res) => {
  const p = spawn(process.execPath, [join(ROOT, 'bin/unswappable.mjs'), ...args], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  p.stdout.on('data', (d) => { out += d; process.stdout.write(d); });
  p.stderr.on('data', (d) => { out += d; process.stderr.write(d); });
  p.on('close', (code) => res({ code, out }));
});

async function once() {
  const kernel = makeKernel();
  const ch = await openChannel(kernel, channel);
  const { index } = await readIndex(kernel, ch);
  const have = new Set(index.releases.map((r) => r.version));
  const releases = (await gh(`repos/${repo}/releases?per_page=10`)).filter((r) => !r.draft && (opt.pre || !r.prerelease));
  const todo = releases.filter((r) => !have.has(r.tag_name)).reverse().slice(0, Number(opt.max || 3));
  console.log(`${repo}: ${releases.length} recent release(s), ${have.size} already in channel ${channel}, ${todo.length} to handle`);
  const license = await gh(`repos/${repo}/license`).then((l) => Buffer.from(l.content, 'base64').toString('utf8')).catch(() => null);
  for (const rel of todo) {
    const started = new Date().toISOString();
    const row = { at: started, repo, tag: rel.tag_name, upstream: rel.html_url, upstreamPublishedAt: rel.published_at, files: rel.assets.length, bytes: rel.assets.reduce((a, x) => a + x.size, 0) };
    if (row.bytes > MAX_BYTES) { await logCase({ ...row, result: 'skipped', why: `release is ${(row.bytes / 1e9).toFixed(2)} GB, over the ${MAX_BYTES / 1e9} GB limit` }); continue; }
    if (!rel.assets.length) { await logCase({ ...row, result: 'skipped', why: 'release has no files' }); continue; }
    const dir = join(ROOT, 'scratch/mirror', `${repo.replace('/', '__')}-${rel.tag_name}`);
    await mkdir(dir, { recursive: true });
    for (const a of rel.assets) {
      const r = await fetch(a.browser_download_url, { headers: { 'user-agent': 'unswappable-mirror-watch' } });
      if (!r.ok) throw new Error(`${a.name}: HTTP ${r.status}`);
      await writeFile(join(dir, a.name), new Uint8Array(await r.arrayBuffer()));
    }
    const sums = rel.assets.find((a) => /(^|[-_.])(checksums?|sha256sums?|sha2-256sums)(\.txt)?$/i.test(a.name));
    const sources = [...(sums ? [sums.browser_download_url] : []), `github:${repo}@${rel.tag_name}`].join(',');
    const notesPath = join(ROOT, 'scratch/mirror', `${repo.replace('/', '__')}-${rel.tag_name}.notes.md`);
    const notes = [
      `Independent mirror of [${repo} ${rel.tag_name}](${rel.html_url}), published upstream ${rel.published_at}. Not affiliated with the project.`,
      `Every file below equals the SHA-256 the project published${sums ? ` in ${sums.name}` : ''} and GitHub's release digest, checked before this release was recorded.`,
      '', rel.body ? `## Upstream release notes\n${rel.body.slice(0, 6000)}` : '',
      license ? `\n## License (from the upstream repository)\n\`\`\`\n${license.slice(0, 4000)}\n\`\`\`` : '',
    ].join('\n');
    await writeFile(notesPath, notes);
    const args = ['publish', dir, '--channel', channel, '--version', rel.tag_name, '--title', `${repo.split('/')[1]} ${rel.tag_name}`, '--source', rel.html_url, '--checksums', sources, '--notes', notesPath, ...(opt['dry-run'] ? ['--dry-run'] : [])];
    const t0 = Date.now();
    const { code, out } = await run(args);
    const publishPhase = out.split('written to X Layer')[0];   // count the publish-time check only, not verify's echo of it
    const checked = (publishPhase.match(/equals the SHA-256 its publisher published/g) || []).length;
    const tx = /by tx (0x[0-9a-f]{6,}…[0-9a-f]+)|written to X Layer in block (\d+): (\S+)/.exec(out);
    await logCase({ ...row, result: code === 0 ? (opt['dry-run'] ? 'dry-run' : 'published') : 'failed', publisherChecked: `${checked}/${rel.assets.length}`, seconds: Math.round((Date.now() - t0) / 1000),
      block: tx?.[2] ? Number(tx[2]) : null, txUrl: tx?.[3] ?? null, why: code === 0 ? null : (out.split('\n').filter((l) => l.includes('FAIL')).slice(0, 3).join(' | ') || `exit ${code}`) });
  }
}

if (opt.every) {
  const ms = Number(opt.every) * 60000;
  for (;;) { await once().catch((e) => console.error('watch error:', e.message)); await new Promise((r) => setTimeout(r, ms)); }
} else {
  await once();
}
