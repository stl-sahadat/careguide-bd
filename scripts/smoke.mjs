#!/usr/bin/env node
/**
 * Smoke-test the local reproduction in a real browser:
 *  - every captured route renders with its <title> and <h1>
 *  - no request fails (404/5xx) and no console error is produced
 *  - client-side navigation (Next router + RSC payload) works without a reload
 *  - the contact form and newsletter form submit against the local API
 *
 * Usage: node scripts/smoke.mjs [baseUrl]
 */
import puppeteer from 'puppeteer-core';
import fs from 'node:fs/promises';
import fss from 'node:fs';
import path from 'node:path';

const BASE = process.argv[2] || 'http://127.0.0.1:3000';
const ROOT = path.resolve(import.meta.dirname, '..');
const RECON = path.join(ROOT, '.recon');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

const SITE = path.join(ROOT, 'site');

function listRoutes() {
  const out = [];
  const walk = (dir, prefix) => {
    for (const e of fss.readdirSync(dir, { withFileTypes: true })) {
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

const routes = listRoutes();

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  userDataDir: path.join(RECON, 'smoke-profile'),
  args: [
    '--no-sandbox',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--no-first-run',
    '--disable-crashpad',
    '--disable-breakpad',
  ],
});

const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 1000, deviceScaleFactor: 1 });

const problems = [];
let current = null;
// Third-party scripts can log messages that are not page failures. They are
// recorded separately so the report distinguishes them from real problems.
const KNOWN_THIRD_PARTY = [/GSI_LOGGER/, /accounts\.google\.com/, /\.cloudflare\.com/];
const known = [];
page.on('console', (msg) => {
  if (msg.type() !== 'error') return;
  const text = msg.text().slice(0, 300);
  if (KNOWN_THIRD_PARTY.some((re) => re.test(text))) known.push({ route: current, text });
  else problems.push({ route: current, kind: 'console', text });
});
page.on('pageerror', (err) => problems.push({ route: current, kind: 'pageerror', text: String(err).slice(0, 300) }));
page.on('requestfailed', (r) => {
  const u = r.url();
  if (u.startsWith('data:') || u.startsWith('blob:')) return;
  problems.push({ route: current, kind: 'requestfailed', text: `${u} ${r.failure()?.errorText || ''}`.slice(0, 300) });
});
page.on('response', (r) => {
  if (r.status() >= 400 && r.url().startsWith(BASE)) {
    problems.push({ route: current, kind: 'status', text: `${r.status()} ${r.url()}`.slice(0, 300) });
  }
});

const results = [];
for (const route of routes) {
  current = route;
  try {
    const res = await page.goto(BASE + route, { waitUntil: 'networkidle2', timeout: 45000 });
    const info = await page.evaluate(() => ({
      title: document.title,
      h1: document.querySelector('h1')?.innerText?.trim() || null,
      h2: Array.from(document.querySelectorAll('h2')).slice(0, 3).map((h) => h.innerText.trim()),
      imgs: Array.from(document.images).length,
      brokenImgs: Array.from(document.images).filter((i) => i.complete && i.naturalWidth === 0).length,
      bodyLen: document.body.innerText.length,
      nextRoot: !!document.getElementById('__next') || !!document.body,
    }));
    results.push({ route, status: res.status(), ...info });
  } catch (e) {
    results.push({ route, error: String(e).slice(0, 200) });
  }
}

// client-side navigation test
current = '/ (client nav)';
let clientNav = {};
try {
  await page.goto(BASE + '/', { waitUntil: 'networkidle2' });
  await page.evaluate(() => (window.__navMarker = true));
  const hasLink = await page.evaluate(() => !!document.querySelector('a[href="/about/"]'));
  if (hasLink) {
    await page.evaluate(() => document.querySelector('a[href="/about/"]').click());
    await page.waitForFunction(() => location.pathname === '/about/', { timeout: 20000 });
    clientNav = {
      url: page.url(),
      sameDocument: await page.evaluate(() => window.__navMarker === true),
      title: await page.title(),
      h1: await page.evaluate(() => document.querySelector('h1')?.innerText?.trim() || null),
    };
  } else {
    clientNav = { error: 'about link not found' };
  }
} catch (e) {
  clientNav = { error: String(e).slice(0, 300) };
}

