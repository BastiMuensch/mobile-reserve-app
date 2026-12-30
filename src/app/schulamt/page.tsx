"use client";

import { selectedCompanionEntries } from "@/lib/companionRequests";
import { SchoolDistrictFilter } from "@/components/schulamt/SchoolDistrictField";
import { matchesSchoolDistrict, effectiveSchoolDistrictFilter } from "@/lib/schoolDistrict";

import { Suspense, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useSchulamtData } from "@/hooks/useSchulamtData";
import { useSchulamtYear } from "@/hooks/useSchulamtYear";
import { useToast } from "@/components/ui/toast";
import { joinNotificationWarnings } from "@/lib/notificationWarnings";
import { SchulamtMapSection } from "@/components/schulamt/SchulamtMapSection";
import { RequestsList } from "@/components/schulamt/RequestsList";
import { AssignModal } from "@/components/schulamt/dialogs/AssignModal";
import { ManualAssignModal } from "@/components/schulamt/dialogs/ManualAssignModal";
import { RequestData, TeacherData, AssignFormData } from "@/types/models";
import { getOpenRequestDays } from "@/lib/requestDays";
import { getSchoolYearForDate } from "@/lib/schoolYear";
import { handleUnauthorized } from "@/lib/authClient";
import { availableRequestHoursForTeacher, canTeacherCoverRequestHours } from "@/lib/matching";
import { errorMessage } from "@/lib/errorMessage";

