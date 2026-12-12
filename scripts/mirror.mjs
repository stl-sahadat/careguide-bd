#!/usr/bin/env node
/**
 * Care Guide (careguidebd.com) full-site mirror crawler.
 *
 * Captures, for every reachable route:
 *   - the original server HTML document
 *   - the Next.js App Router RSC flight payload (for client-side navigation)
 *   - every sub-resource (JS chunks, CSS, images, fonts, JSON) from the site
 *     and from the image CDNs it embeds
 *
 * Writes an exact-path mirror into ./site and a manifest into ./.recon/manifest.json
 */
import puppeteer from 'puppeteer-core';
import fs from 'node:fs/promises';
import fss from 'node:fs';
import path from 'node:path';

const ORIGIN = 'https://careguidebd.com';
const ROOT = path.resolve(import.meta.dirname, '..');
const SITE = path.join(ROOT, 'site');
const RECON = path.join(ROOT, '.recon');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

const ALLOWED_HOSTS = new Set([
  'careguidebd.com',
  'www.careguidebd.com',
  'images.careguidebd.com',
  'images.cottagehome.care',
  'res.cloudinary.com',
]);

const EXT_BY_TYPE = {
  'image/webp': '.webp',
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/gif': '.gif',
  'image/svg+xml': '.svg',
  'image/avif': '.avif',
  'image/x-icon': '.ico',
  'image/vnd.microsoft.icon': '.ico',
  'font/woff2': '.woff2',
  'font/woff': '.woff',
  'font/ttf': '.ttf',
  'application/font-woff': '.woff',
  'text/css': '.css',
  'application/javascript': '.js',
  'text/javascript': '.js',
  'application/json': '.json',
  'text/html': '.html',
};

const assets = new Map(); // original url -> local web path
const documents = new Map(); // route -> { status, htmlPath }
const failures = [];
const queue = [];
const seen = new Set();

function log(...a) {
  console.log('[mirror]', ...a);
}

function safeName(s) {
  return s.replace(/[^A-Za-z0-9._@+-]/g, '_');
}

/** Map an absolute URL to a local file path + public web path. */
function mapUrl(absUrl, contentType) {
  const u = new URL(absUrl);
  const host = u.hostname;
  const isOrigin = host === 'careguidebd.com' || host === 'www.careguidebd.com';

  let pathname = decodeURIComponent(u.pathname);
  if (isOrigin) {
    if (pathname.endsWith('/')) pathname += 'index.html';
    if (pathname === '') pathname = '/index.html';
    return { file: path.join(SITE, pathname), web: pathname, isOrigin };
  }

  // external CDN: keep host folder, add extension derived from content-type
  let ext = path.extname(pathname);
  if (!ext) {
    const base = (contentType || '').split(';')[0].trim();
    ext = EXT_BY_TYPE[base] || '.bin';
    pathname = pathname.replace(/\/$/, '') + ext;
  }
  const segs = pathname.split('/').filter(Boolean).map(safeName);
  const web = `/media/${host}/${segs.join('/')}`;
  return { file: path.join(SITE, web), web, isOrigin };
}

async function saveBody(absUrl, contentType, buffer) {
  if (assets.has(absUrl)) return assets.get(absUrl);
  const { file, web } = mapUrl(absUrl, contentType);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, buffer);
  assets.set(absUrl, web);
  return web;
}

async function fetchWithRetry(url, opts = {}, tries = 3) {
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, {
        redirect: 'follow',
        headers: {
          'user-agent':
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          ...opts.headers,
        },
        ...opts,
      });
      return res;
    } catch (e) {
      lastErr = e;
      await new Promise((r) => setTimeout(r, 400 * (i + 1)));
    }
  }
  throw lastErr;
}

/** Capture the RSC flight payload for a route (used by client-side navigation). */
async function captureRsc(route) {
  const url = ORIGIN + route;
  try {
    const res = await fetchWithRetry(url, { headers: { RSC: '1' } });
    const ct = res.headers.get('content-type') || '';
    const body = await res.text();
    if (!ct.includes('text/x-component')) {
      failures.push({ route, kind: 'rsc', reason: `unexpected content-type ${ct}` });
      return null;
    }
    const dir = path.join(SITE, '_rsc', route.replace(/^\/|\/$/g, ''));
    await fs.mkdir(dir, { recursive: true });
    const file = path.join(dir, 'index.txt');
    await fs.writeFile(file, body);
    return `/_rsc/${route}`;
  } catch (e) {
    failures.push({ route, kind: 'rsc', reason: String(e) });
    return null;
  }
}

