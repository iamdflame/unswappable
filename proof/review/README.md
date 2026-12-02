# Reviews before submission

Each review was done by an AI agent that had no part in the build and saw only what a judge would: the live product, a fresh copy of this repository, and the claims made about it. The reports are as the reviewers wrote them. Their evidence (recordings, screenshots, command transcripts) stays with the build and is not in this repository.

| Report | What it did | Outcome |
|---|---|---|
| [exam-6.md](exam-6.md) | Ran all ten acceptance lines on the live site (commit 5c43c58) as a stranger: a real download hashed against OKX's published checksums, Check a file, the tamper demo, the CLI from a clean copy, and the failure paths (relays blocked, X Layer unreachable, a slow line, the gateway tier). | Pass, 10 of 10. |
| [exam-7.md](exam-7.md) | The same ten lines on live v0.1.2 (commit 1df2a78), with a fresh clone; it also re-derived every figure on the landing page. | Pass, 10 of 10. Its note that the gateway notice pointed back at the gateway address is fixed in v0.1.3: the notice now links the normal address. |
| [exam-8.md](exam-8.md) | The same ten lines on live v0.1.3 (commit f0d629f), the CLI from both the handed copy and a fresh clone with no keys; it re-ran the "32 of 32" download check twice. | Pass, 10 of 10. |
| [break-1.md](break-1.md) | Tried to break the live v0.1.0 build: wrong inputs, an empty wallet, phones, slow or failing connections. | 16 findings. The viewer's fixes are in c5641fb (findings #1–#8, #11 and #15, each marked in the code with its number), the CLI's in c72c874 (empty values, missing folders, a fresh clone, rate limits); both shipped in v0.1.1. |
| [break-1-rerun.md](break-1-rerun.md) | Re-ran the breaker's own scripts for #1, #4, #8, #11 and #12 against v0.1.1. | All five hold. |
| [claims-2.md](claims-2.md) | Checked every claim in the README, the proof log, the submission answers, the video narration and the drafted posts against the code, the chain and the cited pages (v0.1.2). | Every product claim it could run holds. Its four wording mismatches were corrected on 2 Dec 2026: the download counts, "published" checksums (a local SHA256SUMS is also accepted, recorded as not yet published), the proof log's run labels (manual runs are now logged as manual), and the tamper demo's description (the downloader alters one node's answers; no node is changed). |
