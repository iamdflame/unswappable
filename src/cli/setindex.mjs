// `unswappable set-index --channel 1419.2.265 [--name ..] [--about ..] [--homepage url] [--featured "1420.2.265=Name;..."]`
// Rewrites the channel's releases/index.json with new metadata and keeps every release entry exactly as it is.
import { writeSiteFile } from '@taperelay/client';
import { loadEnv, normalizeKey } from './env.mjs';
import { walletChain } from './wallet.mjs';
import { makeKernel, openChannel, readIndex } from '../shared/channel.mjs';
import { makeIndex, encodeJson } from '../shared/release.mjs';
import { SITE_REGISTRY, INDEX_PATH, explorerTx } from '../shared/config.mjs';
import { pass, fail, info } from './out.mjs';

export async function setIndex(opt) {
  const env = loadEnv();
  const pk = normalizeKey(env.privateKey);
  const channel = String(opt.channel || env.channel || '');
  if (!pk || !channel) { fail('needs DEPLOYER_PRIVATE_KEY in .env and --channel'); return 1; }
  const kernel = makeKernel();
  const ch = await openChannel(kernel, channel);
  const { index, problems } = await readIndex(kernel, ch);
  if (problems.length) { fail(`current index has problems: ${problems.join('; ')}`); return 1; }
  const w = walletChain(pk);
  if (ch.holder && ch.holder.toLowerCase() !== w.address.toLowerCase()) { fail(`the wallet in .env does not hold channel ${channel}`); return 1; }
  let featured = index.featured;
  if (opt.featured !== undefined) {
    featured = String(opt.featured).split(';').map((s) => s.trim()).filter(Boolean).map((s) => { const [c, ...n] = s.split('='); return { channel: c.trim().replace(/\.tape$/, ''), name: n.join('=').trim() }; });
  }
  const next = makeIndex({ ...index, name: opt.name ?? index.name, about: opt.about ?? index.about, homepage: opt.homepage ?? index.homepage, featured, updatedAt: Math.floor(Date.now() / 1000) });
  info(`releases kept: ${next.releases.length}; featured: ${(next.featured || []).map((f) => `${f.channel} (${f.name})`).join(', ') || 'none'}`);
  await writeSiteFile({ chain: w, registry: SITE_REGISTRY, container: ch.container, path: INDEX_PATH, contentType: 'application/json', bytes: encodeJson(next) });
  const t = w.sent[w.sent.length - 1];
  pass(`${INDEX_PATH} updated in block ${t.block}: ${explorerTx(t.hash)} (spent ${w.fmt(w.spent())})`);
  return 0;
}
