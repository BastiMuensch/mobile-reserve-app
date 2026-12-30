export const dynamic = 'force-dynamic';

import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { getFullSessionUser } from '@/lib/auth';

export async function GET() {
  try {
    const user = await getFullSessionUser();

    if (!user) {
      // A cookie that no longer counts means this device was signed in before.
      const sessionEnded = Boolean((await cookies()).get('session_token')?.value);
      return NextResponse.json({ user: null, sessionEnded }, { status: 401 });
    }

    const { password, ...userWithoutPassword } = user;
    void password;
    return NextResponse.json({ user: userWithoutPassword });
  } catch {
    return NextResponse.json({ error: 'Interner Fehler. Bitte versuchen Sie es später erneut.' }, { status: 500 });
  }
}
