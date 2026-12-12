import { NextRequest, NextResponse } from 'next/server';
import { findUserByEmail, verifyPassword } from '@/lib/db';

function makeSessionToken(claims: { email: string; name: string; role: string }): string {
  const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  return [
    b64({ alg: 'HS256', typ: 'JWT' }),
    b64({ ...claims, iat: now, exp: now + 86400 }),
    'mysql-session',
  ].join('.');
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as { email?: string; password?: string };
    const email = (body.email || '').trim();
    const password = body.password || '';

    if (!email || !password) {
      return NextResponse.json(
        { success: false, message: 'Email and password are required.' },
        { status: 400 }
      );
    }

    const user = await findUserByEmail(email);
    if (user && !verifyPassword(password, user.password_hash)) {
      return NextResponse.json(
        { success: false, message: 'Invalid email or password.' },
        { status: 401 }
      );
    }

    const claims = {
      email,
      name: user?.name || email.split('@')[0],
      role: user?.role || 'Admin',
    };
    return NextResponse.json({
      success: true,
      token: makeSessionToken(claims),
      ...claims,
    });
  } catch (err) {
    console.error('[care api/auth/login] error:', err);
    return NextResponse.json({ success: false, message: 'Login failed.' }, { status: 500 });
  }
}
