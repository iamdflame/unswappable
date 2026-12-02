EXAMINER 6: Unswappable (X Layer TapeOut Accelerate)

VERDICT: PASS. All ten acceptance lines passed on the live product.

Run on 1 Dec 2026 at https://1419-2-265.tapekit.org/ in new, empty Chromium profiles (no wallet), recorded, and from the public code (commit 5c43c58, same as GitHub) with no .env or keys. Nothing was sent to the chain.

WHAT WORKS
- Landing: "Releases nobody can swap. Download pages for software publishers..." showed 7.6 s after opening. One click ("Watch a release check itself") opens a real release: OKX's onchainos v4.6.13, labelled "Independent mirror, not affiliated".
- Record: version, 16 files with sizes, every SHA-256 (all equal OKX's checksums.txt and GitHub digests), channel 1420.2.265 and the receipt (block 77,331,061). OKX Explorer, with no Cloudflare check, showed that transaction writing releases/v4.6.13.json to the channel's DeWEB site. Two RPCs I queried directly agree.
- Downloads: a 16.8 MB file counted "Block n of 17 checked", then "All 17 blocks checked ... equals the X Layer record" in 12 s. The saved file's SHA-256 (Python, certutil) equals OKX's published value. Same on an emulated phone (no sideways scroll), on the gateway tier and on a 1 Mbit/s line. All six saved files match OKX.
- Check a file names channel, version, file and block. A copy with one byte changed gets "No match. Don't run this file." and what to do.
- Failures are honest. Relay blocked: "TapeRelay couldn't be reached, so nothing was saved." X Layer blocked: "Can't reach X Layer right now, so nothing here is marked checked", and Download refuses. Slow line: progress, and Cancel gives "Cancelled. Nothing was saved." Gateway tier: a notice that the gateway, not the browser, checked the page, and how to check yourself. "Verified" never appeared and nothing was saved.
- CLI from a clean clone: verify printed identical OKX and dRPC hashes, equal to the chain, at one pinned block, then PASS. With dRPC unreachable it fails, so the second operator is real. The tamper demo refused 19 altered objects and rebuilt the file from relay2 with the right SHA-256. The dry run prints transactions, bytes, nodes and an OKB cost at mainnet's live gas price, and behaves as the README says.
- Nothing is staged: the public code rebuilds the live pages byte for byte, and "verify --download" re-fetched all 32 files of both releases, every one matching (the landing's "32 of 32").

WHAT FAILED
Nothing on the acceptance list.

WHAT A JUDGE WOULD NOTICE FIRST
- A fresh browser first shows TapeKit's "Preparing 1419.2.265.tape..." screen. At 7.6 s the hero's "screenshot of a real run" was still blank and the "Watch a release check itself" button looked misaligned.
- Each release record takes 10 to 20 s to appear.
- "Watch a release check itself" starts fetching a 17 MB file by itself (it saves nothing).
- With X Layer unreachable from the start, TapeKit's own error page shows, with an untranslated Chinese line.
- Wording: the page says "checked", not "verified", and "Can't reach X Layer right now", not "cannot check right now". "19 of 19 altered blocks" counts 19 altered objects for a 17-block file. CLI hashes are shortened.

LIMITS
The phone was Chromium emulation with an iPhone user agent. The "Check a file" drops were synthetic drag events carrying the real file. The gateway tier came from the -open host, not a real in-app browser. The README's key-holding steps were not run.

EVIDENCE (under .apex/exam/6/)
run.webm (desktop T1-T3, T5), explorer.webm, phone.webm, t9-*.webm, t10-*.webm; t1 to t10 screenshots; t2-rpc.txt; t6 to t8 transcripts; extra-verify-download.txt; hashes.txt; outside/; replay-results.json. Replay: node .apex/exam/6/replay.mjs all
