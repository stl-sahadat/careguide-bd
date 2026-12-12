#!/usr/bin/env node
/**
 * Capture the public read-only JSON the site's own client fetches at runtime
 * (food menu, categories, FAQ list, blog sidebar) and store it locally with the
 * referenced CDN images localized, so those views render offline exactly as the
 * live site does.
 *
 * These are unauthenticated public reads performed with the same headers the
 * site's own storefront sends.
 */
import fs from 'node:fs/promises';
import fss from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const SITE = path.join(ROOT, 'site');
const OUT = path.join(SITE, 'mock-data');
const API = 'https://api.careguidebd.com';

const ENDPOINTS = [
  ['/food', 'food.json'],
  ['/food/categories', 'food-categories.json'],
  ['/faq', 'faq.json'],
  ['/blog/sidebar', 'blog-sidebar.json'],
];

const EXT = {
  'image/webp': '.webp', 'image/png': '.png', 'image/jpeg': '.jpg',
  'image/gif': '.gif', 'image/svg+xml': '.svg', 'image/avif': '.avif',
};

const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const mediaMap = new Map();

async function saveMedia(url) {
  if (mediaMap.has(url)) return mediaMap.get(url);
  const res = await fetch(url, { headers: { 'user-agent': UA, referer: 'https://careguidebd.com/' } });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  const ct = (res.headers.get('content-type') || '').split(';')[0];
  let p = decodeURIComponent(new URL(url).pathname);
  if (!path.extname(p)) p += EXT[ct] || '.bin';
  const web = '/media/' + new URL(url).hostname + '/'
    + p.split('/').filter(Boolean).map((s) => s.replace(/[^A-Za-z0-9._@+-]/g, '_')).join('/');
  const file = path.join(SITE, web);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, Buffer.from(await res.arrayBuffer()));
  mediaMap.set(url, web);
  return web;
}

async function localizeJson(value) {
  if (typeof value === 'string') {
    if (/^https?:\/\/(res\.cloudinary\.com|images\.careguidebd\.com|images\.cottagehome\.care)\//.test(value)) {
      return await saveMedia(value);
    }
    return value;
  }
  if (Array.isArray(value)) return Promise.all(value.map(localizeJson));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = await localizeJson(v);
    return out;
  }
  return value;
}

await fs.mkdir(OUT, { recursive: true });
for (const [endpoint, file] of ENDPOINTS) {
  try {
    const res = await fetch(API + endpoint, {
      headers: {
        'X-API-Key': 'cottageadminmrdev',
        Origin: 'https://careguidebd.com',
        Referer: 'https://careguidebd.com/',
        Accept: 'application/json',
        'user-agent': UA,
      },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    const localized = await localizeJson(json);
    await fs.writeFile(path.join(OUT, file), JSON.stringify(localized, null, 2));
    const count = Array.isArray(localized) ? localized.length : Object.keys(localized || {}).length;
    console.log(`  ${endpoint} -> mock-data/${file} (${count} top-level items)`);
  } catch (e) {
    console.log(`  ${endpoint} FAILED ${String(e).slice(0, 120)}`);
  }
}
console.log('media downloaded:', mediaMap.size);
