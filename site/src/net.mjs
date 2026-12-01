// Network helpers for the viewer. Pure UI plumbing: nothing here decides whether bytes or records match.
//  - unreachable(e): the error means a check could not run (no answer, a timeout, an operator's own error), as opposed
//    to a check that ran and found a mismatch. The page says "can't check right now" for the first, "did not check out"
//    only for the second.
//  - boundFetch: the fetch a TapeRelay client uses during one download. Every request ends when Cancel aborts the run,
//    so its sockets are released, and the bytes of each object are counted as they arrive, so a slow line shows motion.

/** true when an error means the check could not run, not that something failed to match */
export function unreachable(e) {
  if (!e) return false;
  if (splitView(e)) return false;                                            // break-1 #7: an answer that differs is not "no answer"
  const name = String(e.name || ''), msg = String(e.message || e);
  if (name === 'RpcError' || e.code === 'rpc') return true;                  // src/shared/rpc.mjs, and TapeKit's kernel
  if (name === 'AbortError' || name === 'TimeoutError') return true;
  return /failed to fetch|networkerror|network error|load failed|fetch failed|timed out|timeout|not enough nodes/i.test(msg);
}

/** true when X Layer's operators answered with different results: a split view, an alarm rather than an outage */
export function splitView(e) {
  return !!e && /returned different results|operators disagree|split view/i.test(String(e.message || e));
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

/** the browser says this is a fast line (Chrome's NetInfo); Safari and Firefox say nothing, so their line is unknown */
export function lineKnownFast() {
  try { const c = navigator.connection; return !!c && c.effectiveType === '4g' && !c.saveData; } catch { return false; }
}

/**
 * Block fetches for one download, adaptive (break-1 #4): on a line the browser can't describe, one block at a time
 * until a block has landed well inside the client's per-object timeout, then up to `max`. Requests waiting here also end
 * when their own request is aborted. Wrap a fetch with gate.wrap(fetch).
 */
export function adaptiveGate({ start = 1, max = 3, fastMs = 15000 } = {}) {
  let allowed = start, active = 0;
  const queue = [];
  const next = () => { while (active < allowed && queue.length) { active++; queue.shift().go(); } };
  const release = (ms) => { active--; if (ms != null && ms < fastMs && allowed < max) allowed++; next(); };
  return {
    get allowed() { return allowed; },
    wrap(base) {
      return async (url, init = {}) => {
        if (!/\/v1\/objects\//.test(String(url))) return base(url, init);
        await new Promise((go, no) => {
          const item = { go };
          queue.push(item); next();
          init.signal?.addEventListener('abort', () => { const i = queue.indexOf(item); if (i >= 0) { queue.splice(i, 1); no(init.signal.reason || new DOMException('Aborted', 'AbortError')); } }, { once: true });
        });
        const t0 = performance.now();
        let res;
        try { res = await base(url, init); } catch (e) { release(null); throw e; }
        if (!res.body || typeof TransformStream !== 'function') { release(performance.now() - t0); return res; }
        let done = false;
        const fin = (ok) => { if (!done) { done = true; release(ok ? performance.now() - t0 : null); } };
        const body = res.body.pipeThrough(new TransformStream({ flush() { fin(true); } }));
        init.signal?.addEventListener('abort', () => fin(false), { once: true });
        return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
      };
    },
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
