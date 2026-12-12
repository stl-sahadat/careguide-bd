#!/usr/bin/env node
/**
 * Local host server for the Care Guide reproduction.
 *
 * Emulates the parts of the original Next.js (App Router) server that the
 * captured site depends on:
 *   - clean-URL routing with trailing-slash redirects (Next default)
 *   - React Server Component (RSC) flight payloads for client-side navigation,
 *     including the reduced payload for router prefetches
 *   - byte-range responses for the HLS video assets
 *   - the public JSON API surface the browser calls (contact form, newsletter,
 *     FAQ/sidebar reads, local admin stubs) persisted under ./data
 *
 * No third-party runtime dependencies.
 */
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.join(ROOT, 'site');
const DATA = path.join(ROOT, 'data');
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '127.0.0.1';
const VERBOSE = process.env.LOG !== '0';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.eot': 'application/vnd.ms-fontobject',
  '.mp4': 'video/mp4',
  '.ts': 'video/mp2t',
  '.m3u8': 'application/vnd.apple.mpegurl',
  '.map': 'application/json; charset=utf-8',
  '.pdf': 'application/pdf',
};

const RSC_CONTENT_TYPE = 'text/x-component; charset=utf-8';

// The client router reads these on document responses as well.
const NEXT_HTML_HEADERS = {
  vary: 'rsc, next-router-state-tree, next-router-prefetch, next-router-segment-prefetch',
  'x-nextjs-cache': 'HIT',
  'x-nextjs-prerender': '1',
  'x-nextjs-stale-time': '300',
};

/* ------------------------------------------------------------------ */
/* helpers                                                             */
/* ------------------------------------------------------------------ */

function log(...args) {
  if (VERBOSE) console.log('[server]', ...args);
}

function exists(p) {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

function isDir(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

/** Resolve a URL pathname to a file inside SITE, refusing traversal. */
function resolveStatic(pathname) {
  const clean = path.posix.normalize(decodeURIComponent(pathname));
  if (clean.includes('\0')) return null;
  const abs = path.join(SITE, clean);
  const rel = path.relative(SITE, abs);
  if (rel.startsWith('..') || path.isAbsolute(rel)) return null;
  return abs;
}

function send(res, status, body, headers = {}) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body));
  res.writeHead(status, { 'content-length': buf.length, ...headers });
  res.end(buf);
}

