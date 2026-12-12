#!/usr/bin/env node
/**
 * Visual verification: screenshot every route on the live site and on the local
 * reproduction, then compare pixels.
 *
 * Comparison is done on raw RGBA buffers (a small PNG decoder lives below), so
 * no native image tooling is required. Each route is sampled at three scroll
 * positions; motion and transitions are frozen first so the two captures are
 * comparable.
 *
 * Usage: node scripts/compare.mjs [--routes /a/,/b/] [--live-only]
 */
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const RECON = path.join(ROOT, '.recon');
const OUT = path.join(RECON, 'visual');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const LOCAL = process.env.LOCAL_ORIGIN || 'http://127.0.0.1:3000';
const LIVE = 'https://careguidebd.com';

const argv = process.argv.slice(2);
const routesArg = argv.includes('--routes') ? argv[argv.indexOf('--routes') + 1] : null;
const viewport = (() => {
  const v = process.env.VIEWPORT;
  if (v && /^\d+x\d+$/.test(v)) {
    const [w, h] = v.split('x').map(Number);
    return { width: w, height: h };
  }
  return { width: 1440, height: 900 };
})();

/* ------------------------- minimal PNG decoder ------------------------- */

function decodePng(buf) {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('not a png');
  let pos = 8;
  let width = 0, height = 0, bitDepth = 8, colorType = 6, interlace = 0;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    pos += 12 + len;
  }
  if (bitDepth !== 8 || interlace !== 0 || (colorType !== 2 && colorType !== 6)) {
    throw new Error(`unsupported png: depth=${bitDepth} color=${colorType} interlace=${interlace}`);
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  const out = Buffer.alloc(width * height * 4);
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    const filter = raw[rowStart];
    const line = raw.subarray(rowStart + 1, rowStart + 1 + stride);
    const cur = Buffer.alloc(stride);
    for (let x = 0; x < stride; x++) {
      const rawv = line[x];
      const a = x >= bpp ? cur[x - bpp] : 0;
      const b = prev[x];
      const c = x >= bpp ? prev[x - bpp] : 0;
      let v;
      switch (filter) {
        case 0: v = rawv; break;
        case 1: v = rawv + a; break;
        case 2: v = rawv + b; break;
        case 3: v = rawv + ((a + b) >> 1); break;
        case 4: {
          const p = a + b - c;
          const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
          v = rawv + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
          break;
        }
        default: throw new Error('bad filter ' + filter);
      }
      cur[x] = v & 0xff;
    }
    for (let x = 0; x < width; x++) {
      const s = x * bpp, d = (y * width + x) * 4;
      out[d] = cur[s];
      out[d + 1] = cur[s + 1];
      out[d + 2] = cur[s + 2];
      out[d + 3] = bpp === 4 ? cur[s + 3] : 255;
    }
    prev = cur;
  }
  return { width, height, data: out };
}

function diffImages(a, b, threshold = 12) {
  const w = Math.min(a.width, b.width);
  const h = Math.min(a.height, b.height);
  let changed = 0;
  let maxDelta = 0;
  let minX = Infinity, minY = Infinity, maxX = -1, maxY = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const ia = (y * a.width + x) * 4;
      const ib = (y * b.width + x) * 4;
      const dr = Math.abs(a.data[ia] - b.data[ib]);
      const dg = Math.abs(a.data[ia + 1] - b.data[ib + 1]);
      const db = Math.abs(a.data[ia + 2] - b.data[ib + 2]);
      const d = Math.max(dr, dg, db);
      if (d > maxDelta) maxDelta = d;
      if (d > threshold) {
        changed++;
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }
  const total = w * h;
  return {
    widthMismatch: a.width !== b.width,
    heightMismatch: a.height !== b.height,
    total,
    changed,
    ratio: total ? changed / total : 0,
    maxDelta,
    bbox: maxX >= 0 ? { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 } : null,
  };
}

/* ------------------------------ browser ------------------------------- */

const FREEZE_CSS = `
  *, *::before, *::after {
    animation: none !important;
    transition: none !important;
    caret-color: transparent !important;
  }
  html { scroll-behavior: auto !important; }
`;

