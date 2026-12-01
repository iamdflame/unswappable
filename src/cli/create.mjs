// `unswappable create-channel --name "..."`: open a new publisher channel on X Layer mainnet.
// Uses TapeRelay's own one-click setup (starter.mjs): tape out a minimal identity circuit on TapeOut's official TAPELIQUID
// processor (a single REF instruction, which burns no transistors) and open its container. Then writes the channel's
// TapeRelay discovery file and an empty release index to its DeWEB site, publishes the release-page viewer, and creates a
// TapeRelay developer key (one wallet signature, no gas). Costs about 0.0813 OKB plus gas.
// Every step after the two setup transactions is idempotent: `--resume <channel>` finishes a channel whose setup was
// interrupted, without paying again for what is already on chain.
import { starterPlan, starterRun } from '@taperelay/client/src/starter.mjs';
import { discoveryJson, serverEntryOf, createDeveloperKey, keyWallet, writeSiteFile, fileInfo, fromHex } from '@taperelay/client';
import { decodeResult, encodeCall } from '@taperelay/client/vendor/tapekit-kernel/abi.js';
import { selectorOf, sha256Hex } from '@taperelay/client/src/core.mjs';
import { loadEnv, saveEnv, normalizeKey, keyVarFor, taperelayKeyFor } from './env.mjs';
import { walletChain } from './wallet.mjs';
import { publishViewer, viewerBuilt } from './publish.mjs';
import { makeIndex, encodeJson } from '../shared/release.mjs';
import { SITE_REGISTRY, PROCESSOR_FACTORY, CONTAINER_OPENER, DOMAIN_BINDING, DISCOVERY_PATH, INDEX_PATH, gatewayUrl, explorerTx } from '../shared/config.mjs';
import { pass, fail, info, head, short } from './out.mjs';

export const DEFAULT_SERVERS = ['relay1.taperelay.com:4246', 'relay2.taperelay.com:4246', 'relay3.taperelay.com:4246'];
const SITE_RESERVE = 3_000_000_000_000_000n;   // 0.003 OKB for the site writes after the two setup transactions

async function cpuOf(w, cpuIndex) {
  const [cpu] = decodeResult(['address'], await w.call({ to: PROCESSOR_FACTORY, data: encodeCall(selectorOf('cpuAt(uint256)'), ['uint256'], [BigInt(cpuIndex)]) }));
  return String(cpu).toLowerCase();
}

