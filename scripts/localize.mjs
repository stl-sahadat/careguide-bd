#!/usr/bin/env node
/**
 * Localize the mirror: pull every third-party asset the site loads (fonts, image
 * CDNs, HLS videos) into ./site/media and rewrite all references, so the whole
 * reproduction runs with no external asset requests.
 *
 * Also rewrites the API base (https://api.careguidebd.com) to the local origin so
 * the public forms talk to the bundled mock API instead of production.
 */
import fs from 'node:fs/promises';
import fss from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const SITE = path.join(ROOT, 'site');
const RECON = path.join(ROOT, '.recon');

const TEXT_EXT = new Set(['.html', '.css', '.js', '.txt', '.json', '.webmanifest', '.svg', '.m3u8', '.map']);
const ASSET_HOSTS = new Set([
  'fonts.gstatic.com',
  'images.careguidebd.com',
  'images.cottagehome.care',
  'res.cloudinary.com',
  'videos.cottagehome.care',
]);

const EXT_BY_TYPE = {
  'image/webp': '.webp',
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/gif': '.gif',
  'image/svg+xml': '.svg',
  'image/avif': '.avif',
  'image/x-icon': '.ico',
  'font/woff2': '.woff2',
  'font/woff': '.woff',
  'font/ttf': '.ttf',
  'application/vnd.apple.mpegurl': '.m3u8',
  'application/x-mpegURL': '.m3u8',
  'video/mp2t': '.ts',
  'video/mp4': '.mp4',
};

const log = (...a) => console.log('[localize]', ...a);

function safeSeg(s) {
  return s.replace(/[^A-Za-z0-9._@+-]/g, '_');
}

function localPathFor(url, contentType) {
  const u = new URL(url);
  let p = decodeURIComponent(u.pathname);
  let ext = path.extname(p) || '.bin';
  if (ext === '.bin') {
    const base = (contentType || '').split(';')[0].trim();
    if (EXT_BY_TYPE[base]) ext = EXT_BY_TYPE[base];
  }
  if (!path.extname(p)) p += ext;
  const segs = p.split('/').filter(Boolean).map(safeSeg);
  const web = `/media/${u.hostname}/${segs.join('/')}`;
  return { web, file: path.join(SITE, web) };
}

async function listTextFiles(dir) {
  const out = [];
  for (const e of await fs.readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...(await listTextFiles(p)));
    else if (TEXT_EXT.has(path.extname(e.name))) out.push(p);
  }
  return out;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function downloadRaw(url, tries = 4) {
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, {
        headers: {
          'user-agent':
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const ct = res.headers.get('content-type') || '';
      const buf = Buffer.from(await res.arrayBuffer());
      return { buf, ct };
    } catch (e) {
      if (i === tries - 1) throw e;
      await sleep(300 * (i + 1));
    }
  }
}

async function download(url, dest) {
  const r = await downloadRaw(url);
  await fs.mkdir(path.dirname(dest), { recursive: true });
  await fs.writeFile(dest, r.buf);
  return r;
}

/** Download an HLS ladder: master -> variant playlists -> segments. */
async function downloadHls(url, map) {
  const { buf, ct } = await download(url, localPathFor(url, 'application/vnd.apple.mpegurl').file);
  const text = buf.toString('utf8');
  const base = new URL(url);
  const refs = [];
  for (const line of text.split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    refs.push(t);
  }
  for (const ref of refs) {
    const abs = new URL(ref, base).href;
    const isPlaylist = /\.m3u8(\?|$)/.test(abs);
    const { web, file } = localPathFor(abs, isPlaylist ? 'application/vnd.apple.mpegurl' : 'video/mp2t');
    map.set(abs, web);
    if (isPlaylist) await downloadHls(abs, map);
    else if (!fss.existsSync(file)) await download(abs, file);
  }
  // rewrite playlist bodies to local references
  let out = text;
  for (const [abs, lweb] of map) if (text.includes(abs)) out = out.split(abs).join(lweb);
  await fs.writeFile(localPathFor(url, 'application/vnd.apple.mpegurl').file, out);
  map.set(url, localPathFor(url, 'application/vnd.apple.mpegurl').web);
}

async function main() {
  const files = await listTextFiles(SITE);
  log('text files:', files.length);

  // 1. discover every third-party asset URL
  const urls = new Set();
  for (const f of files) {
    const s = await fs.readFile(f, 'utf8');
    for (const m of s.matchAll(/https?:\/\/[^\s"'`<>)\\]+/g)) {
      let u;
      try {
        u = new URL(m[0]);
      } catch {
        continue;
      }
      if (ASSET_HOSTS.has(u.hostname)) urls.add(m[0].replace(/[.,;]+$/, ''));
    }
  }
  log('third-party asset urls:', urls.size);

  // 2. seed map from already-captured manifest entries
  const map = new Map();
  try {
    const manifest = JSON.parse(await fs.readFile(path.join(RECON, 'manifest.json'), 'utf8'));
    for (const [orig, local] of Object.entries(manifest.assets)) {
      if (ASSET_HOSTS.has(new URL(orig).hostname)) map.set(orig, local);
    }
  } catch {}
  log('seeded local assets:', map.size);

  // 3. download anything missing
  let downloaded = 0;
  for (const url of urls) {
    if (map.has(url)) continue;
    try {
      if (/\.m3u8(\?|$)/.test(url)) {
        await downloadHls(url, map);
      } else {
        const { buf, ct } = await downloadRaw(url);
        const p = localPathFor(url, ct);
        await fs.mkdir(path.dirname(p.file), { recursive: true });
        await fs.writeFile(p.file, buf);
        map.set(url, p.web);
      }
      downloaded++;
      if (downloaded % 25 === 0) log('  downloaded', downloaded);
    } catch (e) {
      log('  FAILED', url, String(e).slice(0, 120));
    }
  }
  log('newly downloaded:', downloaded, 'mapped total:', map.size);

  // 4. reference rewriting is handled by scripts/render.mjs, which is aware of
  //    React Flight row framing. This script only fetches bytes.

  await fs.writeFile(
    path.join(RECON, 'localized-assets.json'),
    JSON.stringify(Object.fromEntries([...map.entries()].sort()), null, 2)
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
