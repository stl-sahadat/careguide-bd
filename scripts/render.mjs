#!/usr/bin/env node
/**
 * Render the offline reproduction from the pristine mirror.
 *
 * Third-party bytes (image CDNs, Google Fonts, HLS video) live under ./site/media;
 * every reference is rewritten to a readable local path.
 *
 * React Flight (RSC) payloads use framed rows:
 *     <id>:T<hex-length>,<text>
 * where <length> is the character count of <text>. Changing a URL inside such a
 * row without updating its prefix corrupts the stream and breaks hydration.
 * This script therefore parses the stream row by row (length-delimited, not
 * newline-delimited), rewrites each payload and re-emits a correct prefix. In
 * HTML documents the original `self.__next_f.push(...)` calls are kept in place
 * and re-filled row-for-row, so streaming order is preserved.
 *
 * Also points the API base at the same origin and GTM/Turnstile at local shims.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const SITE = path.join(ROOT, 'site');
const RECON = path.join(ROOT, '.recon');

const ASSET_HOSTS = new Set([
  'fonts.gstatic.com',
  'images.careguidebd.com',
  'images.cottagehome.care',
  'res.cloudinary.com',
  'videos.cottagehome.care',
]);

const cleanMap = new Map();
try {
  const saved = JSON.parse(await fs.readFile(path.join(RECON, 'localized-assets.json'), 'utf8'));
  for (const [k, v] of Object.entries(saved)) cleanMap.set(k, v);
} catch {}

const RUNTIME_RULES = [
  ['https://www.googletagmanager.com/gtm.js?id=', '/assets/vendor/gtm.js?id='],
  ['https://www.googletagmanager.com/ns.html?id=GTM-T3GX235F', '/assets/vendor/gtm-noscript.html'],
  [
    'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit',
    '/assets/vendor/turnstile-shim.js?render=explicit',
  ],
];

const RULES = [...cleanMap.entries(), ...RUNTIME_RULES]
  .map(([url, clean]) => ({ url, clean }))
  .sort((a, b) => b.url.length - a.url.length);

function replaceClean(s) {
  for (const r of RULES) if (s.includes(r.url)) s = s.split(r.url).join(r.clean);
  return s;
}

/* ---------------- flight stream ---------------- */

/** Split a flight stream into framed rows. */
function parseFlightRows(text) {
  const rows = [];
  let i = 0;
  while (i < text.length) {
    const colon = text.indexOf(':', i);
    if (colon < 0) {
      rows.push({ start: i, end: text.length, kind: 'raw', raw: text.slice(i) });
      break;
    }
    const id = text.slice(i, colon);
    const type = text[colon + 1];
    if (type === 'T') {
      const comma = text.indexOf(',', colon + 2);
      if (comma < 0) {
        rows.push({ start: i, end: text.length, kind: 'raw', raw: text.slice(i) });
        break;
      }
      const len = parseInt(text.slice(colon + 2, comma), 16);
      const start = comma + 1;
      const payload = text.slice(start, start + len);
      rows.push({ start: i, end: start + len, kind: 'text', id, payload });
      i = start + len;
    } else {
      const nl = text.indexOf('\n', colon);
      const end = nl < 0 ? text.length : nl + 1;
      rows.push({ start: i, end, kind: 'raw', raw: text.slice(i, end) });
      i = end;
    }
  }
  return rows;
}

function emitRow(r) {
  if (r.kind === 'text') {
    const payload = replaceClean(r.payload);
    return `${r.id}:T${payload.length.toString(16)},${payload}`;
  }
  return replaceClean(r.raw);
}

/** Rewrite a pure flight payload (an .rsc response body). */
function rewriteFlight(text) {
  return parseFlightRows(text).map(emitRow).join('');
}

/* ---------------- HTML ---------------- */

const PUSH_RE = /self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g;

function encodePush(text) {
  return JSON.stringify(text)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function renderHtml(html) {
  const pushes = [...html.matchAll(PUSH_RE)];
  if (!pushes.length) return replaceClean(html);

  let texts;
  try {
    texts = pushes.map((m) => JSON.parse(m[1]));
  } catch {
    // unparseable payload: fall back to plain (non-flight) rewriting
    return replaceClean(html);
  }

  // character offsets of each push inside the concatenated stream
  const starts = [];
  let acc = 0;
  for (const t of texts) {
    starts.push(acc);
    acc += t.length;
  }

  const rows = parseFlightRows(texts.join(''));
  const perPush = texts.map(() => []);
  let pi = 0;
  for (const r of rows) {
    while (pi + 1 < starts.length && r.start >= starts[pi + 1]) pi++;
    perPush[pi].push(r);
  }

  let out = '';
  let cursor = 0;
  pushes.forEach((m, idx) => {
    out += replaceClean(html.slice(cursor, m.index));
    const body = perPush[idx].map(emitRow).join('');
    out += `self.__next_f.push([1,${encodePush(body)}])`;
    cursor = m.index + m[0].length;
  });
  out += replaceClean(html.slice(cursor));
  return out;
}

/* ---------------- main ---------------- */

async function walk(dir) {
  const out = [];
  for (const e of await fs.readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...(await walk(p)));
    else out.push(p);
  }
  return out;
}

const SKIP = new Set([
  '.woff', '.woff2', '.ttf', '.otf', '.ts', '.m3u8', '.mp4',
  '.png', '.jpg', '.jpeg', '.webp', '.gif', '.ico', '.avif', '.xml', '.pdf',
]);

export { renderHtml, rewriteFlight, replaceClean, RULES };

async function main() {
const files = await walk(SITE);
const counts = { html: 0, rsc: 0, js: 0, css: 0, other: 0 };
let changed = 0;

for (const file of files) {
  const rel = path.relative(SITE, file);
  const ext = path.extname(file).toLowerCase();
  if (SKIP.has(ext)) continue;
  if (!['.html', '.txt', '.js', '.css', '.json', '.webmanifest', '.svg'].includes(ext)) continue;

  let s = await fs.readFile(file, 'utf8');
  const before = s;

  if (ext === '.html') {
    s = renderHtml(s);
    counts.html++;
  } else if (rel.startsWith('_rsc' + path.sep) && ext === '.txt') {
    s = rewriteFlight(s);
    counts.rsc++;
  } else if (ext === '.js') {
    s = replaceClean(s).split('https://api.careguidebd.com').join('');
    counts.js++;
  } else if (ext === '.css') {
    s = replaceClean(s);
    counts.css++;
  } else {
    s = replaceClean(s);
    counts.other++;
  }

  if (s !== before) {
    await fs.writeFile(file, s);
    changed++;
  }
}

console.log('[render] files:', counts, 'changed:', changed);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