export async function createChannel(opt) {
  const env = loadEnv();
  const pk = normalizeKey(env.privateKey);
  if (!pk) { fail('DEPLOYER_PRIVATE_KEY is missing from .env'); return 1; }
  if (!opt.name || typeof opt.name !== 'string') { fail('--name "Display name" is required'); return 1; }
  const w = walletChain(pk);
  let channel, container;
  if (opt.resume) {
    channel = String(opt.resume).replace(/\.tape$/, '');
    const [id, area, cpuIndex] = channel.split('.');
    if (area !== '2' || !id || !cpuIndex) { fail('--resume takes a channel such as 1419.2.265'); return 1; }
    const cpu = await cpuOf(w, cpuIndex);
    [container] = decodeResult(['address'], await w.call({ to: CONTAINER_OPENER, data: encodeCall(selectorOf('accountOf(address,uint256)'), ['address', 'uint256'], [cpu, BigInt(id)]) }));
    container = String(container).toLowerCase();
    head(`Finish setting up channel ${channel}: "${opt.name}"`);
    info(`container ${container}`);
  } else {
    if (env.channel && !opt.another) { fail(`.env already names channel ${env.channel}; pass --another to create a second channel (its key is saved under its own name)`); return 1; }
    const plan = await starterPlan(w, 196);
    if ((await cpuOf(w, plan.cpuIndex)) !== plan.cpu.toLowerCase()) { fail(`processor index ${plan.cpuIndex} is not ${plan.cpu} on chain; refusing`); return 1; }
    const bal = await w.balance();
    const need = plan.total + SITE_RESERVE;
    head(`Create a channel: "${opt.name}"`);
    info(`holder wallet ${w.address}, balance ${w.fmt(bal)}`);
    info(`cost: circuit ${w.fmt(plan.tapeoutFee)} + container ${w.fmt(plan.openFee)} + gas (reserve ${w.fmt(SITE_RESERVE)})`);
    if (bal < need) { fail(`not enough OKB on X Layer: need about ${w.fmt(need)}`); return 1; }
    const r = await starterRun({
      chain: w, plan,
      onStep: (s) => info(s === 'tapeout' ? 'taping out the identity circuit on TAPELIQUID…' : 'opening its container…'),
      onSent: (h) => saveEnv('PENDING_TAPEOUT_TX', h),
      onCircuit: (id) => saveEnv('PENDING_CIRCUIT_ID', String(id)),
    });
    channel = `${r.circuitId}.2.${plan.cpuIndex}`;
    container = r.container;
    if (!env.channel) saveEnv('CHANNEL', channel);
    saveEnv('LAST_CREATED_CHANNEL', channel);
    pass(`circuit ${channel}.tape taped out and its container ${container} opened`);
  }

  // discovery file: written only if missing or different
  const servers = opt.servers ? String(opt.servers).split(',').map((s) => s.trim()) : DEFAULT_SERVERS;
  const disc = new TextEncoder().encode(discoveryJson({ account: channel, servers: servers.map(serverEntryOf) }));
  const discNow = await fileInfo(w, SITE_REGISTRY, container, DISCOVERY_PATH);
  if (discNow.chunkCount && discNow.sha256 === sha256Hex(disc)) pass(`${DISCOVERY_PATH} already lists ${servers.join(', ')}`);
  else { await writeSiteFile({ chain: w, registry: SITE_REGISTRY, container, path: DISCOVERY_PATH, contentType: 'application/json', bytes: disc }); pass(`TapeRelay nodes written to ${DISCOVERY_PATH}: ${servers.join(', ')}`); }

  // developer key (one wallet signature, no gas); the key signer takes the private key as bytes
  if (taperelayKeyFor(channel) && process.env[keyVarFor(channel)]) pass(`TapeRelay developer key already in .env as ${keyVarFor(channel)}`);
  else {
    const now = Math.floor(Date.now() / 1000);
    const { key } = await createDeveloperKey({ wallet: keyWallet(fromHex(pk.replace(/^0x/, ''))), account: channel, servers, now, days: 90, scopes: ['objects'], note: 'unswappable publish' });
    saveEnv(keyVarFor(channel), key);
    if (!env.taperelayKey) saveEnv('TAPERELAY_KEY', key);
    pass(`TapeRelay developer key created (90 days, store and read files) and saved to .env as ${keyVarFor(channel)}`);
  }

  // hosting: TapeKit serves the site only while DomainBinding.isContainerLive(container); bind for 120 months at the on-chain fee
  const [live] = decodeResult(['bool'], await w.call({ to: DOMAIN_BINDING, data: encodeCall(selectorOf('isContainerLive(address)'), ['address'], [container]) }));
  if (live) pass('TapeKit hosting already active for this container (DomainBinding)');
  else {
    const [fee] = decodeResult(['uint'], await w.call({ to: DOMAIN_BINDING, data: selectorOf('monthlyFee()') }));
    const months = 120n;
    await w.send({ to: DOMAIN_BINDING, data: encodeCall(selectorOf('bind(string,address,uint256)'), ['string', 'address', 'uint256'], [`${channel}.tape`, container, months]), value: fee * months });
    pass(`TapeKit hosting bound for ${months} months (DomainBinding.bind, monthly fee ${w.fmt(fee)})`);
  }

  // empty release index, only if the channel has none yet (never overwrite releases)
  const ixNow = await fileInfo(w, SITE_REGISTRY, container, INDEX_PATH);
  if (ixNow.chunkCount) pass(`${INDEX_PATH} already exists; left as it is`);
  else {
    const now = Math.floor(Date.now() / 1000);
    const mirror = opt['mirror-of'] ? { of: String(opt['mirror-of']), note: `Independent mirror, not affiliated with ${opt['mirror-of']}. Every file is checked against the SHA-256 its publisher published.` } : null;
    const index = makeIndex({ channel, name: String(opt.name), about: String(opt.about || ''), homepage: opt.homepage || null, mirror, releases: [], updatedAt: now });
    await writeSiteFile({ chain: w, registry: SITE_REGISTRY, container, path: INDEX_PATH, contentType: 'application/json', bytes: encodeJson(index) });
    pass(`empty release index written to ${INDEX_PATH}`);
  }
  if (!opt['no-viewer'] && (await viewerBuilt())) await publishViewer(w, container);
  else if (!opt['no-viewer']) info('release page: not written, because this copy has no built viewer (run `npm run build:site`, then `unswappable deploy-viewer --channel <your channel>`)');
  for (const t of w.sent) info(`${short(t.hash, 10)} block ${t.block} ${explorerTx(t.hash)}`);
  pass(`channel ${channel} is ready: ${gatewayUrl(channel)} (spent this run ${w.fmt(w.spent())})`);
  return 0;
}
