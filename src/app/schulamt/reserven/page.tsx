"use client";

import { handleUnauthorized } from "@/lib/authClient";
import { SchoolDistrictFilter } from "@/components/schulamt/SchoolDistrictField";
import { matchesSchoolDistrict, effectiveSchoolDistrictFilter } from "@/lib/schoolDistrict";
import { activeSpecialistFields } from "@/lib/specialistFields";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useSchulamtData } from "@/hooks/useSchulamtData";
import { useSchulamtYear } from "@/hooks/useSchulamtYear";
import { useToast } from "@/components/ui/toast";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { TeachersList } from "@/components/schulamt/TeachersList";
import { PendingTeachersList } from "@/components/schulamt/PendingTeachersList";
import { AddTeacherDialog } from "@/components/schulamt/dialogs/AddTeacherDialog";
import { EditTeacherDialog } from "@/components/schulamt/dialogs/EditTeacherDialog";
import { ArchiveDialog } from "@/components/schulamt/dialogs/ArchiveDialog";
import { MonthlyExportDialog } from "@/components/schulamt/dialogs/MonthlyExportDialog";
import { LeavePeriodDialog } from "@/components/schulamt/dialogs/LeavePeriodDialog";
import { TeacherInvitationDialog } from "@/components/schulamt/dialogs/TeacherInvitationDialog";
import { DeleteTeacherDialog } from "@/components/schulamt/dialogs/DeleteTeacherDialog";
import { TeacherData, NewTeacherForm, EditTeacherForm } from "@/types/models";
import { withOptionalTeacherPassword } from "@/lib/teacherUpdate";

