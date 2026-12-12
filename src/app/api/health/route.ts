import { NextResponse } from 'next/server';
import { getDbPool } from '@/lib/db';

export async function GET() {
  const pool = getDbPool();
  if (!pool) {
    return NextResponse.json({ ok: true, mysql: 'not_configured' });
  }
  try {
    await pool.query('SELECT 1');
    return NextResponse.json({ ok: true, mysql: 'connected' });
  } catch (err) {
    return NextResponse.json(
      { ok: false, mysql: 'error', error: String(err) },
      { status: 500 }
    );
  }
}
