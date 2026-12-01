// Unit tests for the release record format and the history chain. Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeRelease, checkRelease, makeIndex, checkIndex, releasePath, encodeJson } from '../src/shared/release.mjs';
import { checkChain } from '../src/shared/channel.mjs';
import { sha256HexOf } from '../src/shared/download.mjs';
import { publisherChecksums } from '../src/cli/publish.mjs';

const H = (c) => c.repeat(64);
const file = (over = {}) => ({ name: 'tool-x86_64.exe', size: 1234, sha256: H('a'), contentType: 'application/octet-stream', manifest: H('b'), servers: ['relay1.taperelay.com:4246'], ...over });
const rel = (over = {}) => makeRelease({ channel: '12.2.265', version: 'v1.0.0', title: 'Tool v1.0.0', notes: 'first', publishedAt: 1764550000, prev: null, source: null, files: [file()], ...over });

test('a well-formed release passes and keeps only known fields', () => {
  const r = rel();
  assert.deepEqual(checkRelease(r), []);
  assert.equal(r.channel, '12.2.265');
  assert.equal(r.files[0].publisherSha256, null);
});

test('channel names accept the .tape suffix and are stored without it', () => {
  assert.equal(rel({ channel: '12.2.265.tape' }).channel, '12.2.265');
});

test('bad fields are refused, not rendered', () => {
  assert.throws(() => rel({ version: '../etc' }), /not valid/);
  assert.throws(() => rel({ files: [file({ sha256: 'xyz' })] }), /sha256/);
  assert.throws(() => rel({ files: [file({ name: 'a/b.exe' })] }), /name/);
  assert.throws(() => rel({ files: [file({ servers: ['http://evil'] })] }), /servers/);
  assert.throws(() => rel({ files: [file(), file()] }), /repeats/);
  assert.throws(() => rel({ source: { url: 'javascript:alert(1)' } }), /source/);
  assert.ok(checkRelease({ ...rel(), schema: 'other/1' }).some((e) => /schema/.test(e)));
});

test('release paths only come from safe versions', () => {
  assert.equal(releasePath('v4.6.13'), 'releases/v4.6.13.json');
  assert.throws(() => releasePath('v1/../../x'));
  assert.throws(() => releasePath(''));
});

test('the index checks paths, hashes, transactions and duplicates', () => {
  const entry = { version: 'v1.0.0', path: 'releases/v1.0.0.json', sha256: H('c'), publishedAt: 1764550000, tx: '0x' + H('d'), block: 77316297 };
  const ix = makeIndex({ channel: '12.2.265', name: 'Tool', releases: [entry], updatedAt: 1764550100 });
  assert.deepEqual(checkIndex(ix), []);
  assert.ok(checkIndex({ ...ix, releases: [{ ...entry, path: 'releases/other.json' }] }).some((e) => /path/.test(e)));
  assert.ok(checkIndex({ ...ix, releases: [entry, entry] }).some((e) => /repeats/.test(e)));
  assert.ok(checkIndex({ ...ix, releases: [{ ...entry, tx: '0x123' }] }).some((e) => /tx/.test(e)));
});

test('an index may feature other channels, and bad entries are refused', () => {
  const base = { channel: '1419.2.265', name: 'Unswappable', releases: [], updatedAt: 1764550100 };
  const ok = makeIndex({ ...base, featured: [{ channel: '1420.2.265', name: 'OKX onchainos, independent mirror' }] });
  assert.deepEqual(checkIndex(ok), []);
  assert.equal('featured' in makeIndex(base), false);
  assert.ok(checkIndex({ ...ok, featured: [{ channel: 'javascript:x', name: 'n' }] }).some((e) => /featured/.test(e)));
  assert.ok(checkIndex({ ...ok, featured: 'x' }).some((e) => /featured/.test(e)));
});

test('the history chain catches a rewritten or reordered release', () => {
  const r1 = rel();
  const b1 = encodeJson(r1); const s1 = sha256HexOf(b1);
  const r2 = rel({ version: 'v1.1.0', prev: { version: 'v1.0.0', sha256: s1 } });
  const s2 = sha256HexOf(encodeJson(r2));
  const entries = [
    { version: 'v1.0.0', path: 'releases/v1.0.0.json', sha256: s1, publishedAt: 1, tx: '0x' + H('1'), block: 100 },
    { version: 'v1.1.0', path: 'releases/v1.1.0.json', sha256: s2, publishedAt: 2, tx: '0x' + H('2'), block: 200 },
  ];
  assert.deepEqual(checkChain(entries, new Map([['v1.0.0', r1], ['v1.1.0', r2]])), []);
  // v1.0.0 rewritten after the fact: its hash in the index changes, so v1.1.0's prev no longer matches
  const rewritten = [{ ...entries[0], sha256: H('9') }, entries[1]];
  assert.equal(checkChain(rewritten, new Map([['v1.0.0', r1], ['v1.1.0', r2]])).length, 1);
  // a first release that claims a predecessor
  assert.equal(checkChain([entries[1]], new Map([['v1.1.0', r2]])).length, 1);
});

test('publisher checksum files parse in sha256sum and BSD styles', async () => {
  const text = `${H('a')}  tool-x86_64.exe\n${H('b')} *tool.msi\nSHA256 (tool.dmg) = ${H('c').toUpperCase()}\n# comment\n`;
  const orig = globalThis.fetch;
  globalThis.fetch = async () => new Response(text, { status: 200 });
  try {
    const { map } = await publisherChecksums('https://example.org/SHA256SUMS');
    assert.equal(map.get('tool-x86_64.exe').value, H('a'));
    assert.equal(map.get('tool.msi').value, H('b'));
    assert.equal(map.get('tool.dmg').value, H('c'));
    assert.equal(map.size, 3);
  } finally { globalThis.fetch = orig; }
});
