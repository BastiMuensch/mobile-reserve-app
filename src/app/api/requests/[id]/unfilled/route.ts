import { NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { runSerializable } from '@/lib/serializableTransaction';
import { getSessionUser } from '@/lib/auth';
import { deliverOutboxIds, enqueueEmailInTransaction } from '@/lib/emailOutbox';
import { recalculateRequestStatus } from '@/lib/leaveService';
import { getOpenRequestDays, getRequestCoverageStatus } from '@/lib/requestDays';
import { activeUnfilledDays, parseUnfilledDays } from '@/lib/unfilledDays';
import { isValidDateKey } from '@/lib/dateKey';
import { buildUnfilledEmail, buildReopenedEmail } from '@/lib/requestEmail';
import { z } from 'zod';

const DecisionSchema = z.object({
  date: z.string().refine(isValidDateKey, 'Bitte wählen Sie einen gültigen Einsatztag.').optional(),
  dates: z.array(z.string().refine(isValidDateKey, 'Bitte wählen Sie gültige Einsatztage.'))
    .min(1, 'Bitte wählen Sie mindestens einen Einsatztag.')
    .max(400, 'Bitte wählen Sie höchstens 400 Einsatztage.')
    .refine(dates => new Set(dates).size === dates.length, 'Jeder Einsatztag darf nur einmal ausgewählt sein.')
    .optional(),
  reason: z.string().max(500, 'Die Begründung darf höchstens 500 Zeichen lang sein.').optional(),
}).refine(value => value.date === undefined || value.dates === undefined, 'Bitte wählen Sie entweder einen einzelnen Tag oder mehrere Einsatztage.');

async function readPayload(request: Request) {
  const body = await request.text();
  if (!body.trim()) return DecisionSchema.safeParse({});
  try {
    return DecisionSchema.safeParse(JSON.parse(body));
  } catch {
    return DecisionSchema.safeParse({ date: '' });
  }
}

async function loadOwnedRequest(tx: Prisma.TransactionClient, id: string, schulamtId: string) {
  const req = await tx.request.findUnique({
    where: { id },
    include: { location: true, school: { include: { user: true } }, assignments: true },
  });
  if (!req) return { error: NextResponse.json({ error: 'Bedarf nicht gefunden.' }, { status: 404 }) };
  if (req.school.schulamtId !== schulamtId) {
    return { error: NextResponse.json({ error: 'Bedarf gehört nicht zu Ihrem Schulamt.' }, { status: 403 }) };
  }
  return { req };
}

async function decisionResponse(committed: {
  updated: object;
  notification: { warning?: string; outboxId?: string } | null;
}) {
  const warnings: string[] = [];
  if (committed.notification?.warning) warnings.push(committed.notification.warning);
  if (committed.notification?.outboxId) {
    const delivery = await deliverOutboxIds([committed.notification.outboxId]);
    if (delivery.delivered !== 1) warnings.push('Die Entscheidung wurde gespeichert, aber die E-Mail an die Schule wurde nicht sofort zugestellt.');
  }
  return NextResponse.json({
    ...committed.updated,
    notificationWarning: warnings.length > 0,
    notificationWarnings: warnings.length > 0 ? warnings : undefined,
  });
}

function errorResponse(error: unknown) {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') {
    return NextResponse.json({ error: 'Der Bedarf wurde gleichzeitig geändert. Bitte aktualisieren Sie die Daten und versuchen Sie es erneut.' }, { status: 409 });
  }
  console.error('Tageweise Absage fehlgeschlagen:', error);
  return NextResponse.json({ error: 'Die Entscheidung konnte nicht gespeichert werden.' }, { status: 500 });
}

