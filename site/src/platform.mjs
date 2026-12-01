// Suggest the release file that fits this device, from common naming conventions (target triples, OS words, extensions).
// It only orders the list; every file stays one tap away, and nothing is hidden when the guess is unsure.

export async function detectDevice() {
  const ua = navigator.userAgent || '';
  let os = /Windows/i.test(ua) ? 'windows' : /Android/i.test(ua) ? 'android' : /iPhone|iPad|iPod/i.test(ua) ? 'ios' : /Mac OS X|Macintosh/i.test(ua) ? 'mac' : /Linux|X11/i.test(ua) ? 'linux' : null;
  let arch = /arm64|aarch64/i.test(ua) ? 'arm64' : /armv7|armv8l/i.test(ua) ? 'armv7' : /x86_64|Win64|x64|amd64|WOW64/i.test(ua) ? 'x64' : /i686|i386/i.test(ua) ? 'x86' : null;
  try {
    const hi = await navigator.userAgentData?.getHighEntropyValues?.(['architecture', 'bitness', 'platform']);
    if (hi?.platform) os = { Windows: 'windows', macOS: 'mac', Linux: 'linux', Android: 'android', 'Chrome OS': 'linux' }[hi.platform] || os;
    if (hi?.architecture === 'arm') arch = hi.bitness === '64' ? 'arm64' : 'armv7';
    else if (hi?.architecture === 'x86') arch = hi.bitness === '64' ? 'x64' : 'x86';
  } catch { /* high-entropy hints refused: keep the user-agent guess */ }
  return { os, arch, sure: !!(os && arch && navigator.userAgentData) };
}

const OS = {
  windows: /(windows|[-_.]win(32|64)?[-_.]|pc-windows|\.exe$|\.msi$|\.msix$)/i,
  mac: /(apple-darwin|darwin|macos|[-_.]mac[-_.]|osx|\.dmg$|\.pkg$)/i,
  linux: /(linux|\.deb$|\.rpm$|\.appimage$|\.tar\.(gz|xz|zst)$)/i,
  android: /(android|\.apk$)/i,
};
const ARCH = {
  x64: /(x86_64|x86-64|amd64|[-_.]x64[-_.]?|win64)/i,
  arm64: /(aarch64|arm64)/i,
  armv7: /(armv7|armhf|gnueabihf|musleabihf)/i,
  x86: /(i686|i386|[-_.]x86[-_.](?!64)|win32)/i,
};
const NOT_INSTALLERS = /(checksums?|sha256sums?|\.sig$|\.asc$|\.sbom|\.spdx|\.intoto|workflows)/i;

/** Returns { pick, label, rest } where pick is the best file for this device or null */
export function suggest(files, device) {
  if (!device?.os) return { pick: null, rest: files };
  const scored = files.map((f) => {
    if (NOT_INSTALLERS.test(f.name)) return { f, s: -1 };
    let s = 0;
    if (OS[device.os]?.test(f.name)) s += 10; else if (Object.entries(OS).some(([k, re]) => k !== device.os && re.test(f.name))) return { f, s: -1 };
    if (device.arch && ARCH[device.arch]?.test(f.name)) s += 5;
    else if (device.arch && Object.entries(ARCH).some(([k, re]) => k !== device.arch && re.test(f.name))) s -= 6;
    if (device.os === 'linux' && /gnu/i.test(f.name)) s += 1;       // glibc builds suit most desktop Linux
    return { f, s };
  }).sort((a, b) => b.s - a.s);
  const best = scored[0];
  if (!best || best.s < 10) return { pick: null, rest: files };
  const name = { windows: 'Windows', mac: 'macOS', linux: 'Linux', android: 'Android' }[device.os];
  const arch = { x64: 'x64', arm64: device.os === 'mac' ? 'Apple silicon' : 'ARM64', armv7: 'ARMv7', x86: '32-bit' }[device.arch] || '';
  return { pick: best.f, label: `${name}${arch ? ` (${arch})` : ''}`, rest: files.filter((f) => f !== best.f) };
}
