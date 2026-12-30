"use client";

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { SchoolDistrictField } from '@/components/schulamt/SchoolDistrictField';
import ReactMarkdown from 'react-markdown';
import remarkBreaks from 'remark-breaks';

import { TeacherQualificationFields } from "@/components/teacher/TeacherQualificationFields";
import type { TeacherQualificationForm } from "@/lib/teacherQualifications";

import { useState, useEffect, useRef, Suspense } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { Card, CardContent, CardDescription, CardHeader, CardTitle, CardFooter } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CheckCircle2, User, MapPin, BookOpen, Clock, AlertCircle } from "lucide-react";
import { OFFLINE_MESSAGE } from "@/lib/errorMessage";
import { PostalCodeLocationPicker } from "@/components/teacher/PostalCodeLocationPicker";

function RegisterTeacherForm() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const token = searchParams.get("token");

  const [schools, setSchools] = useState<{id: string, name: string}[]>([]);
  const [schoolDistrict, setSchoolDistrict] = useState('');
  const [districtOptions, setDistrictOptions] = useState<string[]>([]);
  const [specialistFieldOptions, setSpecialistFieldOptions] = useState<string[]>([]);
  const [privacyNotice, setPrivacyNotice] = useState<{ text: string; version: string } | null>(null);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [privacyAccepted, setPrivacyAccepted] = useState(false);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  // Without valid invitation there is nothing to fill in, so the form stays hidden.
  const [invitationError, setInvitationError] = useState("");
  const errorRef = useRef<HTMLDivElement>(null);
  const privacyTitleRef = useRef<HTMLHeadingElement>(null);
  const [success, setSuccess] = useState(false);

  // Form State
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [stammschuleId, setStammschuleId] = useState("");
  const [address, setAddress] = useState("");
  const [postalCode, setPostalCode] = useState("");
  const [homeLat, setHomeLat] = useState<number | null>(null);
  const [homeLng, setHomeLng] = useState<number | null>(null);
  const [qualifications, setQualifications] = useState("");
  const [qualificationDetails, setQualificationDetails] = useState<TeacherQualificationForm>({ qualificationType: null, canTeachSports: null });
  const [specialistFields, setSpecialistFields] = useState<string[]>([]);
  const [preferredType, setPreferredType] = useState("BOTH");
  const [maxWeeklyHours, setMaxWeeklyHours] = useState("20");
  const [isPartTime, setIsPartTime] = useState(false);
  const [schedule, setSchedule] = useState<Record<string, number[]>>({
    "1": [], "2": [], "3": [], "4": [], "5": []
  });

  useEffect(() => {
    if (!token) {
      setInvitationError("Kein gültiger Registrierungslink. Bitte wenden Sie sich an Ihr Schulamt.");
      setLoading(false);
      return;
    }

    const fetchSchools = async () => {
      try {
        const res = await fetch(`/api/setup/register-teacher?token=${encodeURIComponent(token)}`, { cache: 'no-store' });
        if (res.ok) {
          const data = await res.json();
          setSchools(data.schools || []);
          setDistrictOptions(Array.isArray(data.schoolDistricts) ? data.schoolDistricts : []);
          setSpecialistFieldOptions(Array.isArray(data.specialistFields) ? data.specialistFields : []);
          setPrivacyNotice(data.privacyNotice);
          setPrivacyOpen(true);
          setEmail(data.recipientEmail || "");
        } else {
          const data = await res.json().catch(() => null);
          setInvitationError(data?.error || "Dieser Einladungslink ist ungültig oder abgelaufen.");
        }
      } catch {
        setInvitationError(OFFLINE_MESSAGE);
      } finally {
        setLoading(false);
      }
    };
    fetchSchools();
  }, [token]);

  // The button sits at the end of a long form; bring the reason into view there.
  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error]);

  const toggleScheduleHour = (day: string, hour: number) => {
    setSchedule(prev => {
      const dayHours = prev[day] || [];
      if (dayHours.includes(hour)) {
        return { ...prev, [day]: dayHours.filter(h => h !== hour) };
      } else {
        return { ...prev, [day]: [...dayHours, hour].sort((a, b) => a - b) };
      }
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setError("");
    if (!privacyAccepted || !privacyNotice) {
      setPrivacyOpen(true);
      setError('Bitte lesen und bestätigen Sie den Hinweis zur Datenspeicherung.');
      return;
    }
    if (homeLat === null || homeLng === null) {
      setError("Bitte prüfen und bestätigen Sie die ungefähre Pin-Position auf der Karte.");
      // The same message may already be showing; the effect only runs when it changes.
      errorRef.current?.focus();
      return;
    }

    setSubmitting(true);
    setError("");

    try {
      const res = await fetch('/api/setup/register-teacher', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token,
          schoolDistrict,
          privacyAccepted,
          privacyVersion: privacyNotice.version,
          name,
          email,
          password,
          stammschuleId,
          address,
          postalCode,
          homeLat,
          homeLng,
          qualifications,
          ...qualificationDetails,
          specialistFields,
          preferredType,
          isPartTime,
          schedule: isPartTime ? schedule : null,
          maxWeeklyHours: parseInt(maxWeeklyHours)
        })
      });

      if (res.ok) {
        setSuccess(true);
      } else {
        const data = await res.json();
        setError(data.error || "Ein Fehler ist aufgetreten.");
        if (res.status === 409 && data.privacyNotice) {
          setPrivacyNotice(data.privacyNotice);
          setPrivacyAccepted(false);
          setPrivacyOpen(true);
        }
      }
    } catch {
      setError("Netzwerkfehler. Bitte später erneut versuchen.");
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="flex justify-center items-center h-[50vh]">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary"></div>
      </div>
    );
  }

  if (invitationError) {
    return (
      <Card className="mx-auto max-w-xl">
        <CardHeader><CardTitle className="text-2xl font-bold"><h1>Einladung nicht verfügbar</h1></CardTitle></CardHeader>
        <CardContent className="space-y-3 text-sm">
          <p role="alert">{invitationError}</p>
          <p className="text-muted-foreground">Bitten Sie Ihr Schulamt bei Bedarf um einen neuen Einladungslink. Wenn Sie sich bereits registriert haben, melden Sie sich auf der Startseite an.</p>
        </CardContent>
        <CardFooter><Button onClick={() => router.push('/')}>Zur Startseite</Button></CardFooter>
      </Card>
    );
  }

  if (success) {
    return (
      <Card className="max-w-2xl mx-auto shadow-xl border-t-8 border-t-emerald-500">
        <CardHeader className="text-center pb-8">
          <div className="mx-auto bg-emerald-100 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 rounded-full p-4 w-20 h-20 flex items-center justify-center mb-6">
            <CheckCircle2 className="h-10 w-10" />
          </div>
          <CardTitle className="text-3xl font-bold text-foreground"><h1>Registrierung erfolgreich!</h1></CardTitle>
          <CardDescription className="text-lg mt-4">
            Vielen Dank für Ihre Anmeldung als Mobile Reserve.
          </CardDescription>
        </CardHeader>
        <CardContent className="text-center space-y-4 pb-8">
          <p className="text-muted-foreground">
            Ihr Zugang wurde angelegt und wartet nun auf die <strong>Freigabe durch das Schulamt</strong>.
          </p>
          <p className="text-muted-foreground">
            Das zuständige Schulamt wurde informiert und prüft Ihre Angaben.
            Sobald Sie freigegeben sind, können Sie sich anmelden und Ihre Einsätze sehen.
          </p>
        </CardContent>
        <CardFooter className="flex justify-center">
          <Button onClick={() => router.push('/')} size="lg">Zurück zur Startseite</Button>
        </CardFooter>
      </Card>
    );
  }

  return (
    <Card className="max-w-2xl mx-auto shadow-xl border-t-8 border-t-primary">
      <CardHeader className="space-y-2">
        <CardTitle className="text-3xl font-bold text-foreground tracking-tight"><h1>Als Mobile Reserve registrieren</h1></CardTitle>
        <CardDescription className="text-base text-muted-foreground">
          Willkommen! Bitte füllen Sie das folgende Profil aus. Ihre Angaben helfen uns dabei,
          Sie später passgenau für Einsätze anzufragen.
        </CardDescription>
      </CardHeader>
      <Dialog open={privacyOpen} onOpenChange={setPrivacyOpen}>
        <DialogContent className="sm:max-w-2xl" initialFocus={privacyTitleRef}>
          <DialogHeader>
            <DialogTitle ref={privacyTitleRef} tabIndex={-1} className="outline-none">Hinweis zur Datenspeicherung</DialogTitle>
            <DialogDescription>Bitte lesen Sie vor der Registrierung, welche Daten für die Mobile Reserve gespeichert und wofür sie verwendet werden.</DialogDescription>
          </DialogHeader>
          <div className="prose prose-sm dark:prose-invert max-w-none [overflow-wrap:anywhere]">
            <ReactMarkdown remarkPlugins={[remarkBreaks]}>{privacyNotice?.text ?? 'Hinweis wird geladen …'}</ReactMarkdown>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setPrivacyOpen(false)}>Schließen</Button>
            <Button type="button" disabled={!privacyNotice} onClick={() => { setPrivacyAccepted(true); setPrivacyOpen(false); }}>Gelesen und zur Kenntnis genommen</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <CardContent>
        <form onSubmit={handleSubmit} className="space-y-8">
          
          {/* Section 1: Personal Info */}
          <div className="space-y-4">
            <h2 className="text-lg font-semibold flex items-center gap-2 text-foreground border-b pb-2">
              <User className="h-5 w-5 text-primary" /> Persönliche Daten
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="name">Vor- und Nachname</Label>
                <Input id="name" required value={name} onChange={e => setName(e.target.value)} placeholder="Vor- und Nachname" />
              </div>
              <div className="space-y-2">
                <Label htmlFor="email">Dienstliche E-Mail-Adresse</Label>
                <Input id="email" type="email" required value={email} readOnly aria-describedby="invitation-email-hint" className="bg-muted/40" />
                {/* Dienstlich statt privat: Einsatzdaten sind dienstliche Kommunikation
                    und gehören nicht in ein privates Postfach. */}
                <p id="invitation-email-hint" className="text-xs text-muted-foreground">Diese Adresse ist durch Ihre Einladung festgelegt. Bitte wenden Sie sich an Ihr Schulamt, falls sie nicht stimmt.</p>
              </div>
              <div className="space-y-2 md:col-span-2">
                <Label htmlFor="password">Passwort (für den Login)</Label>
                <Input id="password" type="password" required value={password} onChange={e => setPassword(e.target.value)} placeholder="Mindestens 12 Zeichen" minLength={12} />
              </div>
            </div>
          </div>

          {/* Section 2: School & Address */}
          <div className="space-y-4">
            <h2 className="text-lg font-semibold flex items-center gap-2 text-foreground border-b pb-2">
              <MapPin className="h-5 w-5 text-primary" /> Stammschule & Anschrift
            </h2>
            <div className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="stammschule">Ihre feste Stammschule</Label>
                <Select value={stammschuleId} onValueChange={(val) => val && setStammschuleId(val)} required>
                  <SelectTrigger id="stammschule">
                    <SelectValue placeholder="Bitte Schule wählen...">
                      {stammschuleId ? schools.find(s => s.id === stammschuleId)?.name : undefined}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {schools.map(school => (
                      <SelectItem key={school.id} value={school.id}>{school.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <SchoolDistrictField id="registration-district" options={districtOptions} value={schoolDistrict} onChange={setSchoolDistrict} />
              <div className="space-y-2">
                <Label htmlFor="address">Postalische Anschrift (für Schreiben)</Label>
                <Input
                  id="address"
                  required
                  value={address}
                  onChange={e => setAddress(e.target.value)}
                  placeholder="Straße Hausnummer, PLZ Ort"
                  autoComplete="street-address"
                />
                <p className="text-xs text-muted-foreground">Die vollständige Anschrift wird für dienstliche Schreiben benötigt. Sie wird nicht an den Geodienst übertragen.</p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="postal-code">Postleitzahl (für ungefähre Kartenposition)</Label>
                <Input
                  id="postal-code"
                  required
                  type="text"
                  inputMode="numeric"
                  autoComplete="postal-code"
                  pattern="[0-9]{5}"
                  minLength={5}
                  maxLength={5}
                  value={postalCode}
                  onChange={e => {
                    setPostalCode(e.target.value.replace(/\D/g, "").slice(0, 5));
                    setHomeLat(null);
                    setHomeLng(null);
                  }}
                  onInvalid={e => e.currentTarget.setCustomValidity("Bitte geben Sie eine fünfstellige deutsche Postleitzahl ein.")}
                  onInput={e => e.currentTarget.setCustomValidity("")}
                  aria-describedby="postal-code-hint"
                  placeholder="z. B. 87700"
                />
                <p id="postal-code-hint" className="text-xs text-muted-foreground">Die PLZ erzeugt nur einen ungefähren Vorschlag. Den anschließend bestätigten Heim-Pin sieht das zuständige Schulamt und nutzt ihn zur Entfernungsberechnung.</p>
              </div>
              <PostalCodeLocationPicker
                postalCode={postalCode}
                token={token}
                latitude={homeLat}
                longitude={homeLng}
                onChange={(latitude, longitude) => {
                  setHomeLat(latitude);
                  setHomeLng(longitude);
                }}
              />
            </div>
          </div>

          {/* Section 3: Qualifications */}
          <div className="space-y-4">
            <h2 className="text-lg font-semibold flex items-center gap-2 text-foreground border-b pb-2">
              <BookOpen className="h-5 w-5 text-primary" /> Einsatz & Qualifikationen
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="preferredType">Einsatzpräferenz</Label>
                <Select value={preferredType} onValueChange={(val) => val && setPreferredType(val)}>
                  <SelectTrigger id="preferredType">
                    <SelectValue>
                      {preferredType === "BOTH" ? "Egal (Grund- und Mittelschule)" : 
                       preferredType === "GRUNDSCHULE" ? "Nur Grundschule" : 
                       "Nur Mittelschule"}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="BOTH">Egal (Grund- und Mittelschule)</SelectItem>
                    <SelectItem value="GRUNDSCHULE">Nur Grundschule</SelectItem>
                    <SelectItem value="MITTELSCHULE">Nur Mittelschule</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="quals">Fächer / Qualifikationen</Label>
                <Input id="quals" required value={qualifications} onChange={e => setQualifications(e.target.value)} placeholder="z. B. Deutsch, WTG, Musik" />
              </div>
            </div>
          </div>

          <TeacherQualificationFields value={qualificationDetails} onChange={setQualificationDetails}
            specialistFieldOptions={specialistFieldOptions} specialistFields={specialistFields} onSpecialistFieldsChange={setSpecialistFields} requireSpecialistField />

          {/* Section 4: Schedule */}
          <div className="space-y-4">
            <h2 className="text-lg font-semibold flex items-center gap-2 text-foreground border-b pb-2">
              <Clock className="h-5 w-5 text-primary" /> Arbeitszeit & Stundenplan
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="space-y-2">
                <Label htmlFor="maxWeeklyHours">Stundenverpflichtung (wöchentlich)</Label>
                <Input id="maxWeeklyHours" type="number" min="1" max="40" required value={maxWeeklyHours} onChange={e => setMaxWeeklyHours(e.target.value)} />
              </div>
              <div className="flex items-center gap-3 pt-6 border p-4 rounded-xl bg-muted dark:bg-muted/50">
                <input 
                  type="checkbox" 
                  id="partTime" 
                  checked={isPartTime}
                  onChange={(e) => setIsPartTime(e.target.checked)}
                  className="w-5 h-5 rounded border-input text-primary focus:ring-primary"
                />
                <Label htmlFor="partTime" className="cursor-pointer font-medium text-base">Ich bin in Teilzeit</Label>
              </div>
            </div>

            {isPartTime && (
              <div className="mt-4 border border-primary/20 rounded-xl p-6 bg-primary/5 animate-in slide-in-from-top-4 fade-in duration-300">
                <h3 className="font-semibold mb-2 text-foreground">Verfügbarkeits-Stundenplan</h3>
                <p className="text-sm text-muted-foreground mb-4">Bitte markieren Sie alle Schulstunden (1. bis 10. Stunde), zu denen Sie regulär an Ihrer Stammschule arbeiten <b>oder</b> für einen Mobilen Einsatz zur Verfügung stehen.</p>
                <div className="grid grid-cols-1 md:grid-cols-5 gap-4">
                  {['1', '2', '3', '4', '5'].map((dayNum) => {
                    const dayNames = ["", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag"];
                    const dayName = dayNames[parseInt(dayNum)];
                    return (
                      <div key={dayNum} className="space-y-2">
                        <div className="font-medium text-sm text-foreground text-center">{dayName}</div>
                        <div className="flex flex-col gap-1.5">
                          {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(hour => {
                            const isSelected = schedule[dayNum]?.includes(hour);
                            return (
                              <button
                                key={hour}
                                type="button"
                                onClick={() => toggleScheduleHour(dayNum, hour)}
                                className={`py-1.5 text-xs font-medium rounded-md transition-all duration-200 border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 ${
                                  isSelected
                                    ? 'bg-primary text-primary-foreground border-primary shadow-sm'
                                    : 'bg-card text-muted-foreground border-border hover:border-primary/40 hover:bg-primary/5'
                                }`}
                                aria-pressed={isSelected}
                              >
                                {hour}. Stunde
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <div className="rounded-xl border p-4 space-y-2">
            <p className="text-sm" role="status">{privacyAccepted ? 'Hinweis zur Datenspeicherung bestätigt.' : 'Bitte lesen und bestätigen Sie den Hinweis zur Datenspeicherung.'}</p>
            <Button type="button" variant="outline" onClick={() => setPrivacyOpen(true)} disabled={!privacyNotice}>Datenschutzhinweis öffnen</Button>
          </div>
          <div className="space-y-4 pt-6">
            {error && (
              <div ref={errorRef} role="alert" tabIndex={-1} className="flex items-start gap-3 rounded-xl border border-red-100 bg-red-50 p-4 text-red-800 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300">
                <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
                <p className="text-sm font-medium">{error}</p>
              </div>
            )}
            <Button type="submit" size="lg" className="w-full text-lg h-12 shadow-md hover:shadow-lg transition-all" disabled={submitting || !token || schools.length === 0 || !privacyAccepted || !privacyNotice}>
              {submitting ? "Wird registriert..." : "Hier registrieren"}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

export default function RegisterTeacherPage() {
  return (
    <div className="min-h-screen bg-background py-12 px-4 sm:px-6 lg:px-8">
      <Suspense fallback={
        <div className="flex justify-center items-center h-[50vh]">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary"></div>
        </div>
      }>
        <RegisterTeacherForm />
      </Suspense>
    </div>
  );
}
