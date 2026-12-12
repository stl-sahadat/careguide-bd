import crypto from 'node:crypto';
import mysql, { type Pool, type ResultSetHeader, type RowDataPacket } from 'mysql2/promise';

export interface CareContactInput {
  name: string;
  email: string;
  phone?: string;
  preferredCallTime?: string;
  helpWith?: string;
  message: string;
}

declare global {
  // eslint-disable-next-line no-var
  var __careMysqlPool: Pool | undefined;
}

function createPool(): Pool | null {
  const uri = process.env.MYSQL_URL;
  if (uri) {
    return mysql.createPool({ uri, waitForConnections: true, connectionLimit: 10 });
  }
  const host = process.env.MYSQL_HOST;
  const user = process.env.MYSQL_USER;
  const database = process.env.MYSQL_DATABASE;
  if (!host || !user || !database) return null;

  return mysql.createPool({
    host,
    port: Number(process.env.MYSQL_PORT || 3306),
    user,
    password: process.env.MYSQL_PASSWORD || '',
    database,
    waitForConnections: true,
    connectionLimit: 10,
  });
}

export function getDbPool(): Pool | null {
  if (!globalThis.__careMysqlPool) {
    const pool = createPool();
    if (pool) globalThis.__careMysqlPool = pool;
  }
  return globalThis.__careMysqlPool ?? null;
}

export async function ensureCareTables(pool: Pool): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      name VARCHAR(160) NOT NULL,
      email VARCHAR(190) NOT NULL UNIQUE,
      password_hash VARCHAR(255) NOT NULL,
      role ENUM('Admin', 'Editor', 'User') NOT NULL DEFAULT 'User',
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS contact_messages (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      name VARCHAR(160) NOT NULL,
      email VARCHAR(190) NOT NULL,
      phone VARCHAR(64) DEFAULT NULL,
      preferred_call_time VARCHAR(120) DEFAULT NULL,
      help_with VARCHAR(190) DEFAULT NULL,
      message TEXT NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS mailing_subscribers (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      email VARCHAR(190) NOT NULL UNIQUE,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, hash] = stored.split(':');
  if (!salt || !hash) return false;
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(derived, 'hex'));
}

export async function saveCareContact(
  input: CareContactInput
): Promise<{ storedInMysql: boolean; insertId?: number }> {
  const pool = getDbPool();
  if (!pool) return { storedInMysql: false };

  await ensureCareTables(pool);
  const [res] = await pool.execute<ResultSetHeader>(
    `INSERT INTO contact_messages (name, email, phone, preferred_call_time, help_with, message)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [
      input.name,
      input.email,
      input.phone ?? null,
      input.preferredCallTime ?? null,
      input.helpWith ?? null,
      input.message,
    ]
  );
  return { storedInMysql: true, insertId: res.insertId };
}

export async function saveCareMailing(
  email: string
): Promise<{ storedInMysql: boolean }> {
  const pool = getDbPool();
  if (!pool) return { storedInMysql: false };

  await ensureCareTables(pool);
  await pool.execute(
    `INSERT IGNORE INTO mailing_subscribers (email) VALUES (?)`,
    [email]
  );
  return { storedInMysql: true };
}

export async function findUserByEmail(email: string): Promise<{
  id: number;
  name: string;
  email: string;
  password_hash: string;
  role: string;
} | null> {
  const pool = getDbPool();
  if (!pool) return null;

  await ensureCareTables(pool);
  const [rows] = await pool.execute<RowDataPacket[]>(
    `SELECT id, name, email, password_hash, role FROM users WHERE email = ? LIMIT 1`,
    [email]
  );
  if (!rows.length) return null;
  return rows[0] as {
    id: number;
    name: string;
    email: string;
    password_hash: string;
    role: string;
  };
}

export async function createUser(
  name: string,
  email: string,
  password: string
): Promise<{ storedInMysql: boolean; id?: number }> {
  const pool = getDbPool();
  if (!pool) return { storedInMysql: false };

  await ensureCareTables(pool);
  const [res] = await pool.execute<ResultSetHeader>(
    `INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, 'Admin')`,
    [name, email, hashPassword(password)]
  );
  return { storedInMysql: true, id: res.insertId };
}
