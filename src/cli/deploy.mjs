// `unswappable deploy-viewer --channel <channel> [--dry-run]`: write the built viewer (site/dist) into the channel's DeWEB site.
// Files whose bytes are already on chain cost nothing; changed files are rewritten chunk by chunk and read back to check.
import { planSitePublish } from '@taperelay/client';
import { loadEnv, normalizeKey } from './env.mjs';
import { walletChain, publicChain } from './wallet.mjs';
import { publishViewer, viewerFilesForPlan } from './publish.mjs';
import { makeKernel, openChannel } from '../shared/channel.mjs';
import { SITE_REGISTRY, gatewayUrl } from '../shared/config.mjs';
import { pass, fail, info } from './out.mjs';

export async function deployViewer(opt) {
  const env = loadEnv();
  const channel = String(opt.channel || env.channel || '');
  if (!channel) { fail('--channel is required'); return 1; }
  const ch = await openChannel(makeKernel(), channel);
  if (opt['dry-run']) {
    const files = await viewerFilesForPlan({ container: ch.container });
    const plan = await planSitePublish({ chain: publicChain(), registry: SITE_REGISTRY, container: ch.container, files, fallback: 'index.html' });
    for (const f of plan.files) info(`${f.path}: ${f.size} B, ${f.txs ? `${f.txs} tx (${f.reason})` : 'already on chain'}`);
    pass(`dry run: ${plan.txs} transaction(s), ${plan.bytes} bytes to write; nothing sent`);
    return 0;
  }
  const pk = normalizeKey(env.privateKey);
  if (!pk) { fail('DEPLOYER_PRIVATE_KEY is missing from .env'); return 1; }
  const w = walletChain(pk);
  if (ch.holder && ch.holder.toLowerCase() !== w.address.toLowerCase()) { fail(`the wallet in .env does not hold channel ${channel}`); return 1; }
  await publishViewer(w, ch.container);
  pass(`viewer live at ${gatewayUrl(channel)} (spent ${w.fmt(w.spent())})`);
  return 0;
}
