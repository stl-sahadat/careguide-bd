/**
 * Cloudflare Pages Worker for Care Guide BD (careguidebd.com reproduction).
 * Mirrors server.mjs routing, RSC/_tree prefetch payloads, mock-data reads,
 * trailing-slash 308 redirects, and local demo auth/form API stubs.
 */

const CORS_HEADERS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': '*',
};

const RSC_CONTENT_TYPE = 'text/x-component; charset=utf-8';

const NEXT_HTML_HEADERS = {
  vary: 'rsc, next-router-state-tree, next-router-prefetch, next-router-segment-prefetch',
  'x-nextjs-cache': 'HIT',
  'x-nextjs-prerender': '1',
  'x-nextjs-stale-time': '300',
};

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

const MOCK_FILES = {
  '/faq': '/mock-data/faq.json',
  '/blog/sidebar': '/mock-data/blog-sidebar.json',
  '/food': '/mock-data/food.json',
  '/food/categories': '/mock-data/food-categories.json',
};

function jsonResponse(status, obj) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...CORS_HEADERS,
    },
  });
}

function base64UrlEncode(str) {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function mockJwt(claims) {
  const now = Math.floor(Date.now() / 1000);
  return [
    base64UrlEncode(JSON.stringify({ alg: 'none', typ: 'JWT' })),
    base64UrlEncode(JSON.stringify({ ...claims, iat: now, exp: now + 86400 })),
    'edge-demo',
  ].join('.');
}

function isApiRequest(request, pathname, searchParams) {
  const m = request.method.toUpperCase();
  if (m !== 'GET' && m !== 'HEAD') return true;
  if (request.headers.get('x-api-key')) return true;

  const accept = request.headers.get('accept') || '';
  if (accept.includes('text/html')) return false;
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

async function handleApi(request, env, origin, pathname) {
  const p = pathname.replace(/\/$/, '') || '/';
  const method = request.method.toUpperCase();

  if (method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  let body = {};
  if (method !== 'GET' && method !== 'HEAD') {
    const raw = await request.text().catch(() => '');
    const ct = request.headers.get('content-type') || '';
    if (raw) {
      if (ct.includes('application/json')) {
        try {
          body = JSON.parse(raw);
        } catch {
          return jsonResponse(400, { success: false, message: 'Invalid JSON body' });
        }
      } else if (ct.includes('application/x-www-form-urlencoded')) {
        body = Object.fromEntries(new URLSearchParams(raw));
      } else {
        body = { raw };
      }
    }
  }

  if (p === '/contact' && method === 'POST') {
    if (!body.email || !body.name) {
      return jsonResponse(400, { success: false, message: 'Name and email are required.' });
    }
    console.log(JSON.stringify({ event: 'contact_submission', email: body.email }));
    return jsonResponse(200, {
      success: true,
      message: 'Your message has been sent successfully!',
      count: 1,
    });
  }

  if (p === '/mailing' && method === 'POST') {
    if (!body.email) {
      return jsonResponse(400, { success: false, message: 'Email is required.' });
    }
    console.log(JSON.stringify({ event: 'mailing_subscription', email: body.email }));
    return jsonResponse(200, { success: true, message: 'Subscription successful!', count: 1 });
  }

  if (p === '/auth/login' && method === 'POST') {
    if (!body.email || !body.password) {
      return jsonResponse(400, { success: false, message: 'Email and password are required.' });
    }
    const claims = {
      email: body.email,
      name: String(body.email).split('@')[0],
      picture: '',
      role: 'Admin',
    };
    return jsonResponse(200, { token: mockJwt(claims), ...claims, localDemo: true });
  }

  if (p === '/auth/register' && method === 'POST') {
    const claims = {
      email: body.email || 'demo@localhost',
      name: body.name || 'Demo User',
      picture: '',
      role: 'Admin',
    };
    return jsonResponse(200, { token: mockJwt(claims), ...claims, localDemo: true });
  }

  if (p === '/auth/forgot-password' && method === 'POST') {
    return jsonResponse(200, {
      success: true,
      message: 'Demo mode: password reset email is not sent. Use any password to sign in.',
    });
  }

  if (p === '/auth/google' && method === 'POST') {
    return jsonResponse(501, {
      success: false,
      message: 'Google sign-in requires the production backend and is not available in this demo.',
    });
  }

  if (p === '/auth/me' && method === 'GET') {
    const token = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
    if (!token) return jsonResponse(401, { success: false, message: 'Unauthorized' });
    return jsonResponse(200, { success: true, role: 'admin' });
  }

  if (MOCK_FILES[p] && (method === 'GET' || method === 'HEAD')) {
    const res = await env.ASSETS.fetch(new Request(new URL(MOCK_FILES[p], origin).toString(), { method }));
    if (res.ok) {
      return new Response(res.body, {
        status: 200,
        headers: {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'no-store',
          ...CORS_HEADERS,
        },
      });
    }
    return jsonResponse(200, { success: true, data: [], count: 0 });
  }

  if (p === '/contact' && method === 'GET') {
    return jsonResponse(200, { success: true, contacts: [], count: 0 });
  }

  if (method === 'GET' || method === 'HEAD') {
    return jsonResponse(200, {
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

  return jsonResponse(200, { success: true, localDemo: true });
}

async function fetchStatic(env, origin, assetPath, method = 'GET') {
  return env.ASSETS.fetch(new Request(new URL(assetPath, origin).toString(), { method }));
}

async function serveRsc(request, env, origin, pathname) {
  const route = pathname.replace(/^\/+|\/+$/g, '');
  const prefix = route ? `/_rsc/${route}` : '/_rsc';
  const wantsTree = (request.headers.get('next-router-segment-prefetch') || '').length > 0;
  const candidates = wantsTree
    ? [`${prefix}/prefetch.txt`, `${prefix}/index.txt`]
    : [`${prefix}/index.txt`, `${prefix}/prefetch.txt`];

  for (const path of candidates) {
    const res = await fetchStatic(env, origin, path, request.method);
    if (res.ok) {
      return new Response(res.body, {
        status: 200,
        headers: {
          'content-type': RSC_CONTENT_TYPE,
          'cache-control': 'no-store, must-revalidate',
          ...NEXT_HTML_HEADERS,
        },
      });
    }
  }
  return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    let pathname;
    try {
      pathname = decodeURIComponent(url.pathname);
    } catch {
      return new Response('Bad request', { status: 400 });
    }

    if (pathname.startsWith('/api/')) {
      pathname = pathname.slice(4) || '/';
    }

    const method = request.method.toUpperCase();
    const wantsRsc =
      request.headers.get('rsc') === '1' ||
      url.searchParams.has('_rsc') ||
      request.headers.get('next-router-prefetch') === '1';

    if (wantsRsc && (method === 'GET' || method === 'HEAD')) {
      return serveRsc(request, env, url.origin, pathname);
    }

    if (isApiRequest(request, pathname, url.searchParams)) {
      return handleApi(request, env, url.origin, pathname);
    }

    if (method !== 'GET' && method !== 'HEAD') {
      return new Response('Method Not Allowed', { status: 405 });
    }

    // 1. Exact static file (pass original request for Range / conditional headers)
    if (!pathname.endsWith('/')) {
      const directRes = await env.ASSETS.fetch(request);
      if (directRes.ok || directRes.status === 206 || directRes.status === 304) {
        return directRes;
      }
      // Check /path/index.html -> 308 trailing-slash redirect
      const asDirIndex = await fetchStatic(env, url.origin, `${pathname}/index.html`, 'HEAD');
      if (asDirIndex.ok) {
        return Response.redirect(`${url.origin}${pathname}/${url.search}`, 308);
      }
      // Check /path.html
      const asHtml = await fetchStatic(env, url.origin, `${pathname}.html`, method);
      if (asHtml.ok) return asHtml;
    } else {
      const indexRes = await fetchStatic(env, url.origin, `${pathname}index.html`, method);
      if (indexRes.ok) {
        const headers = new Headers(indexRes.headers);
        for (const [k, v] of Object.entries(NEXT_HTML_HEADERS)) headers.set(k, v);
        headers.set('cache-control', 'public, max-age=0, must-revalidate');
        return new Response(indexRes.body, { status: 200, headers });
      }
    }

    // 2. Custom 404 page
    const notFound = await fetchStatic(env, url.origin, '/404/index.html', method);
    if (notFound.ok) {
      return new Response(notFound.body, {
        status: 404,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      });
    }
    return new Response('Not Found', { status: 404 });
  },
};
