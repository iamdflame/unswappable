# Proof log

Real inputs only. Every release here was produced by someone else (OKX's `onchainos` CLI, mirrored as an independent channel, not affiliated with OKX), and every result is checked against something we don't control: the SHA-256 values OKX publishes in its own `checksums.txt`, and the digest GitHub computes for each release asset. This page is generated from the raw logs next to it by `node tools/proof-table.mjs`.

**So far:** 2 release(s) published, 0 refused. 102 of 102 file download(s) through TapeRelay came back byte-identical to GitHub's own SHA-256. 0 failed block request(s) in 1,305 block(s). 0 miss(es), all listed below.

## 1. Publishing: every file must equal the publisher's own SHA-256 before anything is recorded

`tools/mirror-watch.mjs` downloads each new upstream release from GitHub and checks every file against a SHA-256 its publisher published: the binaries against OKX's own `checksums.txt`, and the files that list does not cover against GitHub's release digest. Only then are the files stored on TapeRelay and the release recorded on X Layer. Each file's record names the source it was checked against. Raw log: [cases.jsonl](cases.jsonl).

| Upstream release | Published upstream | Files | Size | Publisher's SHA-256 checked | Recorded on X Layer | Result |
|---|---|---|---|---|---|---|
| [okx/onchainos-skills v4.6.12](https://github.com/okx/onchainos-skills/releases/tag/v4.6.12) | 2026-11-24 | 16 | 190.4 MB | 16/16 | [block 77,330,181](https://web3.okx.com/explorer/x-layer/tx/0xd508a897c8917a3eab9785efa4686cf9615b66cf164ebd45726747ddef94835e) | published |
| [okx/onchainos-skills v4.6.13](https://github.com/okx/onchainos-skills/releases/tag/v4.6.13) | 2026-11-27 | 16 | 194.1 MB | 16/16 | [block 77,331,061](https://web3.okx.com/explorer/x-layer/tx/0x90990de2be17af62c2b68007a162ba53af494281ea021feb647a9860621e56a1) | published |

## 2. Downloading: what a visitor gets

`tools/proof-downloads.mjs` downloads files the way the release page does: each 1 MiB TapeRelay block is re-hashed on arrival, and the whole file is checked against the X Layer record. It then compares the bytes with the SHA-256 GitHub publishes for that asset, fetched fresh from api.github.com. Raw log: [downloads.jsonl](downloads.jsonl).

**Every file of every release:**

| Release | Checked on | Files | Byte-identical to GitHub's SHA-256 | Size | Blocks | Failed block requests | Served by |
|---|---|---|---|---|---|---|---|
| v4.6.12 | 2026-12-01 | 16 | 16/16 | 190.4 MB | 202 | 0 | relay1 ×202 |
| v4.6.13 | 2026-12-01 | 16 | 16/16 | 194.1 MB | 203 | 0 | relay1 ×203 |

**Every six hours since, from GitHub's servers:** the [proof-log workflow](https://github.com/iamdflame/unswappable/actions/workflows/proof-log.yml) downloads two files, rotating through every file of every release, and commits the result to the [proof-log branch](https://github.com/iamdflame/unswappable/blob/proof-log/proof/README.md). 35 run(s) of the workflow so far (scheduled, or started by hand), 2026-12-01 16:49 UTC to 2026-12-10 12:38 UTC: 70 of 70 file(s) matched.

| Run | Release | File | Result | Time | Failed block requests |
|---|---|---|---|---|---|
| 2026-12-10 12:38 UTC | v4.6.12 | onchainos-x86_64-unknown-linux-musl | match | 3.6 s | 0 |
| 2026-12-10 12:38 UTC | v4.6.12 | onchainos-x86_64-unknown-linux-gnu | match | 4.8 s | 0 |
| 2026-12-10 06:43 UTC | v4.6.12 | onchainos-x86_64-pc-windows-msvc.exe | match | 3.8 s | 0 |
| 2026-12-10 06:43 UTC | v4.6.12 | onchainos-x86_64-apple-darwin | match | 5.6 s | 0 |
| 2026-12-10 00:51 UTC | v4.6.12 | onchainos-i686-unknown-linux-musl | match | 3.4 s | 0 |
| 2026-12-10 00:51 UTC | v4.6.12 | onchainos-i686-unknown-linux-gnu | match | 5.3 s | 0 |
| 2026-12-09 18:29 UTC | v4.6.12 | onchainos-i686-pc-windows-msvc.exe | match | 4.3 s | 0 |
| 2026-12-09 18:29 UTC | v4.6.12 | onchainos-armv7-unknown-linux-musleabihf | match | 4.6 s | 0 |
| 2026-12-09 12:37 UTC | v4.6.12 | onchainos-armv7-unknown-linux-gnueabihf | match | 3.1 s | 0 |
| 2026-12-09 12:37 UTC | v4.6.12 | onchainos-aarch64-unknown-linux-musl | match | 4.7 s | 0 |
| 2026-12-09 06:42 UTC | v4.6.12 | onchainos-aarch64-unknown-linux-gnu | match | 2.9 s | 0 |
| 2026-12-09 06:42 UTC | v4.6.12 | onchainos-aarch64-pc-windows-msvc.exe | match | 4.8 s | 0 |

## 3. A node that lies

[tamper-demo.txt](tamper-demo.txt) is an unedited run of `node bin/unswappable.mjs tamper-demo 1420.2.265`: the downloader alters every answer from one storage node before checking it, as a node that lies would send it (no node is changed; the alteration happens inside the downloader). Every altered object is refused because its SHA-256 no longer matches its name, and the genuine file is assembled from the other nodes and matches the X Layer record.

## Misses and limits

- **No misses yet**, in a small sample: 2 release(s) from one publisher. A refused release, a mismatched file, an unreadable channel or a failed block request will appear here as it happens. Nothing is removed from the raw logs.
- **Who served the blocks:** relay1 ×1,305. The downloader asks nodes in order and moves on only when one fails, so the fallback shows up here only when a node is down. The tamper demo exercises it on purpose.
- **3 workflow runs are not in this log:** [06:47 UTC on 02 Dec](https://github.com/iamdflame/unswappable/actions/runs/46827358720), [12:41 UTC on 02 Dec](https://github.com/iamdflame/unswappable/actions/runs/46883589890), [18:38 UTC on 02 Dec](https://github.com/iamdflame/unswappable/actions/runs/46942596839). Each run's own log reports "2/2 file(s) downloaded through TapeRelay are byte-identical to GitHub's own SHA-256", but a workflow bug (copying proof/ without -r, after a folder was added to it) stopped it committing its row. Fixed on 2 Dec 2026.
- **TapeRelay is in its test period:** five nodes, all run by the TapeOut team.
- **A match means the file is the one the publisher published**, not that the software is safe.
