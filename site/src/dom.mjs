// Tiny DOM helpers. Untrusted text (release notes, names) is only ever set as text, never parsed as HTML.
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export const clear = (el) => { while (el.firstChild) el.firstChild.remove(); return el; };

export function fmtBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1073741824) return `${(n / 1048576).toFixed(n < 10 * 1048576 ? 2 : 1)} MB`;
  return `${(n / 1073741824).toFixed(2)} GB`;
}

export const fmtDate = (unix) => new Date(unix * 1000).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
export const fmtDay = (unix) => new Date(unix * 1000).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
/** a chain time with its zone, so a reader can line it up with the explorer */
export const fmtWhen = (unix) => new Date(unix * 1000).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', timeZoneName: 'short' });
export const fmtClock = (ms) => new Date(ms).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
export const shortHash = (s, n = 8) => (s && s.length > 2 * n + 2 ? `${s.slice(0, n)}…${s.slice(-n)}` : s);
/** block heights and counts: grouped the same way everywhere, whatever the visitor's locale */
export const fmtN = (n) => Number(n).toLocaleString('en-US');
export const plural = (n, word) => `${fmtN(n)} ${word}${n === 1 ? '' : 's'}`;
/** a hash in groups of eight, for reading aloud or comparing by eye; the full value stays in the text */
export const hexGroups = (s) => String(s).match(/.{1,8}/g)?.join(' ') ?? '';
/** static markup only (icons written in this file's callers), never text from a record */
export function svg(markup) { const t = document.createElement('template'); t.innerHTML = markup.trim(); return t.content.firstChild; }

export async function copyText(text, button) {
  try { await navigator.clipboard.writeText(text); const was = button.textContent; button.textContent = 'Copied'; setTimeout(() => { button.textContent = was; }, 1400); }
  catch { /* clipboard blocked: the full value is selectable on screen */ }
}

/** a bare address as words: a GitHub compare as "v4.6.12 → v4.6.13", a release as "owner/repo v1", else host and path */
export function urlLabel(url) {
  let m = /^https:\/\/github\.com\/[^/]+\/[^/]+\/compare\/([^/?#]+?)\.\.\.?([^/?#]+)$/.exec(url);
  if (m) return `${decodeURIComponent(m[1])} → ${decodeURIComponent(m[2])}`;
  m = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/releases\/tag\/([^/?#]+)$/.exec(url);
  if (m) return `${m[1]} ${decodeURIComponent(m[2])}`;
  try { const u = new URL(url); const p = u.pathname.replace(/\/$/, '').split('/').filter(Boolean); return `${u.host}${p.length ? `/${p.slice(0, 2).join('/')}` : ''}${p.length > 2 ? '/…' : ''}`; } catch { return url; }
}
/** the license a pasted license text names, for its one-line summary */
const licenseName = (text) => {
  const t = String(text).trim().split('\n')[0] || '';
  return /MIT License/i.test(t) ? 'MIT' : /Apache License/i.test(t) ? 'Apache 2.0' : /GNU GENERAL PUBLIC LICENSE/i.test(t) ? 'GPL' : /BSD/i.test(t) ? 'BSD' : 'the upstream text';
};

/**
 * Minimal, safe markdown for release notes: paragraphs, headings, lists, inline code, code blocks, bold and links.
 * Release-page finish: an ISO time reads as a date, a bare address reads as words (still a link), and a license pasted
 * under a "License" heading folds behind "License: MIT".
 */
export function renderNotes(md) {
  const root = h('div', { class: 'notes' });
  const lines = String(md || '').replace(/\r/g, '').split('\n');
  let list = null, code = null, licHead = null;
  const link = (url, text) => h('a', { href: url, rel: 'noopener noreferrer nofollow', target: '_blank' }, text);
  const plain = (s) => s.split(/\b(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?Z)\b/).map((p, i) => (i % 2 ? h('time', { datetime: p }, fmtDay(Date.parse(p) / 1000)) : p));
  const inline = (text) => {
    const out = [];
    const re = /(`[^`]+`)|(\*\*[^*]+\*\*)|(\[([^\]]+)\]\((https?:\/\/[^)\s]+)\))|(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])/g;
    let last = 0, m;
    while ((m = re.exec(text))) {
      if (m.index > last) out.push(plain(text.slice(last, m.index)));
      if (m[1]) out.push(h('code', {}, m[1].slice(1, -1)));
      else if (m[2]) out.push(h('strong', {}, m[2].slice(2, -2)));
      else if (m[3]) out.push(link(m[5], m[4]));
      else if (m[6]) out.push(link(m[6], urlLabel(m[6])));
      last = re.lastIndex;
    }
    if (last < text.length) out.push(plain(text.slice(last)));
    return out;
  };
  for (const line of lines) {
    if (line.startsWith('```')) {
      if (code) {
        const text = code.join('\n').replace(/\n+$/, '');
        // a license under its own heading: one line, the full text behind it
        if (licHead) { licHead.replaceWith(h('details', { class: 'license', id: 'license' }, h('summary', {}, `License: ${licenseName(text)}`), h('pre', {}, h('code', {}, text)))); licHead = null; }
        else root.append(h('pre', {}, h('code', {}, text)));
        code = null;
      } else code = [];
      continue;
    }
    if (code) { code.push(line); continue; }
    const li = /^\s*[-*]\s+(.*)$/.exec(line);
    if (li) { licHead = null; if (!list) { list = h('ul'); root.append(list); } list.append(h('li', {}, inline(li[1]))); continue; }
    list = null;
    const hd = /^(#{1,4})\s+(.*)$/.exec(line);
    if (hd) { const el = h(`h${Math.min(6, hd[1].length + 2)}`, {}, inline(hd[2])); root.append(el); licHead = /licen[cs]e/i.test(hd[2]) ? el : null; continue; }
    if (line.trim()) { licHead = null; root.append(h('p', {}, inline(line))); }
  }
  if (code) root.append(h('pre', {}, h('code', {}, code.join('\n'))));
  return root;
}
