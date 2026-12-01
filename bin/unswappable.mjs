#!/usr/bin/env node
// unswappable: publish and check software releases nobody can swap (TapeOut DeWEB + TapeRelay, recorded on X Layer).
import { parseArgs, fail } from '../src/cli/out.mjs';

const HELP = `unswappable <command>

  verify <channel> [--version v] [--download]   check a channel end to end from X Layer (no key, no wallet)
  check <file> <channel>                         is this file one the channel released?
  site <circuit> [paths...]                      no-split-view check on any DeWEB site
  tamper-demo <channel> [--version v] [--file name] [--bad-node relay1]
                                                 make one storage node lie; watch every altered block get refused
  publish <dir> --version v [--channel c] [--title t] [--notes file.md] [--source url]
          [--checksums <url | file | github:owner/repo@tag>[,...]] [--checksums-url url] [--no-viewer] [--dry-run]
                                                 publish a release (needs .env; --dry-run needs nothing)
  create-channel --name "Name" [--about text] [--homepage url] [--mirror-of "Project"] [--another] [--resume <channel>]
                                                 open a new channel on X Layer (needs .env and about 0.085 OKB)
  set-index --channel <channel> [--name ..] [--about ..] [--featured "1420.2.265=Name;..."]
                                                 update the channel's metadata; releases are kept as they are
  deploy-viewer --channel <channel> [--dry-run]  write the built release page (site/dist) into the channel's DeWEB site

A channel is a TapeOut circuit name, for example 12.2.265`;

const { pos, opt } = parseArgs(process.argv.slice(2));
const [cmd, ...rest] = pos;
// The exit code is set, never forced with process.exit(): on Windows, exiting while fetch's sockets are still closing
// trips a libuv assertion (UV_HANDLE_CLOSING) and the process dies with 0xC0000409. Idle sockets close by themselves.
let code = 0;
// a flag given with nothing after it parses as `true` (or '' for `--flag=`): name the mistake instead of guessing
const valued = ['version', 'channel', 'file', 'bad-node', 'name', 'checksums', 'checksums-url', 'source', 'title', 'notes'];
const missing = valued.filter((k) => k in opt && (opt[k] === true || String(opt[k]).trim() === ''));
try {
  if (missing.length) { fail(`--${missing[0]} needs a value${missing[0] === 'version' ? ', such as v1.2.3' : missing[0] === 'channel' ? ', such as 12.2.265' : ''}`); code = 2; }
  else if (cmd === 'verify' && rest[0]) code = await (await import('../src/cli/verify.mjs')).verify(rest[0], { version: opt.version || null, download: !!opt.download });
  else if (cmd === 'site' && rest[0]) code = await (await import('../src/cli/verify.mjs')).site(rest[0], rest.slice(1));
  else if (cmd === 'check' && rest[1]) code = await (await import('../src/cli/check.mjs')).check(rest[0], rest[1]);
  else if (cmd === 'tamper-demo' && rest[0]) code = await (await import('../src/cli/tamper.mjs')).tamperDemo(rest[0], opt);
  else if (cmd === 'publish' && rest[0]) code = await (await import('../src/cli/publish.mjs')).publish(rest[0], opt);
  else if (cmd === 'create-channel') code = await (await import('../src/cli/create.mjs')).createChannel(opt);
  else if (cmd === 'set-index') code = await (await import('../src/cli/setindex.mjs')).setIndex(opt);
  else if (cmd === 'deploy-viewer') code = await (await import('../src/cli/deploy.mjs')).deployViewer(opt);
  else { console.log(HELP); code = cmd ? 2 : 0; }
} catch (e) {
  fail(e?.message || String(e));
  if (process.env.DEBUG) console.error(e);
  code = 1;
}
process.exitCode = code;
