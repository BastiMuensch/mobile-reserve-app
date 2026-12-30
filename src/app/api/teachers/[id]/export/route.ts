import { deploymentSchoolName } from "@/lib/schoolLocations";
import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSessionUser } from '@/lib/auth';
import { assignmentStatusLabel } from '@/lib/statusLabels';
import ExcelJS from 'exceljs';
import { formatDateOnly } from '@/lib/displayDate';

/**
 * Verhindert Formel-Injection (CSV/Excel-Injection): Freitext aus der Datenbank
 * könnte mit =, +, -, @, Tab oder CR beginnen und würde von Excel/LibreOffice
 * als Formel ausgeführt. Ein vorangestelltes Hochkomma erzwingt die
 * Interpretation als Text.
 */
function sanitizeCell(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  if (/^[=+\-@\t\r]/.test(value)) {
    return `'${value}`;
  }
  return value;
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const userSession = await getSessionUser();
  if (!userSession) {
    return NextResponse.json({ error: 'Bitte melden Sie sich erneut an.' }, { status: 401 });
  }

  const { id } = await params;

  // Only SCHULAMT or the teacher themselves can view assignment history
  if (userSession.role === 'SCHOOL') {
    return NextResponse.json({ error: 'Bitte melden Sie sich erneut an.' }, { status: 401 });
  }

  if (userSession.role === 'TEACHER' && !userSession.teachers?.some((t: { id: string }) => t.id === id)) {
    return NextResponse.json({ error: 'Bitte melden Sie sich erneut an.' }, { status: 401 });
  }

  if (userSession.role === 'SCHULAMT') {
    const teacherCheck = await prisma.teacher.findUnique({ where: { id: id }, include: { stammschule: true } });
    if (!teacherCheck || teacherCheck.stammschule?.schulamtId !== userSession.id) {
      return NextResponse.json({ error: 'Dafür haben Sie keine Berechtigung.' }, { status: 403 });
    }
  }

  try {
    const teacher = await prisma.teacher.findUnique({ where: { id: id } });
    if (!teacher) return NextResponse.json({ error: 'Der Eintrag wurde nicht gefunden.' }, { status: 404 });

    const assignments = await prisma.assignment.findMany({
      where: { teacherId: id },
      include: {
        request: {
          include: {
            location: true, school: true
          }
        }
      },
      orderBy: {
        date: 'desc'
      }
    });

    // Generate XLSX
    const workbook = new ExcelJS.Workbook();
    const worksheet = workbook.addWorksheet('Einsätze');

    worksheet.columns = [
      { header: 'Datum', width: 12 },
      { header: 'Schule', width: 30 },
      { header: 'Fach/Klassen', width: 25 },
      { header: 'Einsatzstunden (geplant)', width: 24 },
      { header: 'Freigegebene Ist-Stunden (UStd.)', width: 32 },
      { header: 'Zusätzliche Aufgaben (Minuten)', width: 32 },
      { header: 'Status', width: 22 },
    ];

    for (const a of assignments) {
      worksheet.addRow([
        formatDateOnly(new Date(a.date)),
        sanitizeCell(deploymentSchoolName(a.request)),
        sanitizeCell(a.request.qualifications),
        a.hours,
        a.actualHours ?? '–',
        a.actualAdditionalMinutes ?? '–',
        sanitizeCell(assignmentStatusLabel(a.status, a.request.status)),
      ]);
    }

    const buffer = await workbook.xlsx.writeBuffer();
    const fileName = `Einsaetze_${teacher.name.replace(/[^a-z0-9]/gi, '_')}.xlsx`;

    return new NextResponse(buffer, {
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${fileName}"`,
      },
    });

  } catch {
    return NextResponse.json({ error: 'Der Export konnte nicht erstellt werden.' }, { status: 500 });
  }
}
