#!/usr/bin/env node
/**
 * Offline proof: load pages while every request to a non-local origin is
 * blocked. A faithful reproduction must render without touching the network.
 */
import puppeteer from 'puppeteer-core';

const BASE = process.env.LOCAL_ORIGIN || 'http://127.0.0.1:3000';
const ROUTES = ['/', '/about/', '/service/', '/contact/', '/blog/', '/blog/how-to-choose-a-bpo-partner-in-bangladesh/', '/career/content-writer/', '/food-menu/', '/login/'];

const browser = await puppeteer.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
  userDataDir: '/tmp/cg-offline-profile',
  args: ['--no-sandbox', '--disable-gpu', '--disable-crashpad', '--disable-breakpad', '--no-first-run'],
});

const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900 });
await page.setRequestInterception(true);
const blocked = [];
page.on('request', (r) => {
  const u = r.url();
  if (u.startsWith(BASE) || u.startsWith('data:') || u.startsWith('blob:')) return r.continue();
  blocked.push(u);
  return r.abort();
});

let ok = 0;
for (const route of ROUTES) {
  const before = blocked.length;
  await page.goto(BASE + route, { waitUntil: 'networkidle2', timeout: 45000 }).catch(() => {});
  await new Promise((r) => setTimeout(r, 900));
  const info = await page.evaluate(() => ({
    h1: document.querySelector('h1')?.innerText?.trim().slice(0, 50) || null,
    text: document.body.innerText.length,
    broken: [...document.images].filter((i) => i.complete && i.naturalWidth === 0 && i.src.startsWith(location.origin)).length,
  }));
  const external = blocked.length - before;
  const pass = !!info.h1 && info.text > 200 && info.broken === 0;
  if (pass) ok++;
  console.log(`${pass ? 'PASS' : 'FAIL'} ${route.padEnd(52)} h1=${JSON.stringify(info.h1)} text=${info.text} brokenLocalImgs=${info.broken} blockedExternal=${external}`);
}

await browser.close();
console.log(`\n${ok}/${ROUTES.length} routes render fully offline`);
const hosts = [...new Set(blocked.map((u) => { try { return new URL(u).hostname; } catch { return u; } }))];
console.log('external hosts attempted:', hosts.length ? hosts.join(', ') : 'none');
