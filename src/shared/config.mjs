// Network constants for X Layer mainnet and the TapeOut contracts this product uses.
// Every address below is read from TapeOut's own client and kernel configuration (see README, "Addresses").

export const CHAIN_ID = 196;

// The two independent RPC operators TapeKit's kernel itself counts on X Layer
// (its config: "independent operators are in fact only two: OKX ... and dRPC").
export const OPERATORS = Object.freeze([
  Object.freeze({ name: 'OKX', url: 'https://rpc.xlayer.tech' }),
  Object.freeze({ name: 'dRPC', url: 'https://xlayer.drpc.org' }),
]);

export const SITE_REGISTRY = '0xd6EFb7adCc9c83dC4924Ad56f6a8E4e969b9ADB6'; // TapeKit SiteRegistry (DeWEB files)
export const PROCESSOR_FACTORY = '0x1f09DAeFA827f02CBb40967cc91b259763760761';
export const CONTAINER_OPENER = '0x536adD8F30f03b69f6fbF29d425A816A0dC50106';
// TapeKit serves a container's site only while DomainBinding says it is paid for (isContainerLive); the monthly fee is read on chain
export const DOMAIN_BINDING = '0x68809Fd2fb343aA57D0aeB7f33Defe477c9666f9';

// The product's own channel (its landing page lives in this container's DeWEB site); every other channel's page opens on a
// neutral channel screen instead (see publish.mjs viewerFiles)
export const PRODUCT_CHANNEL = '1419.2.265';
export const PRODUCT_CONTAINER = '0xc176ae19e9eca362d22ecc689f03e250a5ea54bf';

export const SCHEMA = 'unswappable/1';
export const INDEX_PATH = 'releases/index.json';
export const DISCOVERY_PATH = '.well-known/taperelay.json';

// OKX Explorer, X Layer's own explorer. Checked 1 Dec 2026 in fresh browsers: its tx, block and address pages show these
// channels' records, while OKLink answered "The transaction wasn't found" for the same transactions.
// The page never depends on an explorer: it reads the receipt itself over X Layer RPC and shows what it found.
export const explorerTx = (hash) => `https://web3.okx.com/explorer/x-layer/tx/${hash}`;
export const explorerBlock = (n) => `https://web3.okx.com/explorer/x-layer/block/${n}`;
export const explorerAddress = (a) => `https://web3.okx.com/explorer/x-layer/address/${a}`;
export const okxExplorerTx = explorerTx;

/** "12.2.265" or "12.2.265.tape" -> "12-2-265.tapekit.org" (TapeKit's public gateway) */
export function gatewayUrl(channel, path = '') {
  const label = String(channel).replace(/\.tape$/, '').split('.').join('-');
  return `https://${label}.tapekit.org/${path.replace(/^\//, '')}`;
}
