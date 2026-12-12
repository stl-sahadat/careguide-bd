import fs from 'node:fs';
import path from 'node:path';
import { NextRequest, NextResponse } from 'next/server';
import type { RowDataPacket } from 'mysql2/promise';
import { ensureCareTables, getDbPool } from '@/lib/db';

function readMockJson<T>(fileName: string, fallback: T): T {
  try {
    const file = path.join(process.cwd(), 'public', 'mock-data', fileName);
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

export async function GET(req: NextRequest) {
  const auth = req.headers.get('authorization') || '';
  if (!auth.startsWith('Bearer ')) {
    return NextResponse.json({ success: false, message: 'Unauthorized' }, { status: 401 });
  }

  const faqData = readMockJson<{ faqs?: unknown[] }>('faq.json', { faqs: [] });
  const foodData = readMockJson<{ foods?: unknown[]; items?: unknown[] }>('food.json', {
    foods: [],
  });
  const blogData = readMockJson<{ blogs?: unknown[] }>('blog-sidebar.json', { blogs: [] });

  const pool = getDbPool();
  if (!pool) {
    return NextResponse.json({
      success: true,
      mysqlConnected: false,
      contacts: [],
      subscribers: [],
      users: [],
      orders: [],
      faqs: faqData.faqs ?? [],
      foods: foodData.foods ?? foodData.items ?? [],
      blogs: blogData.blogs ?? [],
    });
  }

  try {
    await ensureCareTables(pool);
    const [contacts] = await pool.query<RowDataPacket[]>(
      'SELECT id, name, email, phone, preferred_call_time, help_with, message, created_at FROM contact_messages ORDER BY id DESC LIMIT 100'
    );
    const [subscribers] = await pool.query<RowDataPacket[]>(
      'SELECT id, email, created_at FROM mailing_subscribers ORDER BY id DESC LIMIT 100'
    );
    const [users] = await pool.query<RowDataPacket[]>(
      'SELECT id, name, email, role, created_at FROM users ORDER BY id DESC LIMIT 100'
    );
    let orders: RowDataPacket[] = [];
    try {
      const [orderRows] = await pool.query<RowDataPacket[]>(
        'SELECT id, user_email, name, ext, department, status, created_at FROM food_orders ORDER BY id DESC LIMIT 100'
      );
      orders = orderRows;
    } catch {
      orders = [];
    }

    return NextResponse.json({
      success: true,
      mysqlConnected: true,
      contacts,
      subscribers,
      users,
      orders,
      faqs: faqData.faqs ?? [],
      foods: foodData.foods ?? foodData.items ?? [],
      blogs: blogData.blogs ?? [],
    });
  } catch (err) {
    console.error('[api/admin/overview] error:', err);
    return NextResponse.json(
      { success: false, message: 'Failed to load MySQL admin overview.' },
      { status: 500 }
    );
  }
}
