// Terminal output helpers: plain words, PASS/FAIL per check, nothing printed that a run did not produce.
const tty = process.stdout.isTTY;
const c = (code) => (s) => (tty ? `\x1b[${code}m${s}\x1b[0m` : String(s));
export const green = c('32'), red = c('31'), dim = c('2'), bold = c('1'), yellow = c('33');

export const pass = (msg) => console.log(`${green('PASS')}  ${msg}`);
export const fail = (msg) => console.log(`${red('FAIL')}  ${msg}`);
export const info = (msg) => console.log(`${dim('    ')}  ${msg}`);
export const head = (msg) => console.log(`\n${bold(msg)}`);
export const short = (h, n = 10) => (h && h.length > 2 * n ? `${h.slice(0, n)}…${h.slice(-6)}` : h);
export const mb = (n) => `${(n / 1048576).toFixed(n < 10 * 1048576 ? 2 : 1)} MB`;

export function parseArgs(argv) {
  const pos = [], opt = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const [k, v] = a.slice(2).split('=');
      if (v !== undefined) opt[k] = v;
      else if (argv[i + 1] !== undefined && !argv[i + 1].startsWith('--')) opt[k] = argv[++i];
      else opt[k] = true;
    } else pos.push(a);
  }
  return { pos, opt };
}
