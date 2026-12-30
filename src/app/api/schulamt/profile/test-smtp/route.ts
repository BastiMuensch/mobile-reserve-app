import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSessionUser } from '@/lib/auth';
import { sendEmailDirect } from '@/lib/email';
import { isDemoMode } from '@/lib/demoMode';

export async function POST() {
  const userSession = await getSessionUser();
  if (!userSession) return NextResponse.json({ error: 'Bitte melden Sie sich erneut an.' }, { status: 401 });
  if (userSession.role !== 'SCHULAMT') return NextResponse.json({ error: 'Dafür haben Sie keine Berechtigung.' }, { status: 403 });

  try {
    if (await isDemoMode()) return NextResponse.json({ error: 'Der E-Mail-Versand ist in dieser Demo deaktiviert.' }, { status: 409 });
    const profile = await prisma.schulamtProfile.findUnique({ where: { userId: userSession.id } });
    if (!profile?.smtpHost || !profile.smtpUser || !profile.smtpPass || !profile.smtpFromName || !profile.smtpFromAddress) {
      return NextResponse.json({ error: 'Mailversand ist noch nicht vollständig als SMTP konfiguriert.' }, { status: 409 });
    }

    const delivered = await sendEmailDirect(
      profile.smtpFromAddress,
      'MobileReserve.digital: SMTP-Test',
      'Diese Nachricht bestätigt, dass die SMTP-Konfiguration dieser Schulamtsinstanz funktioniert.',
      userSession.id,
    );
    if (!delivered) {
      return NextResponse.json({ error: 'Der SMTP-Test ist fehlgeschlagen. Bitte Zugangsdaten und Servereinstellungen prüfen.' }, { status: 502 });
    }

    return NextResponse.json({ success: true, message: `Test-E-Mail wurde an ${profile.smtpFromAddress} gesendet.` });
  } catch (error) {
    console.error('SMTP test failed:', error);
    return NextResponse.json({ error: 'SMTP-Test konnte nicht durchgeführt werden.' }, { status: 500 });
  }
}
