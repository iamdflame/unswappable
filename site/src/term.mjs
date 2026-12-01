// Captured from real runs on 1 Dec 2026, read-only, from a folder with no .env (no key, no wallet), and shown here as
// the installed command (npm i -g …tgz gives "unswappable"; from a clone it is node bin/unswappable.mjs). The dry run
// planned three sample builds of a tool at v1.2.3 against the product channel 1419.2.265 (CHANNEL in the environment,
// as .env would set it); the verify run is the start of a full check of the mirror channel 1420.2.265. Nothing was sent.
export const TERM = [
 {
  "cmd": "unswappable publish ./dist --version v1.2.3 --checksums ./dist/SHA256SUMS --dry-run",
  "out": [
   "Dry run: publish v1.2.3 from ./dist to 1419.2.265",
   "      SHA256SUMS: 0.00 MB, 1 block(s), SHA-256 59535893c7c6115b6a988a30996d899ce694aeefae7816b37e71415a6afba417",
   "      tool-v1.2.3-aarch64-macos.tar.gz: 2.90 MB, 3 block(s), SHA-256 0033234ad63a1923c46502f581344d495173039caf0fb1366e3555b9b5cb47b4",
   "      tool-v1.2.3-x86_64-linux.tar.gz: 3.10 MB, 4 block(s), SHA-256 3fb4b54bd24bd6b821e9a576a651ba7c7ed641d28b4cc46e36dedc2aa59337ad",
   "      tool-v1.2.3-x86_64-windows.zip: 3.40 MB, 4 block(s), SHA-256 c023dc141eb14f911cb71864a91bdf3f7bbe28326cf6edb2bb3b990eee11ae29",
   "      SHA256SUMS: this is the checksums file itself; it is published as it is",
   "PASS  tool-v1.2.3-aarch64-macos.tar.gz: equals the build's own checksums file (./dist/SHA256SUMS); not recorded as an outside source until --checksums-url says where it is published",
   "PASS  tool-v1.2.3-x86_64-linux.tar.gz: equals the build's own checksums file (./dist/SHA256SUMS); not recorded as an outside source until --checksums-url says where it is published",
   "PASS  tool-v1.2.3-x86_64-windows.zip: equals the build's own checksums file (./dist/SHA256SUMS); not recorded as an outside source until --checksums-url says where it is published",
   "      TapeRelay nodes: relay1.taperelay.com:4246, relay2.taperelay.com:4246, relay3.taperelay.com:4246 (stored once 2 have every object)",
   "      X Layer writes: releases/v1.2.3.json (2048 B) and releases/index.json: 2 transaction(s), about 0.000018467280923364 OKB at 0.020000001 gwei (estimate)",
   "      TapeRelay storage: 9.40 MB on 3 nodes (free during TapeRelay's test period: 5 GiB per circuit per node)",
   "PASS  dry run complete: nothing was sent"
  ]
 },
 {
  "cmd": "unswappable verify 1420.2.265",
  "out": [
   "Channel 1420.2.265",
   "PASS  resolved on X Layer by TapeKit's kernel: container 0x2aca931b13f3bcd8caf6c1cefe1047f040b8e2b0, held by 0x43a38aeb8232e02be183ed714944fc5c0385a4a1, block 77360454",
   "      release site: https://1420-2-265.tapekit.org/",
   "PASS  releases/index.json read and checked against its on-chain SHA-256 (f9fc601722…53d894); 2 release(s)",
   "      onchainos, independent mirror  (mirror of OKX's onchainos: Independent mirror, not affiliated with OKX's onchainos. Every file is checked against the SHA-256 its publisher published.)",
   "",
   "Release v4.6.12",
   "PASS  releases/v4.6.12.json matches the index and its on-chain SHA-256 (8fdd0900ec…a3d771)",
   "PASS  recorded on X Layer in block 77330181 at 2026-12-01T04:26:57.000Z by tx 0xd508a897…94835e and never rewritten since"
  ],
  "more": true
 }
];