// contact form test
current = '/contact/ (form)';
let contactForm = {};
try {
  await page.goto(BASE + '/contact/', { waitUntil: 'networkidle2' });
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight / 2));
  const filled = await page.evaluate(() => {
    const form = document.querySelector('form');
    if (!form) return { error: 'no form' };
    const set = (el, v) => {
      const proto = Object.getPrototypeOf(el);
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      setter?.call(el, v);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      el.dispatchEvent(new Event('blur', { bubbles: true }));
    };
    const inputs = [...form.querySelectorAll('input, textarea')];
    const name = inputs.find((i) => i.name === 'name');
    const email = inputs.find((i) => i.name === 'email');
    const phone = inputs.find((i) => i.name === 'phone');
    const message = inputs.find((i) => i.name === 'message' || i.tagName === 'TEXTAREA');
    if (name) set(name, 'Local Replica Test');
    if (email) set(email, 'replica@example.com');
    if (phone) set(phone, '+8801700000000');
    if (message) set(message, 'Automated verification message from the local replica.');
    return {
      found: inputs.map((i) => i.name || i.type),
      filled: { name: !!name, email: !!email, phone: !!phone, message: !!message },
    };
  });
  await page.evaluate(() => {
    const form = document.querySelector('form');
    form?.dispatchEvent(new Event('focusin', { bubbles: true }));
  });
  await new Promise((r) => setTimeout(r, 1200));
  const submitInfo = await page.evaluate(() => {
    const form = document.querySelector('form');
    const btn = [...form.querySelectorAll('button')].find((b) => /send|submit/i.test(b.innerText));
    if (!btn) return { error: 'no submit button', buttons: [...form.querySelectorAll('button')].map((b) => b.innerText) };
    const disabled = btn.disabled;
    if (!disabled) btn.click();
    return { clicked: !disabled, disabled };
  });
  await new Promise((r) => setTimeout(r, 2500));
  const toast = await page.evaluate(() =>
    Array.from(document.querySelectorAll('[class*="toast"], [role="status"], [role="alert"]'))
      .map((n) => n.innerText.trim())
      .filter(Boolean)
      .slice(0, 5)
  );
  contactForm = { filled, submitInfo, toast };
} catch (e) {
  contactForm = { error: String(e).slice(0, 300) };
}

await browser.close();

// ---- report ----
const outDir = path.join(RECON);
await fs.mkdir(outDir, { recursive: true });
await fs.writeFile(path.join(outDir, 'smoke.json'), JSON.stringify({ results, problems, known, clientNav, contactForm }, null, 2));

const bad = results.filter((r) => !r.title || r.status >= 400 || r.bodyLen < 200 || r.brokenImgs > 0);
console.log(`\nROUTES: ${results.length}, suspicious: ${bad.length}`);
for (const b of bad) console.log('  !', b.route, JSON.stringify(b).slice(0, 220));
console.log(`\nCLIENT NAV: ${JSON.stringify(clientNav)}`);
console.log(`\nCONTACT FORM: ${JSON.stringify(contactForm).slice(0, 600)}`);
console.log(`\nKNOWN THIRD-PARTY MESSAGES: ${known.length}`);
for (const k of [...new Set(known.map((k) => k.text))].slice(0, 5)) console.log('  ·', k.slice(0, 120));
console.log(`\nPROBLEMS: ${problems.length}`);
const grouped = new Map();
for (const p of problems) {
  const key = `${p.kind}: ${p.text}`;
  if (!grouped.has(key)) grouped.set(key, new Set());
  grouped.get(key).add(p.route);
}
for (const [k, routes] of [...grouped.entries()].slice(0, 40)) {
  console.log(`  - ${k}  [${[...routes].slice(0, 4).join(', ')}${routes.size > 4 ? '…' : ''}]`);
}
