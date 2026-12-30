"use client";

import { useAuth } from "@/components/AuthProvider";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import Image from "next/image";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ArrowLeft, Building, MapPin, AlertTriangle, Loader2, ParkingCircle, DoorOpen } from "lucide-react";
import { ResetDataDialog } from "@/components/school/ResetDataDialog";
import { useToast } from "@/components/ui/toast";
import { joinNotificationWarnings } from "@/lib/notificationWarnings";
import { confirmUnsavedNavigation, useUnsavedChanges } from "@/hooks/useUnsavedChanges";
import { ArrivalPointEditor } from "@/components/school/ArrivalPointEditor";
import { SchoolLocationsEditor } from "@/components/school/SchoolLocationsEditor";
import { SchoolEmailSettings } from "@/components/school/SchoolEmailSettings";

/**
 * Schulprofil als eigene Seite im Großformat statt als enger Dialog: Foto, Karten-Pin und
 * allgemeine Hinweise bekommen den Platz, den sie brauchen – dieselbe Begründung wie bei der
 * Schulen-Verwaltung des Schulamts (ein Dialog verdeckt den halben Bildschirm). Erreichbar
 * über den Knopf "Schulprofil bearbeiten" im Schul-Dashboard.
 */
export default function SchulprofilPage() {
  const { user, setUser, isLoading } = useAuth();
  const router = useRouter();
  const { toast } = useToast();

  const [profileData, setProfileData] = useState<{ generalInfo: string; imageUrl: string; entranceLat: number | null; entranceLng: number | null; parkingLat: number | null; parkingLng: number | null }>({ generalInfo: "", imageUrl: "", entranceLat: null, entranceLng: null, parkingLat: null, parkingLng: null });
  const [initialized, setInitialized] = useState(false);
  const [fileToUpload, setFileToUpload] = useState<File | null>(null);
  const [photoRejected, setPhotoRejected] = useState(false);
  const [isSavingProfile, setIsSavingProfile] = useState(false);

  const [isResetDataOpen, setIsResetDataOpen] = useState(false);
  const [resetConfirmation, setResetConfirmation] = useState("");
  const [resettingData, setResettingData] = useState(false);

  const currentSchool = user?.school;
  const isDirty = initialized && currentSchool !== undefined && (
    fileToUpload !== null ||
    profileData.generalInfo !== (currentSchool.generalInfo ?? "") ||
    profileData.imageUrl !== (currentSchool.imageUrl ?? "") ||
    profileData.entranceLat !== (currentSchool.entranceLat ?? null) ||
    profileData.entranceLng !== (currentSchool.entranceLng ?? null) ||
    profileData.parkingLat !== (currentSchool.parkingLat ?? null) ||
    profileData.parkingLng !== (currentSchool.parkingLng ?? null)
  );
  useUnsavedChanges(isDirty);

  // Nur die Schul-Rolle darf hierher – andere Rollen (und Abgemeldete) zurück auf die Startseite.
  useEffect(() => {
    if (!isLoading && (!user || user.role !== "SCHOOL")) {
      router.replace("/");
    }
  }, [isLoading, user, router]);

  // Formular einmalig aus dem Auth-Kontext vorbelegen, sobald die Schule geladen ist.
  useEffect(() => {
    if (user?.school && !initialized) {
      setProfileData({
        generalInfo: user.school.generalInfo || "",
        imageUrl: user.school.imageUrl || "",
        // pinLat/pinLng intentionally stay unclassified legacy data. Do not
        // prefill either new point: that would silently change its meaning.
        entranceLat: user.school.entranceLat ?? null,
        entranceLng: user.school.entranceLng ?? null,
        parkingLat: user.school.parkingLat ?? null,
        parkingLng: user.school.parkingLng ?? null,
      });
      setInitialized(true);
    }
  }, [user, initialized]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSavingProfile(true);
    try {
      let finalImageUrl = profileData.imageUrl;
      if (fileToUpload) {
        const formData = new FormData();
        formData.append("file", fileToUpload);
        formData.append("purpose", "school_image");
        const upload = await fetch("/api/upload", { method: "POST", body: formData });
        if (!upload.ok) {
          const result = await upload.json().catch(() => ({}));
          toast({ variant: "error", title: result.error || "Das Schulbild konnte nicht hochgeladen werden." });
          return;
        }
        const { url } = await upload.json();
        finalImageUrl = url;
      }
      const res = await fetch("/api/schools", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "updateInfo",
          schoolId: user?.schoolId,
          generalInfo: profileData.generalInfo,
          imageUrl: finalImageUrl || null,
          entranceLat: profileData.entranceLat,
          entranceLng: profileData.entranceLng,
          parkingLat: profileData.parkingLat,
          parkingLng: profileData.parkingLng,
        }),
      });
      if (!res.ok) {
        const result = await res.json().catch(() => ({}));
        toast({ variant: "error", title: result.error || "Profil konnte nicht gespeichert werden." });
        return;
      }
      const result = await res.json() as { school?: typeof profileData };
      const saved = result.school;
      if (!saved) throw new Error("Die gespeicherten Profildaten fehlen in der Antwort.");
      setProfileData({
        generalInfo: saved.generalInfo ?? "",
        imageUrl: saved.imageUrl ?? "",
        entranceLat: saved.entranceLat ?? null,
        entranceLng: saved.entranceLng ?? null,
        parkingLat: saved.parkingLat ?? null,
        parkingLng: saved.parkingLng ?? null,
      });
      setFileToUpload(null);
      // AuthProvider intentionally does not subscribe to app-refresh. Keep its
      // own school snapshot in sync without an unbounded follow-up request.
      const currentUser = user;
      if (currentUser?.school) setUser({ ...currentUser, school: { ...currentUser.school, ...saved } });
      toast({ variant: photoRejected ? "info" : "success", title: "Schulprofil gespeichert.", description: photoRejected ? "Das gewählte Foto wurde nicht übernommen, weil Format oder Größe nicht passen." : undefined });
      setPhotoRejected(false);
    } catch {
      toast({ variant: "error", title: "Netzwerkfehler beim Speichern des Profils." });
    } finally {
      setIsSavingProfile(false);
    }
  };

  const handleResetData = async () => {
    if (resetConfirmation !== user?.school?.name) {
      toast({ variant: "error", title: "Der eingegebene Schulname stimmt nicht überein." });
      return;
    }
    setResettingData(true);
    try {
      const res = await fetch("/api/schools/reset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmationName: resetConfirmation }),
      });
      if (res.ok) {
        setIsResetDataOpen(false);
        setResetConfirmation("");
        const result = await res.json().catch(() => ({})) as { keptRequests?: number; notificationWarnings?: string[] };
        const kept = result.keptRequests ? "Bedarfe mit geleisteten Einsätzen bleiben als Nachweis erhalten." : "";
        toast({
          variant: result.notificationWarnings?.length ? "info" : "success",
          title: "Die offenen und künftigen Bedarfe wurden gelöscht.",
          description: joinNotificationWarnings(kept, result.notificationWarnings),
        });
      } else {
        const err = await res.json();
        toast({ variant: "error", title: err.error || "Fehler beim Löschen der Daten." });
      }
    } catch {
      toast({ variant: "error", title: "Ein Fehler ist aufgetreten." });
    } finally {
      setResettingData(false);
    }
  };

  if (isLoading || !initialized || !user || user.role !== "SCHOOL") {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <div className="space-y-8 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <div>
        <Button
          variant="ghost"
          onClick={() => { if (confirmUnsavedNavigation()) router.push("/"); }}
          className="gap-2 -ml-2 text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" /> Zurück zu Bedarfe & Vertretungen
        </Button>
      </div>

      <div className="rounded-3xl border border-slate-200 bg-white p-7 shadow-sm dark:border-slate-800 dark:bg-card">
        <h1 className="flex items-center gap-3 text-3xl font-extrabold tracking-tight text-slate-900 dark:text-foreground">
          <Building className="h-8 w-8" /> Schulprofil
        </h1>
        <p className="text-muted-foreground mt-2 text-lg">
          {user.school?.name ? <><span className="font-semibold text-foreground">{user.school.name}</span> · </> : null}
          Pflegen Sie den Hauptstandort und Ihre Außenstellen mit Hinweisen, Fotos und Anfahrtspunkten.
        </p>
      </div>

      <form onSubmit={handleSaveProfile} className="space-y-8">
        {/* Untereinander statt nebeneinander: So bekommt die Textarea die volle Breite und
            fasst die allgemeinen Informationen ohne langes Scrollen. */}
        <div className="space-y-8">
          {/* Infos & Foto */}
          <Card className="border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-card">
            <CardHeader>
              <CardTitle className="text-xl">Hauptstandort · Informationen & Foto</CardTitle>
              <CardDescription>Was eine Mobile Reserve beim Eintreffen wissen sollte.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="space-y-2">
                <Label htmlFor="generalInfo">Allgemeine Informationen (z.B. Anmeldung im Sekretariat)</Label>
                <Textarea
                  id="generalInfo"
                  value={profileData.generalInfo}
                  onChange={e => setProfileData({ ...profileData, generalInfo: e.target.value })}
                  className="h-72"
                  placeholder="z.B. Bitte zuerst im Sekretariat (Raum 001) melden. Schlüssel und Klassenbuch liegen dort bereit."
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="schoolImage">Schul-Foto / Parkplatz (optional)</Label>
                <div className="flex items-center gap-4">
                  <Input
                    id="schoolImage"
                    type="file"
                    accept="image/jpeg,image/png,image/gif,image/webp"
                    disabled={isSavingProfile}
                    onChange={e => {
                      const file = e.target.files?.[0];
                      if (file && (!['image/jpeg', 'image/png', 'image/gif', 'image/webp'].includes(file.type) || file.size > 5 * 1024 * 1024)) {
                        toast({ variant: "error", title: "Bitte wählen Sie ein JPEG-, PNG-, GIF- oder WebP-Bild mit maximal 5 MB." });
                        e.target.value = "";
                        setFileToUpload(null);
                        setPhotoRejected(true);
                        return;
                      }
                      setPhotoRejected(false);
                      setFileToUpload(file ?? null);
                    }}
                  />
                  {profileData.imageUrl && !fileToUpload && (
                    <Image src={profileData.imageUrl} alt="Schule" width={80} height={80} className="w-20 h-20 object-cover rounded-md border border-border shrink-0" />
                  )}
                </div>
                <p className="text-xs text-muted-foreground">JPEG, PNG, GIF oder WebP, maximal 5 MB. Das Bild wird mit „Profil speichern“ hochgeladen.</p>
                {fileToUpload && (
                  <p className="text-xs text-muted-foreground">Neues Bild „{fileToUpload.name}“ wird beim Speichern hochgeladen.</p>
                )}
              </div>
            </CardContent>
          </Card>

          <Card className="border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-card">
            <CardHeader>
              <CardTitle className="text-xl flex items-center gap-2">
                <MapPin className="h-5 w-5 text-primary" /> Ankunftspunkte
              </CardTitle>
              <CardDescription>
                Hinterlegen Sie zuerst den Eingang. Ein optionaler Parkplatz ergänzt die Navigation für Mobile Reserven.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-8">
              {user.school?.pinLat != null && user.school?.pinLng != null && (
                <div className="space-y-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                  <p className="flex gap-2"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />Ein älterer Karten-Pin ist vorhanden. Er bleibt unverändert gespeichert, bis Sie ihn bewusst als Ankunftspunkt übernehmen.</p>
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" size="sm" variant="outline" disabled={profileData.entranceLat != null} onClick={() => setProfileData(prev => ({ ...prev, entranceLat: user.school!.pinLat!, entranceLng: user.school!.pinLng! }))}>Als Eingang übernehmen</Button>
                    <Button type="button" size="sm" variant="outline" disabled={profileData.entranceLat == null} title={profileData.entranceLat == null ? "Setzen Sie zuerst einen Eingang." : undefined} onClick={() => setProfileData(prev => ({ ...prev, parkingLat: user.school!.pinLat!, parkingLng: user.school!.pinLng! }))}>Als Parkplatz übernehmen</Button>
                  </div>
                  {profileData.entranceLat == null && <p className="text-xs">Der Parkplatz kann erst übernommen werden, nachdem ein Eingang gesetzt wurde.</p>}
                </div>
              )}
              <ArrivalPointEditor
                icon={<DoorOpen className="h-5 w-5 text-blue-600" />}
                title="Eingang"
                description="Pflicht für einen Parkplatz. Karte klicken oder Koordinaten per Tastatur eingeben."
                lat={profileData.entranceLat}
                lng={profileData.entranceLng}
                markerType="school"
                markerLabel="Markierung Eingang"
                onChange={(lat, lng) => setProfileData(prev => ({ ...prev, entranceLat: lat, entranceLng: lng }))}
                onRemove={profileData.entranceLat != null && profileData.entranceLng != null && profileData.parkingLat == null && profileData.parkingLng == null
                  ? () => setProfileData(prev => ({ ...prev, entranceLat: null, entranceLng: null }))
                  : undefined}
                removeLabel="Eingang entfernen"
              />
              <div className="border-t border-slate-100 pt-7 dark:border-slate-800">
                {profileData.entranceLat != null && profileData.entranceLng != null ? (
                  <ArrivalPointEditor
                    icon={<ParkingCircle className="h-5 w-5 text-emerald-700 dark:text-emerald-400" />}
                    title="Parkplatz (optional)"
                    description="Separater Treffpunkt für das Abstellen des Fahrzeugs."
                    lat={profileData.parkingLat}
                    lng={profileData.parkingLng}
                    markerType="parking"
                    markerLabel="Markierung Parkplatz"
                    onChange={(lat, lng) => setProfileData(prev => ({ ...prev, parkingLat: lat, parkingLng: lng }))}
                    onRemove={profileData.parkingLat != null ? () => setProfileData(prev => ({ ...prev, parkingLat: null, parkingLng: null })) : undefined}
                    removeLabel="Parkplatz entfernen"
                  />
                ) : <p className="text-sm text-muted-foreground">Einen Parkplatz können Sie ergänzen, sobald der Eingang gesetzt ist.</p>}
              </div>
            </CardContent>
          </Card>
        </div>

        <div className="flex justify-end">
          <Button type="submit" disabled={isSavingProfile} className="gap-2 min-w-[200px]">
            {isSavingProfile ? "Speichern..." : "Profil speichern"}
          </Button>
        </div>
      </form>

      <SchoolLocationsEditor />

      <SchoolEmailSettings />

      {/* Gefahrenzone: bewusst getrennt vom Profil; keine Schuljahres-Aktion. */}
      <Card className="border-rose-200 dark:border-rose-900 bg-rose-50/40 dark:bg-rose-950/10">
        <CardHeader>
          <CardTitle className="text-rose-700 dark:text-rose-400 flex items-center gap-2 text-lg">
            <AlertTriangle className="h-5 w-5" /> Gefahrenzone
          </CardTitle>
          <CardDescription>
            Löscht alle offenen und künftigen Bedarfe Ihrer Schule unwiderruflich. Eingeplante Mobile Reserven erhalten eine Absage.
            Geleistete Einsätze, gemeldete Stunden und das Schulprofil bleiben erhalten.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button variant="destructive" onClick={() => setIsResetDataOpen(true)}>
            Alle offenen und künftigen Bedarfe löschen
          </Button>
        </CardContent>
      </Card>

      <ResetDataDialog
        isOpen={isResetDataOpen}
        setIsOpen={setIsResetDataOpen}
        resetConfirmation={resetConfirmation}
        setResetConfirmation={setResetConfirmation}
        schoolName={user.school?.name || "Unbekannte Schule"}
        handleResetData={handleResetData}
        resettingData={resettingData}
      />
    </div>
  );
}
