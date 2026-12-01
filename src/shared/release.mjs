// The release record format. Two kinds of file live in a channel's DeWEB site (on X Layer):
//   releases/<version>.json  one per release, written once; it lists every file with its size, SHA-256 and TapeRelay manifest
//   releases/index.json      the list of releases, rewritten on each publish; each entry names its release file's SHA-256 and the
//                            X Layer transaction that wrote it, so a reader can check both against the chain
// Each release also names the previous release's file hash (prev), so the history is a hash chain: rewriting an old release
// changes its hash and breaks the chain for every later one.
import { SCHEMA, INDEX_PATH } from './config.mjs';

export const VERSION_RE = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const TX = /^0x[0-9a-f]{64}$/;
const SERVER = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+(:\d{1,5})?$/i;
const FILE_NAME = /^[^\\/:*?"<>|\p{Cc}\p{Cf}]{1,160}$/u;
const CHANNEL = /^\d+\.\d+\.\d+$/;
const MAX_NOTES = 20000;

export const releasePath = (version) => {
  if (!VERSION_RE.test(version)) throw new Error(`version "${version}" can only use letters, digits and . _ + - (max 64)`);
  return `releases/${version}.json`;
};
export { INDEX_PATH };

export const stripTape = (name) => String(name).trim().replace(/\.tape$/i, '');
export const encodeJson = (obj) => new TextEncoder().encode(JSON.stringify(obj, null, 2) + '\n');

const isUrl = (s) => { try { const u = new URL(s); return u.protocol === 'https:' || u.protocol === 'http:'; } catch { return false; } };

export function makeRelease({ channel, version, title, notes = '', publishedAt, prev = null, source = null, files }) {
  const r = {
    schema: SCHEMA,
    channel: stripTape(channel),
    version,
    title: title || version,
    notes,
    publishedAt,
    prev,
    source,
    files: files.map((f) => ({
      name: f.name, size: f.size, sha256: f.sha256, contentType: f.contentType,
      manifest: f.manifest, servers: f.servers,
      publisherSha256: f.publisherSha256 ?? null,
    })),
  };
  const errors = checkRelease(r);
  if (errors.length) throw new Error('release record is not valid: ' + errors.join('; '));
  return r;
}

/** Returns a list of problems (empty when the record is well formed). Readers render nothing they did not check here. */
export function checkRelease(r) {
  const e = [];
  if (!r || typeof r !== 'object') return ['not an object'];
  if (r.schema !== SCHEMA) e.push(`schema is not ${SCHEMA}`);
  if (!CHANNEL.test(String(r.channel))) e.push('channel is not a circuit name like 12.2.265');
  if (!VERSION_RE.test(String(r.version))) e.push('bad version');
  if (typeof r.title !== 'string' || r.title.length > 200) e.push('bad title');
  if (typeof r.notes !== 'string' || r.notes.length > MAX_NOTES) e.push('bad notes');
  if (!Number.isSafeInteger(r.publishedAt) || r.publishedAt < 1.7e9) e.push('bad publishedAt');
  if (r.prev !== null && !(r.prev && VERSION_RE.test(String(r.prev.version)) && HEX64.test(String(r.prev.sha256)))) e.push('bad prev');
  if (r.source !== null && !(r.source && isUrl(r.source.url) && (r.source.checksums == null || isUrl(r.source.checksums)) && (r.source.publisher == null || typeof r.source.publisher === 'string'))) e.push('bad source');
  if (!Array.isArray(r.files) || r.files.length < 1 || r.files.length > 64) e.push('files must list 1 to 64 files');
  const names = new Set();
  for (const [i, f] of (r.files || []).entries()) {
    const at = `files[${i}]`;
    if (!FILE_NAME.test(String(f?.name))) e.push(`${at}.name`);
    if (names.has(f?.name)) e.push(`${at}.name repeats`);
    names.add(f?.name);
    if (!Number.isSafeInteger(f?.size) || f.size < 1) e.push(`${at}.size`);
    if (!HEX64.test(String(f?.sha256))) e.push(`${at}.sha256`);
    if (typeof f?.contentType !== 'string' || f.contentType.length > 100) e.push(`${at}.contentType`);
    if (!HEX64.test(String(f?.manifest))) e.push(`${at}.manifest`);
    if (!Array.isArray(f?.servers) || f.servers.length < 1 || f.servers.length > 8 || !f.servers.every((s) => SERVER.test(String(s)))) e.push(`${at}.servers`);
    const p = f?.publisherSha256;
    if (p != null && !(HEX64.test(String(p.value)) && isUrl(p.source) && Number.isSafeInteger(p.checkedAt))) e.push(`${at}.publisherSha256`);
  }
  return e;
}

export function makeIndex({ channel, name, about = '', homepage = null, mirror = null, featured = undefined, releases, updatedAt }) {
  const x = { schema: SCHEMA, channel: stripTape(channel), name, about, homepage, mirror, ...(featured ? { featured } : {}), releases, updatedAt };
  const errors = checkIndex(x);
  if (errors.length) throw new Error('index is not valid: ' + errors.join('; '));
  return x;
}

export function checkIndex(x) {
  const e = [];
  if (!x || typeof x !== 'object') return ['not an object'];
  if (x.schema !== SCHEMA) e.push(`schema is not ${SCHEMA}`);
  if (!CHANNEL.test(String(x.channel))) e.push('channel');
  if (typeof x.name !== 'string' || !x.name || x.name.length > 120) e.push('name');
  if (typeof x.about !== 'string' || x.about.length > 1000) e.push('about');
  if (x.homepage !== null && !isUrl(x.homepage)) e.push('homepage');
  if (x.mirror !== null && !(x.mirror && typeof x.mirror.of === 'string' && typeof x.mirror.note === 'string')) e.push('mirror');
  // optional: other channels this one points visitors to (the product channel features its live mirrors)
  if (x.featured !== undefined && !(Array.isArray(x.featured) && x.featured.length <= 12 && x.featured.every((f) => CHANNEL.test(String(f?.channel)) && typeof f?.name === 'string' && f.name.length <= 120))) e.push('featured');
  if (!Array.isArray(x.releases) || x.releases.length > 5000) e.push('releases');
  const seen = new Set();
  for (const [i, r] of (x.releases || []).entries()) {
    const at = `releases[${i}]`;
    if (!VERSION_RE.test(String(r?.version))) e.push(`${at}.version`);
    if (seen.has(r?.version)) e.push(`${at}.version repeats`);
    seen.add(r?.version);
    if (r?.path !== `releases/${r?.version}.json`) e.push(`${at}.path`);
    if (!HEX64.test(String(r?.sha256))) e.push(`${at}.sha256`);
    if (!Number.isSafeInteger(r?.publishedAt)) e.push(`${at}.publishedAt`);
    if (!TX.test(String(r?.tx))) e.push(`${at}.tx`);
    if (!Number.isSafeInteger(r?.block)) e.push(`${at}.block`);
  }
  if (!Number.isSafeInteger(x.updatedAt)) e.push('updatedAt');
  return e;
}

export const parseJson = (bytes) => JSON.parse(typeof bytes === 'string' ? bytes : new TextDecoder().decode(bytes));