async function freeze(page) {
  await page.evaluate(() => {
    try { document.getAnimations().forEach((a) => { try { a.cancel(); } catch {} }); } catch {}
    document.querySelectorAll('.swiper, .owl-carousel').forEach((el) => {
      const sw = el.swiper;
      if (sw) {
        try {
          sw.autoplay?.stop();
          if (sw.autoplay) sw.autoplay.running = false;
          if (sw.autoplay?.timeout) clearTimeout(sw.autoplay.timeout);
          sw.allowSlideNext = false;
          sw.allowSlidePrev = false;
          sw.slideTo(0, 0, false);
        } catch {}
      }
      el.querySelectorAll('.swiper-wrapper').forEach((w) => {
        w.style.setProperty('transform', 'translate3d(0px, 0px, 0px)', 'important');
        w.style.setProperty('transition-duration', '0ms', 'important');
      });
    });
    document.querySelectorAll('[class*="bounce-animate"], [class*="float-"]').forEach((el) => {
      el.style.setProperty('animation', 'none', 'important');
      el.style.setProperty('transform', 'none', 'important');
    });
    for (const v of document.querySelectorAll('video')) { try { v.pause(); v.currentTime = 0; } catch {} }
  });
  await new Promise((r) => setTimeout(r, 120));
}

async function settle(page) {
  await page.evaluate(() => {
    try { document.getAnimations().forEach((a) => { try { a.cancel(); } catch {} }); } catch {}
  });
  await page.evaluate(async () => {
    // force lazy content to load, then return to the top
    const step = 600;
    for (let y = 0; y < document.body.scrollHeight; y += step) {
      window.scrollTo(0, y);
      await new Promise((r) => setTimeout(r, 40));
    }
    window.scrollTo(0, 0);
    await new Promise((r) => setTimeout(r, 150));
    for (const v of document.querySelectorAll('video')) {
      try { v.pause(); v.currentTime = 0; } catch {}
    }
  });
  try {
    await page.evaluate(() => document.fonts && document.fonts.ready);
  } catch {}
  await page.evaluate(() => {
    try { document.getAnimations().forEach((a) => { try { a.cancel(); } catch {} }); } catch {}
  });
  await new Promise((r) => setTimeout(r, 700));
}

async function capture(browser, base, route, tag) {
  const page = await browser.newPage();
  await page.setViewport(viewport);
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  await page.goto(base + route, { waitUntil: 'networkidle2', timeout: 60000 });
  await page.addStyleTag({ content: FREEZE_CSS }).catch(() => {});
  await settle(page);

  const meta = await page.evaluate(() => ({
    scrollHeight: document.body.scrollHeight,
    title: document.title,
    text: document.body.innerText.replace(/\s+/g, ' ').trim().slice(0, 400),
    links: document.querySelectorAll('a[href]').length,
    imgs: document.querySelectorAll('img').length,
  }));

  const shots = [];
  const maxScroll = Math.max(0, meta.scrollHeight - viewport.height);
  for (const frac of [0, 0.5, 1]) {
    const y = Math.round(maxScroll * frac);
    await page.evaluate((yy) => window.scrollTo(0, yy), y);
    await new Promise((r) => setTimeout(r, 400));
    await freeze(page);
    if (process.env.MASK) {
      // hide inherently time-dependent widgets (JS carousels) on both sides
      await page.evaluate((sel) => {
        document.querySelectorAll(sel).forEach((el) => { el.style.setProperty('visibility', 'hidden', 'important'); });
      }, process.env.MASK);
    }
    if (process.env.DEBUG_FREEZE) {
      const dbg = await page.evaluate(() => {
        const sw = document.querySelector('.swiper');
        return {
          scrollY: window.scrollY,
          wrapper: sw?.querySelector('.swiper-wrapper')?.style.transform ?? null,
          cards: sw ? [...sw.querySelectorAll('.swiper-slide')].map((s) => Math.round(s.getBoundingClientRect().x)) : null,
          anims: document.getAnimations().length,
          text: document.body.innerText.replace(/\s+/g, ' ').slice(0, 400),
          imgs: [...document.querySelectorAll('img')].slice(0, 12).map((i) => [i.currentSrc.split('/').pop(), i.naturalWidth]),
        };
      });
      console.log('   freeze', frac, JSON.stringify(dbg));
    }
    const buf = await page.screenshot({ type: 'png', captureBeyondViewport: false });
    const file = path.join(OUT, `${tag}${route.replace(/\//g, '_') || '_root'}-${frac}.png`);
    await fsp.writeFile(file, buf);
    shots.push({ frac, y, file });
  }
  await page.close();
  return { meta, shots };
}

