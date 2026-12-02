# Exam 7: Unswappable

**Verdict: PASS.** All ten lines passed on the live product (https://1419-2-265.tapekit.org/), 2 Dec 2026, 04:44 to 05:06 UTC. I used new Chromium contexts with no profile, extension or wallet, and a fresh clone of the public repo at 1df2a78 (same as GitHub main), with no keys. No transactions were sent.

## What works

- **T1:** The pitch ("Releases nobody can swap. Download pages for software publishers…") showed after 7.6 s. One click opened the onchainos v4.6.13 release page, labelled as an independent mirror of OKX's release.
- **T2:** Version, 16 files with sizes, and 16 SHA-256 values, all equal to OKX's own checksums.txt. Channel 1420.2.265, record at block 77,331,061. The record link opened OKX Explorer, showing that transaction writing to TapeKit's SiteRegistry at that block. I confirmed the receipt through two RPC operators.
- **T3:** A 16.8 MB file: "All 17 blocks checked… Saved…" in 18 s. My hash of the saved file equals OKX's value.
- **T4:** On a 390×844 phone: no sideways scrolling; same download verified in 9 s, same hash.
- **T5:** That file was named with its channel, version and block. A one-byte-changed copy got "No match. Don't run this file.", a plain why, and "Download it again from its release page".
- **T6:** The verify command printed identical OKX and dRPC hashes at one pinned block, then PASS. When I made dRPC lie, it printed FAIL.
- **T7:** The tamper demo refused all 19 altered objects and rebuilt the file from another node, with the right hash. The lying node is simulated inside the CLI on relay1's real answers.
- **T8:** With no key, the dry run printed files, blocks, nodes, 2 transactions and the OKB cost at the live gas price. The README matched the command.
- **T9:** With TapeRelay blocked: "TapeRelay couldn't be reached, so nothing was saved." With the record unreadable: "Can't reach X Layer right now, so nothing here is marked checked", and no download. Nothing was saved or marked checked.
- **T10:** The gateway tier names itself and gives the terminal check. On a 1 Mbit/s line the download showed progress, and Cancel saved nothing.

Known false passes, ruled out:
- The live site's code on X Layer equals a fresh build of the public repo.
- Downloads came from real TapeRelay nodes, with no account involved.
- Every landing figure was reproduced: 32 of 32 by `verify --download`, 2 releases, 19 of 19, and the live "5 of 5", which becomes "not checked" when X Layer is unreachable.

## What failed

No line. One examiner error: in the main recording my script clicked "Check another file", which opens a file dialog, and nothing answered it. The window closed, and the second T5 drop recorded nothing. A focused re-run (`t5-retest.webm`) did exactly what T5 says and passed; it is T5's evidence.

## What a judge would notice first

1. **A slow first click.** After "Watch a release check itself" the landing page stays for about 12 s, with only a small "Opening the release…" line. Direct release links took 14–21 s.
2. **A screenshot in the hero.** The hero picture is a captioned screenshot of an earlier run. The live check is on the release page.
3. **Gateway wording.** The notice says "open this address in a normal browser window". But the `-open` address stays on the gateway tier there; only the terminal command gets the visitor out.
4. **Phone file list.** Long file names are shortened in the middle.

**Not verified:** real in-app browsers and phones (emulated, as instructed), Safari and Firefox.
