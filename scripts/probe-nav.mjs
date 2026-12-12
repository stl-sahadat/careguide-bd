import puppeteer from 'puppeteer-core';
const browser = await puppeteer.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true, userDataDir: process.cwd() + '/.recon/probe-profile',
  args: ['--no-sandbox','--disable-gpu','--disable-crashpad','--disable-breakpad','--no-first-run'],
});
const page = await browser.newPage();
await page.setViewport({width:1440,height:1000});
page.on('request', r => {
  const u = r.url();
  if (u.includes('_rsc') || r.headers()['rsc']) {
    console.log('REQ', r.method(), r.resourceType(), u.slice(0,120));
    console.log('  headers:', JSON.stringify({rsc:r.headers()['rsc'], prefetch:r.headers()['next-router-prefetch'], state:(r.headers()['next-router-state-tree']||'').slice(0,80)}));
  }
});
page.on('response', async r => {
  const u = r.url();
  if (u.includes('_rsc')) console.log('RES', r.status(), r.headers()['content-type'], u.slice(0,100));
});
await page.goto('https://careguidebd.com/', {waitUntil:'networkidle2', timeout:60000});
await new Promise(r=>setTimeout(r,1500));
// hover to trigger prefetch
const link = await page.$('a[href="/about/"]');
if (link) { await link.hover(); await new Promise(r=>setTimeout(r,2500)); }
console.log('--- clicking ---');
await Promise.all([page.waitForNavigation({timeout:30000}).catch(()=>{}), page.click('a[href="/about/"]')]);
await new Promise(r=>setTimeout(r,2500));
console.log('URL now:', page.url());
await browser.close();
