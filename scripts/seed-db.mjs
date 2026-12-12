#!/usr/bin/env node
/**
 * Build data/db.json for the local API.
 *
 * Sources:
 *   - .recon/seed/jobs.json, employees.json, blogs.json  (captured from the
 *     site's own public read endpoints)
 *   - site/mock-data/{faq,food,food-categories}.json
 *   - article bodies extracted from the mirrored blog pages
 *   - demo users / lead form / orders / shortlists for the admin surfaces whose
 *     production data is behind authentication
 *
 * Existing runtime submissions (data/db.json already present) are preserved
 * unless --force is passed.
 */
import fs from 'node:fs/promises';
import fss from 'node:fs';
import path from 'node:path';
import { loadDb, saveDb, newId, dbPath } from '../lib/db.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const SITE = path.join(ROOT, 'site');
const RECON = path.join(ROOT, '.recon');
const force = process.argv.includes('--force');

async function readJson(p, fallback) {
  try { return JSON.parse(await fss.promises.readFile(p, 'utf8')); } catch { return fallback; }
}

/** Extract the inner HTML of the first element carrying `cls`. */
function divByClass(html, cls) {
  const start = html.indexOf(`class="${cls}`);
  if (start < 0) return null;
  const open = html.lastIndexOf('<div', start);
  if (open < 0) return null;
  let i = open, depth = 0;
  while (i < html.length) {
    const nextOpen = html.indexOf('<div', i + 1);
    const nextClose = html.indexOf('</div>', i + 1);
    if (nextClose < 0) return null;
    if (nextOpen >= 0 && nextOpen < nextClose) { depth++; i = nextOpen; }
    else {
      if (depth === 0) {
        const inner = html.slice(html.indexOf('>', open) + 1, nextClose);
        return inner;
      }
      depth--;
      i = nextClose;
    }
  }
  return null;
}

function blogContent(slug) {
  const file = path.join(SITE, 'blog', slug, 'index.html');
  if (!fss.existsSync(file)) return '';
  const html = fss.readFileSync(file, 'utf8');
  let inner = divByClass(html, 'blog-content-text');
  if (!inner) return '';
  inner = inner.replace(/<h1[^>]*>[\s\S]*?<\/h1>/, '').trim();
  return inner;
}

