// `unswappable verify <channel>`: check a channel end to end from X Layer, with no key and no wallet.
// Prints one PASS or FAIL line per check and exits non-zero if any check failed.
import { createClient } from '@taperelay/client';
import { makeKernel, openChannel, readIndex, readRelease, checkChain, checkRecord, operatorsAgree } from '../shared/channel.mjs';
import { fetchManifest, manifestMatchesRecord, downloadVerified } from '../shared/download.mjs';
import { INDEX_PATH, OPERATORS, gatewayUrl, explorerTx } from '../shared/config.mjs';
import { pass, fail, info, head, short, mb, bold } from './out.mjs';

export async function verify(channel, { version = null, download = false } = {}) {
  let bad = 0;
  const ok = (cond, yes, no) => { if (cond) pass(yes); else { fail(no); bad++; } return cond; };
  const kernel = makeKernel();
  head(`Channel ${channel}`);
  const ch = await openChannel(kernel, channel);
  pass(`resolved on X Layer by TapeKit's kernel: container ${ch.container}, held by ${ch.holder ?? 'unknown'}, block ${ch.block}`);
  info(`release site: ${gatewayUrl(ch.channel)}`);

  const { index, file: indexFile, problems } = await readIndex(kernel, ch);
  ok(problems.length === 0, `${INDEX_PATH} read and checked against its on-chain SHA-256 (${short(indexFile.sha256)}); ${index.releases.length} release(s)`, `${INDEX_PATH}: ${problems.join('; ')}`);
  info(`${bold(index.name)}${index.mirror ? `  (mirror of ${index.mirror.of}: ${index.mirror.note})` : ''}`);

  const entries = version ? index.releases.filter((r) => r.version === version) : index.releases;
  if (version && !entries.length) { fail(`no release ${version} in this channel`); return 1; }
  const releases = new Map();
  const client = createClient();
  for (const entry of entries) {
    head(`Release ${entry.version}`);
    const { release, file, problems: rp } = await readRelease(kernel, ch, entry);
    if (!ok(rp.length === 0, `${entry.path} matches the index and its on-chain SHA-256 (${short(file.sha256)})`, `${entry.path}: ${rp.join('; ')}`)) continue;
    releases.set(entry.version, release);
    const rec = await checkRecord({ container: ch.container, entry, file });
    ok(rec.ok, `recorded on X Layer in block ${rec.block} at ${new Date(rec.time * 1000).toISOString()} by tx ${short(rec.tx)} and never rewritten since`, `X Layer record: ${rec.problems.join('; ')}`);
    info(explorerTx(entry.tx));
    for (const f of release.files) {
      let manifest;
      try { manifest = await fetchManifest(client, f.servers, f.manifest); } catch (e) { fail(`${f.name}: manifest not readable from ${f.servers.join(', ')} (${e?.code || e?.message})`); bad++; continue; }
      const mp = manifestMatchesRecord(manifest, f);
      ok(mp.length === 0, `${f.name}: TapeRelay manifest ${short(f.manifest)} names ${mb(f.size)} and SHA-256 ${short(f.sha256)}, as recorded`, `${f.name}: ${mp.join('; ')}`);
      if (f.publisherSha256) ok(f.publisherSha256.value === f.sha256, `${f.name}: equals the SHA-256 its publisher published (${f.publisherSha256.source})`, `${f.name}: differs from the publisher's own SHA-256 (${f.publisherSha256.source})`);
      if (download) {
        const t0 = Date.now();
        try {
          const r = await downloadVerified({ client, servers: f.servers, manifestHash: f.manifest, file: f });
          const s = (Date.now() - t0) / 1000;
          pass(`${f.name}: downloaded with no wallet, ${r.blocks}/${r.blocks} blocks re-hashed, whole file SHA-256 matches (${mb(f.size)} in ${s.toFixed(1)} s, ${(f.size / 1048576 / s).toFixed(2)} MB/s; served by ${[...r.servedBy].map(([k, v]) => `${k.split('.')[0]}×${v}`).join(', ')})`);
        } catch (e) { fail(`${f.name}: ${e?.message || e}`); bad++; }
      }
    }
  }
  if (!version) {
    head('History');
    const cp = checkChain(index.releases, releases);
    ok(cp.length === 0, `each release names the one before it by file hash (${index.releases.length} linked)`, cp.join('; '));
  }

  head('No split view');
  const paths = [INDEX_PATH, ...entries.map((e) => e.path), ...['index.html', 'app.js'].filter((p) => ch.man.pathSet.has(p))];
  const agree = await operatorsAgree(ch.container, paths);
  for (const row of agree.rows) {
    const per = row.per.map((p) => (p.sha256 ? `${p.operator} ${short(p.sha256, 8)}` : `${p.operator} error`)).join(', ');
    ok(row.ok, `${row.path}: ${per} — identical, and equal to the hash declared on chain (block ${agree.block})`, `${row.path}: ${per}`);
  }
  console.log('');
  if (bad) { fail(`${bad} check(s) failed`); return 1; }
  pass(`every check passed (operators: ${OPERATORS.map((o) => o.name).join(' and ')})`);
  return 0;
}

/** `unswappable site <circuit> [paths...]`: the no-split-view check on any DeWEB site */
export async function site(circuit, paths) {
  const kernel = makeKernel();
  const ch = await openChannel(kernel, circuit);
  pass(`resolved ${ch.channel}: container ${ch.container}, ${ch.man.paths.length} file(s), block ${ch.block}`);
  const list = paths.length ? paths : ch.man.paths.slice(0, 12);
  const agree = await operatorsAgree(ch.container, list);
  let bad = 0;
  for (const row of agree.rows) {
    const per = row.per.map((p) => (p.sha256 ? `${p.operator} ${p.size} B ${short(p.sha256, 8)}` : `${p.operator} error: ${p.error}`)).join(' | ');
    if (row.ok) pass(`${row.path}: ${per} — identical and equal to the on-chain hash (block ${agree.block})`); else { fail(`${row.path}: ${per}`); bad++; }
  }
  return bad ? 1 : 0;
}
