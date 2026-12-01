// Verified download of a public TapeRelay file, with per-block progress.
// Same rules as TapeRelay's readFile (Files §3.6): every object is fetched by its SHA-256 name and re-hashed on arrival
// (client.getObject refuses a mismatch and the next node is asked), index objects and chunks are length-checked, and at the
// end the whole file's SHA-256 is compared with the release record. Nothing is handed to the caller before that last check.
import { readObject, parseManifest, layout } from '@taperelay/client';
import { sha256 } from '@noble/hashes/sha2.js';

const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
const hashesIn = (bytes) => Array.from({ length: bytes.length / 32 }, (_, i) => hex(bytes.subarray(i * 32, i * 32 + 32)));

export class VerifyError extends Error {
  constructor(code, message) { super(message); this.name = 'VerifyError'; this.code = code; }
}

export async function fetchManifest(client, servers, manifestHash) {
  const bytes = await readObject(client, servers, manifestHash);   // re-hashed on arrival
  return parseManifest(new TextDecoder().decode(bytes));
}

/** Check that the TapeRelay manifest describes the file the release record names. Returns the problems found. */
export function manifestMatchesRecord(manifest, file) {
  const p = [];
  if (manifest.size !== file.size) p.push(`size ${manifest.size} ≠ record ${file.size}`);
  if (!manifest.sha256) p.push('manifest has no whole-file SHA-256');
  else if (manifest.sha256 !== file.sha256) p.push('whole-file SHA-256 in the manifest differs from the record');
  return p;
}

/**
 * Download and verify. onProgress({ done, total, bytes, server }) after each block.
 * Returns { bytes, sha256, blocks, servedBy: Map(server → count) }. Throws VerifyError on any mismatch.
 */
export async function downloadVerified({ client, servers, manifestHash, file, onProgress, onStart, signal, concurrency = 3, strictManifest = true }) {
  // Cancel must take effect at once, even mid-block: every network wait races the abort signal. (A caller that also builds
  // its client with a signal-aware fetch frees the sockets too; the race alone already stops the work and the UI.)
  const aborted = () => new VerifyError('aborted', 'download cancelled');
  const cut = (p) => {
    if (!signal) return p;
    if (signal.aborted) return Promise.reject(aborted());
    return Promise.race([p, new Promise((_, reject) => signal.addEventListener('abort', () => reject(aborted()), { once: true }))]);
  };
  const manifest = await cut(fetchManifest(client, servers, manifestHash));
  // strictManifest=false is for tests on pre-existing TapeRelay files whose manifests omit the optional whole-file hash;
  // the assembled file is still checked against file.sha256 below
  const problems = manifestMatchesRecord(manifest, file).filter((p) => strictManifest || !p.startsWith('manifest has no'));
  if (problems.length) throw new VerifyError('manifest-mismatch', problems.join('; '));
  const { n, levels, lower } = layout(manifest.size, manifest.chunkSize);
  const top = await cut(readObject(client, servers, manifest.index));
  if (top.length !== 32 * (levels === 1 ? n : lower)) throw new VerifyError('bad-index', 'top index object has the wrong length');
  let chunkHashes = hashesIn(top);
  if (levels !== 1) {
    const all = [];
    for (let j = 0; j < lower; j++) {
      const b = await cut(readObject(client, servers, chunkHashes[j]));
      all.push(...hashesIn(b));
    }
    chunkHashes = all;
  }
  if (chunkHashes.length !== n) throw new VerifyError('bad-index', 'index lists the wrong number of blocks');
  const out = new Uint8Array(manifest.size);
  const servedBy = new Map();
  let next = 0, done = 0;
  const one = async () => {
    while (next < n) {
      if (signal?.aborted) throw new VerifyError('aborted', 'download cancelled');
      const i = next++;
      const want = Math.min(manifest.chunkSize, manifest.size - i * manifest.chunkSize);
      let bytes, server;
      // ask nodes in order; getObject re-hashes and throws on mismatch, so a lying node is skipped
      let last;
      for (const s of servers) {
        onStart?.({ index: i, total: n, server: s });
        try { bytes = await cut(client.getObject(s, chunkHashes[i])); server = s; break; }
        catch (e) { if (e?.code === 'aborted') throw e; last = e; }
      }
      if (!bytes) throw new VerifyError('unavailable', `block ${i + 1} of ${n} could not be fetched from any node (${last?.code || last?.message || 'error'})`);
      if (bytes.length !== want) throw new VerifyError('bad-block', `block ${i + 1} has the wrong length`);
      out.set(bytes, i * manifest.chunkSize);
      servedBy.set(server, (servedBy.get(server) || 0) + 1);
      done++;
      onProgress?.({ done, index: i, total: n, bytes: Math.min(manifest.size, done * manifest.chunkSize), server });
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, n) }, one));
  const whole = hex(sha256(out));
  if (whole !== file.sha256) throw new VerifyError('whole-mismatch', 'the assembled file does not match the SHA-256 in the release record');
  return { bytes: out, sha256: whole, blocks: n, servedBy, manifest };
}

export const sha256HexOf = (bytes) => hex(sha256(bytes));
