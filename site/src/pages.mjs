// The product's own pages: Pricing, Docs, Proof, Security and limits, Privacy, Terms. Static words, plus figures baked
// at build time from the raw proof logs in proof/ (virtual:proof, see site/build.mjs), so each number traces to a line
// in the repo. Commands are shown as the installed CLI (npm i -g of Unswappable's own release tarball gives
// "unswappable"); the docs keep the README's clone form, node bin/unswappable.mjs, under "From a clone".
import { h, fmtBytes, fmtN, plural, fmtDay, svg, copyText } from './dom.mjs';
import proof from 'virtual:proof';
import { SITE_REGISTRY, PROCESSOR_FACTORY, CONTAINER_OPENER, explorerAddress } from '../../src/shared/config.mjs';
import { ICON } from './icons.mjs';

export const REPO = 'https://github.com/iamdflame/unswappable';
export const ISSUES = `${REPO}/issues`;
export const PRO_ISSUE = `${REPO}/issues/new?title=Pro`;
export const PROOF_README = `${REPO}/blob/main/proof/README.md`;

/** the proof log's totals, as the strip and the Proof page show them */
export function proofTotals() {
  const files = proof.downloads.reduce((n, d) => n + d.files, 0);
  const matched = proof.downloads.reduce((n, d) => n + d.matched, 0);
  const blocks = proof.downloads.reduce((n, d) => n + d.rows.reduce((k, r) => k + r.blocks, 0), 0);
  const failed = proof.downloads.reduce((n, d) => n + d.failedRequests, 0);
  const published = proof.cases.filter((c) => c.result === 'published');
  return { files, matched, blocks, failed, releases: published.length, refused: proof.cases.length - published.length, tamper: proof.tamper, latest: published[published.length - 1] || null };
}

// Unswappable's own release, shipped through Unswappable: channel 1419.2.265 at #/r/v0.1.2, and the same tarball on GitHub
export const OWN = { version: 'v0.1.2', tgz: `${REPO}/releases/download/v0.1.2/unswappable-0.1.2.tgz`, github: `${REPO}/releases/tag/v0.1.2` };
export const INSTALL = `npm i -g ${OWN.tgz}`;
/** every command in two forms: 'npm' (the installed CLI) and 'clone' (the README's node bin/unswappable.mjs) */
export function commands(form = 'npm') {
  const bin = form === 'clone' ? 'node bin/unswappable.mjs' : 'unswappable';
  return {
    get: form === 'clone' ? 'git clone https://github.com/iamdflame/unswappable && cd unswappable && npm install' : INSTALL,
    verify: `${bin} verify 1420.2.265`,
    verifyDl: `${bin} verify 1420.2.265 --download`,
    tamper: `${bin} tamper-demo 1420.2.265`,
    check: `${bin} check ./some-file 1420.2.265`,
    dryRun: `${bin} publish ./dist --channel 1420.2.265 --version v1.2.3 --checksums ./dist/SHA256SUMS --dry-run`,
    create: `${bin} create-channel --name "My Tool"`,
    publish: `${bin} publish ./dist --version v1.2.3 --checksums github:you/tool@v1.2.3`,
  };
}
export const CMD = commands('npm');
// pinned to the exact release, as the README is: no moving tag to keep up to date
export const YAML = `- uses: iamdflame/unswappable@${OWN.version}
  with:
    dir: dist
    channel: 12.2.265        # your channel's circuit name, from create-channel
    checksums: github:\${{ github.repository }}@\${{ github.ref_name }}
  env:
    DEPLOYER_PRIVATE_KEY: \${{ secrets.UNSWAPPABLE_HOLDER_KEY }}   # a dedicated wallet that holds only the channel circuit
    TAPERELAY_KEY: \${{ secrets.UNSWAPPABLE_TAPERELAY_KEY }}`;

