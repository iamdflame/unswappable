// Network helpers for the viewer. Pure UI plumbing: nothing here decides whether bytes or records match.
//  - unreachable(e): the error means a check could not run (no answer, a timeout, an operator's own error), as opposed
//    to a check that ran and found a mismatch. The page says "can't check right now" for the first, "did not check out"
//    only for the second.
//  - boundFetch: the fetch a TapeRelay client uses during one download. Every request ends when Cancel aborts the run,
//    so its sockets are released, and the bytes of each object are counted as they arrive, so a slow line shows motion.

/** true when an error means the check could not run, not that something failed to match */
export function unreachable(e) {
  if (!e) return false;
  const name = String(e.name || ''), msg = String(e.message || e);
  if (name === 'RpcError' || e.code === 'rpc') return true;                  // src/shared/rpc.mjs, and TapeKit's kernel
  if (name === 'AbortError' || name === 'TimeoutError') return true;
  return /failed to fetch|networkerror|network error|load failed|fetch failed|timed out|timeout|not enough nodes/i.test(msg);
}

/** a short reason for a reader, from any error */
export const reasonOf = (e) => String(e?.message || e || 'no answer').replace(/\s+/g, ' ').slice(0, 160);

/** AbortSignal.any, for browsers that lack it */
export function anySignal(signals) {
  const list = signals.filter(Boolean);
  if (list.length <= 1) return list[0];
  if (typeof AbortSignal.any === 'function') return AbortSignal.any(list);
  const c = new AbortController();
  for (const s of list) {
    if (s.aborted) { c.abort(s.reason); break; }
    s.addEventListener('abort', () => c.abort(s.reason), { once: true });
  }
  return c.signal;
}

/**
 * A fetch for one download's TapeRelay client: each request also ends when `signal` aborts, and the bytes of every
 * object response are reported to onBytes as they stream in. The response the client reads is otherwise unchanged.
 */
export function boundFetch(signal, onBytes, base = (u, i) => fetch(u, i)) {
  return async (url, init = {}) => {
    const res = await base(url, { ...init, signal: anySignal([init.signal, signal]) });
    if (!onBytes || !res.body || res.status < 200 || res.status > 599 || !/\/v1\/objects\//.test(String(url)) || typeof TransformStream !== 'function') return res;
    const counted = res.body.pipeThrough(new TransformStream({ transform(chunk, ctl) { try { onBytes(chunk.byteLength); } catch { /* a label only */ } ctl.enqueue(chunk); } }));
    return new Response(counted, { status: res.status, statusText: res.statusText, headers: res.headers });
  };
}

/** blocks fetched at once: one on a line the browser itself reports as slow, so each block lands before the client's timeout */
export function lineConcurrency() {
  try {
    const c = navigator.connection;
    if (c && (c.saveData || /^(slow-2g|2g|3g)$/.test(String(c.effectiveType || '')))) return 1;
  } catch { /* not available here */ }
  return 3;
}
