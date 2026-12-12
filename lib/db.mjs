/**
 * Tiny JSON-file database used by the local API.
 *
 * The production site talks to a MongoDB-backed service; this replica keeps the
 * same document shapes in a single JSON file so the admin panel is fully
 * functional offline. Writes are atomic (temp file + rename).
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

const ROOT = path.resolve(import.meta.dirname, '..');
const DATA = path.join(ROOT, 'data');
const FILE = path.join(DATA, 'db.json');

const COLLECTIONS = [
  'users', 'blogs', 'faqs', 'food', 'categories', 'orders', 'employees',
  'departments', 'jobs', 'mailing', 'contacts', 'leadForms', 'shortlisted',
  'images', 'comments', 'resetTokens',
];

export function emptyDb() {
  const db = {};
  for (const c of COLLECTIONS) db[c] = [];
  return db;
}

export function newId() {
  // Mongo-style 24-hex object id so the client's id handling looks native
  const ts = Math.floor(Date.now() / 1000).toString(16).padStart(8, '0');
  return ts + crypto.randomBytes(8).toString('hex');
}

let cache = null;

export async function loadDb() {
  if (cache) return cache;
  try {
    const raw = await fsp.readFile(FILE, 'utf8');
    cache = { ...emptyDb(), ...JSON.parse(raw) };
  } catch {
    cache = emptyDb();
  }
  return cache;
}

export async function saveDb(db) {
  cache = db;
  await fsp.mkdir(DATA, { recursive: true });
  const tmp = FILE + '.tmp';
  await fsp.writeFile(tmp, JSON.stringify(db, null, 2));
  await fsp.rename(tmp, FILE);
  return db;
}

export function dbPath() {
  return FILE;
}

export function dataDir() {
  return DATA;
}
