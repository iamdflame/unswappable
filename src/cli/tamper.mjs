// `unswappable tamper-demo <channel>`: make one TapeRelay node lie and watch the download refuse it.
// The lie is injected in this process only (every object that node returns has one byte flipped in transit), which is what a
// compromised or malicious storage node could send. Nothing is changed on the real node.
import { createClient } from '@taperelay/client';
import { makeKernel, openChannel, readIndex, readRelease } from '../shared/channel.mjs';
import { downloadVerified } from '../shared/download.mjs';
import { pass, fail, info, head, mb, short } from './out.mjs';

export async function tamperDemo(channel, opt = {}) {
  const kernel = makeKernel();
  const ch = await openChannel(kernel, channel);
  const { index } = await readIndex(kernel, ch);
  const entry = opt.version ? index.releases.find((r) => r.version === opt.version) : [...index.releases].sort((a, b) => b.block - a.block)[0];
  if (!entry) { fail('no such release'); return 1; }
  const { release } = await readRelease(kernel, ch, entry);
  const file = opt.file ? release.files.find((f) => f.name === opt.file) : [...release.files].sort((a, b) => b.size - a.size)[0];
  if (!file) { fail('no such file in that release'); return 1; }
  const bad = String(opt['bad-node'] || file.servers[0]);
  const badHost = bad.split(':')[0];
  const servers = [file.servers.find((s) => s.startsWith(badHost)) || bad, ...file.servers.filter((s) => !s.startsWith(badHost))];
  head(`Tamper demo: ${index.name} ${release.version}, "${file.name}" (${mb(file.size)})`);
  info(`the node that lies: ${badHost} (asked first for every object); honest nodes: ${servers.slice(1).join(', ')}`);
  let altered = 0;
  const lyingFetch = async (url, init) => {
    const res = await fetch(url, init);
    if (!String(url).includes(badHost) || !String(url).includes('/v1/objects/') || res.status !== 200) return res;
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.length) { buf[Math.floor(buf.length / 2)] ^= 0xff; altered++; }
    return new Response(buf, { status: 200, headers: res.headers });
  };
  const client = createClient({ fetch: lyingFetch });
  const t0 = Date.now();
  try {
    const r = await downloadVerified({ client, servers, manifestHash: file.manifest, file, concurrency: 2 });
    const fromBad = r.servedBy.get(servers[0]) || 0;
    if (altered > 0 && fromBad === 0) pass(`${altered} altered object(s) sent by ${badHost}: every one refused (its SHA-256 did not match its name)`);
    else { fail(`${altered} altered, ${fromBad} accepted from the lying node`); return 1; }
    pass(`genuine file assembled from ${[...r.servedBy].map(([k, v]) => `${k.split('.')[0]} (${v} block${v > 1 ? 's' : ''})`).join(', ')}: SHA-256 ${short(r.sha256, 12)} = the X Layer record, in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    return 0;
  } catch (e) {
    fail(`download failed: ${e?.message || e}`);
    return 1;
  }
}
