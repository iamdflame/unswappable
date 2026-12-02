# Exam 8: Unswappable (X Layer TapeOut Accelerate)

**Verdict: pass, 10 of 10.** Run on 2 Dec 2026 against https://1419-2-265.tapekit.org/ and the public code (v0.1.3), as a stranger: new browser profiles, no wallet, no keys.

## What works

- **T1** The page explains itself after 7 s ("Download pages for software publishers…"). One click opens OKX's onchainos v4.6.13, labelled "Independent mirror, not affiliated with OKX".
- **T2** Version, 16 files with sizes and SHA-256s (all equal GitHub's own digests), channel 1420.2.265 and the record, block 77,331,061. The explorer link shows that transaction writing `releases/v4.6.13.json` into the channel's site.
- **T3** The 16.8 MB Linux build: "All 17 blocks checked", saved after 52 s. Its SHA-256, computed outside the page, equals OKX's `checksums.txt`.
- **T4** On a 390-pixel phone screen nothing overflows; the same download finished in 17 s with the same hash.
- **T5** The saved file is recognised (channel, version, file, block). A copy with one byte changed gets "No match. Don't run this file" and "Download it again".
- **T6** `verify 1420.2.265` compares page and records through OKX and dRPC at one block, then prints PASS. A logging proxy shows it asks both; with dRPC blocked it fails.
- **T7** The tamper demo refuses every altered block and rebuilds the genuine file (hash equals OKX's).
- **T8** The keyless dry run prints transactions, bytes, nodes and an OKB cost at the live gas price, reads the live channel, and does what the README says.
- **T9** Relays blocked: "TapeRelay couldn't be reached, so nothing was saved." X Layer blocked: "could not check right now." No file, no success wording.
- **T10** The gateway host says "Gateway tier… checked by the gateway, not by your browser" and how to check independently. At 1 Mbit/s: block-by-block progress, Cancel saves nothing, a full download matches.

The home-page figures come from real runs ("32 of 32" re-ran twice: all 32 files matched), and the live link's page files, as served, equal what X Layer records: not a preview.

## What failed

Nothing on the acceptance list.

## What a judge would notice first

1. **Speed swings.** The same file took 17 s on the phone and 52 s on the desktop; the 32-file check took 4 minutes, later 15; the tamper demo 2.5 and 6.5 minutes. TapeRelay is a test network.
2. **The tamper count moves:** 19 refused in one run, 16 in a slower one, while the home page says "19 of 19". The tampering is simulated inside the command, as the README says; no real node lies.
3. **With X Layer unreachable,** "Watch a release check itself" does nothing (the page does say why). With every route blocked, TapeKit shows a bare error page with a Chinese message.
4. The home page's right-hand panel is a labelled screenshot, still blank at 7 s.

## Not verified

- Real publishing, `create-channel` and the GitHub Action: they need a funded key and send transactions.
- Other browsers and real phones (Chromium emulation only).
- A real desktop drag onto "Check a file": I used a scripted drop event.

## Notes

- The public repo gained a commit mid-exam (`bcd4c9f`, proof-log files only); README, CLI and page code equal the handed copy (`f0d629f`).
- The handed copy sits under a folder holding the builder's `.env`, so I also ran the T6–T8 commands from a clone elsewhere. Both used a stripped environment and passed.

Evidence: `exam/8/` (screenshots, eight recordings, main `run.webm`, transcripts, hashes, `observations.json`). Replay: `node .apex/exam/8/replay.mjs`, run in three parts; a first desktop attempt hit a bug in my script and was re-run.
