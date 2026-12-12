import fs from 'node:fs';
import path from 'node:path';
import { NextResponse } from 'next/server';

export async function GET() {
  try {
    const file = path.join(process.cwd(), 'public', 'mock-data', 'food.json');
    const data = JSON.parse(fs.readFileSync(file, 'utf8')) as unknown;
    return NextResponse.json(data);
  } catch {
    return NextResponse.json({ foods: [], items: [] });
  }
}