async function main() {
  if (!force && fss.existsSync(dbPath())) {
    await loadDb();
    console.log('[seed] data/db.json already exists — use --force to rebuild');
    return;
  }

  const jobsRaw = await readJson(path.join(RECON, 'seed/jobs.json'), { jobPosts: [] });
  const employeesRaw = await readJson(path.join(RECON, 'seed/employees.json'), []);
  const blogsRaw = await readJson(path.join(RECON, 'seed/blogs.json'), { blogs: [] });
  const faqRaw = await readJson(path.join(SITE, 'mock-data/faq.json'), { faqs: [] });
  const foodRaw = await readJson(path.join(SITE, 'mock-data/food.json'), []);
  const catsRaw = await readJson(path.join(SITE, 'mock-data/food-categories.json'), []);

  const blogs = (blogsRaw.blogs || []).map((b) => ({
    ...b,
    content: blogContent(b.slug) || '<p></p>',
    createdAt: b.createdAt || new Date().toISOString(),
  }));

  const employees = (employeesRaw || []).map((e, i) => ({ ...e, order: e.order ?? i }));

  const departments = [...new Set(employees.map((e) => (e.department || '').trim()).filter(Boolean))]
    .map((d) => ({ value: d, label: d }));

  const today = new Date().toISOString().slice(0, 10);
  const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);

  const db = {
    users: [
      { _id: newId(), email: 'admin@careguidebd.com', password: 'admin123', name: 'Care Guide Admin', picture: '', role: 'Admin', createdAt: new Date().toISOString() },
      { _id: newId(), email: 'editor@careguidebd.com', password: 'editor123', name: 'Care Guide Editor', picture: '', role: 'Editor', createdAt: new Date().toISOString() },
    ],
    blogs,
    faqs: (faqRaw.faqs || []).map((f) => ({ ...f, createdAt: f.createdAt || new Date().toISOString() })),
    food: foodRaw || [],
    categories: catsRaw || [],
    orders: [
      { _id: newId(), email: 'admin@careguidebd.com', name: 'Care Guide Admin', items: [{ name: 'Chicken Burger', qty: 1, price: 220 }], total: 220, status: 'delivered', date: today, createdAt: new Date().toISOString() },
      { _id: newId(), email: 'editor@careguidebd.com', name: 'Care Guide Editor', items: [{ name: 'Oreo Baked Cheese Cake - Arabika', qty: 2, price: 180 }], total: 360, status: 'pending', date: today, createdAt: new Date().toISOString() },
      { _id: newId(), email: 'admin@careguidebd.com', name: 'Care Guide Admin', items: [{ name: 'Thai Soup', qty: 1, price: 250 }], total: 250, status: 'delivered', date: yesterday, createdAt: new Date().toISOString() },
    ],
    employees,
    departments,
    jobs: (jobsRaw.jobPosts || []).map((j) => ({ ...j, createdAt: j.createdAt || new Date().toISOString() })),
    mailing: [],
    contacts: [],
    leadForms: [
      {
        _id: newId(),
        title: 'Website Contact Form',
        description: 'Main contact form used on /contact/',
        fields: [
          { id: 'name', label: 'Full Name', type: 'text', required: true },
          { id: 'email', label: 'Email', type: 'email', required: true },
          { id: 'phone', label: 'Phone', type: 'tel', required: false },
          { id: 'message', label: 'Message', type: 'textarea', required: true },
        ],
        createdAt: new Date().toISOString(),
      },
      {
        _id: newId(),
        title: 'Career Application',
        description: 'Application form for open vacancies',
        fields: [
          { id: 'name', label: 'Full Name', type: 'text', required: true },
          { id: 'email', label: 'Email', type: 'email', required: true },
          { id: 'cv', label: 'CV Link', type: 'url', required: true },
          { id: 'cover', label: 'Cover Letter', type: 'textarea', required: false },
        ],
        createdAt: new Date().toISOString(),
      },
    ],
    shortlisted: [
      { _id: newId(), jobTitle: 'Content Writer Onsite (Night Shift)', jobId: (jobsRaw.jobPosts || [])[0]?._id || '', count: 3, applicants: [
        { name: 'Ayesha Rahman', email: 'ayesha@example.com', status: 'shortlisted' },
        { name: 'Tanvir Hasan', email: 'tanvir@example.com', status: 'shortlisted' },
        { name: 'Farzana Akter', email: 'farzana@example.com', status: 'shortlisted' },
      ], createdAt: new Date().toISOString() },
      { _id: newId(), jobTitle: 'Frontend Developer (Night Shift)', jobId: (jobsRaw.jobPosts || [])[1]?._id || '', count: 2, applicants: [
        { name: 'Rafiul Islam', email: 'rafi@example.com', status: 'shortlisted' },
        { name: 'Nusrat Jahan', email: 'nusrat@example.com', status: 'shortlisted' },
      ], createdAt: new Date().toISOString() },
    ],
    images: [],
    comments: [],
    resetTokens: [],
  };

  await saveDb(db);
  console.log('[seed] wrote', dbPath());
  console.log('  users       ', db.users.length);
  console.log('  blogs       ', db.blogs.length, '(with content:', db.blogs.filter((b) => b.content && b.content !== '<p></p>').length + ')');
  console.log('  faqs        ', db.faqs.length);
  console.log('  food        ', db.food.length, '/ categories', db.categories.length);
  console.log('  employees   ', db.employees.length, '/ departments', db.departments.length);
  console.log('  jobs        ', db.jobs.length);
  console.log('  lead forms  ', db.leadForms.length);
  console.log('  orders      ', db.orders.length);
  console.log('  shortlisted ', db.shortlisted.length);
}

main().catch((e) => { console.error(e); process.exit(1); });