export function makePages(kit) {
  const { link, ext, extSvg, tipSvg, cmdLine, codeBlock, setTitle, gatewayNote } = kit;
  const head = (eyebrow, title, lede, ...more) => h('header', { class: 'pg-head' }, h('p', { class: 'eyebrow' }, eyebrow), h('h1', {}, title), lede ? h('p', { class: 'lede' }, lede) : null, ...more);
  const page = (cls, ...kids) => h('article', { class: `page ${cls}` }, ...kids);
  const sec = (id, title, ...kids) => h('section', { class: 'pg-sec', id }, title ? h('h2', {}, title) : null, ...kids);
  const view = (el, title) => ({ el, update() { setTitle(title); } });
  const ul = (items) => h('ul', { class: 'ticks-list' }, items.map((x) => h('li', {}, x)));

  function pricingView() {
    const plan = (cls, name, price, note, items, cta) => h('div', { class: `plan ${cls}` },
      h('p', { class: 'plan-name' }, name, note ? h('span', { class: 'badge' }, note) : null), h('p', { class: 'plan-price' }, price), ul(items), h('div', { class: 'plan-cta' }, cta));
    return view(page('pricing',
      head('Pricing', 'Free to check. Free to publish for open source.', 'Every visitor downloads and checks for free, in any browser. Publishers pay X Layer’s gas for their own channel and releases, not us.'),
      h('div', { class: 'plans' },
        plan('free', 'Free', '$0', 'Live', [
          'Download and check, for every visitor, block by block',
          'Check a file you already have, in your browser',
          'Publishing for open-source projects',
          'Your own channel: about 0.08 OKB once (its circuit and container), then gas per release',
          'The CLI and the GitHub Action, MIT licensed',
        ], link('/docs', { class: 'btn primary' }, tipSvg(), h('span', {}, 'Publish a release'))),
        plan('pro', 'Pro', 'Planned', 'Planned, not live', [
          'Monitoring and alerts when a page or a record changes',
          'Custom domains for your release pages',
          'Publishing by several maintainers',
          'An update-check SDK for your app',
          'Storage beyond the free quota',
          'Paid in USD₮0 on X Layer',
        ], ext(PRO_ISSUE, { class: 'btn ghost' }, 'Tell us you need it', extSvg()))),
      h('p', { class: 'anchor' }, 'For comparison: Microsoft’s Artifact Signing costs $9.99 or $99.99 a month, and it signs the code; it does not protect the page that hands the code out. ', ext('https://azure.microsoft.com/en-us/products/artifact-signing', {}, 'Microsoft’s price', extSvg()), '.')), 'Pricing · Unswappable');
  }

  function docsView() {
    const step = (n, title, text, ...kids) => h('li', { class: 'doc-step' }, h('span', { class: 'n', 'aria-hidden': 'true' }, String(n)), h('div', {}, h('h3', {}, title), text ? h('p', {}, text) : null, ...kids));
    const faq = (q, a) => h('details', { class: 'faq' }, h('summary', {}, q), h('p', {}, a));
    // every command in both forms; the tabs choose which one shows (and which one Copy copies)
    const form = { v: 'npm' };
    const wbr = (cmd) => cmd.split(/(\/)/).flatMap((p) => (p === '/' ? ['/', h('wbr')] : [p]));
    const dual = (key) => h('p', { class: 'cmdline dual' },
      h('code', { 'data-form': 'npm' }, wbr(commands('npm')[key])), h('code', { 'data-form': 'clone' }, wbr(commands('clone')[key])),
      h('button', { type: 'button', class: 'copy', 'aria-label': 'Copy the command', onclick: (e) => copyText(commands(form.v)[key], e.currentTarget) }, 'Copy'));
    const tab = (v, label) => h('button', { type: 'button', role: 'tab', class: 'tab', 'aria-selected': String(v === form.v), 'data-form': v, onclick: () => pick(v) }, label);
    const tabs = h('div', { class: 'tabs', role: 'tablist', 'aria-label': 'How you run the CLI' }, tab('npm', 'Installed'), tab('clone', 'From a clone'));
    const art = page('docs',
      head('Docs', 'Publish releases nobody can swap.', 'Install the CLI from Unswappable’s own release, then check or publish. Checking needs no key and no wallet; publishing needs a wallet that holds your channel.'),
      tabs,
      sec('quick-start', 'Quick start: check a channel from your terminal',
        h('ol', { class: 'doc-steps' },
          step(1, 'Get the CLI', 'Node 22.12 or later. One command, from Unswappable’s own release.', dual('get')),
          step(2, 'Check a channel', 'Every check the release page runs, from X Layer, with no key.', dual('verify')),
          step(3, 'Check a file you have', 'Is this file one the channel released?', dual('check')),
          step(4, 'Watch a node lie', 'Every answer from one storage node is altered before your browser checks it; each altered block is refused.', dual('tamper')))),
      sec('publish', 'Publish your own releases',
        h('ol', { class: 'doc-steps' },
          step(1, 'See the plan and its cost first, with no key', 'Your own folder and checksums file, planned against the live mirror channel.', dual('dryRun')),
          step(2, 'Open your channel once', 'About 0.0813 OKB: a TapeOut circuit and its container, with this release page. Put DEPLOYER_PRIVATE_KEY in .env, for a wallet with about 0.09 OKB on X Layer.', dual('create')),
          step(3, 'Publish each release', 'Every file must equal your own checksums, or nothing is published.', dual('publish'))),
        h('p', {}, h('code', {}, '--checksums'), ' takes a URL (recorded as your outside source), ', h('code', {}, 'github:owner/repo@tag'), ' (GitHub’s release-asset digests) or a local file, comma-separated.')),
      sec('action', 'From a GitHub release workflow', h('p', {}, 'Use a wallet that holds only the channel’s circuit and a little OKB. Every publish is a public, dated record, so a misuse would be visible.'), codeBlock(YAML, 'yaml')),
      sec('faq', 'Questions',
        faq('Do visitors need a wallet or an extension?', 'No. The page runs in any browser and checks every block before it saves the file. No wallet needed.'),
        faq('What does a match prove?', 'That the file is byte for byte the one this channel recorded, and at publish time, that it equalled the SHA-256 its publisher published. It does not prove the software is safe.'),
        faq('Where do the page and the files live?', 'The page and the release records are files in your channel’s DeWEB site, on X Layer. The files are stored on TapeRelay in 1 MiB blocks named by their SHA-256.'),
        faq('What if my own website is hijacked?', 'A swapped link on your site can still send visitors elsewhere. Link to your channel’s page, and tell users they can check any file they have on “Check a file”.'),
        faq('What does it cost?', h('span', {}, 'Checking is free. A channel costs about 0.08 OKB once, then gas per release. ', link('/pricing', {}, 'Pricing'), '.'))));
    art.dataset.form = form.v;
    function pick(v) {
      form.v = v; art.dataset.form = v;
      for (const t of tabs.querySelectorAll('.tab')) t.setAttribute('aria-selected', String(t.dataset.form === v));
    }
    return view(art, 'Docs · Unswappable');
  }

  function proofView() {
    const T = proofTotals();
    const stat = (n, label) => h('div', { class: 'stat' }, h('p', { class: 'stat-n' }, n), h('p', { class: 'stat-l' }, label));
    // each cell carries its column's name, so on a phone a row stacks into label: value lines instead of a sideways swipe
    const table = (cols, rows) => {
      for (const tr of rows) [...tr.children].forEach((td, i) => { if (cols[i]) td.setAttribute('data-label', cols[i]); });
      return h('div', { class: 'tbl-wrap' }, h('table', { class: 'tbl stack' }, h('thead', {}, h('tr', {}, cols.map((c) => h('th', { scope: 'col' }, c)))), h('tbody', {}, rows)));
    };
    const yes = (ok) => h('span', { class: ok ? 'ok' : 'no' }, ok ? 'Match' : 'Mismatch');
    const latest = proof.downloads[proof.downloads.length - 1];
    return view(page('proof-page',
      head('Proof', 'Real releases, checked against what their publisher published.', 'Every release here was produced by someone else: OKX’s onchainos CLI, mirrored independently and not affiliated with OKX. Each result is checked against hashes we do not control.'),
      h('div', { class: 'stats' },
        stat(`${T.matched} of ${T.files}`, 'files downloaded back through TapeRelay, byte-identical to GitHub’s own SHA-256'),
        stat(String(T.releases), `release${T.releases === 1 ? '' : 's'} recorded on X Layer mainnet, ${T.refused} refused`),
        stat(T.tamper.altered != null ? `${T.tamper.altered} of ${T.tamper.altered}` : '-', 'altered objects refused in the tamper test'),
        stat(fmtN(T.blocks), `blocks fetched, ${T.failed} failed requests`)),
      sec('publishing', 'Publishing: every file must equal the publisher’s own SHA-256 first',
        table(['Upstream release', 'Published upstream', 'Files', 'Size', 'Publisher’s SHA-256 checked', 'Recorded on X Layer', 'Result'],
          proof.cases.map((c) => h('tr', {}, h('td', {}, ext(c.upstream, {}, `${c.repo} ${c.tag}`, extSvg())), h('td', {}, String(c.upstreamPublishedAt).slice(0, 10)), h('td', { class: 'num' }, String(c.files)), h('td', { class: 'num' }, fmtBytes(c.bytes)), h('td', { class: 'num' }, c.publisherChecked), h('td', {}, c.block ? ext(c.txUrl, {}, `block ${fmtN(c.block)}`, extSvg()) : '-'), h('td', {}, h('span', { class: c.result === 'published' ? 'ok' : 'no' }, c.result)))))),
      sec('downloads', 'Downloading: what a visitor gets',
        table(['Release', 'Checked on', 'Files', 'Byte-identical to GitHub’s SHA-256', 'Size', 'Blocks', 'Failed block requests'],
          proof.downloads.map((d) => h('tr', {}, h('td', {}, d.version), h('td', {}, String(d.at).slice(0, 10)), h('td', { class: 'num' }, String(d.files)), h('td', { class: 'num' }, `${d.matched}/${d.files}`), h('td', { class: 'num' }, fmtBytes(d.bytes)), h('td', { class: 'num' }, fmtN(d.rows.reduce((k, r) => k + r.blocks, 0))), h('td', { class: 'num' }, String(d.failedRequests))))),
        latest ? h('details', { class: 'more' }, h('summary', {}, `Every file of ${latest.version}`),
          table(['File', 'Size', 'Blocks', 'X Layer record', 'GitHub’s SHA-256'], latest.rows.map((r) => h('tr', {}, h('td', { class: 'mono' }, r.name), h('td', { class: 'num' }, fmtBytes(r.size)), h('td', { class: 'num' }, String(r.blocks)), h('td', {}, yes(r.recordMatch)), h('td', {}, yes(r.githubMatch)))))) : null),
      sec('tamper', 'A node that lies',
        h('p', {}, `For the 17 MB Windows build, the downloader altered every answer from one storage node before checking it, as a node that lies would send it. ${T.tamper.altered ?? 'Every'} altered objects (the file’s blocks and the pieces that describe it) were refused, because each one’s SHA-256 no longer matched its name, and the genuine file was assembled from ${T.tamper.from || 'the other nodes'}.`),
        codeBlock(T.tamper.text, 'text')),
      sec('limits', 'Misses and limits',
        ul([
          `No misses yet, in a small sample: ${plural(T.releases, 'release')} from one publisher. A refused release, a mismatched file or a failed block request will be listed here as it happens.`,
          'TapeRelay is in its test period: five nodes, all run by the TapeOut team.',
          'A match means the file is the one the publisher published, not that the software is safe.',
        ]),
        h('p', {}, 'The raw logs and how they were made: ', ext(PROOF_README, {}, 'proof/README.md on GitHub', extSvg()), '.'))), 'Proof · Unswappable');
  }

  function securityView() {
    const row = (what, how) => h('tr', {}, h('th', { scope: 'row' }, what), h('td', {}, how));
    return view(page('security',
      head('Security and limits', 'What is checked, and what is not promised.', 'Each check runs in the visitor’s browser on every visit, and from your own terminal with one command.'),
      sec('checks', 'What is checked',
        h('div', { class: 'tbl-wrap' }, h('table', { class: 'tbl tbl-rows' }, h('tbody', {},
          row('The channel is the publisher’s circuit', 'TapeKit’s kernel resolves the circuit to its container on X Layer at one pinned block, with two independent RPC operators (OKX and dRPC) required to agree.'),
          row('The index and every release record are what the chain says', 'Each file’s bytes are hashed and compared with the SHA-256 declared on chain.'),
          row('Each release was recorded once, and never rewritten', 'The transaction’s receipt must hold the SiteRegistry FileSet event for this container, path and hash at the stated block.'),
          row('The history cannot be quietly rewritten', 'Each release names the previous release’s file hash.'),
          row('No split view', 'The same files are read through OKX and dRPC at one block, and the bytes compared.'),
          row('The file is the one the release names', 'Every 1 MiB block is re-hashed on arrival; the whole file must equal the record, or nothing is saved.'),
          row('The file is the one its publisher published', 'At publish time every file must equal the publisher’s own checksums, or nothing is published.'))))),
      sec('promises', 'What it does not promise',
        ul([
          h('span', {}, h('strong', {}, 'The file is the publisher’s, not necessarily safe. '), 'If a publisher ships something bad, it is recorded faithfully.'),
          h('span', {}, h('strong', {}, 'A hijacked website can still link elsewhere. '), 'Link to your channel, and check any file you have with “Check a file”.'),
          h('span', {}, h('strong', {}, 'The first load trusts TapeKit’s loader. '), 'It comes from tapekit.org. The command-line check needs neither.'),
          h('span', {}, h('strong', {}, 'TapeRelay is in its test period: '), 'five nodes, all run by the TapeOut team. Each record lists the nodes that hold each file.'),
        ])),
      sec('tiers', 'Trust tiers',
        h('div', { class: 'cards three' },
          h('div', { class: 'card' }, h('span', { class: 'f-ic' }, svg(ICON.browser)), h('h3', {}, 'Your browser'), h('p', {}, 'On tapekit.org in an ordinary browser, TapeKit’s worker checks this page’s own files against X Layer before it runs, and the page then runs every check above.')),
          h('div', { class: 'card' }, h('span', { class: 'f-ic' }, svg(ICON.globe)), h('h3', {}, 'TapeKit’s gateway'), h('p', {}, 'In-app browsers and some private windows get the gateway tier: the gateway checks the page’s files, not the browser. The page says so beside its checks.')),
          h('div', { class: 'card' }, h('span', { class: 'f-ic' }, svg(ICON.terminal)), h('h3', {}, 'Your terminal'), h('p', {}, 'Trusts neither: the CLI reads the same records from X Layer through two operators.'), cmdLine(CMD.verify))),
        gatewayNote()),
      sec('report', 'Report a problem', h('p', {}, 'Open an issue on GitHub. ', ext(ISSUES, {}, 'github.com/iamdflame/unswappable/issues', extSvg()), '.'))), 'Security and limits · Unswappable');
  }

  function privacyView() {
    return view(page('legal',
      head('Privacy', 'This site keeps nothing about you.', null),
      ul([
        h('span', {}, h('strong', {}, 'No cookies and no analytics. '), 'This site sets no cookies and runs no tracking or analytics code.'),
        h('span', {}, h('strong', {}, 'To check a file, your browser talks to the network directly: '), 'X Layer RPC operators (OKX and dRPC) for the records, and TapeRelay nodes for the file’s blocks. They see the requests, as any server does.'),
        h('span', {}, h('strong', {}, '“Check a file” never uploads the file. '), 'Its SHA-256 is computed in your browser, and only compared with the records.'),
        h('span', {}, h('strong', {}, 'TapeKit’s gateway serves this page. '), 'Like any web host, it may log requests.'),
        h('span', {}, h('strong', {}, 'Links to GitHub, OKX Explorer and other sites leave this site '), 'and follow their own policies.'),
      ]),
      h('p', { class: 'small' }, 'Questions: ', ext(ISSUES, {}, 'GitHub issues', extSvg()), '.')), 'Privacy · Unswappable');
  }

  function termsView() {
    return view(page('legal',
      head('Terms', 'Plain terms.', null),
      ul([
        h('span', {}, h('strong', {}, 'The code is MIT licensed. '), ext(`${REPO}/blob/main/LICENSE`, {}, 'The license', extSvg()), ' covers this site and the CLI.'),
        h('span', {}, h('strong', {}, 'Releases belong to their publishers. '), 'Files in a mirror channel are the publisher’s own, under the publisher’s license; the mirror only records and serves them as published.'),
        h('span', {}, h('strong', {}, 'The onchainos mirror is independent and not affiliated with OKX. '), 'OKX publishes onchainos on GitHub; this channel mirrors it and checks every file against OKX’s own checksums.'),
        h('span', {}, h('strong', {}, 'Publishing is a public record. '), 'Every release is a dated transaction on X Layer, and cannot be taken back.'),
        h('span', {}, h('strong', {}, 'No warranty. '), 'The software is provided as is. A match proves the file is the one published, not that it is safe.'),
      ])), 'Terms · Unswappable');
  }

  /** the TapeOut pieces this is built on, with the contracts one click away */
  function builtOn({ landing = false } = {}) {
    const item = (icon, t, p, short) => h('div', { class: 'built-item' }, h('span', { class: 'f-ic' }, svg(ICON[icon])), h('h3', {}, t), h('p', {}, landing ? short : p));
    const addr = (label, a) => h('li', {}, h('span', {}, label), ext(explorerAddress(a), {}, h('code', {}, a), extSvg()));
    return h('section', { class: `built${landing ? ' mv' : ' pg-sec'}`, id: 'built-on' },
      landing ? null : h('p', { class: 'eyebrow' }, 'Built on TapeOut'),
      h('h2', {}, landing ? 'Built on TapeOut, on X Layer.' : 'Each channel is a TapeOut circuit with its own container on X Layer.'),
      h('div', { class: 'built-grid' },
        item('contract', 'Circuits and containers', 'A channel is a TapeOut circuit. Its ERC-6551 container holds the site, the release records and the history.', 'Each channel is a circuit with its own container.'),
        item('globe', 'DeWEB', 'The download page and every record are files in the channel’s DeWEB site, read from X Layer.', 'The page and its records are files read from X Layer.'),
        item('nodes', 'TapeRelay', 'Files are stored as 1 MiB blocks named by their SHA-256, so any node can serve them and none can change them unseen.', 'Files in blocks named by their SHA-256.'),
        item('layers', 'TapeKit', 'TapeKit serves the page and its kernel does every chain read, with two RPC operators required to agree.', 'Serves the page; two RPC operators must agree.')),
      h('details', { class: 'more addrs' }, h('summary', {}, 'Contract addresses (X Layer, chain 196)'),
        h('ul', {}, addr('SiteRegistry (DeWEB)', SITE_REGISTRY), addr('Processor factory', PROCESSOR_FACTORY), addr('Container opener', CONTAINER_OPENER),
          addr('Channel 1419.2.265 container (Unswappable)', '0xc176ae19e9eca362d22ecc689f03e250a5ea54bf'), addr('Channel 1420.2.265 container (onchainos mirror)', '0x2aca931b13f3bcd8caf6c1cefe1047f040b8e2b0'))));
  }

  return { pricingView, docsView, proofView, securityView, privacyView, termsView, builtOn };
}

export { proof, fmtDay };