/** Records the explicitly selected days atomically; other days remain available. */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user || user.role !== 'SCHULAMT') return NextResponse.json({ error: 'Bitte melden Sie sich erneut an.' }, { status: 401 });
  try {
    const { id } = await params;
    const parsed = await readPayload(request);
    if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });

    const committed = await runSerializable(async tx => {
      const loaded = await loadOwnedRequest(tx, id, user.id);
      if (loaded.error) return { error: loaded.error };
      const req = loaded.req;
      const status = getRequestCoverageStatus(req, req.assignments);
      if (status !== 'PENDING' && status !== 'PARTIALLY_FILLED') {
        return { error: NextResponse.json({ error: 'Dieser Bedarf ist nicht offen. Bitte aktualisieren Sie die Daten.' }, { status: 409 }) };
      }
      const openDays = getOpenRequestDays(req, req.assignments);
      // Older clients without a date can still mark a single-day request. A longer
      // request requires a deliberate selection, never a silent whole-range refusal.
      const dates = parsed.data.dates
        ?? (parsed.data.date ? [parsed.data.date] : openDays.length === 1 ? [openDays[0].date] : []);
      if (dates.length === 0) return { error: NextResponse.json({ error: 'Bitte wählen Sie den Einsatztag für die Absage.' }, { status: 400 }) };
      const openByDate = new Map(openDays.map(day => [day.date, day]));
      if (dates.some(date => !openByDate.has(date))) {
        return { error: NextResponse.json({
          error: dates.length === 1
            ? 'Für den gewählten Tag besteht kein offener Bedarf mehr.'
            : 'Für mindestens einen gewählten Tag besteht kein offener Bedarf mehr. Es wurde keine Absage gespeichert. Bitte aktualisieren Sie den Vorschlag.',
        }, { status: 409 }) };
      }
      const sortedDates = [...dates].sort();
      const reason = parsed.data.reason?.trim() || null;
      const history = parseUnfilledDays(req.unfilledDays);
      const decidedAt = new Date().toISOString();
      history.push(...sortedDates.map(date => ({ date, reason, decidedAt })));
      await tx.request.update({ where: { id }, data: { unfilledDays: JSON.stringify(history) } });
      await recalculateRequestStatus(tx, id);
      const updated = await tx.request.findUniqueOrThrow({ where: { id } });
      const notification = req.school.user?.email
        ? await enqueueEmailInTransaction(tx, {
          to: req.school.user.email,
          ...buildUnfilledEmail(req, sortedDates.map(date => ({ date, hours: openByDate.get(date)!.hours })), reason),
          schulamtId: user.id,
        }) : null;
      return { updated, notification };
    });
    if (committed.error) return committed.error;
    return await decisionResponse(committed);
  } catch (error) {
    return errorResponse(error);
  }
}

/** Explicit day reversal; supports legacy whole-request decisions without a date. */
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user || user.role !== 'SCHULAMT') return NextResponse.json({ error: 'Bitte melden Sie sich erneut an.' }, { status: 401 });
  try {
    const { id } = await params;
    const parsed = await readPayload(request);
    if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });
    if (parsed.data.dates) return NextResponse.json({ error: 'Bitte nehmen Sie Absagen für einzelne Einsatztage zurück.' }, { status: 400 });

    const committed = await runSerializable(async tx => {
      const loaded = await loadOwnedRequest(tx, id, user.id);
      if (loaded.error) return { error: loaded.error };
      const req = loaded.req;
      const date = parsed.data.date;
      const legacy = req.status === 'UNFILLED' && !req.unfilledDays;
      if (legacy && date) return { error: NextResponse.json({ error: 'Diese ältere Absage gilt für den gesamten Bedarf und muss vollständig zurückgenommen werden.' }, { status: 400 }) };
      if (!legacy && (!date || !activeUnfilledDays(req.unfilledDays).some(day => day.date === date))) {
        return { error: NextResponse.json({ error: 'Für den gewählten Tag liegt keine aktive Absage vor.' }, { status: 409 }) };
      }
      if (req.status === 'CANCELLED') return { error: NextResponse.json({ error: 'Dieser Bedarf wurde storniert.' }, { status: 409 }) };
      // Ein beendeter Bedarf würde sonst über die Neuberechnung wieder offen.
      if (req.status === 'ENDED') return { error: NextResponse.json({ error: 'Dieser Bedarf ist bereits beendet. Die Absage bleibt als Verlauf erhalten.' }, { status: 409 }) };
      const history = parseUnfilledDays(req.unfilledDays).map(day => day.date === date && !day.revertedAt
        ? { ...day, revertedAt: new Date().toISOString() } : day);
      await tx.request.update({ where: { id }, data: {
        ...(legacy ? { unfilledReason: null, unfilledAt: null } : { unfilledDays: JSON.stringify(history) }),
        status: 'PENDING',
      } });
      await recalculateRequestStatus(tx, id);
      const updated = await tx.request.findUniqueOrThrow({ where: { id } });
      const notification = req.school.user?.email
        ? await enqueueEmailInTransaction(tx, {
          to: req.school.user.email,
          ...buildReopenedEmail(req, date),
          schulamtId: user.id,
        }) : null;
      return { updated, notification };
    });
    if (committed.error) return committed.error;
    return await decisionResponse(committed);
  } catch (error) {
    return errorResponse(error);
  }
}
