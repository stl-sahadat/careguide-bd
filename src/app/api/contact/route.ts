import { NextRequest, NextResponse } from 'next/server';
import { saveCareContact } from '@/lib/db';

interface ContactBody {
  name?: string;
  email?: string;
  phone?: string;
  preferredCallTime?: string;
  helpWith?: string;
  message?: string;
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as ContactBody;
    const name = (body.name || '').trim();
    const email = (body.email || '').trim();
    const message = (body.message || '').trim();

    if (!name || !email) {
      return NextResponse.json(
        { success: false, message: 'Name and email are required.' },
        { status: 400 }
      );
    }

    const res = await saveCareContact({
      name,
      email,
      phone: body.phone?.trim(),
      preferredCallTime: body.preferredCallTime?.trim(),
      helpWith: body.helpWith?.trim(),
      message: message || 'Contact inquiry',
    });

    return NextResponse.json({
      success: true,
      storedInMysql: res.storedInMysql,
      id: res.insertId ?? null,
      message: 'Your message has been sent successfully!',
    });
  } catch (err) {
    console.error('[care api/contact] error:', err);
    return NextResponse.json(
      { success: false, message: 'Unable to submit contact request.' },
      { status: 500 }
    );
  }
}
