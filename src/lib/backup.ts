import { prisma } from './prisma';
import { collectTenantAssets } from './backupAssets';
import { PUBLIC_INSTANCE_SETTING_IDS, settingsFromRecords } from './publicInstanceSettings';

export async function generateBackupData(schulamtId: string) {
  // Keep related rows from one PostgreSQL snapshot, but deliberately collect
  // files afterwards so slow disk I/O never extends the database transaction.
  const snapshot = await prisma.$transaction(async (tx) => {
  const profile = await tx.schulamtProfile.findUnique({
    where: { userId: schulamtId }
  });
  // These are the only instance-wide records a tenant backup may carry. Secrets,
  // transport settings and administrative state are deliberately excluded.
  const publicInstanceSettings = settingsFromRecords(await tx.systemSetting.findMany({
    where: { id: { in: [...PUBLIC_INSTANCE_SETTING_IDS] } },
  }));

  // 2. Schulen abrufen
  const schools = await tx.school.findMany({
    where: { schulamtId: schulamtId }
  });
  const schoolIds = schools.map(s => s.id);
  const schoolLocations = await tx.schoolLocation.findMany({ where: { schoolId: { in: schoolIds } } });

  // 3. Lehrkräfte abrufen
  const teachers = await tx.teacher.findMany({
    where: { stammschuleId: { in: schoolIds } }
  });
  const teacherIds = teachers.map(t => t.id);

  // 4. Anforderungen abrufen
  const requests = await tx.request.findMany({
    where: { schoolId: { in: schoolIds } }
  });
  const requestIds = requests.map(r => r.id);

  // 5. Zuweisungen abrufen
  const assignments = await tx.assignment.findMany({
    where: { requestId: { in: requestIds } }
  });
  const assignmentHourCorrections = await tx.assignmentHourCorrection.findMany({ where: { assignment: { requestId: { in: requestIds } } } });
  const requestLifecycleEvents = await tx.requestLifecycleEvent.findMany({ where: { requestId: { in: requestIds } } });

  // 6. Fehlzeiten abrufen
  const absences = await tx.absence.findMany({
    where: { teacherId: { in: teacherIds } }
  });

  // 6b. Längere Abwesenheiten abrufen (Mutterschutz, Elternzeit, ...)
  const leavePeriods = await tx.leavePeriod.findMany({
    where: { teacherId: { in: teacherIds } }
  });
  const reportingPeriods = await tx.reserveReportingPeriod.findMany({ where: { teacherId: { in: teacherIds } } });
  const governmentReports = await tx.governmentReport.findMany({ where: { schulamtId } });

  // 7. Relevante Benutzer abrufen (Schulen und Lehrkräfte)
  const usersRaw = await tx.user.findMany({
    where: {
      OR: [
        { schoolId: { in: schoolIds } },
        { teachers: { some: { id: { in: teacherIds } } } }
      ]
    }
  });

  // Freiwilliger Fahrtennachweis (nur Reserve-Konten): getrennter genauer Startpunkt und Entfernungen.
  const travelUserIds = usersRaw.filter(u => u.role === 'TEACHER').map(u => u.id);
  const travelLogSettings = await tx.travelLogSettings.findMany({ where: { userId: { in: travelUserIds } } });
  const travelDistances = await tx.travelDistance.findMany({ where: { userId: { in: travelUserIds }, schoolId: { in: schoolIds } } });

  const users = usersRaw.map(({ password, ...rest }) => {
    void password;
    return rest;
  });

  return { profile, publicInstanceSettings, users, schools, schoolLocations, teachers, requests, assignments, assignmentHourCorrections, requestLifecycleEvents, absences, leavePeriods, reportingPeriods, governmentReports, travelLogSettings, travelDistances };
  }, { isolationLevel: 'RepeatableRead' });

  const assets = await collectTenantAssets({
    profileLogoUrl: snapshot.profile?.logoUrl,
    publicInstanceLoginLogoUrl: snapshot.publicInstanceSettings.loginLogoUrl,
    profileSignatureUrl: snapshot.profile?.signatureUrl,
    schoolImageUrls: [...snapshot.schools, ...snapshot.schoolLocations].map(s => s.imageUrl),
  });

  // Wir speichern das Datum des Backups und Version 2.0
  return {
    version: '2.0',
    timestamp: new Date().toISOString(),
    schulamtId: schulamtId,
    data: {
      ...snapshot,
      assets,
    }
  };
}
