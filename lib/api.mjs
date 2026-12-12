/**
 * Local implementation of the Care Guide JSON API.
 *
 * Endpoint shapes were recovered from the shipped client bundle (see
 * docs/REVERSE-ENGINEERING.md §4) and are served from ./data/db.json so the
 * whole admin panel is usable offline. Public reads keep the same documents the
 * production API returned; private collections are seeded demo data.
 */
import crypto from 'node:crypto';
import path from 'node:path';
import fsp from 'node:fs/promises';
import { newId, dataDir } from './db.mjs';

/* ----------------------------- helpers ----------------------------- */

function json(res, status, obj) {
  const buf = Buffer.from(JSON.stringify(obj));
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': buf.length,
  });
  res.end(buf);
}

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');

export function makeToken(claims) {
  const now = Math.floor(Date.now() / 1000);
  return [b64({ alg: 'none', typ: 'JWT' }), b64({ ...claims, iat: now, exp: now + 24 * 3600 }), 'local-replica'].join('.');
}

function tokenClaims(req) {
  const auth = String(req.headers.authorization || '');
  const token = auth.replace(/^Bearer\s+/i, '');
  if (!token) return null;
  try {
    const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
    if (payload.exp && payload.exp * 1000 < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

function paginate(arr, searchParams) {
  const size = Math.max(1, Math.min(500, Number(searchParams.get('size') || 10)));
  const page = Math.max(0, Number(searchParams.get('page') || 0));
  return { rows: arr.slice(page * size, page * size + size), count: arr.length, page, size };
}

function slugify(s) {
  return String(s || '')
    .toLowerCase().trim()
    .replace(/[^\w\s-]/g, '')
    .replace(/[\s_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

const nowIso = () => new Date().toISOString();

/* ------------------------------ router ------------------------------ */

/**
 * @returns {Promise<boolean>} true when the request was an API request and a
 *   response has been written.
 */
export async function handleApi(req, res, ctx) {
  const { pathname, searchParams, method, body, db, save, file } = ctx;
  const p = pathname.replace(/\/+$/, '') || '/';
  const seg = p.split('/').filter(Boolean); // e.g. ['blog','<id>']
  const claims = tokenClaims(req);
  const requireAuth = () => {
    if (!claims) {
      json(res, 401, { message: 'Unauthorized' });
      return false;
    }
    return true;
  };
  const M = method.toUpperCase();

  /* ----------------------------- images ----------------------------- */

  if (p === '/api/images' || p === '/images') {
    if (M === 'POST') {
      if (!file) return json(res, 400, { message: 'No image uploaded' });
      const dir = path.join(dataDir(), 'uploads');
      await fsp.mkdir(dir, { recursive: true });
      const safe = (file.filename || 'image.jpg').replace(/[^A-Za-z0-9._-]/g, '_');
      const name = `${Date.now()}-${safe}`;
      await fsp.writeFile(path.join(dir, name), file.buffer);
      const url = `/media/uploads/${name}`;
      db.images.unshift({ _id: newId(), url, name, size: file.buffer.length, createdAt: nowIso() });
      await save(db);
      return json(res, 200, { success: true, data: { url } });
    }
    return json(res, 200, db.images);
  }

  /* ------------------------------ auth ------------------------------ */

  if (p === '/auth/login' && M === 'POST') {
    const email = String(body?.email || '').toLowerCase().trim();
    const user = db.users.find((u) => u.email.toLowerCase() === email);
    if (!user || user.password !== body?.password) {
      return json(res, 401, { message: 'Invalid email or password.' });
    }
    const session = { email: user.email, name: user.name, picture: user.picture || '', role: user.role };
    return json(res, 200, { token: makeToken(session), ...session });
  }

  if (p === '/auth/register' && M === 'POST') {
    const email = String(body?.email || '').toLowerCase().trim();
    if (!email || !body?.password) return json(res, 400, { message: 'Email and password are required.' });
    if (db.users.some((u) => u.email.toLowerCase() === email)) {
      return json(res, 409, { message: 'An account with this email already exists.' });
    }
    const user = {
      _id: newId(),
      email,
      password: body.password,
      name: body.name || email.split('@')[0],
      picture: body.picture || '',
      role: body.role === 'Editor' ? 'Editor' : 'Admin',
      createdAt: nowIso(),
    };
    db.users.push(user);
    await save(db);
    const session = { email: user.email, name: user.name, picture: user.picture, role: user.role };
    return json(res, 200, { token: makeToken(session), ...session });
  }

  if (p === '/auth/forgot-password' && M === 'POST') {
    const email = String(body?.email || '').toLowerCase().trim();
    const user = db.users.find((u) => u.email.toLowerCase() === email);
    let resetUrl = null;
    if (user) {
      const token = crypto.randomBytes(24).toString('hex');
      db.resetTokens = db.resetTokens.filter((t) => t.email !== email);
      db.resetTokens.push({ token, email, expiresAt: Date.now() + 60 * 60 * 1000 });
      await save(db);
      resetUrl = `/reset-password/?token=${token}`;
      // no SMTP locally: record the "email" and print the link
      const mailbox = path.join(dataDir(), 'mailbox.json');
      let mail = [];
      try { mail = JSON.parse(await fsp.readFile(mailbox, 'utf8')); } catch {}
      mail.unshift({ to: email, subject: 'Reset your Care Guide password', resetUrl, sentAt: nowIso() });
      await fsp.mkdir(dataDir(), { recursive: true });
      await fsp.writeFile(mailbox, JSON.stringify(mail, null, 2));
      console.log(`[mail] password reset for ${email}: ${resetUrl}`);
    }
    return json(res, 200, {
      success: true,
      message: 'If an account exists for that address, a reset link has been sent.',
      // local dev convenience: the page ignores this, but the server log and
      // data/mailbox.json carry the link
      resetUrl,
    });
  }

  if (p === '/auth/reset-password' && M === 'POST') {
    const rec = db.resetTokens.find((t) => t.token === body?.token);
    if (!rec || rec.expiresAt < Date.now()) {
      return json(res, 400, { message: 'This reset link is invalid or has expired.' });
    }
    if (!body?.password || String(body.password).length < 6) {
      return json(res, 400, { message: 'Password must be at least 6 characters.' });
    }
    const user = db.users.find((u) => u.email.toLowerCase() === rec.email.toLowerCase());
    if (!user) return json(res, 400, { message: 'Account not found.' });
    user.password = body.password;
    db.resetTokens = db.resetTokens.filter((t) => t.token !== rec.token);
    await save(db);
    return json(res, 200, { success: true, message: 'Your password has been updated.' });
  }

  if (p === '/auth/google' && M === 'POST') {
    // The credential is opaque in production. Locally the shim sends a
    // credential string; an email may be embedded as `email:<address>`.
    let email = 'google.user@careguidebd.com';
    const cred = String(body?.credential || '');
    const m = /email:([^|]+)/.exec(cred);
    if (m) email = m[1].toLowerCase();
    let user = db.users.find((u) => u.email.toLowerCase() === email);
    if (!user) {
      user = { _id: newId(), email, password: null, name: email.split('@')[0], picture: '', role: 'Admin', createdAt: nowIso() };
      db.users.push(user);
      await save(db);
    }
    const session = { email: user.email, name: user.name, picture: user.picture || '', role: user.role };
    return json(res, 200, { token: makeToken(session), ...session });
  }

  if (p === '/auth/me' && M === 'GET') {
    if (!claims) return json(res, 401, { message: 'Unauthorized' });
    return json(res, 200, { success: true, role: claims.role, email: claims.email, name: claims.name });
  }

  /* ------------------------------ blogs ----------------------------- */

  if (p === '/blog/sidebar') {
    return json(res, 200, { blogs: db.blogs, count: db.blogs.length });
  }

  if (seg[0] === 'blog' && seg[1] && seg[2] === 'comments') {
    const blogId = seg[1];
    if (M === 'GET') return json(res, 200, { comments: db.comments.filter((c) => c.blogId === blogId) });
    if (M === 'POST') {
      const c = { _id: newId(), blogId, name: body?.name || 'Guest', email: body?.email || '', comment: body?.comment || body?.message || '', createdAt: nowIso() };
      db.comments.push(c);
      await save(db);
      return json(res, 200, c);
    }
  }
  if (seg[0] === 'blog' && seg[1] === 'comments' && (seg[2] === 'reply' || (seg[2] && M === 'DELETE'))) {
    const id = seg[2] === 'reply' ? seg[3] : seg[2];
    if (M === 'DELETE') {
      db.comments = db.comments.filter((c) => c._id !== id);
      await save(db);
      return json(res, 200, { deletedCount: 1 });
    }
    if (M === 'POST') {
      const parent = db.comments.find((c) => c._id === id);
      if (parent) {
        parent.reply = body?.reply || body?.comment || '';
        await save(db);
      }
      return json(res, 200, { success: true });
    }
  }

  if (p === '/blog' && M === 'GET') {
    const { rows, count } = paginate(db.blogs, searchParams);
    return json(res, 200, { blogs: rows, count });
  }
  if (p === '/blog' && M === 'POST') {
    if (!requireAuth()) return true;
    const b = {
      _id: newId(),
      title: body?.title || 'Untitled',
      subtitle: body?.subtitle || '',
      slug: body?.slug || slugify(body?.title),
      thumbnail: body?.thumbnail || '',
      authorImage: body?.authorImage || null,
      imgAlt: body?.imgAlt || '',
      author: body?.author || claims.name || 'Care Guide',
      category: body?.category || 'General',
      metaTitle: body?.metaTitle || '',
      metaDescription: body?.metaDescription || '',
      metaKeywords: body?.metaKeywords || [],
      content: body?.content || '',
      date: body?.date || new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }),
      createdAt: nowIso(),
    };
    db.blogs.unshift(b);
    await save(db);
    return json(res, 200, { acknowledged: true, insertedId: b._id, ...b });
  }
  if (seg[0] === 'blog' && seg[1] && !seg[2]) {
    const blog = db.blogs.find((b) => b._id === seg[1] || b.slug === seg[1]);
    if (M === 'GET') return json(res, 200, blog || null);
    if (M === 'PUT') {
      if (!requireAuth()) return true;
      if (!blog) return json(res, 404, { message: 'Blog not found' });
      Object.assign(blog, { ...body, _id: blog._id, createdAt: blog.createdAt });
      await save(db);
      return json(res, 200, { acknowledged: true, modifiedCount: 1 });
    }
    if (M === 'DELETE') {
      if (!requireAuth()) return true;
      db.blogs = db.blogs.filter((b) => b._id !== seg[1]);
      await save(db);
      return json(res, 200, { acknowledged: true, deletedCount: 1 });
    }
  }

  /* ------------------------------- faq ------------------------------ */

  if (p === '/faq' && M === 'GET') return json(res, 200, { faqs: db.faqs, count: db.faqs.length });
  if (p === '/faq' && M === 'POST') {
    if (!requireAuth()) return true;
    const f = { _id: newId(), question: body?.question || '', answer: body?.answer || '', category: body?.category || 'General', createdAt: nowIso() };
    db.faqs.unshift(f);
    await save(db);
    return json(res, 200, { acknowledged: true, insertedId: f._id });
  }
  if (seg[0] === 'faq' && seg[1]) {
    if (M === 'DELETE') {
      if (!requireAuth()) return true;
      db.faqs = db.faqs.filter((f) => f._id !== seg[1]);
      await save(db);
      return json(res, 200, { acknowledged: true, deletedCount: 1 });
    }
    if (M === 'PUT') {
      if (!requireAuth()) return true;
      const f = db.faqs.find((x) => x._id === seg[1]);
      if (f) Object.assign(f, body, { _id: f._id });
      await save(db);
      return json(res, 200, { acknowledged: true, modifiedCount: f ? 1 : 0 });
    }
  }

  /* ------------------------------- food ----------------------------- */

  if (p === '/food/categories') {
    if (M === 'GET') return json(res, 200, db.categories);
    if (M === 'POST') {
      if (!requireAuth()) return true;
      const v = body?.value || body?.name || String(body);
      if (!db.categories.includes(v)) db.categories.push(v);
      await save(db);
      return json(res, 200, { success: true });
    }
  }
  if (p === '/food/bulk' && M === 'POST') {
    if (!requireAuth()) return true;
    const items = Array.isArray(body) ? body : [];
    const created = items.map((it) => ({
      _id: newId(), name: it.name, image: it.image, description: it.description || '', category: it.category, createdAt: nowIso(),
    }));
    db.food.unshift(...created);
    await save(db);
    return json(res, 200, { acknowledged: true, insertedCount: created.length });
  }
  if (p === '/food' && M === 'GET') {
    const cat = searchParams.get('category');
    const rows = cat ? db.food.filter((f) => f.category === cat) : db.food;
    return json(res, 200, rows);
  }
  if (p === '/food' && M === 'POST') {
    if (!requireAuth()) return true;
    const f = { _id: newId(), name: body?.name, image: body?.image, description: body?.description || '', category: body?.category, createdAt: nowIso() };
    db.food.unshift(f);
    await save(db);
    return json(res, 200, f);
  }
  if (seg[0] === 'food' && seg[1]) {
    if (M === 'PATCH' || M === 'PUT') {
      if (!requireAuth()) return true;
      const f = db.food.find((x) => x._id === seg[1]);
      if (f) Object.assign(f, body, { _id: f._id });
      await save(db);
      return json(res, 200, { acknowledged: true, modifiedCount: f ? 1 : 0 });
    }
    if (M === 'DELETE') {
      if (!requireAuth()) return true;
      db.food = db.food.filter((f) => f._id !== seg[1]);
      await save(db);
      return json(res, 200, { acknowledged: true, deletedCount: 1 });
    }
  }

  /* ----------------------------- orders ----------------------------- */

  if (p === '/food-orders/dates' && M === 'GET') {
    const dates = [...new Set(db.orders.map((o) => o.date))].sort().reverse();
    return json(res, 200, dates);
  }
  if (p === '/food-orders/my-orders' && M === 'GET') {
    const email = claims?.email;
    return json(res, 200, db.orders.filter((o) => !email || o.email === email));
  }
  if (p === '/food-orders' && M === 'GET') {
    const date = searchParams.get('date');
    return json(res, 200, date ? db.orders.filter((o) => o.date === date) : db.orders);
  }
  if (p === '/food-orders' && M === 'POST') {
    const order = {
      _id: newId(),
      email: claims?.email || body?.email || '',
      name: claims?.name || body?.name || '',
      items: body?.items || [],
      total: body?.total || 0,
      status: 'pending',
      date: new Date().toISOString().slice(0, 10),
      createdAt: nowIso(),
    };
    db.orders.unshift(order);
    await save(db);
    return json(res, 200, order);
  }
  if (seg[0] === 'food-orders' && seg[1] && M === 'DELETE') {
    if (!requireAuth()) return true;
    db.orders = db.orders.filter((o) => o._id !== seg[1]);
    await save(db);
    return json(res, 200, { acknowledged: true, deletedCount: 1 });
  }

  /* ---------------------------- employees --------------------------- */

  if (p === '/employee' && M === 'GET') {
    return json(res, 200, [...db.employees].sort((a, b) => (a.order || 0) - (b.order || 0)));
  }
  if (p === '/employee' && M === 'POST') {
    if (!requireAuth()) return true;
    const e = { _id: newId(), ...body, order: Number(body?.order || 0), createdAt: nowIso() };
    db.employees.push(e);
    await save(db);
    const dept = String(e.department || '').trim();
    if (dept && !db.departments.some((d) => d.value === dept)) db.departments.push({ value: dept, label: dept });
    await save(db);
    return json(res, 200, { acknowledged: true, insertedId: e._id });
  }
  if (p === '/employee' && M === 'PUT') {
    if (!requireAuth()) return true;
    const e = db.employees.find((x) => x._id === body?._id);
    if (e) Object.assign(e, body, { _id: e._id });
    await save(db);
    return json(res, 200, { acknowledged: !!e, modifiedCount: e ? 1 : 0 });
  }
  if (seg[0] === 'employee' && seg[1]) {
    const e = db.employees.find((x) => x._id === seg[1]);
    if (M === 'GET') return json(res, 200, e || null);
    if (M === 'DELETE') {
      if (!requireAuth()) return true;
      db.employees = db.employees.filter((x) => x._id !== seg[1]);
      await save(db);
      return json(res, 200, { acknowledged: true, deletedCount: 1 });
    }
  }

  /* --------------------------- departments -------------------------- */

  if (p === '/departments') {
    if (M === 'GET') return json(res, 200, db.departments);
    if (M === 'POST') {
      if (!requireAuth()) return true;
      const v = String(body?.value || body?.label || '').trim();
      if (!v) return json(res, 400, { message: 'value is required' });
      if (db.departments.some((d) => d.value === v)) return json(res, 409, { message: 'Already exists' });
      db.departments.push({ value: v, label: body?.label || v });
      await save(db);
      return json(res, 200, { value: v, label: body?.label || v });
    }
  }
  if (seg[0] === 'departments' && seg[1] && M === 'DELETE') {
    if (!requireAuth()) return true;
    const v = decodeURIComponent(seg[1]);
    db.departments = db.departments.filter((d) => d.value !== v);
    await save(db);
    return json(res, 200, { success: true });
  }

  /* ----------------------------- jobs ------------------------------- */

  if (p === '/job-post' && M === 'GET') {
    const { rows, count } = paginate(db.jobs, searchParams);
    return json(res, 200, { jobPosts: rows, count });
  }
  if (p === '/job-post' && M === 'POST') {
    if (!requireAuth()) return true;
    const j = {
      _id: newId(),
      title: body?.title,
      slug: body?.slug || slugify(body?.title),
      salary: body?.salary || '',
      vacancy: body?.vacancy || 1,
      deadline: body?.deadline || '',
      category: body?.category || '',
      description: body?.description || '',
      status: body?.status || 'active',
      totalApplicants: 0,
      createdAt: nowIso(),
      updatedAt: nowIso(),
    };
    db.jobs.unshift(j);
    await save(db);
    return json(res, 200, { acknowledged: true, insertedId: j._id });
  }
  if (seg[0] === 'job-post' && seg[1] === 'status' && seg[2] && (M === 'PUT' || M === 'PATCH')) {
    if (!requireAuth()) return true;
    const j = db.jobs.find((x) => x._id === seg[2]);
    if (j) {
      j.status = body?.status || j.status;
      j.updatedAt = nowIso();
    }
    await save(db);
    return json(res, 200, { acknowledged: true, modifiedCount: j ? 1 : 0 });
  }
  if (seg[0] === 'job-post' && seg[1]) {
    const j = db.jobs.find((x) => x._id === seg[1] || x.slug === seg[1]);
    if (M === 'GET') return json(res, 200, j || null);
    if (M === 'PUT') {
      if (!requireAuth()) return true;
      if (j) Object.assign(j, body, { _id: j._id, updatedAt: nowIso() });
      await save(db);
      return json(res, 200, { acknowledged: !!j, modifiedCount: j ? 1 : 0 });
    }
    if (M === 'DELETE') {
      if (!requireAuth()) return true;
      db.jobs = db.jobs.filter((x) => x._id !== seg[1]);
      await save(db);
      return json(res, 200, { acknowledged: true, deletedCount: 1 });
    }
  }

  /* ---------------------------- shortlist --------------------------- */

  if (p === '/job-apply/shortlisted' && M === 'GET') {
    if (!requireAuth()) return true;
    const { rows, count } = paginate(db.shortlisted, searchParams);
    return json(res, 200, { data: rows, totalGroups: count });
  }

  /* ----------------------------- mailing ---------------------------- */

  if (p === '/mailing' && M === 'POST') {
    const email = String(body?.email || '').toLowerCase().trim();
    if (!email) return json(res, 400, { message: 'Email is required.' });
    if (db.mailing.some((m) => m.email === email)) return json(res, 200, { success: true, message: 'Already subscribed.' });
    db.mailing.unshift({ _id: newId(), email, createdAt: nowIso() });
    await save(db);
    return json(res, 200, { success: true, message: 'Subscription successful!' });
  }
  if (p === '/mailing' && M === 'GET') {
    if (!requireAuth()) return true;
    const { rows, count } = paginate(db.mailing, searchParams);
    return json(res, 200, { mailing: rows, count });
  }
  if (seg[0] === 'mailing' && seg[1] && M === 'DELETE') {
    if (!requireAuth()) return true;
    db.mailing = db.mailing.filter((m) => m._id !== seg[1]);
    await save(db);
    return json(res, 200, { acknowledged: true, deletedCount: 1 });
  }

  /* ------------------------------ users ----------------------------- */

  if (p === '/users' && M === 'GET') {
    if (!requireAuth()) return true;
    const { rows, count } = paginate(db.users, searchParams);
    return json(res, 200, { users: rows.map(({ password, ...u }) => u), count });
  }
  if (seg[0] === 'users' && seg[1]) {
    const u = db.users.find((x) => x._id === seg[1]);
    if (M === 'GET') {
      if (!requireAuth()) return true;
      if (!u) return json(res, 404, { message: 'User not found' });
      const { password, ...rest } = u;
      return json(res, 200, rest);
    }
    if (M === 'DELETE') {
      if (!requireAuth()) return true;
      db.users = db.users.filter((x) => x._id !== seg[1]);
      await save(db);
      return json(res, 200, { acknowledged: true, deletedCount: 1 });
    }
  }

  /* ----------------------------- contacts --------------------------- */

  if ((p === '/contact' || p === '/contact/') && M === 'POST') {
    const b = body || {};
    if (!b.email || !b.name) return json(res, 400, { message: 'Name and email are required.' });
    const c = {
      _id: newId(),
      name: b.name,
      email: b.email,
      phone: b.phone || '',
      preferredCallTime: b.preferredCallTime || '',
      helpWith: b.helpWith || '',
      message: b.message || '',
      website: b.website || '',
      status: 'new',
      createdAt: nowIso(),
    };
    db.contacts.unshift(c);
    await save(db);
    console.log(`[contact] new message from ${c.email} (${db.contacts.length} total)`);
    return json(res, 200, { success: true, message: 'Your message has been sent successfully!', count: db.contacts.length });
  }
  if (p === '/contact' && M === 'GET') {
    if (!requireAuth()) return true;
    const { rows, count } = paginate(db.contacts, searchParams);
    return json(res, 200, { contacts: rows, count });
  }
  if (seg[0] === 'contact' && seg[1] === 'status' && seg[2] && (M === 'PATCH' || M === 'PUT')) {
    if (!requireAuth()) return true;
    const c = db.contacts.find((x) => x._id === seg[2]);
    if (c) c.status = body?.status || (c.status === 'new' ? 'read' : 'new');
    await save(db);
    return json(res, 200, { success: true });
  }
  if (seg[0] === 'contact' && seg[1] && M === 'DELETE') {
    if (!requireAuth()) return true;
    db.contacts = db.contacts.filter((c) => c._id !== seg[1]);
    await save(db);
    return json(res, 200, { acknowledged: true, deletedCount: 1 });
  }

  /* ---------------------------- lead forms -------------------------- */

  if (p === '/lead-form' && M === 'GET') {
    if (!requireAuth()) return true;
    return json(res, 200, db.leadForms);
  }
  if (p === '/lead-form' && M === 'POST') {
    if (!requireAuth()) return true;
    const f = { _id: newId(), ...body, createdAt: nowIso() };
    db.leadForms.unshift(f);
    await save(db);
    return json(res, 200, f);
  }
  if (seg[0] === 'lead-form' && seg[1]) {
    const f = db.leadForms.find((x) => x._id === seg[1]);
    if (M === 'GET') {
      if (!requireAuth()) return true;
      return json(res, 200, f || null);
    }
    if (M === 'PUT') {
      if (!requireAuth()) return true;
      if (f) Object.assign(f, body, { _id: f._id });
      await save(db);
      return json(res, 200, { success: true });
    }
    if (M === 'DELETE') {
      if (!requireAuth()) return true;
      db.leadForms = db.leadForms.filter((x) => x._id !== seg[1]);
      await save(db);
      return json(res, 200, { success: true });
    }
  }

  return false;
}
