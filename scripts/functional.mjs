#!/usr/bin/env node
/**
 * Functional checks beyond the per-route smoke test:
 *   - multi-step client-side navigation and browser back/forward
 *   - newsletter subscription (footer form)
 *   - local demo login -> dashboard
 *   - custom 404 for unknown routes
 *   - router prefetch settles (no request loop)
 */
import puppeteer from 'puppeteer-core';
import fs from 'node:fs/promises';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const BASE = process.env.LOCAL_ORIGIN || 'http://127.0.0.1:3000';
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  userDataDir: path.join(ROOT, '.recon', 'functional-profile'),
  args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--no-first-run',
         '--disable-crashpad', '--disable-breakpad'],
});

const results = {};
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900 });

/* 1. multi-step client navigation */
{
  await page.goto(BASE + '/', { waitUntil: 'networkidle2' });
  await page.evaluate(() => (window.__spa = true));
  const steps = [];
  const go = async (href, expectPath) => {
    await page.evaluate((h) => {
      const a = document.querySelector(`a[href="${h}"]`);
      if (a) a.click();
    }, href);
    await page.waitForFunction((p) => location.pathname === p, { timeout: 20000 }, expectPath);
    await new Promise((r) => setTimeout(r, 700));
    steps.push({
      path: await page.evaluate(() => location.pathname),
      sameDoc: await page.evaluate(() => window.__spa === true),
      h1: await page.evaluate(() => document.querySelector('h1')?.innerText?.trim().slice(0, 60) || null),
    });
  };
  await go('/about/', '/about/');
  await go('/blog/', '/blog/');
  await go('/blog/how-to-choose-a-bpo-partner-in-bangladesh/', '/blog/how-to-choose-a-bpo-partner-in-bangladesh/');
  await page.goBack({ waitUntil: 'domcontentloaded' });
  await new Promise((r) => setTimeout(r, 800));
  steps.push({ back: await page.evaluate(() => location.pathname), sameDoc: await page.evaluate(() => window.__spa === true) });
  results.clientNavigation = steps;
}

/* 2. newsletter */
{
  await page.goto(BASE + '/', { waitUntil: 'networkidle2' });
  const info = await page.evaluate(() => {
    const form = [...document.querySelectorAll('form')].find((f) => f.querySelector('input[type="email"]'));
    if (!form) return { error: 'no newsletter form' };
    const input = form.querySelector('input[type="email"]');
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set;
    setter.call(input, 'newsletter@example.com');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    form.dispatchEvent(new Event('focusin', { bubbles: true }));
    return { found: true };
  });
  await new Promise((r) => setTimeout(r, 900));
  const clicked = await page.evaluate(() => {
    const form = [...document.querySelectorAll('form')].find((f) => f.querySelector('input[type="email"]'));
    const btn = [...form.querySelectorAll('button')].find((b) => /subscribe/i.test(b.innerText));
    if (!btn) return false;
    btn.click();
    return true;
  });
  await new Promise((r) => setTimeout(r, 1800));
  const toast = await page.evaluate(() =>
    [...document.querySelectorAll('[class*="toast"], [role="status"], [role="alert"]')]
      .map((n) => n.innerText.trim()).filter(Boolean).slice(0, 3)
  );
  results.newsletter = { ...info, clicked, toast };
}

/* 3. local demo login */
{
  await page.goto(BASE + '/login/', { waitUntil: 'networkidle2' });
  const filled = await page.evaluate(() => {
    const form = document.querySelector('form');
    if (!form) return { error: 'no form' };
    const inputs = [...form.querySelectorAll('input')];
    const email = inputs.find((i) => i.type === 'email');
    const pass = inputs.find((i) => i.type === 'password');
    const set = (el, v) => {
      const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set;
      setter.call(el, v);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      el.dispatchEvent(new Event('blur', { bubbles: true }));
    };
    if (email) set(email, 'admin@careguidebd.com');
    if (pass) set(pass, 'demo-password');
    form.dispatchEvent(new Event('focusin', { bubbles: true }));
    return { email: !!email, pass: !!pass };
  });
  await new Promise((r) => setTimeout(r, 1200));
  const submitted = await page.evaluate(() => {
    const form = document.querySelector('form');
    const btn = [...form.querySelectorAll('button')].find((b) => /sign in|login/i.test(b.innerText));
    if (!btn) return false;
    btn.click();
    return true;
  });
  await new Promise((r) => setTimeout(r, 2500));
  results.login = {
    filled,
    submitted,
    path: await page.evaluate(() => location.pathname),
    token: await page.evaluate(() => {
      for (const k of Object.keys(localStorage)) if (/token/i.test(k)) return k;
      return null;
    }),
  };
}

/* 4. 404 */
{
  const res = await page.goto(BASE + '/definitely-not-a-real-page/', { waitUntil: 'domcontentloaded' });
  results.notFound = {
    status: res.status(),
    title: await page.title(),
    h1: await page.evaluate(() => document.querySelector('h1')?.innerText?.trim().slice(0, 60) || null),
  };
}

/* 5. prefetch settles */
{
  const page2 = await browser.newPage();
  await page2.setViewport({ width: 1440, height: 900 });
  let rscCount = 0;
  page2.on('request', (r) => { if (r.url().includes('_rsc')) rscCount++; });
  await page2.goto(BASE + '/', { waitUntil: 'networkidle2' });
  await new Promise((r) => setTimeout(r, 2000));
  const afterLoad = rscCount;
  await new Promise((r) => setTimeout(r, 4000));
  results.prefetch = { afterLoad, afterIdle: rscCount, settled: rscCount === afterLoad };
  await page2.close();
}

await browser.close();
await fs.writeFile(path.join(ROOT, '.recon', 'functional.json'), JSON.stringify(results, null, 2));
console.log(JSON.stringify(results, null, 2));
