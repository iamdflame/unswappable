# Unswappable

**Unswappable is a download page for software releases that nobody can swap.** The page and its release records live on TapeOut's DeWEB, on X Layer, and the files live on TapeRelay. Each release is recorded on X Layer by the publisher's own circuit, and every visitor's browser checks each block, then the whole file, against that record before saving. No wallet needed.

> Official download pages get swapped. JDownloader's links were repointed in May 2026 ("only the targets of the download links published here pointed to the wrong files"). EmEditor's site served a trojanized installer only to public visitors while its administrators saw the real one (Microsoft's analysis of the December 2025 incident calls it "split-view evasion"). Code signing and audits protect the code; nothing protects the page that hands it out.

- **Live:** https://1419-2-265.tapekit.org/ (the product) · https://1420-2-265.tapekit.org/ (a real release channel: OKX's onchainos CLI, independent mirror, not affiliated with OKX)
- **Proof on real releases:** 32 of 32 files of OKX's onchainos v4.6.12 and v4.6.13, downloaded back through TapeRelay, are byte-identical to the SHA-256 GitHub publishes for each asset. Misses and limits are listed beside the hits: [proof/README.md](proof/README.md). A GitHub Action re-checks two files every six hours from GitHub's own servers and logs hits and misses to the [proof-log branch](https://github.com/iamdflame/unswappable/blob/proof-log/proof/README.md).
- **Demo video (2:49):** [watch it on Google Drive](https://drive.google.com/file/d/11DOEsmiiar5N-z1iNcELa2h7zqX3Y9PV/view?usp=sharing): a real download checking itself block by block, a storage node that lies and gets refused, and a release published in one command.
- **Check a channel yourself, no key and no wallet:** `node bin/unswappable.mjs verify 1420.2.265`
- **Follow:** [@UnswappableHQ on X](https://x.com/UnswappableHQ)

```mermaid
flowchart LR
  P["Publisher<br/>unswappable publish"] -->|"every file must equal<br/>the publisher's own SHA-256"| R["TapeRelay<br/>1 MiB blocks, named by SHA-256"]
  P -->|"release record"| D["DeWEB site in the channel's<br/>TapeOut circuit container<br/>(X Layer)"]
  D -->|"TapeKit serves the page;<br/>OKX and dRPC must agree"| B["Visitor's browser"]
  R -->|"each block re-hashed,<br/>the whole file checked<br/>against the record"| B
  B -->|"only then"| S["file saved"]
```

## What is checked, exactly

| Check | How | Where in the code |
|---|---|---|
| The channel is the publisher's circuit | TapeKit's own kernel resolves the circuit name to its ERC-6551 container on X Layer. It pins a block, requires two independent RPC operators (OKX and dRPC) to agree, and refuses to read if the SiteRegistry implementation changed | `src/shared/channel.mjs` `openChannel` |
| The release index and each release file are what the chain says | Each file's bytes are hashed and compared with the SHA-256 declared on chain | `readIndex`, `readRelease` |
| Each release was recorded once, at a known block, and never rewritten | The X Layer receipt of the transaction named in the index must contain the SiteRegistry `FileSet` event for this container, path and hash, at that block. The file's on-chain `updatedAt` must equal that block's time | `checkRecord` |
| The history cannot be quietly rewritten | Each release names the previous release's file hash (`prev`) | `checkChain` |
| No split view | The same files are read through OKX and dRPC at one pinned block, and the bytes compared | `operatorsAgree` |
| The file is the one the release names | Every 1 MiB TapeRelay object is re-hashed on arrival (a mismatch is refused and the next node asked). The assembled file's SHA-256 must equal the record, or nothing is handed over | `src/shared/download.mjs` |
| The file is the one its publisher published | At publish time, every file must equal the SHA-256 in the publisher's own checksum file and/or GitHub's release digest, or nothing is published | `src/cli/publish.mjs` |

## Try it

Install the CLI from its own release (shipped through Unswappable: [v0.1.3 on the product's channel](https://1419-2-265.tapekit.org/#/r/v0.1.3)):

```bash
npm i -g https://github.com/iamdflame/unswappable/releases/download/v0.1.3/unswappable-0.1.3.tgz
unswappable verify 1420.2.265
```

Or from a clone:

```bash
git clone https://github.com/iamdflame/unswappable && cd unswappable && npm install
node bin/unswappable.mjs verify 1420.2.265              # every check above, from X Layer
node bin/unswappable.mjs verify 1420.2.265 --download   # plus a verified download of every file
node bin/unswappable.mjs tamper-demo 1420.2.265         # one node's answers are altered before checking; each is refused
node bin/unswappable.mjs check ./some-file 1420.2.265   # is this file one the channel released?
npm test                                                       # unit tests for the record format and history chain
```

## Publish your own releases

```bash
# 1. The plan and its cost, with no key: replace ./dist with the folder that holds your release files and its checksums file
node bin/unswappable.mjs publish ./dist --channel 1420.2.265 --version v1.2.3 --checksums ./dist/SHA256SUMS --dry-run

# 2. Your own channel. .env holds DEPLOYER_PRIVATE_KEY=0x… (a wallet with ~0.09 OKB on X Layer)
node bin/unswappable.mjs create-channel --name "My Tool"     # 0.0813 OKB once: circuit + container, read on chain
node bin/unswappable.mjs publish ./dist --version v1.2.3 --checksums github:you/my-tool@v1.2.3
```

`--checksums` takes your checksums, and every file must match them or nothing is published. It accepts any of these, comma-separated:
- a URL, recorded as your outside source;
- `github:owner/repo@tag`, GitHub's release-asset digests;
- a local file. This is only a consistency check, recorded as an outside source only with `--checksums-url <where it is published>`.

`publish` and `create-channel` also bring your channel's page up to date with the release-page viewer, and the dry run counts those writes in its estimate. The installed CLI ships the viewer built. In a clone, run `npm run build:site` once first; without it, the release is still published and recorded, and the command says the page update was left out.

### From a GitHub release workflow

```yaml
- uses: iamdflame/unswappable@v0.1.3
  with:
    dir: dist
    channel: 12.2.265        # your channel's circuit name, from create-channel
    checksums: github:${{ github.repository }}@${{ github.ref_name }}
  env:
    DEPLOYER_PRIVATE_KEY: ${{ secrets.UNSWAPPABLE_HOLDER_KEY }}   # a dedicated wallet that holds only the channel circuit
    TAPERELAY_KEY: ${{ secrets.UNSWAPPABLE_TAPERELAY_KEY }}
```

Use a wallet that holds the channel's circuit and a little OKB, and nothing else. Anyone with that key can publish to the channel. Every publish is a public, dated record, so a misuse would be visible. The Action records each release and stores its files; it leaves your channel's page as it is (refresh the page with `unswappable deploy-viewer --channel <yours>` from the installed CLI).

`create-channel` uses TapeRelay's own one-click setup (`starter.mjs`). It tapes out a minimal identity circuit on TapeOut's official TAPELIQUID processor: a single REF instruction, which burns no transistors. It then opens the circuit's container, writes the channel's TapeRelay discovery file and an empty release index to its DeWEB site, publishes this viewer, and creates a TapeRelay developer key.

## What is live today, and what is not

- **Live on X Layer mainnet:** two channels (`1419.2.265`, `1420.2.265`), each serving this release page from its own DeWEB site, and two real releases in the mirror, recorded in blocks 77,330,181 and 77,331,061.
- **Runs from this repo with no key:** `verify`, `check`, `tamper-demo`, `site` and `publish --dry-run`.
- **Runs with a funded key:** `create-channel`, `publish`, `set-index` and `deploy-viewer`. These sent every transaction above.
- **Not built yet:** the paid tier (monitoring, custom domains, multi-maintainer publishing, an update-check SDK). No outside publisher runs their own channel yet.
- **New work:** everything here was written for X Layer TapeOut Accelerate. It builds on TapeOut's own package `@taperelay/client` and the TapeKit kernel it ships, without modifying either.

## What it does not promise

- **The file is the publisher's, not necessarily safe.** It proves the file is the one this channel published. It says nothing about whether the software is safe.
- **A hijacked site can still link elsewhere.** If someone hijacks a publisher's own website and links elsewhere, a visitor who follows that link never reaches this page. Bookmark the channel, or use `check` / "Check a file" on whatever you downloaded.
- **The first page load trusts TapeKit's loader.** It comes from tapekit.org. In-app browsers and some private windows get TapeKit's gateway tier, where the gateway, not the browser, checks the page. The page says which tier you are in. The command-line check needs neither.
- **TapeRelay is in its test period:** five nodes, all run by the TapeOut team. Each record lists the nodes holding each file.

## TapeOut pieces used

- **Circuits and containers:** the channel is a TapeOut circuit, and its ERC-6551 container holds the site, the release records and the history. The files themselves are stored on TapeRelay, named by the SHA-256 values in those records.
- **DeWEB and TapeKit:** pages and records live on X Layer. TapeKit's kernel resolves each channel and reads its files at a pinned block, where two RPC operators must agree. The record check reads the transaction receipt over OKX's RPC, and the no-split-view check compares OKX and dRPC byte for byte.
- **TapeRelay:** files are stored and served as SHA-256-named blocks.
- **Related work:** [signet](https://signetguard.xyz) seals dApp website releases on X Layer and enforces them with a browser extension. Unswappable is for software publishers' installers and binaries, checked in an ordinary browser with no extension.

## Addresses (X Layer, chain 196)

| What | Address / ID |
|---|---|
| SiteRegistry (DeWEB) | `0xd6EFb7adCc9c83dC4924Ad56f6a8E4e969b9ADB6` |
| Processor factory | `0x1f09DAeFA827f02CBb40967cc91b259763760761` |
| Container opener | `0x536adD8F30f03b69f6fbF29d425A816A0dC50106` |
| TAPELIQUID processor (channel circuits) | `0x69f663931209096037474d7c20402232e5c762ca` (factory index 265) |
| Channel: Unswappable | circuit `1419.2.265.tape` (processor TAPELIQUID, id 1419), container `0xc176ae19e9eca362d22ecc689f03e250a5ea54bf` |
| Channel: OKX onchainos, independent mirror | circuit `1420.2.265.tape` (processor TAPELIQUID, id 1420), container `0x2aca931b13f3bcd8caf6c1cefe1047f040b8e2b0` |

## License

MIT