function SchulamtReservenPage() {
  const { selectedYear, setSelectedYear } = useSchulamtYear();
  const data = useSchulamtData({ endpoints: ["teachers", "schools"], year: selectedYear, setYear: setSelectedYear });
  const { toast } = useToast();
  const [districtSelection, setDistrictFilter] = useState("ALL");
  const districtFilter = effectiveSchoolDistrictFilter(districtSelection, data.profile?.schoolDistrictFilterEnabled);
  const confirm = useConfirm();
  const router = useRouter();
  const searchParams = useSearchParams();

  const [isAddTeacherOpen, setIsAddTeacherOpen] = useState(false);
  const [isInvitationOpen, setIsInvitationOpen] = useState(false);
  const [isAdding, setIsAdding] = useState(false);
  const [newTeacher, setNewTeacher] = useState<NewTeacherForm>({
    name: "",
    stammschuleId: "",
    onlyStammschule: false,
    maxWeeklyHours: "28",
    qualifications: "",
    qualificationType: null,
    canTeachSports: null,
    specialistFields: [],
    preferredType: "BOTH",
    address: "",
    postalCode: "",
    homeLat: null,
    homeLng: null,
    isPartTime: false,
    email: "",
    password: "",
    phone: "",
    gender: "",
    schoolYear: selectedYear
  });
  const [schedule, setSchedule] = useState<Record<string, number[]>>({
    "1": [1,2,3,4,5,6,7,8,9,10],
    "2": [1,2,3,4,5,6,7,8,9,10],
    "3": [1,2,3,4,5,6,7,8,9,10],
    "4": [1,2,3,4,5,6,7,8,9,10],
    "5": [1,2,3,4,5,6,7,8,9,10],
  });

  const [isEditTeacherOpen, setIsEditTeacherOpen] = useState(false);
  const [isEditingTeacher, setIsEditingTeacher] = useState(false);
  const [editTeacherData, setEditTeacherData] = useState<EditTeacherForm | null>(null);
  const [editSchedule, setEditSchedule] = useState<Record<string, number[]>>({});

  const [archiveTeacher, setArchiveTeacher] = useState<TeacherData | null>(null);
  const [deleteTeacher, setDeleteTeacher] = useState<TeacherData | null>(null);

  const [exportTeacher, setExportTeacher] = useState<TeacherData | null>(null);
  const [isExportOpen, setIsExportOpen] = useState(false);
  const [leaveTeacher, setLeaveTeacher] = useState<TeacherData | null>(null);
  const [isLeaveOpen, setIsLeaveOpen] = useState(false);

  // Geteilter SchulamtDataContext aktualisiert Layout-KPIs und diese Ansicht gemeinsam.
  const refresh = () => {
    data.loadData();
  };

  // Von der Kopfzeile im Layout verlinkt ("Lehrkraft hinzufügen" ist dort ein Button, der
  // Dialog selbst braucht aber lokalen State - der lebt hier, wo er auch gerendert wird.
  useEffect(() => {
    if (searchParams.get('openAdd')) {
      setIsAddTeacherOpen(true);
      router.replace('/schulamt/reserven');
    } else if (searchParams.get('openInvite')) {
      setIsInvitationOpen(true);
      router.replace('/schulamt/reserven');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  const toggleDay = (day: string) => {
    setSchedule(prev => {
      const allSelected = prev[day].length === 10;
      return { ...prev, [day]: allSelected ? [] : [1,2,3,4,5,6,7,8,9,10] };
    });
  };

  const toggleHour = (day: string, hour: number) => {
    setSchedule(prev => {
      const hours = prev[day];
      if (hours.includes(hour)) {
        return { ...prev, [day]: hours.filter(h => h !== hour) };
      } else {
        return { ...prev, [day]: [...hours, hour].sort((a,b) => a-b) };
      }
    });
  };

  const handleAddTeacher = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newTeacher.homeLat === null || newTeacher.homeLng === null) {
      toast({ variant: "error", title: "Bitte prüfen und bestätigen Sie die ungefähre Pin-Position auf der Karte." });
      return;
    }
    setIsAdding(true);
    try {
      const res = await fetch("/api/teachers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...newTeacher, schoolYear: selectedYear, schedule: newTeacher.isPartTime ? schedule : undefined })
      });
      if (res.ok) {
        setIsAddTeacherOpen(false);
        setNewTeacher({ ...newTeacher, schoolDistrict: "", qualificationType: null, canTeachSports: null, specialistFields: [], name: "", address: "", postalCode: "", homeLat: null, homeLng: null, isPartTime: false, onlyStammschule: false, email: "", password: "", phone: "", gender: "", schoolYear: selectedYear });
        refresh();
      } else {
        const error = await res.json();
        toast({ variant: "error", title: `Fehler: ${error.error}` });
      }
    } finally {
      setIsAdding(false);
    }
  };

  const openEdit = (teacher: TeacherData) => {
    setEditTeacherData({
      id: teacher.id,
      name: teacher.name,
      stammschuleId: teacher.stammschuleId,
      schoolDistrict: teacher.schoolDistrict ?? "",
      onlyStammschule: teacher.onlyStammschule ?? false,
      maxWeeklyHours: teacher.maxWeeklyHours.toString(),
      qualifications: teacher.qualifications,
      qualificationType: teacher.qualificationType ?? null,
      canTeachSports: teacher.canTeachSports ?? null,
      specialistFields: teacher.specialistFields ?? [],
      preferredType: teacher.preferredType,
      address: teacher.address || "",
      postalCode: teacher.postalCode || "",
      homeLat: teacher.homeLat,
      homeLng: teacher.homeLng,
      isPartTime: teacher.isPartTime,
      email: teacher.email || "",
      password: "",
      phone: teacher.phone || "",
      gender: teacher.gender || ""
    });
    let parsedSchedule = {
      "1": [1,2,3,4,5,6,7,8,9,10], "2": [1,2,3,4,5,6,7,8,9,10],
      "3": [1,2,3,4,5,6,7,8,9,10], "4": [1,2,3,4,5,6,7,8,9,10],
      "5": [1,2,3,4,5,6,7,8,9,10],
    };
    if (teacher.schedule) {
      try { parsedSchedule = JSON.parse(teacher.schedule); } catch (e) { console.warn('Failed to parse teacher schedule', e); }
    }
    setEditSchedule(parsedSchedule);
    setIsEditTeacherOpen(true);
  };

  const handleEditTeacher = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTeacherData || isEditingTeacher) return;
    if (editTeacherData.homeLat === null || editTeacherData.homeLng === null) {
      toast({ variant: "error", title: "Bitte prüfen und bestätigen Sie die ungefähre Pin-Position auf der Karte." });
      return;
    }
    setIsEditingTeacher(true);
    try {
      const res = await fetch(`/api/teachers/${editTeacherData.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        // An empty optional password means "leave the login unchanged", not an
        // invalid attempt to set a zero-character password.
        body: JSON.stringify({
          ...withOptionalTeacherPassword(editTeacherData),
          // Empty native/select values mean an intentional clear, represented
          // by null in the API; absent fields remain distinct on partial PATCH.
          email: editTeacherData.email === "" ? null : editTeacherData.email,
          gender: editTeacherData.gender === "" ? null : editTeacherData.gender,
          schedule: editTeacherData.isPartTime ? editSchedule : undefined,
        })
      });
      if (res.ok) {
        setIsEditTeacherOpen(false);
        refresh();
      } else {
        const err = await res.json();
        toast({ variant: "error", title: `Fehler: ${err.error}` });
      }
    } catch {
      toast({ variant: "error", title: "Netzwerkfehler. Bitte versuchen Sie es erneut." });
    } finally {
      setIsEditingTeacher(false);
    }
  };

  const toggleAbsence = async (teacher: TeacherData) => {
    const newStatus = teacher.status === 'ACTIVE' ? 'UNAVAILABLE' : 'ACTIVE';
    if (newStatus === 'UNAVAILABLE' && !await confirm({
      title: `Ausfall für ${teacher.name} melden?`,
      description: "Die Reserve gilt ab sofort als ausgefallen und wird nicht mehr vorgeschlagen, bis Sie sie wieder verfügbar melden. Bereits zugewiesene Einsätze bleiben bestehen und müssen bei Bedarf einzeln aufgehoben werden.",
      confirmLabel: "Ausfall melden",
      variant: "destructive",
    })) return;
    try {
      const res = await fetch(`/api/teachers/${teacher.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: newStatus })
      });
      if (!res.ok) {
        if (res.status === 401) { handleUnauthorized(); return; }
        const err = await res.json();
        toast({ variant: "error", title: `Fehler: ${err.error || 'Status konnte nicht geändert werden'}` });
        return;
      }
      toast({ variant: "success", title: newStatus === 'UNAVAILABLE' ? `${teacher.name} ist als ausgefallen gemeldet.` : `${teacher.name} ist wieder verfügbar.` });
      refresh();
    } catch (error) {
      console.error('Toggle absence error:', error);
      toast({ variant: "error", title: "Netzwerkfehler. Bitte versuchen Sie es erneut." });
    }
  };

  const openArchive = (teacher: TeacherData) => setArchiveTeacher(teacher);

  const openMonthlyExport = (teacher: TeacherData) => {
    setExportTeacher(teacher);
    setIsExportOpen(true);
  };

  const openLeavePeriods = (teacher: TeacherData) => {
    setLeaveTeacher(teacher);
    setIsLeaveOpen(true);
  };

  const handleApprovePending = async (id: string) => {
    const name = data.teachers.find(teacher => teacher.id === id)?.name ?? 'Die Reserve';
    if (!await confirm({
      title: `${name} freigeben?`,
      description: "Die Reserve kann sich danach anmelden und wird für Einsätze vorgeschlagen.",
      confirmLabel: "Freigeben",
    })) return;
    try {
      const res = await fetch(`/api/teachers/${id}/approve`, { method: "PATCH" });
      if (res.ok) {
        toast({ variant: "success", title: `${name} wurde freigegeben.` });
        refresh();
      } else if (res.status === 401) {
        handleUnauthorized();
      } else {
        const err = await res.json().catch(() => null);
        toast({ variant: "error", title: err?.error || "Die Reserve konnte nicht freigegeben werden." });
      }
    } catch {
      toast({ variant: "error", title: "Netzwerkfehler." });
    }
  };

  const handleRejectPending = async (id: string) => {
    const confirmed = await confirm({
      title: "Registrierung ablehnen?",
      description: "Möchten Sie diese Registrierung wirklich dauerhaft ablehnen und löschen?",
      confirmLabel: "Ablehnen",
      variant: "destructive"
    });
    if (!confirmed) return;
    try {
      const res = await fetch(`/api/teachers/${id}`, { method: "DELETE" });
      if (res.ok) {
        refresh();
      } else if (res.status === 401) {
        handleUnauthorized();
      } else {
        const err = await res.json().catch(() => null);
        toast({ variant: "error", title: err?.error || "Die Registrierung konnte nicht abgelehnt werden." });
      }
    } catch {
      toast({ variant: "error", title: "Netzwerkfehler." });
    }
  };

  const pendingTeachers = data.teachers.filter(t => t.status === 'PENDING' && matchesSchoolDistrict(t.schoolDistrict, districtFilter));

  const pendingList = <div id="registrierungen" className="scroll-mt-4"><PendingTeachersList
    teachers={pendingTeachers}
    onApprove={handleApprovePending}
    onReject={handleRejectPending}
  /></div>;

  return (
    <div className="space-y-7">
      {data.profile?.schoolDistrictFilterEnabled === true && <div className="space-y-2">
        <SchoolDistrictFilter id="district-filter" value={districtFilter} onChange={setDistrictFilter} districts={[...data.schools, ...data.teachers].map(item => item.schoolDistrict)} />
        <p className="text-xs text-muted-foreground">Der Filter gilt für diese Ansicht. Die Kennzahlen im Kopfbereich zeigen weiterhin das gesamte Schulamt.</p>
      </div>}
      {/* Waiting registrations need a decision, so they come first instead of below every reserve card. */}
      {pendingTeachers.length > 0 && pendingList}
      <TeachersList
        showDistrict={data.profile?.schoolDistrictFilterEnabled === true}
        filteredTeachers={data.filteredTeachers.filter(t => t.status !== 'PENDING' && matchesSchoolDistrict(t.schoolDistrict, districtFilter))}
        searchTeacherQuery={data.searchTeacherQuery}
        setSearchTeacherQuery={data.setSearchTeacherQuery}
        toggleAbsence={toggleAbsence}
        openEdit={openEdit}
        // Die Karte lebt auf /schulamt - "Anzeigen" verlinkt per Query-Parameter dorthin.
        setFocusedLocation={(loc) => { if (loc) router.push(`/schulamt?focusLat=${loc.lat}&focusLng=${loc.lng}`); }}
        openArchive={openArchive}
        openMonthlyExport={openMonthlyExport}
        openLeavePeriods={openLeavePeriods}
        openDelete={setDeleteTeacher}
      />

      {pendingTeachers.length === 0 && pendingList}

      <AddTeacherDialog
        isAddTeacherOpen={isAddTeacherOpen}
        setIsAddTeacherOpen={setIsAddTeacherOpen}
        handleAddTeacher={handleAddTeacher}
        newTeacher={newTeacher}
        setNewTeacher={setNewTeacher}
        isAdding={isAdding}
        sortedSchools={data.sortedSchools}
        districtOptions={data.profile?.schoolDistricts}
        specialistFieldOptions={activeSpecialistFields(data.profile)}
        schedule={schedule}
        toggleDay={toggleDay}
        toggleHour={toggleHour}
      />

      <TeacherInvitationDialog open={isInvitationOpen} onOpenChange={setIsInvitationOpen} />

      {deleteTeacher && (
        <DeleteTeacherDialog
          key={deleteTeacher.id}
          teacher={deleteTeacher}
          onClose={() => setDeleteTeacher(null)}
          onDeleted={() => {
            setDeleteTeacher(null);
            toast({ variant: "success", title: `${deleteTeacher.name} wurde gelöscht.` });
            refresh();
          }}
        />
      )}

      <EditTeacherDialog
        isEditTeacherOpen={isEditTeacherOpen}
        setIsEditTeacherOpen={setIsEditTeacherOpen}
        editTeacherData={editTeacherData}
        setEditTeacherData={setEditTeacherData}
        handleEditTeacher={handleEditTeacher}
        isEditingTeacher={isEditingTeacher}
        sortedSchools={data.sortedSchools}
        districtOptions={data.profile?.schoolDistricts}
        specialistFieldOptions={activeSpecialistFields(data.profile)}
        editSchedule={editSchedule}
        setEditSchedule={setEditSchedule}
      />

      <ArchiveDialog
        archiveTeacher={archiveTeacher}
        setArchiveTeacher={setArchiveTeacher}
      />

      <MonthlyExportDialog
        teacher={exportTeacher}
        isOpen={isExportOpen}
        setIsOpen={setIsExportOpen}
      />

      <LeavePeriodDialog
        teacher={leaveTeacher}
        isOpen={isLeaveOpen}
        setIsOpen={setIsLeaveOpen}
        onChanged={() => refresh()}
      />
    </div>
  );
}

export default function SchulamtReservenPageWrapper() {
  return (
    <Suspense fallback={null}>
      <SchulamtReservenPage />
    </Suspense>
  );
}
