// Minimal JSON-RPC over fetch, usable in Node 22+ and in browsers. One call goes to one operator, so a caller
// can compare what two different operators say at the same pinned block.

export class RpcError extends Error {
  constructor(message, { url, method, code } = {}) { super(message); this.name = 'RpcError'; this.url = url; this.method = method; this.code = code; }
}

let nextId = 1;

// Another endpoint of the SAME operator to try when one is down or rate-limited: OKX runs X Layer RPC on two domains.
// A fallback never crosses operators, so comparing what OKX and dRPC say stays a comparison of two independent operators.
export const SAME_OPERATOR_FALLBACKS = Object.freeze({ 'https://rpc.xlayer.tech': ['https://xlayerrpc.okx.com'] });

async function rpcOnce(url, method, params, { fetchImpl, timeoutMs, retries }) {
  let last;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const res = await fetchImpl(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: nextId++, method, params }),
        signal: ctl.signal,
      });
      if (!res.ok) throw new RpcError(`HTTP ${res.status}`, { url, method, code: res.status });
      const body = await res.json();
      if (body.error) throw new RpcError(body.error.message || 'RPC error', { url, method, code: body.error.code });
      return body.result;
    } catch (e) {
      last = e instanceof RpcError ? e : new RpcError(e?.name === 'AbortError' ? 'timed out' : String(e?.message || e), { url, method });
      // a JSON-RPC level error (revert, bad params) will not change on retry
      if (last.code !== undefined && typeof last.code === 'number' && last.code < 0) break;
      // public endpoints answer bursts with HTTP 429: back off longer for those, with jitter so several tabs don't retry in step
      const base = last.code === 429 ? 1500 : 600;
      if (attempt < retries) await new Promise((r) => setTimeout(r, base * 2 ** attempt + Math.random() * 400));
    } finally { clearTimeout(timer); }
  }
  throw last;
}

export async function rpc(url, method, params = [], { fetchImpl = globalThis.fetch, timeoutMs = 20000, retries = 3 } = {}) {
  try {
    return await rpcOnce(url, method, params, { fetchImpl, timeoutMs, retries });
  } catch (e) {
    const alts = SAME_OPERATOR_FALLBACKS[url] || [];
    if (!alts.length || (typeof e.code === 'number' && e.code < 0)) throw e;
    for (const alt of alts) {
      try { return await rpcOnce(alt, method, params, { fetchImpl, timeoutMs, retries: 1 }); } catch {}
    }
    throw e;
  }
}

export const toHex = (n) => '0x' + BigInt(n).toString(16);
export const blockNumber = async (url, o) => BigInt(await rpc(url, 'eth_blockNumber', [], o));
export const ethCall = (url, to, data, block = 'latest', o) => rpc(url, 'eth_call', [{ to, data }, typeof block === 'string' ? block : toHex(block)], o);
export const getReceipt = (url, hash, o) => rpc(url, 'eth_getTransactionReceipt', [hash], o);
export const getBlock = (url, n, o) => rpc(url, 'eth_getBlockByNumber', [typeof n === 'string' ? n : toHex(n), false], o);

/** A { call({to, data}) } adapter pinned to one operator and one block, as TapeRelay's siteregistry.mjs expects */
export function pinnedChain(url, block, o) {
  return { call: ({ to, data }) => ethCall(url, to, data, block, o) };
}