function SchulamtOverviewPage() {
  const { selectedYear, setSelectedYear } = useSchulamtYear();
  const data = useSchulamtData({ year: selectedYear, setYear: setSelectedYear });
  const { toast, dismiss } = useToast();
  const assignmentNotice = useRef<string | null>(null);
  const [districtSelection, setDistrictFilter] = useState("ALL");
  const districtFilter = effectiveSchoolDistrictFilter(districtSelection, data.profile?.schoolDistrictFilterEnabled);
  const router = useRouter();
  const searchParams = useSearchParams();

  const [selectedRequestId, setSelectedRequestId] = useState<string | null>(null);
  const [matchResult, setMatchResult] = useState<{ request: RequestData; candidates: TeacherData[]; manualCandidates: TeacherData[]; reserveShortageMode: boolean; generalMatchingEnabled: boolean; year: string; version: number } | null>(null);
  const [matching, setMatching] = useState(false);
  const [matchError, setMatchError] = useState<string | null>(null);
  const [matchAttempt, setMatchAttempt] = useState(0);
  const snapshotVersion = data.revision;
  const activeRequest = data.requests.find(request => request.id === selectedRequestId && matchesSchoolDistrict(request.school.schoolDistrict, districtFilter)) ?? null;
  // The automatic refresh (every 15 s) re-runs the match in the background. Keep showing
  // the previous suggestions for the same demand until the new ones arrive; clearing them
  // collapsed the list and made the page jump back up while scrolling through reserves.
  // The server validates every assignment again, so a briefly older list is safe.
  const hasMatchForRequest = !!matchResult && matchResult.request.id === selectedRequestId && matchResult.year === selectedYear;
  const hasCurrentMatch = hasMatchForRequest && matchResult.version === snapshotVersion;
  const showMatchLoading = matching && !hasMatchForRequest;
  const candidates = hasMatchForRequest ? matchResult.candidates.filter(candidate => matchesSchoolDistrict(candidate.schoolDistrict, districtFilter)) : [];
  const manualCandidates = hasMatchForRequest ? (matchResult.manualCandidates ?? []).filter(candidate => matchesSchoolDistrict(candidate.schoolDistrict, districtFilter)).map(candidate => ({
    ...data.teachers.find(teacher => teacher.id === candidate.id), ...candidate,
  })) : [];

  const [assignModalOpen, setAssignModalOpen] = useState(false);
  const [manualAssignModalOpen, setManualAssignModalOpen] = useState(false);
  const [assignData, setAssignData] = useState<AssignFormData | null>(null);
  const [isAssigning, setIsAssigning] = useState(false);
  const assigning = useRef(false);
  const [isDeleting, setIsDeleting] = useState(false);

  const [focusedLocation, setFocusedLocation] = useState<{ lat: number; lng: number } | null>(null);

  // Geteilter SchulamtDataContext aktualisiert Layout-KPIs und diese Ansicht gemeinsam.
  const refresh = () => {
    data.loadData();
  };

  useEffect(() => {
    if (!selectedRequestId || !activeRequest || data.error) return;
    const controller = new AbortController();
    let timeoutReached = false;
    const timeout = setTimeout(() => { timeoutReached = true; controller.abort(); }, 20_000);
    const load = async () => {
      setMatching(true);
      setMatchError(null);
      try {
        const res = await fetch(`/api/match/${selectedRequestId}`, { signal: controller.signal, cache: 'no-store' });
        if (res.status === 401) { handleUnauthorized(); return; }
        if (!res.ok) throw new Error('Passende Reserven konnten nicht geladen werden.');
        const result = await res.json();
        if (controller.signal.aborted) return;
        setMatchResult({ ...result, year: selectedYear, version: snapshotVersion });
      } catch (error) {
        if (!controller.signal.aborted || timeoutReached) setMatchError(timeoutReached ? 'Die Suche dauert zu lange. Bitte erneut versuchen.' : errorMessage(error, 'Fehler bei der Suche.'));
      } finally {
        clearTimeout(timeout);
        if (!controller.signal.aborted || timeoutReached) setMatching(false);
      }
    };
    void load();
    return () => { clearTimeout(timeout); controller.abort(); };
  }, [selectedRequestId, selectedYear, snapshotVersion, activeRequest, data.error, matchAttempt]);

  /**
   * Klick auf eine Anfragezeile schaltet um: Ein erneuter Klick auf die bereits
   * geöffnete Anfrage klappt sie wieder zu. Ohne das ließ sich eine einmal
   * aufgeklappte Zeile nur schließen, indem man eine andere öffnete.
   */
  const handleMatch = (request: RequestData) => {
    setMatchError(null);
    setMatching(false);
    if (activeRequest?.id === request.id) {
      setSelectedRequestId(null);
      return;
    }
    setSelectedRequestId(request.id);
  };

  // Die KPI-Karten im Layout und "Auf der Karte zeigen" auf der Reserven-Seite verlinken
  // hierher statt geteilten State zu benutzen, weil sie auf einer anderen Route liegen.
  useEffect(() => {
    const matchRequestId = searchParams.get('matchRequestId');
    const focusLat = searchParams.get('focusLat');
    const focusLng = searchParams.get('focusLng');
    if (!matchRequestId && !focusLat && !focusLng) return;

    if (matchRequestId) {
      setMatchError(null);
      setMatching(false);
      setSelectedRequestId(matchRequestId);
        setTimeout(() => {
          document.getElementById('matching-engine')?.scrollIntoView({ behavior: 'smooth' });
        }, 100);
    }
    if (focusLat && focusLng) {
      setFocusedLocation({ lat: Number(focusLat), lng: Number(focusLng) });
    }
    router.replace('/schulamt');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  const openAssignModal = (candidate: TeacherData) => {
    if (!activeRequest || data.error) return;
    if (!hasCurrentMatch) {
      // The list stays visible during a background refresh; assignments still wait for it.
      toast({ variant: 'info', title: 'Die Vorschläge werden gerade aktualisiert. Bitte in einem Moment erneut auswählen.' });
      return;
    }

    // Die Tageszerlegung liegt in src/lib/requestDays.ts – dieselbe Funktion nutzt die
    // Idealbesetzung serverseitig. Sie rechnet durchgehend in lokalen Tagen; die
    // frühere Inline-Variante hier mischte toISOString() (UTC) mit lokalem Wochentag.
    const openDays = getOpenRequestDays(activeRequest, activeRequest.assignments || []);
    const eligibleDays = candidate.eligibleDateKeys
      ? new Set(candidate.eligibleDateKeys)
      : new Set(openDays
        .filter(day => getSchoolYearForDate(new Date(`${day.date}T12:00:00.000Z`)) === candidate.schoolYear)
        .map(day => day.date));
    const assignableDays = openDays.filter(day => eligibleDays.has(day.date));
    if (assignableDays.length === 0) {
      toast({ variant: 'error', title: 'Diese Lehrkraft gehört zu keinem offenen Einsatztag des passenden Schuljahres.' });
      return;
    }

    const dates = assignableDays.map(day => {
      const hours = Math.min(day.hours, candidate.availableHoursByDate?.[day.date]
        ?? availableRequestHoursForTeacher(candidate, activeRequest, day.date));
      return {
        date: day.date,
        hours: hours > 0 ? hours.toString() : day.hours.toString(),
        selected: hours > 0,
        timetableConflict: !canTeacherCoverRequestHours(candidate, activeRequest, day.date, hours),
        availableHours: hours,
        openHours: day.hours,
        suggestedHours: hours,
      };
    });

    setAssignData({
      teacherId: candidate.id, assignments: dates, companionRequests: candidate.companionRequests ?? [], selectedCompanionIds: [],
      allowTimetableOverride: false, allowSuitabilityOverride: false, suitability: candidate.suitability,
      reserveShortageMode: matchResult?.reserveShortageMode === true, generalMatchingEnabled: matchResult?.generalMatchingEnabled === true,
    });
    // On a phone the previous result would cover the button of the next assignment.
    if (assignmentNotice.current) dismiss(assignmentNotice.current);
    setAssignModalOpen(true);
  };

  const handleAssignSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (assigning.current) return;
    if (!activeRequest || !assignData) return;
    if (!hasCurrentMatch || data.error) {
      toast({ variant: 'error', title: 'Bitte warten Sie auf die aktualisierte Reservensuche, bevor Sie zuweisen.' });
      return;
    }
    const selectedAssignments = assignData.assignments.filter(a => a.selected).map(a => ({
      ...a, hours: Number(a.hours)
    }));
    if (selectedAssignments.length === 0) {
      toast({ variant: "error", title: "Bitte wählen Sie mindestens einen Tag aus." });
      return;
    }
    if (selectedAssignments.some(assignment => assignment.timetableConflict) && !assignData.allowTimetableOverride) {
      toast({ variant: 'error', title: 'Bitte die Ausnahme vom regulären Einsatzplan bestätigen.' });
      return;
    }
    if (assignData.suitability && assignData.suitability.level !== 'MATCH' && !assignData.allowSuitabilityOverride) {
      toast({ variant: 'error', title: 'Bitte prüfen und bestätigen Sie die fachliche Ausweichbesetzung.' });
      return;
    }

    assigning.current = true;
    setIsAssigning(true);
    try {
      const res = await fetch("/api/assign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          additionalAssignments: (assignData.companionRequests ?? [])
            .filter(option => assignData.selectedCompanionIds?.includes(option.requestId))
            .map(option => ({ requestId: option.requestId, assignments: selectedCompanionEntries(option, assignData.assignments)
              .map(({ date, hours }) => ({ date, hours })) }))
            .filter(option => option.assignments.length > 0),
          requestId: activeRequest.id,
          teacherId: assignData.teacherId,
          assignments: selectedAssignments.map(({ date, hours }) => ({ date, hours })),
          allowTimetableOverride: assignData.allowTimetableOverride === true,
          allowSuitabilityOverride: assignData.allowSuitabilityOverride === true,
          expectedReserveShortageMode: assignData.reserveShortageMode === true,
          expectedGeneralMatchingEnabled: assignData.generalMatchingEnabled === true,
        })
      });

      if (!res.ok) {
        const err = await res.json();
        if (err.code === 'PLANNING_SETTINGS_CHANGED') {
          setAssignModalOpen(false);
          setMatchAttempt(previous => previous + 1);
        }
        if (err.code === 'SUITABILITY_CONFIRMATION_REQUIRED' && err.suitability) {
          setAssignData({ ...assignData, allowSuitabilityOverride: false, suitability: err.suitability });
        }
        if (err.code === 'TIMETABLE_CONFIRMATION_REQUIRED' && Array.isArray(err.dateKeys)) {
          const conflictDays = new Set<string>(err.dateKeys);
          setAssignData({
            ...assignData,
            allowTimetableOverride: false,
            assignments: assignData.assignments.map(assignment => ({
              ...assignment, timetableConflict: assignment.timetableConflict || conflictDays.has(assignment.date),
            })),
          });
        }
        toast({ variant: "error", title: `Fehler bei der Zuweisung: ${err.error || 'Unbekannter Fehler'}` });
        return;
      }

      const result = await res.json();
      if (result.notificationWarning || result.warning) assignmentNotice.current = toast({ variant: 'info', title: 'Zuweisung gespeichert – Hinweise prüfen', description: joinNotificationWarnings(result.warning, result.notificationWarnings) });
      else assignmentNotice.current = toast({ variant: 'success', title: 'Zuweisung gespeichert.' });
      setAssignModalOpen(false);
      // After a partial assignment the office usually continues with the remaining days or hours.
      const assignedByDate = new Map(selectedAssignments.map(item => [item.date, item.hours]));
      const demandIsCovered = getOpenRequestDays(activeRequest, activeRequest.assignments || [])
        .every(day => assignedByDate.has(day.date) && (assignData.reserveShortageMode || (assignedByDate.get(day.date) ?? 0) >= day.hours));
      if (demandIsCovered) setSelectedRequestId(null);
      refresh();
    } catch (error) {
      console.error('Assignment error:', error);
      toast({ variant: "error", title: "Netzwerkfehler bei der Zuweisung. Bitte versuchen Sie es erneut." });
    } finally {
      assigning.current = false;
      setIsAssigning(false);
    }
  };

  return (
    <div className="space-y-7">
      {data.profile?.schoolDistrictFilterEnabled === true && <div className="space-y-2">
        <SchoolDistrictFilter id="district-filter" value={districtFilter} onChange={setDistrictFilter} districts={[...data.schools, ...data.teachers].map(item => item.schoolDistrict)} />
        <p className="text-xs text-muted-foreground">Der Filter gilt für diese Ansicht. Die Kennzahlen im Kopfbereich zeigen weiterhin das gesamte Schulamt.</p>
      </div>}
      <div className="min-w-0">
      {activeRequest && !hasMatchForRequest && !matchError && !data.error && <p role="status" className="rounded-lg bg-primary/5 p-3 text-sm mb-3">Passende Reserven werden gesucht …</p>}
      {activeRequest && matchError && <div role="alert" className="rounded-lg bg-amber-50 dark:bg-amber-950/30 p-3 text-sm mb-3">{matchError} <button className="underline font-medium ml-2" onClick={() => setMatchAttempt(value => value + 1)}>Erneut suchen</button></div>}
      <RequestsList
        showDistrict={data.profile?.schoolDistrictFilterEnabled === true}
        filteredRequests={data.filteredRequests.filter(request => matchesSchoolDistrict(request.school.schoolDistrict, districtFilter))}
        searchRequestQuery={data.searchRequestQuery}
        setSearchRequestQuery={data.setSearchRequestQuery}
        activeRequest={activeRequest}
        handleMatch={handleMatch}
        generalMatchingEnabled={hasMatchForRequest && matchResult.generalMatchingEnabled}
        candidates={candidates}
        matching={showMatchLoading || !hasMatchForRequest}
        matchError={hasMatchForRequest ? null : matchError || data.error}
        openAssignModal={openAssignModal}
        openManualAssignModal={() => setManualAssignModalOpen(true)}
        outbreakDays={data.outbreakDays}
        isDeleting={isDeleting}
        setIsDeleting={setIsDeleting}
        loadData={refresh}
      />
      </div>
      <SchulamtMapSection
        schools={data.schools.filter(school => matchesSchoolDistrict(school.schoolDistrict, districtFilter))}
        teachers={data.teachers.filter(t => t.status !== 'PENDING' && matchesSchoolDistrict(t.schoolDistrict, districtFilter))}
        activeRequest={activeRequest}
        focusedLocation={focusedLocation}
        centerCoord={data.profile?.latitude != null && data.profile?.longitude != null ? [data.profile.latitude, data.profile.longitude] : null}
      />

      <AssignModal
        request={activeRequest}
        teacher={data.teachers.find(teacher => teacher.id === assignData?.teacherId) ?? null}
        assignModalOpen={assignModalOpen}
        setAssignModalOpen={setAssignModalOpen}
        assignData={assignData}
        setAssignData={setAssignData}
        handleAssignSubmit={handleAssignSubmit}
        isAssigning={isAssigning}
      />

      <ManualAssignModal
        showDistrict={data.profile?.schoolDistrictFilterEnabled === true}
        isOpen={manualAssignModalOpen}
        setIsOpen={setManualAssignModalOpen}
        allTeachers={manualCandidates}
        activeRequest={activeRequest}
        onSelectCandidate={openAssignModal}
      />
    </div>
  );
}

export default function SchulamtPage() {
  return (
    <Suspense fallback={null}>
      <SchulamtOverviewPage />
    </Suspense>
  );
}