function sendJson(res, status, obj) {
  send(res, status, JSON.stringify(obj), {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
}

/** Stream an HTML document in small pieces so the browser parses/executes
 *  incrementally, like the original chunked Next.js response. Without this the
 *  whole document (including late RSC flight data) is parsed before hydration
 *  starts, which makes React report a Suspense hydration mismatch. */
function sendHtmlStreamed(req, res, file, headers = {}) {
  const html = fs.readFileSync(file, 'utf8');
  const parts = [];
  let rest = html;
  const MAX = 8192;
  while (rest.length > MAX) {
    let cut = rest.lastIndexOf('</script>', MAX);
    if (cut < 2048) cut = rest.lastIndexOf('>', MAX);
    if (cut < 1024) cut = MAX;
    else cut += 9;
    parts.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  if (rest) parts.push(rest);

  res.writeHead(200, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'public, max-age=0, must-revalidate',
    'transfer-encoding': 'chunked',
    ...headers,
  });
  let i = 0;
  const tick = () => {
    if (i >= parts.length) return res.end();
    res.write(parts[i++]);
    setTimeout(tick, 6);
  };
  tick();
}

function sendFile(req, res, file, { status = 200, headers = {} } = {}) {
  const stat = fs.statSync(file);
  const ext = path.extname(file).toLowerCase();
  const type = MIME[ext] || 'application/octet-stream';
  // Media bytes are content-addressed and never change; patched JS chunks keep
  // their original build filenames, so they must revalidate.
  const cacheControl =
    headers['cache-control'] ||
    (/\/media\//.test(file) ? 'public, max-age=31536000, immutable' : 'public, max-age=0, must-revalidate');

  const baseHeaders = {
    'content-type': type,
    'cache-control': cacheControl,
    'accept-ranges': 'bytes',
    ...headers,
  };

  // Range support (video seeking / HLS segment fetches)
  const range = req.headers.range;
  if (range && /^bytes=/.test(range)) {
    const [startStr, endStr] = range.replace(/bytes=/, '').split('-');
    let start = startStr ? parseInt(startStr, 10) : 0;
    let end = endStr ? parseInt(endStr, 10) : stat.size - 1;
    if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= stat.size) {
      res.writeHead(416, { 'content-range': `bytes */${stat.size}` });
      res.end();
      return;
    }
    end = Math.min(end, stat.size - 1);
    res.writeHead(206, {
      ...baseHeaders,
      'content-range': `bytes ${start}-${end}/${stat.size}`,
      'content-length': end - start + 1,
    });
    fs.createReadStream(file, { start, end }).pipe(res);
    return;
  }

  res.writeHead(status, { ...baseHeaders, 'content-length': stat.size });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  fs.createReadStream(file).pipe(res);
}

/* ------------------------------------------------------------------ */
/* API                                                                 */
/* ------------------------------------------------------------------ */

async function readBody(req, limit = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error('payload too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

/** A JWT-shaped local session token; the client decodes the payload to restore
 *  the session, so the shape matters even though the signature is not verified. */
function mockJwt(claims) {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  return [
    b64({ alg: 'none', typ: 'JWT' }),
    b64({ ...claims, iat: now, exp: now + 24 * 60 * 60 }),
    'local-replica',
  ].join('.');
}

async function appendRecord(name, record) {
  await fsp.mkdir(DATA, { recursive: true });
  const file = path.join(DATA, `${name}.json`);
  let list = [];
  try {
    list = JSON.parse(await fsp.readFile(file, 'utf8'));
    if (!Array.isArray(list)) list = [];
  } catch {}
  list.push({ ...record, receivedAt: new Date().toISOString() });
  await fsp.writeFile(file, JSON.stringify(list, null, 2));
  return list.length;
}

const API_ROUTES = new Set([
  '/faq',
  '/blog/sidebar',
  '/food',
  '/food/categories',
  '/food-orders',
  '/food-orders/my-orders',
  '/images',
  '/mailing',
  '/contact',
  '/employee',
  '/users',
  '/auth/login',
  '/auth/register',
  '/auth/forgot-password',
  '/auth/google',
  '/auth/me',
]);

function isApiRequest(req, pathname, searchParams) {
  const m = req.method;
  if (m !== 'GET' && m !== 'HEAD') return true;

  // The site's own API client always sends this key; a browser navigation never does.
  if (req.headers['x-api-key']) return true;

  const accept = String(req.headers.accept || '');
  // A browser asking for a document is performing navigation, not an API call.
  if (accept.includes('text/html')) return false;
  // Trailing slash is the Next.js page URL; the API client uses no trailing slash.
  if (pathname.endsWith('/')) return false;

  const p = pathname.replace(/\/$/, '') || '/';
  if (API_ROUTES.has(p)) return true;
  if (p.startsWith('/dashboard')) return true;
  if (p.startsWith('/employee/')) return true;
  if (p.startsWith('/contact/')) return true;
  if (p.startsWith('/food/')) return true;
  if (searchParams.has('page') && searchParams.has('size')) return true;
  if (accept.includes('application/json')) return true;
  return false;
}

async function handleApi(req, res, pathname, searchParams) {
  const p = pathname.replace(/\/$/, '') || '/';
  const method = req.method.toUpperCase();
  let body = null;
  if (method !== 'GET' && method !== 'HEAD') {
    const raw = await readBody(req);
    const ct = String(req.headers['content-type'] || '');
    if (raw.length) {
      if (ct.includes('application/json')) {
        try {
          body = JSON.parse(raw.toString('utf8'));
        } catch {
          return sendJson(res, 400, { success: false, message: 'Invalid JSON body' });
        }
      } else if (ct.includes('application/x-www-form-urlencoded')) {
        body = Object.fromEntries(new URLSearchParams(raw.toString('utf8')));
      } else {
        body = raw.toString('utf8');
      }
    }
  }

  // ---- public contact form (POST /contact/ or /contact) ----
  if (p === '/contact' && method === 'POST') {
    const b = body || {};
    if (!b.email || !b.name) {
      return sendJson(res, 400, { success: false, message: 'Name and email are required.' });
    }
    const total = await appendRecord('contacts', b);
    log(`contact message stored (${total} total) from ${b.email}`);
    return sendJson(res, 200, {
      success: true,
      message: 'Your message has been sent successfully!',
      count: total,
    });
  }

  // ---- newsletter subscribe (POST /mailing) ----
  if (p === '/mailing' && method === 'POST') {
    const b = body || {};
    if (!b.email) return sendJson(res, 400, { success: false, message: 'Email is required.' });
    const total = await appendRecord('mailing', b);
    log(`newsletter subscription stored (${total} total) for ${b.email}`);
    return sendJson(res, 200, { success: true, message: 'Subscription successful!', count: total });
  }

  // ---- auth (local demo session only) ----
  if (p === '/auth/login' && method === 'POST') {
    const b = body || {};
    if (!b.email || !b.password) {
      return sendJson(res, 400, { success: false, message: 'Email and password are required.' });
    }
    const claims = {
      email: b.email,
      name: String(b.email).split('@')[0],
      picture: '',
      role: 'Admin',
    };
    const user = { token: mockJwt(claims), ...claims, localDemo: true };
    log(`local demo login for ${b.email}`);
    return sendJson(res, 200, user);
  }
  if (p === '/auth/register' && method === 'POST') {
    const b = body || {};
    const claims = {
      email: b.email || 'demo@localhost',
      name: b.name || 'Demo User',
      picture: '',
      role: 'Admin',
    };
    return sendJson(res, 200, { token: mockJwt(claims), ...claims, localDemo: true });
  }
  if (p === '/auth/forgot-password' && method === 'POST') {
    return sendJson(res, 200, {
      success: true,
      message: 'Local replica: password reset email is not sent. Use any password to sign in.',
    });
  }
  if (p === '/auth/google' && method === 'POST') {
    return sendJson(res, 501, {
      success: false,
      message: 'Google sign-in requires the production backend and is not available in the local replica.',
    });
  }
  if (p === '/auth/me' && method === 'GET') {
    const auth = String(req.headers.authorization || '');
    const token = auth.replace(/^Bearer\s+/i, '');
    if (!token) return sendJson(res, 401, { success: false, message: 'Unauthorized' });
    return sendJson(res, 200, { success: true, role: 'admin' });
  }

  // ---- reads: public content captured from the original backend ----
  const MOCK = {
    '/faq': 'faq.json',
    '/blog/sidebar': 'blog-sidebar.json',
    '/food': 'food.json',
    '/food/categories': 'food-categories.json',
  };
  if (MOCK[p] && (method === 'GET' || method === 'HEAD')) {
    try {
      const body = await fsp.readFile(path.join(SITE, 'mock-data', MOCK[p]), 'utf8');
      return send(res, 200, body, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
      });
    } catch {
      return sendJson(res, 200, { success: true, data: [], count: 0 });
    }
  }
  if (p === '/contact' && method === 'GET') {
    let contacts = [];
    try {
      contacts = JSON.parse(await fsp.readFile(path.join(DATA, 'contacts.json'), 'utf8'));
    } catch {}
    const page = Number(searchParams.get('page') || 0);
    const size = Number(searchParams.get('size') || 10);
    return sendJson(res, 200, {
      success: true,
      contacts: contacts.slice(page * size, page * size + size),
      count: contacts.length,
    });
  }

  // ---- generic local stubs for the authenticated admin surface ----
  if (method === 'GET' || method === 'HEAD') {
    return sendJson(res, 200, {
      success: true,
      data: [],
      count: 0,
      blogs: [],
      faqs: [],
      foods: [],
      categories: [],
      orders: [],
      users: [],
      employees: [],
      jobs: [],
      messages: [],
      localDemo: true,
    });
  }
  return sendJson(res, 200, { success: true, localDemo: true });
}

/* ------------------------------------------------------------------ */
/* RSC (client-side navigation)                                        */
/* ------------------------------------------------------------------ */

function serveRsc(req, res, pathname) {
  const route = pathname.replace(/^\/+|\/+$/g, '');
  const dir = route ? path.join(SITE, '_rsc', route) : path.join(SITE, '_rsc');
  // Next 15 asks for a route-tree segment on prefetch; that payload is a
  // different, much smaller flight stream than the full page payload.
  const segment = String(req.headers['next-router-segment-prefetch'] || '');
  const wantsTree = segment.length > 0;
  const candidates = wantsTree
    ? [path.join(dir, 'prefetch.txt'), path.join(dir, 'index.txt')]
    : [path.join(dir, 'index.txt'), path.join(dir, 'prefetch.txt')];
  const file = candidates.find(exists);
  if (!file) {
    log('RSC missing for', pathname);
    return send(res, 404, 'Not found', { 'content-type': 'text/plain; charset=utf-8' });
  }
  sendFile(req, res, file, {
    headers: {
      'content-type': RSC_CONTENT_TYPE,
      'cache-control': 'no-store, must-revalidate',
      vary: 'rsc, next-router-state-tree, next-router-prefetch, next-router-segment-prefetch',
      // headers the Next.js client router reads to decide cache freshness
      'x-nextjs-cache': 'HIT',
      'x-nextjs-prerender': '1',
      'x-nextjs-stale-time': '300',
    },
  });
}

/* ------------------------------------------------------------------ */
/* routing                                                             */
/* ------------------------------------------------------------------ */

const notFoundPage = () => path.join(SITE, '404', 'index.html');

async function handle(req, res) {
  const started = Date.now();
  let url;
  try {
    url = new URL(req.url, `http://${req.headers.host || `${HOST}:${PORT}`}`);
  } catch {
    return send(res, 400, 'Bad request');
  }
  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    return send(res, 400, 'Bad request');
  }

  res.on('finish', () => {
    if (VERBOSE) log(`${req.method} ${url.pathname}${url.search} -> ${res.statusCode} (${Date.now() - started}ms)`);
  });

  // CORS for API calls made from a different local port, if ever needed
  if (pathname.startsWith('/api/')) {
    pathname = pathname.slice(4) || '/';
  }

  const wantsRsc =
    String(req.headers.rsc || '') === '1' ||
    url.searchParams.has('_rsc') ||
    String(req.headers['next-router-prefetch'] || '') === '1';

  try {
    if (wantsRsc && (req.method === 'GET' || req.method === 'HEAD')) {
      return serveRsc(req, res, pathname);
    }

    if (isApiRequest(req, pathname, url.searchParams)) {
      return await handleApi(req, res, pathname, url.searchParams);
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return send(res, 405, 'Method Not Allowed');
    }

    // exact file
    const direct = resolveStatic(pathname);
    if (!direct) return send(res, 400, 'Bad request');

    if (exists(direct)) {
      return sendFile(req, res, direct);
    }

    // directory index
    if (pathname.endsWith('/')) {
      const index = path.join(direct, 'index.html');
      if (exists(index)) {
        if (req.method === 'HEAD') return sendFile(req, res, index, { headers: NEXT_HTML_HEADERS });
        return sendHtmlStreamed(req, res, index, NEXT_HTML_HEADERS);
      }
      return sendFile(req, res, notFoundPage(), { status: 404 });
    }

    // /path -> /path/ (Next.js trailing-slash redirect)
    const asDirIndex = path.join(direct, 'index.html');
    if (isDir(direct) && exists(asDirIndex)) {
      const location = pathname + '/' + url.search;
      res.writeHead(308, { location });
      return res.end();
    }

    // /path.html
    if (exists(direct + '.html')) return sendFile(req, res, direct + '.html');

    // unknown route -> custom 404 page
    return sendFile(req, res, notFoundPage(), { status: 404 });
  } catch (e) {
    console.error('[server] error', e);
    if (!res.headersSent) send(res, 500, 'Internal Server Error');
    else res.end();
  }
}

const server = http.createServer((req, res) => {
  handle(req, res);
});

server.listen(PORT, HOST, () => {
  const url = `http://${HOST}:${PORT}`;
  console.log(`\n  Care Guide local replica running at ${url}\n`);
  console.log(`  site root : ${SITE}`);
  console.log(`  data dir  : ${DATA}`);
  console.log(`  routes    : ${countRoutes()} pages, ${countRsc()} RSC payloads\n`);
});

function countRoutes() {
  let n = 0;
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) {
        if (e.name === '_next' || e.name === 'media' || e.name === '_rsc' || e.name === 'assets') continue;
        walk(p);
      } else if (e.name === 'index.html') n++;
    }
  };
  walk(SITE);
  return n;
}

function countRsc() {
  let n = 0;
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name === 'index.txt') n++;
    }
  };
  try {
    walk(path.join(SITE, '_rsc'));
  } catch {}
  return n;
}
