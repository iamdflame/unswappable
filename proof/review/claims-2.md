CLAIMS CHECK: UNSWAPPABLE

Screened 2 Dec 2026: fresh clone at 1df2a78 (fresh/ fallback unused), v0.1.2 installed into npm-prefix/, read-only X Layer calls (OKX, dRPC), live pages in Chromium. Evidence: transcripts/NN-*.txt (cited as NN) and live/. No transaction sent; no .env read. REPORT.md was refused by the harness, so this is the .txt fallback.

VERDICT: every product claim I could run holds. Four statements need fixing, two sources disagree on units, and the U rows cannot be confirmed.

CLAIMS (# | source | claim | status | evidence)

MISMATCHES
M1 | Form | onchainos had "667 and 712 downloads on GitHub's counters" | MISMATCH (stale) | GitHub API now sums 687 and 820 over the 16 assets (10)
M2 | Form; narration 09 | publish refuses unless every file equals "the publisher's own published SHA-256" | MISMATCH (overstated) | A local SHA256SUMS that was never published is accepted: one I generated myself passed, exit 0 (12, 13; publish.mjs:46-53, 212-213). The README says this correctly.
M3 | proof-log page (the form's "live" link) | "2 scheduled run(s)" | MISMATCH (minor) | Actions API: the 16:48 UTC run was workflow_dispatch; the workflow logs every run as "scheduled" (proof-log.yml:50)
M4 | proof/README section 3 | "one storage node is made to serve altered bytes" | MISMATCH (wording) | No node is touched: the downloader alters that node's answers in-process (tamper.mjs:2-3, 24-30). The page labels it accurately as a demonstration.

UNVERIFIABLE
U1 | x-setup | @UnswappableHQ free, @unswappable taken; @XLayerOfficial is X Layer's account | Unverifiable | X requires a login; the handle is supported only by a crypto.news embed
U2 | Form | voting closes 18 Dec, 14:00 UTC | Unverifiable | Page shows only "17 days left" on 2 Dec; tokens and "Register project" verified (live/okx-voting.txt)
U3 | Form | independent examiner and break-it review | Unverifiable | Only code-comment traces ("exam 3", "break-1")
U4 | x-setup | the clip is "18 s: a real download" | Unverifiable | The file is outside the permitted scope
U5 | README | in-app and private windows get the gateway tier | Partly | The -open host shows the "Gateway tier" note (live/e-gateway-tier.png); which browsers land there is up to TapeKit
U6 | README | "These sent every transaction above" | Partly | Every record tx is from 0x43a3...a4a1, which is ownerOf 1419 and 1420; the tool used is not visible
U7 | Form; drafts | handover with history; no outside publisher or customers; no TapeOut Telegram group | Unverifiable | Plan, negative or absence claims; consistent with the chain

VERIFIED
V1 | README, form, posts | 32/32 files back through TapeRelay are byte-identical to GitHub's SHA-256 | Verified | 06: 32/32 files, 405 blocks, relay1 x405. 10: all 32 recorded hashes equal GitHub's digests
V2 | README table, form | the kernel pins a block, needs OKX and dRPC to agree (counted by operator), refuses a changed SiteRegistry, hashes file bytes | Verified | rpc.js:223-236, 296-325; config.js:112-126; kernel.js:224-234, 304-310
V3 | README table | receipt FileSet plus updatedAt; prev chain; operators compared; per-block and whole-file hashes; publish refuses a mismatch | Verified | channel.mjs:71-135, download.mjs:33-87; 13: a mismatched file or a missing --checksums exits 1
V4 | README, form | addresses, TAPELIQUID (index 265), both containers | Verified | 11: code present, cpuAt(265) is TAPELIQUID, accountOf matches both containers
V5 | README, proof | blocks 77,330,181 and 77,331,061; upstream releases 24 and 27 Nov; 16 files; 190.4 and 194.1 MB | Verified | Receipts have status 1 and FileSet, and dRPC agrees; GitHub published_at; sizes are MiB
V6 | README, form, drafts | 0.0813 OKB to open a channel; ~0.09 OKB wallet; a record costs ~0.00002-0.0001 OKB; a page update ~0.003 OKB | Verified | Fees 0.0013 + 0.08, hosting fee 0; records 0.000018-0.000070; page updates 0.0017 and 0.0027 (19, 19b)
V7 | Form | only the circuit's holder can publish | Verified | 16: eth_call simulation of putFile succeeds as the holder and reverts as a stranger
V8 | README, form | the CLI ships through Unswappable; v0.1.0-v0.1.2 on channel 1419 | Verified | The tgz matches its record in block 77,399,797 (07); 3 linked releases (14)
V9 | README, narration, form, posts | browser: five checks, per-block, save after full match, lying node, Check a file, tier note, receipt | Verified live | 5 of 5; "All 17 blocks checked"; saved exe equals OKX's checksum; 19 altered answers refused; match names block 77,331,061; one changed byte: "No match" (live/actions-*.txt)
V10 | README, form | an Action re-checks 2 files every 6 h and logs to proof-log | Verified | cron "23 */6"; runs at 18:37 and 00:57 UTC (scheduled) plus one manual run
V11 | README, form, narration, posts | JDownloader May 2026 quote; EmEditor Dec 2025, "split-view evasion" | Verified | Security Affairs quotes the notice verbatim; Microsoft's post has the phrase and both sentences; Emurasoft: Dec 19-22, 2025
V12 | Form | Artifact Signing $9.99/$99.99 a month; USDT0 on X Layer supports EIP-3009 | Verified | Azure Retail Prices API (listed under the earlier name "Trusted Signing"); USDT0 0x779D...3736 returns the EIP-3009 type hash (15)
V13 | README, form, drafts, x-setup | 5 TapeRelay nodes run by TapeOut; signet; Telegram group (~2,000); tape:// previews; @TapeOutWorld; X limits | Verified | taperelay.com/developers; signetguard.xyz; t.me: 1,994 members; crawler title "tape://"; event page links it; posts 212-272/280, bio 147/160
V14 | README, proof | TapeOut packages unmodified; built for the event; MIT; table generated by proof-table.mjs | Verified | Lockfile integrity equals the registry's; first commit 1 Dec (event runs 16 Oct-7 Dec); regenerated byte-identical (17)

CROSS-SOURCE CONSISTENCY
- Names, channel IDs, addresses and the TapeOut pieces (circuits and containers, DeWEB, TapeKit, TapeRelay) agree across all sources. The paid tier is "planned, not built" everywhere.
- Units differ: README and proof "190.4 + 194.1 MB" (MiB) against the form's "about 403 MB" (decimal), for the same 403,181,252 bytes.
- Channel cost is 0.0813 OKB (README), "about 0.08" (form, drafts) and "about 0.085" (CLI help, with reserve): consistent.
- The README install line matches the latest release, v0.1.2; installed files equal the tag. Main is two commits ahead (flag refusal, --help, publish's printed link), so the released CLI still prints <site>/r/<version>, which main's commit says fails on a first visit.

JUDGE'S RUN (command | exit | result)
npm i -g .../unswappable-0.1.2.tgz --prefix npm-prefix | 0 | 23 packages
unswappable verify 1420.2.265 (installed) | 0 | 77 PASS lines, "every check passed"
git clone; npm install | 0; 0 | esbuild postinstall skipped (build-only); audit: 2 high (viem->ws), and the CLI uses HTTP only
node bin/unswappable.mjs verify 1420.2.265 | 0 | same PASS set
... --download | 0 | 32/32 files, 405 blocks, 5.4 min
... tamper-demo 1420.2.265 | 0 | 19 altered objects refused
... check <file> 1420.2.265 | 0 / 1 | genuine file matches; a one-byte copy does not
npm test | 0 | 8/8 pass
publish ... --dry-run (clone; installed) | 0; 0 | clone says the page update was left out; installed counts it
site / verify 1419.2.265 | 0; 0 | all PASS
A first installed verify exited 127 from my PATH syntax; the rerun above is valid.