async function main() {
  await fs.mkdir(SITE, { recursive: true });
  const seed = (await fs.readFile(path.join(RECON, 'urls.txt'), 'utf8'))
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((u) => new URL(u).pathname);

  for (const p of seed) {
    if (!seen.has(p)) {
      seen.add(p);
      queue.push(p);
    }
  }
  // routes known to exist but not in the sitemap
  for (const extra of ['/login/', '/food-menu/', '/404/', '/dashboard/']) {
    if (!seen.has(extra)) {
      seen.add(extra);
      queue.push(extra);
    }
  }

  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: true,
    userDataDir: path.join(RECON, 'pptr-profile'),
    args: [
      '--no-sandbox',
      '--disable-gpu',
      '--disable-dev-shm-usage',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-crashpad',
      '--disable-breakpad',
      '--disable-features=Translate,BackForwardCache',
      '--window-size=1440,1000',
    ],
  });

  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 1000, deviceScaleFactor: 1 });
  await page.setCacheEnabled(false);

  const pending = new Set();
  page.on('response', (res) => {
    const url = res.url();
    let u;
    try {
      u = new URL(url);
    } catch {
      return;
    }
    if (!ALLOWED_HOSTS.has(u.hostname)) return;
    if (u.pathname.startsWith('/cdn-cgi/')) return;

    const p = (async () => {
      try {
        const ct = res.headers()['content-type'] || '';
        if (res.status() >= 400) {
          failures.push({ url, kind: 'response', status: res.status() });
          return;
        }
        // Next.js client-router flight payloads must never overwrite the HTML document.
        const isRsc =
          u.searchParams.has('_rsc') ||
          ct.includes('text/x-component') ||
          String(res.request().headers()['rsc'] || '') === '1';
        if (isRsc) {
          const route = u.pathname.replace(/^\/|\/$/g, '');
          const dir = path.join(SITE, '_rsc', route);
          await fs.mkdir(dir, { recursive: true });
          const file = path.join(dir, 'prefetch.txt');
          if (!fss.existsSync(file)) await fs.writeFile(file, Buffer.from(await res.buffer()));
          return;
        }
        if (assets.has(url)) return;
        // skip the HTML document itself here; saved separately as raw bytes
        if (ct.includes('text/html')) return;
        const buf = await res.buffer();
        await saveBody(url, ct, buf);
      } catch (e) {
        failures.push({ url, kind: 'body', reason: String(e) });
      }
    })();
    pending.add(p);
    p.finally(() => pending.delete(p));
  });

  let idx = 0;
  while (queue.length) {
    const route = queue.shift();
    idx++;
    log(`(${idx}) ${route}`);
    try {
      const res = await fetchWithRetry(ORIGIN + route);
      const status = res.status;
      const ct = res.headers.get('content-type') || '';
      const body = Buffer.from(await res.arrayBuffer());
      const file = path.join(SITE, route.endsWith('/') ? route + 'index.html' : route);
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, body);
      documents.set(route, { status, file: path.relative(SITE, file), bytes: body.length });

      // RSC payload for client-side navigation
      if (status === 200 && ct.includes('text/html')) await captureRsc(route);

      // crawl the DOM for more routes + let the browser fetch lazy assets
      await page.goto(ORIGIN + route, { waitUntil: 'networkidle2', timeout: 90000 });
      // scroll through the page so lazy images/sections load
      await page.evaluate(async () => {
        await new Promise((resolve) => {
          let y = 0;
          const step = () => {
            y += 700;
            window.scrollTo(0, y);
            if (y < document.body.scrollHeight + 1400) setTimeout(step, 60);
            else {
              window.scrollTo(0, 0);
              setTimeout(resolve, 400);
            }
          };
          step();
        });
      });
      await new Promise((r) => setTimeout(r, 600));

      const links = await page.evaluate(() =>
        Array.from(document.querySelectorAll('a[href]')).map((a) => a.href)
      );
      for (const href of links) {
        let u;
        try {
          u = new URL(href);
        } catch {
          continue;
        }
        if (u.hostname !== 'careguidebd.com' && u.hostname !== 'www.careguidebd.com') continue;
        if (u.pathname.startsWith('/api/') || u.pathname.startsWith('/dashboard/')) continue;
        const p = u.pathname;
        if (!seen.has(p) && !seen.has(p + '/')) {
          seen.add(p);
          queue.push(p);
        }
      }
    } catch (e) {
      failures.push({ route, kind: 'page', reason: String(e) });
      log('FAILED', route, String(e).slice(0, 200));
    }
  }

  await Promise.all([...pending]);
  await browser.close();

  // second pass: any asset referenced in CSS/JS but never requested by the browser
  log('assets captured:', assets.size, 'documents:', documents.size);

  const manifest = {
    origin: ORIGIN,
    capturedAt: new Date().toISOString(),
    documents: Object.fromEntries(documents),
    assets: Object.fromEntries(assets),
    failures,
  };
  await fs.writeFile(path.join(RECON, 'manifest.json'), JSON.stringify(manifest, null, 2));
  log('failures:', failures.length);
  for (const f of failures.slice(0, 40)) log('  !', JSON.stringify(f).slice(0, 240));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
