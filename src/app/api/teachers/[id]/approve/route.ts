export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSessionUser } from '@/lib/auth';

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const userSession = await getSessionUser();
  if (!userSession || userSession.role !== 'SCHULAMT') {
    return NextResponse.json({ error: 'Bitte melden Sie sich erneut an.' }, { status: 401 });
  }

  const { id } = await context.params;

  try {
    const teacher = await prisma.teacher.findUnique({
      where: { id },
      include: { stammschule: true }
    });

    if (!teacher) {
      return NextResponse.json({ error: 'Die Mobile Reserve wurde nicht gefunden.' }, { status: 404 });
    }

    if (teacher.stammschule.schulamtId !== userSession.id) {
      return NextResponse.json({ error: 'Bitte melden Sie sich erneut an.' }, { status: 401 });
    }

    const updatedTeacher = await prisma.$transaction(async tx => {
      const approved = await tx.teacher.update({
        where: { id },
        data: { status: 'ACTIVE' },
      });
      if (teacher.userId) {
        await tx.user.update({
          where: { id: teacher.userId },
          data: { isActive: true, sessionVersion: { increment: 1 } },
        });
      }
      return approved;
    });

    return NextResponse.json(updatedTeacher);
  } catch (error) {
    console.error('Failed to approve teacher:', error);
    return NextResponse.json({ error: 'Die Freigabe konnte nicht gespeichert werden.' }, { status: 500 });
  }
}