/* ------------------------------- main -------------------------------- */

async function main() {
await fsp.mkdir(OUT, { recursive: true });
const SITE = path.join(ROOT, 'site');

function listRoutes() {
  const out = [];
  const walk = (dir, prefix) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (['_next', 'media', '_rsc', 'assets', 'mock-data'].includes(e.name)) continue;
        walk(p, prefix + '/' + e.name);
      } else if (e.name === 'index.html') {
        out.push(prefix + '/');
      }
    }
  };
  walk(SITE, '');
  return out.filter((r) => r !== '/404/').sort();
}

let routes = listRoutes();
if (routesArg) {
  const want = new Set(routesArg.split(',').map((s) => s.trim()).filter(Boolean));
  routes = routes.filter((r) => want.has(r));
}

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  userDataDir: path.join(RECON, 'compare-profile'),
  args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--no-first-run',
         '--disable-crashpad', '--disable-breakpad', '--force-device-scale-factor=1',
         '--hide-scrollbars'],
});

const report = [];
for (const route of routes) {
  process.stdout.write(`[compare] ${route} ... `);
  try {
    const live = await capture(browser, LIVE, route, 'live');
    const local = await capture(browser, LOCAL, route, 'local');
    const entries = [];
    for (let i = 0; i < 3; i++) {
      const a = decodePng(await fsp.readFile(live.shots[i].file));
      const b = decodePng(await fsp.readFile(local.shots[i].file));
      entries.push({ frac: [0, 0.5, 1][i], ...diffImages(a, b) });
    }
    const worst = entries.reduce((m, e) => (e.ratio > m.ratio ? e : m), entries[0]);
    const row = {
      route,
      titleMatch: live.meta.title === local.meta.title,
      textMatch: live.meta.text === local.meta.text,
      scroll: [live.meta.scrollHeight, local.meta.scrollHeight],
      imgs: [live.meta.imgs, local.meta.imgs],
      links: [live.meta.links, local.meta.links],
      worst,
      entries,
    };
    report.push(row);
    console.log(
      `ratio=${(worst.ratio * 100).toFixed(3)}% bbox=${worst.bbox ? `${worst.bbox.w}x${worst.bbox.h}@${worst.bbox.x},${worst.bbox.y}` : '-'} title=${row.titleMatch} text=${row.textMatch} h=${row.scroll.join('/')}`
    );
  } catch (e) {
    report.push({ route, error: String(e).slice(0, 300) });
    console.log('ERROR', String(e).slice(0, 200));
  }
}

await browser.close();
await fsp.writeFile(path.join(RECON, 'visual-report.json'), JSON.stringify(report, null, 2));

const ok = report.filter((r) => !r.error);
const perfect = ok.filter((r) => r.worst.ratio === 0 && r.titleMatch && r.textMatch && r.scroll[0] === r.scroll[1]);
const near = ok.filter((r) => r.worst.ratio > 0 && r.worst.ratio < 0.005);
const off = ok.filter((r) => r.worst.ratio >= 0.005);
console.log(`\nVISUAL: ${ok.length} compared | identical ${perfect.length} | <0.5% ${near.length} | >=0.5% ${off.length} | errors ${report.length - ok.length}`);
for (const r of off) console.log(`  ! ${r.route} ratio=${(r.worst.ratio * 100).toFixed(2)}% title=${r.titleMatch} text=${r.textMatch} h=${r.scroll.join('/')}`);
}

export { decodePng, diffImages };

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
