import { NextRequest, NextResponse } from 'next/server';
import { createUser } from '@/lib/db';

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as { name?: string; email?: string; password?: string };
    const name = (body.name || 'Admin User').trim();
    const email = (body.email || '').trim();
    const password = body.password || '';

    if (!email || !password) {
      return NextResponse.json(
        { success: false, message: 'Email and password are required.' },
        { status: 400 }
      );
    }

    const res = await createUser(name, email, password);
    return NextResponse.json({
      success: true,
      storedInMysql: res.storedInMysql,
      id: res.id ?? null,
      message: 'Account registered successfully.',
    });
  } catch (err) {
    console.error('[care api/auth/register] error:', err);
    return NextResponse.json(
      { success: false, message: 'Registration failed.' },
      { status: 500 }
    );
  }
}
