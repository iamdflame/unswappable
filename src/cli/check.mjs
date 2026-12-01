// `unswappable check <file> <channel>`: is this file, byte for byte, one the channel released? Hashes the local file and
// looks for that SHA-256 in every release record, each read from X Layer and checked against its on-chain hash.
import { readFile, stat } from 'node:fs/promises';
import { basename } from 'node:path';
import { makeKernel, openChannel, readIndex, readRelease } from '../shared/channel.mjs';
import { sha256HexOf } from '../shared/download.mjs';
import { explorerTx } from '../shared/config.mjs';
import { pass, fail, info, short, mb } from './out.mjs';

export async function check(path, channel) {
  const st = await stat(path).catch(() => null);
  if (!st) { fail(`no such file: ${path}`); return 1; }
  if (st.isDirectory()) { fail(`${path} is a folder; check takes one file`); return 1; }
  const bytes = new Uint8Array(await readFile(path));
  const sha = sha256HexOf(bytes);
  info(`${basename(path)}: ${mb(bytes.length)}, SHA-256 ${sha}`);
  const kernel = makeKernel();
  const ch = await openChannel(kernel, channel);
  const { index, problems } = await readIndex(kernel, ch);
  if (problems.length) { fail(`channel index: ${problems.join('; ')}`); return 1; }
  for (const entry of index.releases) {
    const { release, problems: rp } = await readRelease(kernel, ch, entry);
    if (rp.length) continue;
    const hit = release.files.find((f) => f.sha256 === sha);
    if (hit) {
      pass(`match: ${index.name} ${release.version}, file "${hit.name}", recorded on X Layer in block ${entry.block}`);
      info(explorerTx(entry.tx));
      if (hit.name !== basename(path)) info(`note: the release calls it "${hit.name}"`);
      return 0;
    }
  }
  fail(`no match: no release in ${index.name} (${ch.channel}) contains a file with SHA-256 ${short(sha, 12)}`);
  info('This is not a file this channel published. If you expected it to be, do not run it: get it again from the release page.');
  return 1;
}
