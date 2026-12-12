import { NextRequest, NextResponse } from 'next/server';
import { saveCareMailing } from '@/lib/db';

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as { email?: string };
    const email = (body.email || '').trim();
    if (!email) {
      return NextResponse.json(
        { success: false, message: 'Email is required.' },
        { status: 400 }
      );
    }
    const res = await saveCareMailing(email);
    return NextResponse.json({
      success: true,
      storedInMysql: res.storedInMysql,
      message: 'Subscription successful!',
    });
  } catch (err) {
    console.error('[care api/mailing] error:', err);
    return NextResponse.json(
      { success: false, message: 'Unable to subscribe right now.' },
      { status: 500 }
    );
  }
}
