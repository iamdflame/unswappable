// The receipt of a release's X Layer transaction, read again for display: what X Layer returned to this browser.
// It decides nothing. checkRecord (src/shared/channel.mjs) is the check; this only shows the same receipt, decoded,
// so a reader can see the proof without an explorer. Read-only: one eth_getTransactionReceipt call.
import { TOPIC } from '@taperelay/client/vendor/tapekit-kernel/index.js';
import { decodeResult } from '@taperelay/client/vendor/tapekit-kernel/abi.js';
import { getReceipt } from '../../src/shared/rpc.mjs';
import { OPERATORS, SITE_REGISTRY } from '../../src/shared/config.mjs';

const addr = (topic) => '0x' + String(topic).slice(-40);

export async function readReceipt({ tx, url = OPERATORS[0].url }) {
  const rc = await getReceipt(url, tx);
  const at = Date.now();
  const operator = OPERATORS.find((o) => o.url === url)?.name || new URL(url).host;
  if (!rc) return { found: false, tx, url, operator, at };
  // FileSet(container indexed, ...) from the SiteRegistry: data is (path, size, sha256, contentType), as checkRecord decodes it
  const fileSets = rc.logs
    .filter((l) => l.address.toLowerCase() === SITE_REGISTRY.toLowerCase() && l.topics[0] === TOPIC.FileSet)
    .map((l) => {
      try {
        const [path, size, sha, contentType] = decodeResult(['string', 'uint', 'bytes32', 'string'], l.data);
        return { container: addr(l.topics[1]), path, size: Number(size), sha256: sha.slice(2), contentType, logIndex: parseInt(l.logIndex, 16) };
      } catch { return null; }
    })
    .filter(Boolean);
  return {
    found: true, tx: rc.transactionHash || tx, block: parseInt(rc.blockNumber, 16), blockHash: rc.blockHash,
    status: rc.status, from: rc.from, to: rc.to, logCount: rc.logs.length, fileSets, url, operator, at,
  };
}
