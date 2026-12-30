import { useState, useCallback, useRef, useEffect } from "react";
import { requestedDeploymentLabel, SPECIALIST_SCHOOL_TYPE } from "@/lib/specialistFields";
import { Card, CardContent, CardDescription, CardHeader, CardTitle, CardFooter } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { PlusCircle, Calendar, Clock, AlertCircle, MessageSquare } from "lucide-react";

import { AuthUser } from "../AuthProvider";
import { useToast } from "@/components/ui/toast";
import { isValidDateKey, parseDateKeyStrict, toLocalDateInputValue } from "@/lib/dateKey";
import { getScheduleHourTotals, latestRequestDateMessage } from "@/lib/requestValidation";
import { latestRequestDateKey } from "@/lib/schoolYear";
import { formatDay } from "@/lib/displayDate";
import { nextTeachingDay, schoolFreeReason } from "@/lib/schoolCalendar";
import { handleUnauthorized } from "@/lib/authClient";
import { REQUEST_PRIORITY_OPTIONS } from "@/lib/requestPriority";
import { useUnsavedChanges } from "@/hooks/useUnsavedChanges";

const NO_SPECIALIST_FIELDS: string[] = [];
const WEEKDAYS = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag'];
const LESSON_HOURS = Array.from({ length: 10 }, (_, index) => index + 1);

