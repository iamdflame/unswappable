Breaker findings re-run against the live v0.1.1 build (round 8), 1 Dec 2026, using the breaker's own scripts

#12 OKX's main RPC endpoint blocked (s10-net.mjs okx-main-blocked):
  Before the fix, every download was refused.
  Now the page reads through OKX's second domain (19 requests to xlayerrpc.okx.com, 53 blocked to rpc.xlayer.tech) and the checked download completes.
  Log: scratch/rerun-okx-main.log

#8 Several visitors behind one address (s16-crowd.mjs):
  Before the fix, 5 visitors gave "Can't reach X Layer right now" for 2 of 5, then 5 of 5.
  Now 4 visitors and then 6 visitors at once: every visitor passed all five checks.
  Logs: scratch/rerun-crowd.log, scratch/rerun-crowd6.log

#1 ?channel= on the product host, and #11 the mirror's first paint (scratch/smoke-r8.mjs):
  ?channel=1420.2.265 is ignored on 1419; the release route says the product channel has no v4.6.13.
  The mirror opens on its neutral channel screen, 390 px wide on a 390 px phone.
  Log: scratch/smoke-r8.log

#4 Slow line without navigator.connection (s10-net.mjs throttle-noconn, 400 kbps, 400 ms):
  Running; result appended below.
  Before the fix, it failed every time after 182 s.
  Now "All 13 blocks checked. This is the file the publisher released." The 12.9 MB file was saved after 273 s.
  Its SHA-256 is d3f5f8f0711f401a…, the line for onchainos-aarch64-apple-darwin in OKX's checksums.txt.
  Log: scratch/rerun-throttle-noconn.log
