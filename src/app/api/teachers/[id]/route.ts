import { officeFormSettings } from '@/lib/officeSettings';
import { resolveTeacherSpecialistFields, specialistFieldListSchema } from '@/lib/specialistFields';
import { validateSchoolDistrict, SchoolDistrictNotAllowedError } from '@/lib/schoolDistrict';
import { schoolDistrictSchema } from '@/lib/schoolDistrict';
import { teacherQualificationFields } from '@/lib/teacherQualifications';
import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { Prisma } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { getSessionUser } from '@/lib/auth';
import { z } from 'zod';
import { POSTAL_CODE_SCHEMA } from '@/lib/geocoding';
import { normalizeEmptyOptionalTeacherFields, omitBlankPassword, statusForTeacherUpdate, teacherStatusSchema, teacherScheduleSchema } from '@/lib/teacherUpdate';

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const userSession = await getSessionUser();
  if (!userSession || userSession.role !== 'SCHULAMT') return NextResponse.json({ error: 'Bitte melden Sie sich erneut an.' }, { status: 401 });
  try {
    const p = await params;
    const rawData = await request.json();
    // The edit dialog deliberately omits an unchanged password. Treat a blank
    // legacy/client value identically so an ordinary profile edit is not
    // rejected by the minimum password-length rule.
    const data = normalizeEmptyOptionalTeacherFields(omitBlankPassword(rawData));

    const TeacherUpdateSchema = z.object({
      name: z.string().min(1, 'Name ist erforderlich').optional(),
      email: z.string().email().optional().nullable(),
      phone: z.string().optional().nullable(),
      schoolDistrict: schoolDistrictSchema.optional(),
      stammschuleId: z.string().uuid('Ungültige Schul-ID').optional(),
      maxWeeklyHours: z.union([z.string(), z.number()]).transform(v => Number.parseInt(String(v), 10))
        .refine(hours => hours >= 1 && hours <= 60, 'Die Wochenstunden müssen zwischen 1 und 60 liegen.').optional(),
      onlyStammschule: z.boolean().optional(),
      isPartTime: z.boolean().optional(),
      schedule: teacherScheduleSchema,
      qualifications: z.string().optional(),
      qualificationType: teacherQualificationFields.qualificationType.optional(),
      canTeachSports: teacherQualificationFields.canTeachSports.optional(),
      specialistFields: specialistFieldListSchema.optional(),
      status: teacherStatusSchema.optional(),
      address: z.string().optional(),
      postalCode: POSTAL_CODE_SCHEMA.optional(),
      gender: z.enum(['FEMALE', 'MALE', 'DIVERSE']).optional().nullable(),
      homeLat: z.coerce.number().finite().min(-90).max(90).optional(),
      homeLng: z.coerce.number().finite().min(-180).max(180).optional(),
      preferredType: z.enum(['GRUNDSCHULE', 'MITTELSCHULE', 'BOTH']).optional(),
      password: z.string().min(12, 'Passwort muss mindestens 12 Zeichen lang sein').max(200).optional().nullable(),
    }).superRefine((value, ctx) => {
      if (value.password && !value.email) {
        ctx.addIssue({ code: 'custom', path: ['email'], message: 'Für einen Lehrkraft-Zugang ist eine E-Mail-Adresse erforderlich.' });
      }
    });

    const parsedData = TeacherUpdateSchema.safeParse(data);
    if (!parsedData.success) {
      return NextResponse.json({ error: parsedData.error.issues[0].message }, { status: 400 });
    }
    const validatedData = parsedData.data;

    const existingTeacher = await prisma.teacher.findUnique({
      where: { id: p.id },
      include: { stammschule: true }
    });

    if (!existingTeacher || existingTeacher.stammschule?.schulamtId !== userSession.id) {
      return NextResponse.json({ error: 'Sie können nur Mobile Reserven Ihres Schulamts ändern.' }, { status: 403 });
    }

    // Wird die Stammschule geändert, muss auch die ZIEL-Schule zum eigenen Schulamt gehören.
    // Sonst ließe sich eine Lehrkraft an eine fremde Schule umhängen (Kenntnis der fremden
    // UUID genügte); die Herkunfts-Schule ist oben bereits geprüft.
    if (validatedData.stammschuleId && validatedData.stammschuleId !== existingTeacher.stammschuleId) {
      const targetSchool = await prisma.school.findUnique({
        where: { id: validatedData.stammschuleId },
        select: { schulamtId: true },
      });
      if (!targetSchool || targetSchool.schulamtId !== userSession.id) {
        return NextResponse.json({ error: 'Die Ziel-Schule gehört nicht zu Ihrem Schulamt.' }, { status: 403 });
      }
    }

    const settings = await officeFormSettings(userSession.id);
    const specialistFields = resolveTeacherSpecialistFields({ requested: validatedData.specialistFields, qualificationType: validatedData.qualificationType, offered: settings.specialistFields });
    if (validatedData.schoolDistrict !== undefined) {
      try { validatedData.schoolDistrict = validateSchoolDistrict(validatedData.schoolDistrict, settings.schoolDistricts, existingTeacher.schoolDistrict); }
      catch (error) { if (error instanceof SchoolDistrictNotAllowedError) return NextResponse.json({ error: error.message }, { status: 400 }); throw error; }
    }
    const isFullUpdate = validatedData.name !== undefined;
    if (isFullUpdate && existingTeacher.userId && !validatedData.email) {
      return NextResponse.json({ error: 'Für eine Lehrkraft mit Zugang ist eine E-Mail-Adresse erforderlich.' }, { status: 400 });
    }
    const { password, schedule, specialistFields: _requestedSpecialistFields, ...restData } = validatedData;
    void password; void _requestedSpecialistFields;
    const isPartTime = validatedData.isPartTime ?? existingTeacher.isPartTime;
    const updatedSchedule = !isPartTime
      ? null
      : schedule === undefined ? undefined : schedule === null ? null : JSON.stringify(schedule);
    let finalData: Prisma.TeacherUncheckedUpdateInput = { ...restData, schedule: updatedSchedule, specialistFields };

    if (isFullUpdate) {
      const details = z.object(teacherQualificationFields).safeParse(validatedData);
      if (!details.success) return NextResponse.json({ error: details.error.issues[0].message }, { status: 400 });
      if (!validatedData.address?.trim() || !validatedData.postalCode ||
          validatedData.homeLat === undefined || validatedData.homeLng === undefined) {
        return NextResponse.json({ error: 'Postalische Anschrift, Postleitzahl und ein bestätigter Karten-Pin sind erforderlich.' }, { status: 400 });
      }

      finalData = {
        name: validatedData.name,
        email: validatedData.email || null,
        phone: validatedData.phone || null,
        stammschuleId: validatedData.stammschuleId,
        schoolDistrict: validatedData.schoolDistrict,
        onlyStammschule: validatedData.onlyStammschule,
        maxWeeklyHours: validatedData.maxWeeklyHours !== undefined ? validatedData.maxWeeklyHours : existingTeacher.maxWeeklyHours,
        isPartTime: validatedData.isPartTime !== undefined ? validatedData.isPartTime : existingTeacher.isPartTime,
        schedule: updatedSchedule,
        qualifications: validatedData.qualifications !== undefined ? validatedData.qualifications : existingTeacher.qualifications,
        qualificationType: validatedData.qualificationType,
        canTeachSports: validatedData.canTeachSports,
        specialistFields,
        address: validatedData.address,
        postalCode: validatedData.postalCode,
        // Full form submissions historically omitted status. Preserve the
        // existing lifecycle state rather than implicitly reactivating people.
        status: statusForTeacherUpdate(validatedData.status, existingTeacher.status),
        preferredType: validatedData.preferredType !== undefined ? validatedData.preferredType : existingTeacher.preferredType,
        gender: validatedData.gender || null,
        homeLat: validatedData.homeLat,
        homeLng: validatedData.homeLng,
      };
    }

    const hashedPassword = (isFullUpdate && validatedData.password)
      ? await bcrypt.hash(validatedData.password, 12)
      : null;

    const teacher = await prisma.$transaction(async (tx) => {
      if (isFullUpdate && validatedData.email) {
        const userEmail = validatedData.email.trim().toLowerCase();
        const existingUserWithEmail = await tx.user.findUnique({
          where: { email: userEmail },
        });
        if (existingUserWithEmail && existingUserWithEmail.id !== existingTeacher.userId) {
          throw new Error('EMAIL_EXISTS');
        }
      }

      const updatedTeacher = await tx.teacher.update({
        where: { id: p.id },
        data: finalData,
      });

      // userId is the person/login identity shared by copied school-year rows.
      // Keep its denormalized display identity in sync across those rows; do
      // not copy year-specific workload, school, address, or lifecycle state.
      if (isFullUpdate && updatedTeacher.userId) {
        await tx.teacher.updateMany({
          where: { userId: updatedTeacher.userId },
          data: { name: updatedTeacher.name, email: updatedTeacher.email },
        });
      }

      if (isFullUpdate && hashedPassword) {
        const userEmail = validatedData.email!.trim().toLowerCase();
        const user = updatedTeacher.userId ? await tx.user.findUnique({ where: { id: updatedTeacher.userId } }) : null;
        if (user) {
          await tx.user.update({
            where: { id: user.id },
            data: { email: userEmail, name: updatedTeacher.name, password: hashedPassword, isActive: updatedTeacher.status !== 'PENDING', sessionVersion: { increment: 1 } },
          });
        } else {
          const newUser = await tx.user.create({
            data: { email: userEmail, name: updatedTeacher.name, password: hashedPassword, role: 'TEACHER', isActive: updatedTeacher.status !== 'PENDING' },
          });
          await tx.teacher.update({ where: { id: p.id }, data: { userId: newUser.id } });
        }
      } else if (isFullUpdate && validatedData.email) {
        const user = updatedTeacher.userId ? await tx.user.findUnique({ where: { id: updatedTeacher.userId } }) : null;
        if (user) {
          await tx.user.update({
            where: { id: user.id },
            data: { email: validatedData.email.trim().toLowerCase(), name: updatedTeacher.name },
          });
        }
      }

      return updatedTeacher;
    });

    return NextResponse.json(teacher);
  } catch (error) {
    if (error instanceof Error && error.message === 'EMAIL_EXISTS') {
      return NextResponse.json({ error: 'Diese E-Mail-Adresse wird bereits von einem anderen Benutzer verwendet.' }, { status: 409 });
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return NextResponse.json({ error: 'Diese E-Mail-Adresse wird bereits von einem anderen Benutzer verwendet.' }, { status: 409 });
    }
    console.error('Failed to update teacher:', error);
    return NextResponse.json({ error: 'Die Mobile Reserve konnte nicht gespeichert werden. Bitte versuchen Sie es erneut.' }, { status: 500 });
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: 'Bitte melden Sie sich erneut an.' }, { status: 401 });
  if (user.role !== 'SCHULAMT') return NextResponse.json({ error: 'Dafür haben Sie keine Berechtigung.' }, { status: 403 });
  const parsed = z.string().uuid().safeParse((await params).id);
  if (!parsed.success) return NextResponse.json({ error: 'Ungültige Lehrkraft-ID.' }, { status: 400 });

  try {
    // Keep ownership, references and shared-login checks in the same transaction
    // as deletion, including when another school-year copy is created concurrently.
    const result = await prisma.$transaction(async tx => {
      const teacher = await tx.teacher.findFirst({
        where: { id: parsed.data, stammschule: { schulamtId: user.id } },
        select: {
          id: true,
          user: { select: { id: true, role: true } },
          _count: { select: { assignments: true } },
        },
      });
      if (!teacher) return { error: 'Mobile Reserve nicht gefunden.', status: 404 };
      // Even rejected assignments are part of the evidence/history and retain
      // an ON DELETE RESTRICT foreign key. Do not silently remove them.
      if (teacher._count.assignments > 0) {
        return { error: 'Diese Mobile Reserve hat bereits Einsätze in diesem Schuljahr und kann deshalb nicht gelöscht werden. Die Einsatznachweise müssen erhalten bleiben.', status: 409 };
      }
      if (teacher.user && teacher.user.role !== 'TEACHER') {
        return { error: 'Der verknüpfte Zugang wird anderweitig verwendet. Die Mobile Reserve kann nicht gelöscht werden.', status: 409 };
      }

      await tx.absence.deleteMany({ where: { teacherId: teacher.id } });
      // Leave and reporting periods belong to this year row and cascade.
      await tx.teacher.delete({ where: { id: teacher.id } });
      if (teacher.user) {
        const otherProfiles = await tx.teacher.count({ where: { userId: teacher.user.id } });
        if (otherProfiles === 0) await tx.user.delete({ where: { id: teacher.user.id } });
      }
      return { success: true, status: 200 };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });

    return NextResponse.json(result.error ? { error: result.error } : { success: true }, { status: result.status });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && ['P2003', 'P2034', 'P2025'].includes(error.code)) {
      return NextResponse.json({ error: 'Die Mobile Reserve wird inzwischen verwendet oder wurde geändert. Bitte laden Sie die Liste neu.', }, { status: 409 });
    }
    console.error('Teacher deletion failed.');
    return NextResponse.json({ error: 'Die Mobile Reserve konnte nicht gelöscht werden.' }, { status: 500 });
  }
}