export function SchoolRequestForm({ user, fetchRequests, requestUrgencyNoteEnabled = false, specialistFieldOptions = NO_SPECIALIST_FIELDS, onSuccess, onDirtyChange, onSubmittingChange, embedded = false }: { user: AuthUser | null, fetchRequests: () => void, requestUrgencyNoteEnabled?: boolean, specialistFieldOptions?: string[], onSuccess?: () => void, onDirtyChange?: (dirty: boolean) => void, onSubmittingChange?: (submitting: boolean) => void, embedded?: boolean }) {
  const { toast, dismiss } = useToast();
  const [date, setDate] = useState(() => nextTeachingDay(toLocalDateInputValue()));
  // Shown at the field itself; a toast alone does not tell which date to correct.
  const [dateError, setDateError] = useState<{ field: "date" | "endDate"; message: string } | null>(null);
  const errorToast = useRef<string | null>(null);
  const [endDate, setEndDate] = useState("");
  const [priority, setPriority] = useState("UNPLANNED_ABSENCE");
  const [dailyLessons, setDailyLessons] = useState<number[]>([]);
  const [substitutedTeacher, setSubstitutedTeacher] = useState("");
  const [className, setClassName] = useState("");
  const [requestedSchoolType, setRequestedSchoolType] = useState(user?.school?.type === 'GRUNDSCHULE' || user?.school?.type === 'MITTELSCHULE' ? user.school.type : '');
  const [gradeLevel, setGradeLevel] = useState('');
  const [requestedSpecialistField, setRequestedSpecialistField] = useState('');
  const specialistModule = specialistFieldOptions.length > 0;
  // The office may switch the module off while a draft is open.
  const effectiveSchoolType = requestedSchoolType === SPECIALIST_SCHOOL_TYPE && !specialistModule ? '' : requestedSchoolType;
  const effectiveSpecialistField = effectiveSchoolType === SPECIALIST_SCHOOL_TYPE && specialistFieldOptions.includes(requestedSpecialistField) ? requestedSpecialistField : '';
  const [requiredSubject, setRequiredSubject] = useState('');
  const [locationId, setLocationId] = useState("");
  const locations = (user?.school?.locations ?? []).filter(location => location.isActive);
  const [comments, setComments] = useState("");
  const [hasUrgencyNote, setHasUrgencyNote] = useState(false);
  const [urgencyNote, setUrgencyNote] = useState("");
  const [isLongTerm, setIsLongTerm] = useState(false);
  // Nur bei Längerfristig + Ungeplanter Ausfall wählbar (siehe Checkbox unten) –
  // deshalb beim Wechsel von Modus oder Priorität immer zurücksetzen.
  const [isOpenEnded, setIsOpenEnded] = useState(false);
  const [schedule, setSchedule] = useState<Record<string, number[]>>({
    "1": [], "2": [], "3": [], "4": [], "5": []
  });
  // State updates are asynchronous, so a ref is necessary to close the small
  // double-click/Enter-key window before a disabled button is rendered.
  const isSubmittingRef = useRef(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  // Keep a key after an ambiguous network/server failure. A retry of the same
  // form can then return the committed request instead of creating a duplicate;
  // changing any submitted field deliberately starts a fresh attempt.
  const retryAttemptRef = useRef<{ fingerprint: string; key: string } | null>(null);
  const draft = JSON.stringify({ date, endDate, priority, dailyLessons, substitutedTeacher, className, requestedSchoolType, requestedSpecialistField, gradeLevel, requiredSubject, locationId, comments, hasUrgencyNote, urgencyNote, isLongTerm, isOpenEnded, schedule });
  const [initialDraft] = useState(draft);
  const dirty = draft !== initialDraft;
  useUnsavedChanges(dirty);
  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);
  useEffect(() => { onSubmittingChange?.(isSubmitting); }, [isSubmitting, onSubmittingChange]);

  const toggleDay = useCallback((day: string) => {
    setSchedule(prev => {
      const allSelected = prev[day].length === 10;
      return { ...prev, [day]: allSelected ? [] : LESSON_HOURS };
    });
  }, []);

  const toggleHour = useCallback((day: string, hour: number) => {
    setSchedule(prev => {
      const prevHours = prev[day];
      if (prevHours.includes(hour)) {
        return { ...prev, [day]: prevHours.filter(h => h !== hour) };
      } else {
        return { ...prev, [day]: [...prevHours, hour].sort((a,b) => a-b) };
      }
    });
  }, []);

  const showDateError = (field: "date" | "endDate", message: string) => {
    setDateError({ field, message });
    document.getElementById(field)?.focus();
  };

  const showError = (title: string) => {
    errorToast.current = toast({ variant: "error", title });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmittingRef.current) return;
    if (!date) return;
    if (errorToast.current) dismiss(errorToast.current);
    setDateError(null);
    if (!isValidDateKey(date)) {
      showDateError("date", "Bitte geben Sie ein gültiges Datum an.");
      return;
    }
    if (!effectiveSchoolType) {
      showError(specialistModule ? 'Bitte wählen Sie Grundschule, Mittelschule oder Fachlehrkraft.' : 'Bitte wählen Sie die benötigte Schulart.');
      return;
    }
    if (requestUrgencyNoteEnabled && hasUrgencyNote && !urgencyNote.trim()) {
      showError("Bitte füllen Sie die aktivierte Nachricht ans Schulamt aus.");
      return;
    }
    if (locationId && locationId !== "main" && !locations.some(location => location.id === locationId)) {
      setLocationId("");
      showError("Die gewählte Außenstelle ist nicht mehr aktiv. Bitte prüfen Sie den Einsatzort erneut.");
      return;
    }
    if (locations.length > 0 && !locationId) {
      showError("Bitte wählen Sie den Einsatzort.");
      return;
    }

    const todayKey = toLocalDateInputValue();
    if (date < todayKey) {
      showDateError("date", "Das Startdatum darf nicht in der Vergangenheit liegen.");
      return;
    }
    if (date > latestRequestDateKey(todayKey)) {
      showDateError("date", latestRequestDateMessage(todayKey));
      return;
    }

    if (isLongTerm && !isOpenEnded && !endDate) {
      showDateError("endDate", "Bitte geben Sie für längerfristige Bedarfe ein Enddatum an.");
      return;
    }

    if (isLongTerm && !isOpenEnded && endDate && endDate < date) {
      showDateError("endDate", "Das Enddatum darf nicht vor dem Startdatum liegen.");
      return;
    }
    if (isLongTerm && !isOpenEnded && endDate > latestRequestDateKey(todayKey)) {
      showDateError("endDate", latestRequestDateMessage(todayKey));
      return;
    }

    const freeReason = !isLongTerm ? schoolFreeReason(date) : null;
    if (freeReason) {
      showDateError("date", `An diesem Tag ist kein Unterricht (${freeReason}). Bitte wählen Sie einen Unterrichtstag.`);
      return;
    }

    const weekday = parseDateKeyStrict(date).getUTCDay();
    const selectedSchedule = isLongTerm ? schedule : { [weekday]: dailyLessons };
    const { dailyMaximum, weeklyTotal } = getScheduleHourTotals(selectedSchedule);
    if (weeklyTotal === 0) {
      showError("Bitte markieren Sie mindestens eine benötigte Unterrichtsstunde.");
      return;
    }

    const submitPayload = {
      schoolId: user?.schoolId,
      locationId: locations.length > 0 && locationId !== "main" ? locationId : null,
      date,
      endDate: isLongTerm && !isOpenEnded ? (endDate || null) : null,
      priority,
      startHour: isLongTerm ? 1 : dailyLessons[0],
      hours: dailyMaximum,
      weeklyHours: weeklyTotal,
      substitutedTeacher,
      className,
      schedule: JSON.stringify(selectedSchedule),
      requestedSchoolType: effectiveSchoolType,
      requestedSpecialistField: effectiveSpecialistField || null,
      gradeLevel: gradeLevel ? Number(gradeLevel) : null,
      requiredSubject: requiredSubject.trim() || null,
      qualifications: effectiveSchoolType === SPECIALIST_SCHOOL_TYPE ? `Fachlehrkraft${effectiveSpecialistField ? ` ${effectiveSpecialistField}` : ''}` : requestedDeploymentLabel({ requestedSchoolType: effectiveSchoolType }) ?? '',
      comments: comments.trim(),
      hasUrgencyNote: requestUrgencyNoteEnabled && hasUrgencyNote,
      urgencyNote: requestUrgencyNoteEnabled && hasUrgencyNote ? urgencyNote.trim() : "",
      isOpenEnded: isLongTerm && isOpenEnded,
    };
    const fingerprint = JSON.stringify(submitPayload);
    const retryAttempt = retryAttemptRef.current;
    const idempotencyKey = retryAttempt?.fingerprint === fingerprint
      ? retryAttempt.key
      : crypto.randomUUID();
    retryAttemptRef.current = { fingerprint, key: idempotencyKey };

    isSubmittingRef.current = true;
    setIsSubmitting(true);
    try {
      const res = await fetch("/api/requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...submitPayload, idempotencyKey }),
      });
      if (res.status === 401) {
        retryAttemptRef.current = null;
        handleUnauthorized();
        return;
      }
      
      if (res.ok) {
        retryAttemptRef.current = null;
        toast({
          variant: "success",
          title: "Bedarf wurde gemeldet.",
          description: `Vertretung für ${substitutedTeacher.trim()}, ${isLongTerm ? "ab " : ""}${formatDay(date)}. Das Schulamt sieht den Bedarf jetzt in seiner Übersicht.`,
        });
        setDate(nextTeachingDay(toLocalDateInputValue()));
        setEndDate("");
        setPriority("UNPLANNED_ABSENCE");
        setDailyLessons([]);
        setSubstitutedTeacher("");
        setClassName("");
        setComments("");
        setHasUrgencyNote(false);
        setUrgencyNote("");
        setLocationId("");
        setRequestedSchoolType(user?.school?.type === 'GRUNDSCHULE' || user?.school?.type === 'MITTELSCHULE' ? user.school.type : '');
        setGradeLevel('');
        setRequestedSpecialistField('');
        setRequiredSubject('');
        setIsLongTerm(false);
        setIsOpenEnded(false);
        setSchedule({ "1": [], "2": [], "3": [], "4": [], "5": [] });
        fetchRequests();
        onSuccess?.();
      } else {
        const err = await res.json();
        // Validation/authorization failures cannot have committed the request.
        // A 409 is retained so a same-key/payload mismatch cannot be turned
        // into a new demand by repeatedly pressing submit.
        if (res.status >= 400 && res.status < 500 && res.status !== 409) {
          retryAttemptRef.current = null;
        }
        showError(err.error || "Der Bedarf konnte nicht gemeldet werden.");
      }
    } catch (error) {
      console.error('Failed to submit request:', error);
      showError("Keine Verbindung zum Server. Ihre Angaben bleiben erhalten. Bitte versuchen Sie es erneut.");
    } finally {
      isSubmittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  return (
    <Card className={embedded ? "overflow-visible rounded-none border-0 bg-transparent py-0 shadow-none ring-0" : "border border-border bg-card"}>
      {!embedded && <CardHeader>
        <CardTitle className="flex items-center gap-2 text-xl tracking-tight">
          <PlusCircle className="h-5 w-5 text-primary" />
          Bedarf melden
        </CardTitle>
        <CardDescription>Fordern Sie eine Mobile Reserve für einen bestimmten Tag an.</CardDescription>
      </CardHeader>}
      <form onSubmit={handleSubmit}>
        <fieldset disabled={isSubmitting} className="min-w-0">
        <CardContent className={embedded ? "space-y-5 px-0" : "space-y-5"}>
          <p className="text-xs text-muted-foreground">Bayerische Ferien, Feiertage und Buß- und Bettag werden bei der Unterrichtsplanung ausgelassen. Ferientermine sind bis September 2030 hinterlegt.</p>
          {locations.length > 0 && <fieldset className="space-y-2" disabled={isSubmitting}>
            <legend className="mb-2 font-medium text-sm">Einsatzort</legend>
            <div className="flex flex-wrap gap-2">
              {[{ id: "main", name: "Hauptstandort", address: user?.school?.address }, ...locations].map(location => (
                <label key={location.id} className={`flex max-w-full cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm ${locationId === location.id ? "border-primary bg-primary/5" : "border-border"}`}>
                  <input type="radio" name="locationId" value={location.id} checked={locationId === location.id} onChange={() => setLocationId(location.id)} required className="shrink-0 accent-primary" />
                  <span className="min-w-0 break-words">{location.name}</span>
                </label>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">{locationId === "main" ? user?.school?.address : locations.find(location => location.id === locationId)?.address || "Wo wird die Mobile Reserve benötigt?"}</p>
          </fieldset>}

          <div className="space-y-2">
            <Label htmlFor="priority" className="flex items-center gap-2 font-medium"><AlertCircle className="h-4 w-4 text-rose-700 dark:text-rose-400"/> Vertretungsgrund (Priorität)</Label>
            <Select value={priority} onValueChange={(val) => { if (val) { setPriority(val); setIsOpenEnded(false); } }}>
            <SelectTrigger id="priority" className="min-h-11 h-auto w-full [&_[data-slot=select-value]]:whitespace-normal [&_[data-slot=select-value]]:text-left">
                <SelectValue placeholder="Bitte wählen...">
                  {REQUEST_PRIORITY_OPTIONS.filter(option => option.value === priority).map(option => `${option.label} (Prio ${option.rank})`).join('')}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {REQUEST_PRIORITY_OPTIONS.map(option => <SelectItem key={option.value} value={option.value}>{option.label} (Prio {option.rank})</SelectItem>)}
              </SelectContent>
            </Select>
          </div>

          <div className="grid grid-cols-1 gap-2 border-b border-border pb-4 sm:grid-cols-2">
            <Button type="button" variant={!isLongTerm ? "default" : "outline"} className="min-h-11" onClick={() => { setIsLongTerm(false); setIsOpenEnded(false); }}>
              1 Tag Bedarf
            </Button>
            <Button type="button" variant={isLongTerm ? "default" : "outline"} className="min-h-11" onClick={() => setIsLongTerm(true)}>
              Längerfristig
            </Button>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="date" className="flex items-center gap-2 font-medium"><Calendar className="h-4 w-4 text-blue-700 dark:text-blue-400"/> {isLongTerm ? "Startdatum" : "Datum"}</Label>
              <Input id="date" type="date" required value={date} onChange={e => { setDate(e.target.value); setDateError(null); }} aria-invalid={dateError?.field === "date"} aria-describedby={dateError?.field === "date" ? "date-error" : undefined} className="min-h-11 border-border focus:ring-primary" />
              {dateError?.field === "date" && <p id="date-error" role="alert" className="text-sm text-destructive">{dateError.message}</p>}
            </div>
            {isLongTerm && (
              <div className="space-y-2">
                <Label htmlFor="endDate" className="flex items-center gap-2 font-medium"><Calendar className="h-4 w-4 text-blue-700 dark:text-blue-400"/> Enddatum</Label>
                <Input
                  id="endDate"
                  type="date"
                  min={date}
                  required={!isOpenEnded}
                  disabled={isOpenEnded}
                  value={isOpenEnded ? "" : endDate}
                  onChange={e => { setEndDate(e.target.value); setDateError(null); }}
                  aria-invalid={dateError?.field === "endDate"}
                  aria-describedby={dateError?.field === "endDate" ? "endDate-error" : undefined}
                  className="min-h-11 border-border focus:ring-primary"
                />
                {dateError?.field === "endDate" && <p id="endDate-error" role="alert" className="text-sm text-destructive">{dateError.message}</p>}
              </div>
            )}
          </div>

          {isLongTerm && priority === 'UNPLANNED_ABSENCE' && (
            <label className="flex items-center gap-2 text-sm text-muted-foreground cursor-pointer">
              <input
                type="checkbox"
                checked={isOpenEnded}
                onChange={e => { setIsOpenEnded(e.target.checked); if (e.target.checked) setEndDate(""); }}
                className="h-4 w-4 rounded border-border accent-primary"
              />
              Ende noch offen (bis auf Weiteres)
            </label>
          )}
          {isLongTerm && priority === 'UNPLANNED_ABSENCE' && isOpenEnded && (
            <p className="text-xs text-muted-foreground -mt-2">
              Bei einer Erkrankung ist das Ende meist unbekannt. Der Bedarf läuft weiter, bis Sie die Rückkehr melden.
            </p>
          )}

          {!isLongTerm && (
            <fieldset className="min-w-0">
              <legend className="mb-2 flex items-center gap-2 font-medium">
                <Clock className="h-4 w-4 text-primary" aria-hidden="true" /> Benötigte Unterrichtsstunden
              </legend>
              <div className="flex flex-wrap gap-2">
                {LESSON_HOURS.map(hour => (
                  <label key={hour} className="flex min-h-11 cursor-pointer items-center gap-1.5 rounded-lg border px-2 text-sm has-checked:border-primary has-checked:bg-primary/10 has-checked:text-primary">
                    <input
                      type="checkbox"
                      aria-label={`${hour}. Stunde`}
                      checked={dailyLessons.includes(hour)}
                      onChange={event => {
                        const checked = event.target.checked;
                        setDailyLessons(current => checked ? [...current, hour].sort((a, b) => a - b) : current.filter(lesson => lesson !== hour));
                      }}
                      className="accent-primary"
                    />
                    {hour}.
                  </label>
                ))}
              </div>
            </fieldset>
          )}

          {isLongTerm && (
            <fieldset className="space-y-2 pt-2">
              <legend className="font-medium flex items-center gap-2 mb-2"><Clock className="h-4 w-4 text-primary"/> Benötigte Unterrichtszeiten (Woche)</legend>
              {isOpenEnded && (
                <p className="text-xs text-muted-foreground -mt-1 mb-1">
                  Dieses Wochenmuster wird jede Woche neu besetzt, solange die Abwesenheit andauert.
                </p>
              )}
              <div className="border border-border rounded-md overflow-hidden text-xs">
                <div className="flex bg-muted text-center font-semibold">
                  <div className="w-8 shrink-0 border-r border-border py-3">Std.</div>
                  {['Mo', 'Di', 'Mi', 'Do', 'Fr'].map((day, i) => (
                    <button
                      type="button"
                      key={day}
                      className="min-h-11 min-w-0 flex-1 border-r border-border last:border-r-0 py-2 cursor-pointer hover:bg-accent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-inset"
                      onClick={() => toggleDay((i+1).toString())}
                      aria-label={`${WEEKDAYS[i]}: alle Stunden umschalten`}
                    >
                      {day}
                    </button>
                  ))}
                </div>
                {LESSON_HOURS.map(h => (
                  <div key={h} className="flex text-center border-t border-border">
                    <div className="w-8 shrink-0 border-r border-border py-3 bg-muted dark:bg-muted/50">{h}.</div>
                    {[1,2,3,4,5].map(day => {
                      const isSelected = schedule[day.toString()].includes(h);
                      return (
                        <button
                          type="button"
                          key={`${day}-${h}`}
                          className={`min-h-11 min-w-0 flex-1 border-r border-border last:border-r-0 py-2 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-inset ${isSelected ? 'bg-primary/15 text-primary' : 'bg-card text-muted-foreground/40 hover:bg-muted'}`}
                          onClick={() => toggleHour(day.toString(), h)}
                          aria-pressed={isSelected}
                          aria-label={`${WEEKDAYS[day - 1]}, ${h}. Stunde`}
                        >
                          {isSelected ? '✓' : '·'}
                        </button>
                      );
                    })}
                  </div>
                ))}
              </div>
            </fieldset>
          )}

          <div className="space-y-2 pt-2">
            <Label htmlFor="substitutedTeacher" className="flex items-center gap-2 font-medium">Vertretung für</Label>
            <Input
              id="substitutedTeacher"
              required
              placeholder="Name der ausgefallenen/fehlenden Lehrkraft..."
              value={substitutedTeacher}
              onChange={e => setSubstitutedTeacher(e.target.value)}
              maxLength={100}
              className="min-h-11 border-border focus:ring-primary"
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="className">Klasse / Lerngruppe (optional)</Label>
            <Input id="className" value={className} onChange={event => setClassName(event.target.value)} maxLength={80} placeholder="z. B. 3a" aria-describedby="className-help" />
            <p id="className-help" className="text-xs text-muted-foreground">Für dieselbe Klasse bitte immer dieselbe Bezeichnung verwenden. So kann das Schulamt Einsätze aus der Vorwoche berücksichtigen. Keine Schülernamen eintragen.</p>
          </div>

          <fieldset className="space-y-3 pt-2">
            <legend className="font-medium mb-2">{specialistModule ? 'Benötigte Lehrkraft' : 'Benötigte Schulart'}</legend>
            <div className="flex flex-wrap gap-2">
              {([['GRUNDSCHULE', 'Grundschule'], ['MITTELSCHULE', 'Mittelschule'], ...(specialistModule ? [[SPECIALIST_SCHOOL_TYPE, 'Fachlehrkraft']] : [])] as [string, string][]).map(([value, label]) => (
                <label key={value} className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-4 py-2 text-sm font-medium ${effectiveSchoolType === value ? 'border-primary bg-primary/10 text-primary' : 'border-border bg-muted'}`}>
                  <input type="radio" name="requestedSchoolType" value={value} required checked={effectiveSchoolType === value} onChange={() => { setRequestedSchoolType(value); setGradeLevel(''); }} className="accent-primary" />
                  {label}
                </label>
              ))}
            </div>
            {effectiveSchoolType === SPECIALIST_SCHOOL_TYPE ? <div className="space-y-2 rounded-lg border border-primary/30 bg-primary/5 p-3">
              <Label htmlFor="requestedSpecialistField">Fachrichtung</Label>
              <select id="requestedSpecialistField" className="min-h-11 w-full rounded-md border border-border bg-background px-3 text-sm sm:w-72" value={effectiveSpecialistField} onChange={event => setRequestedSpecialistField(event.target.value)}>
                <option value="">Beliebige Fachrichtung</option>
                {specialistFieldOptions.map(field => <option key={field} value={field}>Fachlehrkraft {field}</option>)}
              </select>
              <p className="text-xs text-muted-foreground">Passende Fachlehrkräfte werden zuerst vorgeschlagen. Sind keine frei, kann das Schulamt nach Rücksprache auch eine GS- oder MS-Lehrkraft einsetzen.</p>
            </div> : <p className="text-xs text-muted-foreground">Wählen Sie die Schulart des Unterrichts – auch an einer gemeinsamen Grund- und Mittelschule.</p>}
          </fieldset>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="gradeLevel">Jahrgangsstufe (optional)</Label>
              <select id="gradeLevel" className="min-h-11 w-full rounded-md border border-border bg-background px-3 text-sm" value={gradeLevel} onChange={event => setGradeLevel(event.target.value)}>
                <option value="">Nicht angegeben / mehrere Stufen</option>
                {Array.from({ length: 10 }, (_, index) => index + 1).filter(grade => effectiveSchoolType === 'GRUNDSCHULE' ? grade <= 4 : effectiveSchoolType === 'MITTELSCHULE' ? grade >= 5 : true).map(grade => <option key={grade} value={grade}>{grade}. Jahrgangsstufe</option>)}
              </select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="requiredSubject">Benötigtes Fach (optional)</Label>
              <Input id="requiredSubject" value={requiredSubject} onChange={event => setRequiredSubject(event.target.value)} maxLength={80} placeholder="z. B. Mathematik, Sport" />
            </div>
          </div>
          <p className="text-xs text-muted-foreground">Ohne Fachangabe wird eine Klassenvertretung gesucht. Ein Fachbedarf berücksichtigt auch entsprechend qualifizierte Fachlehrkräfte.</p>

          <div className="space-y-2 pt-2">
            <Label htmlFor="comments" className="flex items-center gap-2 font-medium"><MessageSquare className="h-4 w-4 text-rose-700 dark:text-rose-400"/> Wichtig: Hier Besonderheiten eintragen...</Label>
            <p className="text-xs text-muted-foreground">Das Schulprofil wird automatisch mitübermittelt. Hier können Sie zusätzliche Hinweise für die Mobile Reserve eintragen.</p>
            <Textarea
              id="comments"
              placeholder="WICHTIG: Bitte geben Sie hier genaue Unterrichtsstartzeiten, Treffpunkt und Parkmöglichkeiten ein..."
              className="h-20 resize-none border-rose-200 focus:border-rose-500 focus:ring-primary dark:border-rose-900/50"
              value={comments}
              onChange={e => setComments(e.target.value)}
            />
            <div className="bg-rose-50 dark:bg-rose-950/30 border-l-4 border-rose-500 p-3 mt-2 rounded-r-md">
              <p className="text-sm font-semibold text-rose-800 dark:text-rose-300">⚠️ Achtung Datenschutz:</p>
              <p className="text-xs text-rose-700 dark:text-rose-400 mt-1">Bitte tragen Sie hier keinerlei gesundheitliche Daten (z. B. Diagnosen wie Corona, Beinbruch) oder sensible persönliche Details zur ausfallenden Lehrkraft ein. Diese Angaben sind für die zugewiesene Lehrkraft essenziell (Startzeiten, Parkplatz, etc.), nicht für medizinische Details.</p>
            </div>
          </div>

          {requestUrgencyNoteEnabled && <div className={`space-y-3 rounded-lg border p-4 ${hasUrgencyNote ? "border-primary/30 bg-primary/5" : "border-border"}`}>
            <label className="flex cursor-pointer items-start gap-3 text-sm font-medium">
              <input
                type="checkbox"
                checked={hasUrgencyNote}
                onChange={e => setHasUrgencyNote(e.target.checked)}
                disabled={isSubmitting}
                aria-controls="urgency-note-field"
                aria-describedby="urgency-note-help"
                className="mt-0.5 h-4 w-4 shrink-0 accent-primary"
              />
              Nachricht ans Schulamt hinzufügen
            </label>
            <p id="urgency-note-help" className="text-xs text-muted-foreground">Organisatorische Nachricht nur für Ihre Schule und das Schulamt. Mobile Reserven sehen diese Nachricht nicht.</p>
            {hasUrgencyNote && <div id="urgency-note-field" className="space-y-2">
              <Label htmlFor="urgencyNote">Nachricht ans Schulamt (Pflichtfeld)</Label>
              <Textarea
                id="urgencyNote"
                required
                maxLength={2000}
                disabled={isSubmitting}
                value={urgencyNote}
                onChange={e => setUrgencyNote(e.target.value)}
                placeholder="Was soll das Schulamt zu diesem Bedarf wissen?"
                aria-describedby="urgency-note-privacy"
                className="min-h-24 border-border focus:ring-primary"
              />
              <p id="urgency-note-privacy" className="text-xs text-muted-foreground">Bitte beschränken Sie sich auf organisatorische Gründe. Keine Gesundheitsdaten oder sensiblen persönlichen Angaben.</p>
            </div>}
          </div>}

        </CardContent>
        <CardFooter className={embedded ? "px-0 pt-4" : undefined}>
          <Button type="submit" className="min-h-11 w-full bg-primary py-3 text-primary-foreground hover:bg-primary/90" disabled={isSubmitting}>
            {isSubmitting ? "Wird gesendet..." : "Bedarf melden"}
          </Button>
        </CardFooter>
        </fieldset>
      </form>
    </Card>
  );
}
