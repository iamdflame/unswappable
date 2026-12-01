# Unswappable

**Software releases nobody can swap.** A publisher's download page and files live on TapeOut: the page on DeWEB (on X Layer), the files on TapeRelay. Each release is recorded on X Layer by the publisher's own circuit, and every visitor's browser checks each block, then the whole file, against that record before saving. No wallet needed.

> Official download pages get swapped. JDownloader's links were repointed in May 2026 ("only the targets of the download links published here pointed to the wrong files"). EmEditor's site served a trojanized installer only to public visitors while its administrators saw the real one (Microsoft, December 2025: "split-view evasion"). Code signing and audits protect the code; nothing protects the page that hands it out.

- **Live release page:** https://1420-2-265.tapekit.org/ (OKX onchainos, independent mirror) · https://1419-2-265.tapekit.org/ (Unswappable)
- **Check a channel yourself, no key and no wallet:** `node bin/unswappable.mjs verify 1420.2.265`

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

```bash
git clone https://github.com/iamdflame/unswappable && cd unswappable && npm install
node bin/unswappable.mjs verify 1420.2.265              # every check above, from X Layer
node bin/unswappable.mjs verify 1420.2.265 --download   # plus a verified download of every file
node bin/unswappable.mjs tamper-demo 1420.2.265         # one node lies; every altered block is refused
node bin/unswappable.mjs check ./some-file 1420.2.265   # is this file one the channel released?
npm test                                                       # unit tests for the record format and history chain
```

## Publish your own releases

```bash
# 1. The plan and its cost, with no key: your own folder and checksums file, planned against the live mirror channel
node bin/unswappable.mjs publish ./dist --channel 1420.2.265 --version v1.2.3 --checksums ./dist/SHA256SUMS --dry-run

# 2. Your own channel. .env holds DEPLOYER_PRIVATE_KEY=0x… (a wallet with ~0.09 OKB on X Layer)
node bin/unswappable.mjs create-channel --name "My Tool"     # 0.0813 OKB once: circuit + container, read on chain
node bin/unswappable.mjs publish ./dist --version v1.2.3 --checksums https://example.org/my-tool/v1.2.3/SHA256SUMS
```

`--checksums` takes your published checksums, and every file must match them or nothing is published. It accepts any of these, comma-separated:
- a URL, recorded as your outside source;
- `github:owner/repo@tag`, GitHub's release-asset digests;
- a local file. This is only a consistency check, recorded as an outside source only with `--checksums-url <where it is published>`.

### From a GitHub release workflow

```yaml
- uses: iamdflame/unswappable@v1
  with:
    dir: dist
    channel: 12.2.265        # your channel's circuit name, from create-channel
    checksums: github:${{ github.repository }}@${{ github.ref_name }}
  env:
    DEPLOYER_PRIVATE_KEY: ${{ secrets.UNSWAPPABLE_HOLDER_KEY }}   # a dedicated wallet that holds only the channel circuit
    TAPERELAY_KEY: ${{ secrets.UNSWAPPABLE_TAPERELAY_KEY }}
```

Use a wallet that holds the channel's circuit and a little OKB, and nothing else. Anyone with that key can publish to the channel. Every publish is a public, dated record, so a misuse would be visible.

`create-channel` uses TapeRelay's own one-click setup (`starter.mjs`). It tapes out a minimal identity circuit on TapeOut's official TAPELIQUID processor: a single REF instruction, which burns no transistors. It then opens the circuit's container, writes the channel's TapeRelay discovery file and an empty release index to its DeWEB site, publishes this viewer, and creates a TapeRelay developer key.

## What it does not promise

- **The file is the publisher's, not necessarily safe.** It proves the file is the one this channel published. It says nothing about whether the software is safe.
- **A hijacked site can still link elsewhere.** If someone hijacks a publisher's own website and links elsewhere, a visitor who follows that link never reaches this page. Bookmark the channel, or use `check` / "Check a file" on whatever you downloaded.
- **The first page load trusts TapeKit's loader.** It comes from tapekit.org. In-app browsers and some private windows get TapeKit's gateway tier, where the gateway, not the browser, checks the page. The page says which tier you are in. The command-line check needs neither.
- **TapeRelay is in its test period:** five nodes, all run by the TapeOut team. Each record lists the nodes holding each file.

## TapeOut pieces used

- **Circuits and containers:** the channel is a TapeOut circuit, and its ERC-6551 container holds the site, the files and the history.
- **DeWEB and TapeKit:** pages and records live on X Layer. TapeKit's kernel does every chain read.
- **TapeRelay:** files are stored and served as SHA-256-named blocks.
- **Prior work we build on:** TapeTape already ships its own app through TapeRelay share links, and signet seals dApp website releases on X Layer. This project is for software publishers' installers and binaries, checked in an ordinary browser with no extension.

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
