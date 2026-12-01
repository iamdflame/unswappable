// Line icons in the site's own hand: a 24-unit grid, 1.6 strokes with round ends, currentColor, no fills except where a
// shape needs one. Static markup only (passed to svg() in dom.mjs), never text from a record.
const wrap = (body, cls = 'ic') => `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;

export const ICON = {
  // the page and its records in the publisher's own container: a page with a lock
  page: wrap('<path d="M6 3.5h8l4 4V20a.5.5 0 0 1-.5.5h-11A.5.5 0 0 1 6 20z"/><path d="M14 3.5V8h4"/><rect x="9" y="13" width="6" height="4.5" rx=".8"/><path d="M10.2 13v-1.3a1.8 1.8 0 0 1 3.6 0V13"/>'),
  // a file as a row of blocks, each one ticked
  blocks: wrap('<rect x="3" y="8" width="5" height="8" rx="1"/><rect x="9.5" y="8" width="5" height="8" rx="1"/><rect x="16" y="8" width="5" height="8" rx="1"/><path d="m4.4 12 1 1 1.5-2M10.9 12l1 1 1.5-2M17.4 12l1 1 1.5-2"/>'),
  // a terminal prompt
  terminal: wrap('<rect x="3" y="4.5" width="18" height="15" rx="2"/><path d="m7 10 3 2.5L7 15M12.5 15.5h4.5"/>'),
  // a shield with a cross: refused
  refuse: wrap('<path d="M12 3.5 5 6v5.5c0 4.3 2.9 7.6 7 9 4.1-1.4 7-4.7 7-9V6z"/><path d="m9.5 10 5 5M14.5 10l-5 5"/>'),
  // any browser: a window
  browser: wrap('<rect x="3" y="4.5" width="18" height="15" rx="2"/><path d="M3 9h18"/><circle cx="6" cy="6.8" r=".5" fill="currentColor"/><circle cx="8" cy="6.8" r=".5" fill="currentColor"/><path d="M8 14.5h8"/>'),
  // a chain of releases, each naming the one before
  chain: wrap('<path d="M10 14a3.5 3.5 0 0 0 5 0l3-3a3.5 3.5 0 0 0-5-5l-1 1"/><path d="M14 10a3.5 3.5 0 0 0-5 0l-3 3a3.5 3.5 0 0 0 5 5l1-1"/>'),
  // a published record: a tag
  tag: wrap('<path d="M3.5 12.2V4.5a1 1 0 0 1 1-1h7.7l8.3 8.3a1 1 0 0 1 0 1.4l-7.3 7.3a1 1 0 0 1-1.4 0z"/><circle cx="8" cy="8" r="1.4"/>'),
  // a ledger: layers
  layers: wrap('<path d="m12 3.5 8.5 4.5L12 12.5 3.5 8z"/><path d="m3.5 12 8.5 4.5 8.5-4.5"/><path d="m3.5 16 8.5 4.5 8.5-4.5"/>'),
  // a site served from a container: a globe
  globe: wrap('<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.4 2.3 3.5 5.2 3.5 8.5s-1.1 6.2-3.5 8.5c-2.4-2.3-3.5-5.2-3.5-8.5S9.6 5.8 12 3.5z"/>'),
  // storage nodes
  nodes: wrap('<rect x="4" y="3.5" width="16" height="5" rx="1.2"/><rect x="4" y="9.5" width="16" height="5" rx="1.2"/><rect x="4" y="15.5" width="16" height="5" rx="1.2"/><path d="M7 6h.01M7 12h.01M7 18h.01"/>'),
  // a contract: a document with a seal
  contract: wrap('<path d="M7 3.5h10a1 1 0 0 1 1 1V15"/><path d="M6 6.5v13a1 1 0 0 0 1 1h7"/><path d="M9 9h6M9 12h4"/><circle cx="17.5" cy="18" r="2.5"/><path d="m16.7 20.3-.7 2.2 1.5-.8 1.5.8-.7-2.2"/>'),
  download: wrap('<path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14"/>'),
  send: wrap('<path d="M4 12.5 20 4.5l-5 15-3.2-6.2z"/><path d="m11.8 13.3 8.2-8.8"/>'),
  check: wrap('<path d="m5 12.5 4.5 4.5L19 7.5"/>'),
  chevron: wrap('<path d="m6.5 9.5 5.5 5 5.5-5"/>', 'ic chev'),
  arrow: wrap('<path d="M5 12h13M13 7l5 5-5 5"/>', 'ic arr'),
  info: wrap('<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5M12 8h.01"/>'),
  // platforms: generic glyphs, not trademarks
  windows: wrap('<path d="M3.5 5.5 10.5 4.5v7h-7zM12.5 4.2 20.5 3v8.5h-8zM3.5 12.5h7v7l-7-1zM12.5 12.5h8V21l-8-1.2z"/>', 'ic plat'),
  macos: wrap('<path d="M9 9V6.5a2.5 2.5 0 1 0-2.5 2.5H17.5A2.5 2.5 0 1 0 15 6.5V17.5a2.5 2.5 0 1 0 2.5-2.5H6.5A2.5 2.5 0 1 0 9 17.5z"/>', 'ic plat'),
  linux: wrap('<path d="M12 3.5c-2.2 0-3.4 1.8-3.4 4 0 1.3.3 2.2-.6 3.6-1 1.6-2.5 3.5-2.5 6 0 1.6 1 2.9 2.6 3.4M12 3.5c2.2 0 3.4 1.8 3.4 4 0 1.3-.3 2.2.6 3.6 1 1.6 2.5 3.5 2.5 6 0 1.6-1 2.9-2.6 3.4"/><path d="M9.4 20.5c.8.3 1.7.5 2.6.5s1.8-.2 2.6-.5"/><circle cx="10.6" cy="7.4" r=".55" fill="currentColor"/><circle cx="13.4" cy="7.4" r=".55" fill="currentColor"/><path d="m11 9.4 1 .8 1-.8"/>', 'ic plat'),
  android: wrap('<rect x="5.5" y="9" width="13" height="10" rx="2"/><path d="M8 9a4 4 0 0 1 8 0M9 5.5 8 4M15 5.5l1-1.5"/>', 'ic plat'),
  file: wrap('<path d="M7 3.5h7l4 4V20a.5.5 0 0 1-.5.5h-10A.5.5 0 0 1 7 20z"/><path d="M14 3.5V8h4"/>', 'ic plat'),
};

/** the app tile on a release page: a generic command-line glyph on a rounded square */
// a neutral command-line tile (not the publisher's logo, which this page does not have): a small window with its title
// bar, a prompt and a cursor, drawn with the site's round line ends
export const APP_TILE = '<svg class="app-glyph" viewBox="0 0 48 48" aria-hidden="true" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><rect x="6.5" y="9.5" width="35" height="29" rx="6" stroke-width="2.2"/><path d="M6.5 17h35" stroke-width="2" opacity=".5"/><circle cx="12" cy="13.3" r="1.15" fill="currentColor" stroke="none" opacity=".7"/><circle cx="16.2" cy="13.3" r="1.15" fill="currentColor" stroke="none" opacity=".7"/><path d="m14 23.5 5.2 4.2-5.2 4.2" stroke-width="2.6"/><path d="M23.5 32h8.5" stroke-width="2.6"/></svg>';
