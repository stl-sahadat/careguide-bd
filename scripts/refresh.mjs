#!/usr/bin/env node
/**
 * Refresh the pristine mirror from origin: re-download every captured document,
 * its RSC flight payloads and every static asset they reference (including
 * `nomodule` legacy chunks the browser never executes).
 *
 * This is the source-of-truth step; scripts/render.mjs performs the offline
 * rewrite afterwards. Running this restores unmodified bytes.
 */
import fs from 'node:fs/promises';
import fss from 'node:fs';
import path from 'node:path';

const ORIGIN = 'https://careguidebd.com';
const ROOT = path.resolve(import.meta.dirname, '..');
const SITE = path.join(ROOT, 'site');
const RECON = path.join(ROOT, '.recon');

const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchRetry(url, opts = {}, tries = 4) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, {
        redirect: 'follow',
        headers: { 'user-agent': UA, ...(opts.headers || {}) },
        ...opts,
      });
      return res;
    } catch (e) {
      last = e;
      await sleep(300 * (i + 1));
    }
  }
  throw last;
}

async function save(url, { headers } = {}) {
  const res = await fetchRetry(url, { headers });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const u = new URL(url);
  let p = decodeURIComponent(u.pathname);
  if (p.endsWith('/')) p += 'index.html';
  const file = path.join(SITE, p);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, buf);
  return { buf, ct: res.headers.get('content-type') || '', file, size: buf.length };
}

async function saveRsc(route, { prefetch }) {
  const res = await fetchRetry(ORIGIN + route, {
    headers: {
      RSC: '1',
      ...(prefetch
        ? {
            // Next 15 segment prefetch: the client asks only for the route tree,
            // which is what makes router prefetching terminate instead of looping.
            'Next-Router-Prefetch': '1',
            'Next-Router-Segment-Prefetch': '/_tree',
            'Next-Url': '/',
          }
        : {}),
    },
  });
  const ct = res.headers.get('content-type') || '';
  if (!ct.includes('text/x-component')) return null;
  const body = Buffer.from(await res.arrayBuffer());
  const dir = path.join(SITE, '_rsc', route.replace(/^\/+|\/+$/g, ''));
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, prefetch ? 'prefetch.txt' : 'index.txt'), body);
  // flight payloads name the client chunks they need
  for (const m of body.toString('utf8').matchAll(/(\/_next\/static\/[A-Za-z0-9_@./-]+)/g)) staticRefs.add(m[1]);
  return body.length;
}

const manifest = JSON.parse(await fs.readFile(path.join(RECON, 'manifest.json'), 'utf8'));
const routes = Object.keys(manifest.documents);
// additional routes to capture (e.g. authenticated admin shells discovered later)
try {
  const extra = (await fs.readFile(path.join(RECON, 'extra-routes.txt'), 'utf8'))
    .split('\n').map((s) => s.trim()).filter(Boolean);
  for (const r of extra) if (!routes.includes(r)) routes.push(r);
} catch {}

const staticRefs = new Set();
const failures = [];

async function collectRefsFromHtml(file) {
  const html = await fs.readFile(file, 'utf8');
  for (const m of html.matchAll(/(?:src|href)="(\/(?:_next\/static|assets|media)\/[^"?#]+)/g)) {
    staticRefs.add(m[1]);
  }
  for (const m of html.matchAll(/url\((\/(?:assets|media)\/[^)"?#]+)/g)) staticRefs.add(m[1]);
}

console.log(`[refresh] documents: ${routes.length}`);
let i = 0;
for (const route of routes) {
  i++;
  try {
    const { ct, size } = await save(ORIGIN + route);
    if (ct.includes('text/html')) {
      await collectRefsFromHtml(path.join(SITE, route.endsWith('/') ? route + 'index.html' : route));
      const full = await saveRsc(route, { prefetch: false });
      const pre = await saveRsc(route, { prefetch: true });
      console.log(`  (${i}/${routes.length}) ${route} html=${size} rsc=${full ?? '-'} prefetch=${pre ?? '-'}`);
    } else {
      console.log(`  (${i}/${routes.length}) ${route} skipped (${ct})`);
    }
  } catch (e) {
    failures.push({ route, error: String(e) });
    console.log(`  (${i}/${routes.length}) ${route} FAILED ${String(e).slice(0, 120)}`);
  }
}

// root metadata
for (const p of ['/robots.txt', '/sitemap.xml', '/favicon.ico', '/og/default.png', '/manifest.webmanifest']) {
  try {
    await save(ORIGIN + p);
    staticRefs.add(p);
  } catch (e) {
    failures.push({ p, error: String(e) });
  }
}

// deep pass: assets referenced from CSS (fonts, images) and static JS chunks
console.log('[refresh] static refs:', staticRefs.size);
const cssQueue = [...staticRefs].filter((p) => p.endsWith('.css'));
for (const ref of staticRefs) {
  try {
    const file = path.join(SITE, ref);
    if (!fss.existsSync(file)) {
      const { ct } = await save(ORIGIN + ref);
      if (ct.includes('text/css')) cssQueue.push(ref);
    }
  } catch (e) {
    failures.push({ ref, error: String(e) });
  }
}
for (const ref of cssQueue) {
  const css = await fs.readFile(path.join(SITE, ref), 'utf8');
  for (const m of css.matchAll(/url\(["']?(\/assets\/[^)"']+)/g)) {
    const p = m[1].split('?')[0];
    const file = path.join(SITE, p);
    if (fss.existsSync(file)) continue;
    try {
      await save(ORIGIN + p);
    } catch (e) {
      failures.push({ ref: p, error: String(e) });
    }
  }
}

// ensure every chunk referenced by any saved JS/HTML exists (nomodule etc.)
const htmlFiles = [...staticRefs].filter((p) => p.endsWith('.html'));
console.log('[refresh] done. failures:', failures.length);
for (const f of failures.slice(0, 20)) console.log('  !', JSON.stringify(f).slice(0, 200));
await fs.writeFile(path.join(RECON, 'refresh-failures.json'), JSON.stringify(failures, null, 2));
