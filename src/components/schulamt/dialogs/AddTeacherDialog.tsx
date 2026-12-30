import { SchoolDistrictField } from "@/components/schulamt/SchoolDistrictField";
import { TeacherQualificationFields } from "@/components/teacher/TeacherQualificationFields";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { SchoolData, NewTeacherForm } from "@/types/models";
import { PostalCodeLocationPicker } from "@/components/teacher/PostalCodeLocationPicker";

// Kurzform fürs Raster, Langform für die Screenreader-Beschriftung der Zellen.
const WEEKDAYS = [
  { short: 'Mo', long: 'Montag' },
  { short: 'Di', long: 'Dienstag' },
  { short: 'Mi', long: 'Mittwoch' },
  { short: 'Do', long: 'Donnerstag' },
  { short: 'Fr', long: 'Freitag' },
] as const;

interface AddTeacherDialogProps {
  isAddTeacherOpen: boolean;
  setIsAddTeacherOpen: (val: boolean) => void;
  handleAddTeacher: (e: React.FormEvent) => void;
  newTeacher: NewTeacherForm;
  setNewTeacher: (val: NewTeacherForm) => void;
  isAdding: boolean;
  sortedSchools: SchoolData[];
  /** Office-defined districts; free text while empty. */
  districtOptions?: string[];
  /** Active Fachrichtungen of the office (module switched on). */
  specialistFieldOptions?: string[];
  schedule: Record<string, number[]>;
  toggleDay: (day: string) => void;
  toggleHour: (day: string, hour: number) => void;
}

export function AddTeacherDialog({
  isAddTeacherOpen,
  setIsAddTeacherOpen,
  handleAddTeacher,
  newTeacher,
  setNewTeacher,
  isAdding,
  sortedSchools,
  districtOptions,
  specialistFieldOptions,
  schedule,
  toggleDay,
  toggleHour
}: AddTeacherDialogProps) {
  return (
    <Dialog open={isAddTeacherOpen} onOpenChange={setIsAddTeacherOpen}>
      <DialogContent className="sm:max-w-[600px] max-h-[90vh] overflow-y-auto p-5 sm:p-7 gap-6 [&_input]:min-h-10">
        <DialogHeader>
          <DialogTitle>Neue Mobile Reserve anlegen</DialogTitle>
          <DialogDescription>
            Fügen Sie eine neue Lehrkraft zum Pool des Staatlichen Schulamts hinzu.
          </DialogDescription>
        </DialogHeader>
        
        {sortedSchools.length === 0 && (
          <div className="mx-4 mt-4 p-3 bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-500/20 rounded-lg text-sm leading-relaxed">
            <strong>Wichtig für die Ersteinrichtung:</strong> Bitte legen Sie zuerst die Schulen an (im Reiter &quot;Verwaltung&quot;), bevor Sie hier Lehrkräfte hinzufügen. Jede Lehrkraft muss zwingend einer Stammschule zugewiesen werden.
          </div>
        )}

        <form onSubmit={handleAddTeacher} className="space-y-4 py-4">
          <div className="space-y-2">
            <Label htmlFor="name">Name</Label>
            <Input id="name" value={newTeacher.name} onChange={e => setNewTeacher({...newTeacher, name: e.target.value})} required />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="gender">Geschlecht</Label>
              <Select value={newTeacher.gender} onValueChange={v => setNewTeacher({...newTeacher, gender: v ?? ""})}>
                <SelectTrigger id="gender"><SelectValue placeholder="Bitte wählen">{({ FEMALE: "Weiblich", MALE: "Männlich", DIVERSE: "Divers" } as Record<string, string>)[newTeacher.gender] ?? "Bitte wählen"}</SelectValue></SelectTrigger>
                <SelectContent>
                  <SelectItem value="FEMALE">Weiblich</SelectItem>
                  <SelectItem value="MALE">Männlich</SelectItem>
                  <SelectItem value="DIVERSE">Divers</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="email">E-Mail (optional)</Label>
              <Input id="email" type="email" value={newTeacher.email} onChange={e => setNewTeacher({...newTeacher, email: e.target.value})} placeholder="lehrer@schule.de" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="password">Passwort (optional)</Label>
              <Input id="password" type="password" value={newTeacher.password} onChange={e => setNewTeacher({...newTeacher, password: e.target.value})} placeholder="Passwort für Login" />
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="phone">Telefonnummer (optional)</Label>
            <Input id="phone" type="tel" value={newTeacher.phone} onChange={e => setNewTeacher({...newTeacher, phone: e.target.value})} placeholder="0151 12345678" autoComplete="off" />
          </div>
          <div className="space-y-2">
            <Label htmlFor="stammschule">Stammschule</Label>
            <Select value={newTeacher.stammschuleId} onValueChange={v => v && setNewTeacher({...newTeacher, stammschuleId: v})}>
              <SelectTrigger id="stammschule"><SelectValue placeholder="Schule auswählen">{sortedSchools.find(s => s.id === newTeacher.stammschuleId)?.name ?? "Schule auswählen"}</SelectValue></SelectTrigger>
              <SelectContent>
                {sortedSchools.map(s => (
                  <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <SchoolDistrictField id="teacher-district" options={districtOptions} value={newTeacher.schoolDistrict} onChange={schoolDistrict => setNewTeacher({...newTeacher, schoolDistrict})} />
          <div className="rounded-lg border border-border p-3 space-y-2">
            <label className="flex items-center gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={newTeacher.onlyStammschule}
                onChange={e => setNewTeacher({...newTeacher, onlyStammschule: e.target.checked})}
                aria-describedby="new-only-stammschule-hint"
                className="size-4 min-h-0! shrink-0 accent-primary"
              />
              <span className="text-sm font-medium">Nur Stammschule</span>
            </label>
            <p id="new-only-stammschule-hint" className="text-sm text-muted-foreground">
              Einsätze sind ausschließlich an der ausgewählten Stammschule möglich. Dies gilt auch für Idealbesetzung und manuelle Zuweisungen.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="work-model">Arbeitszeitmodell</Label>
              <Select value={newTeacher.isPartTime ? "Teilzeit" : "Vollzeit"} onValueChange={v => setNewTeacher({...newTeacher, isPartTime: v === "Teilzeit"})}>
                <SelectTrigger id="work-model"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="Vollzeit">Vollzeit</SelectItem>
                  <SelectItem value="Teilzeit">Teilzeit (Stundenplan)</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="maxWeeklyHours">Stunden/Woche</Label>
              <Input id="maxWeeklyHours" type="number" min="1" max="40" value={newTeacher.maxWeeklyHours} onChange={e => setNewTeacher({...newTeacher, maxWeeklyHours: e.target.value})} required />
            </div>
          </div>
          
          {newTeacher.isPartTime && (
            <div className="space-y-2 pt-1">
              <Label className="text-xs text-muted-foreground">Verfügbarkeit (Klick auf Tag markiert alles)</Label>
              <div className="border border-border rounded-md overflow-hidden text-xs">
                <div className="flex bg-muted text-center font-semibold">
                  <div className="w-10 border-r border-border py-1">Std.</div>
                  {WEEKDAYS.map((day, i) => (
                    <button
                      key={day.short}
                      type="button"
                      onClick={() => toggleDay((i + 1).toString())}
                      aria-label={`Alle Stunden am ${day.long} umschalten`}
                      className="flex-1 border-r border-border last:border-r-0 py-1 cursor-pointer hover:bg-accent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
                    >
                      {day.short}
                    </button>
                  ))}
                </div>
                {[1,2,3,4,5,6,7,8,9,10].map(h => (
                  <div key={h} className="flex text-center border-t border-border">
                    <div className="w-10 border-r border-border py-1 bg-muted/50">{h}.</div>
                    {[1,2,3,4,5].map(day => {
                      const isSelected = schedule[day.toString()].includes(h);
                      return (
                        <button
                          key={`${day}-${h}`}
                          type="button"
                          onClick={() => toggleHour(day.toString(), h)}
                          aria-pressed={isSelected}
                          aria-label={`${WEEKDAYS[day - 1].long}, ${h}. Stunde`}
                          className={`flex-1 border-r border-border last:border-r-0 py-1 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary ${isSelected ? 'bg-primary/15 text-primary' : 'bg-card text-muted-foreground/40 hover:bg-muted'}`}
                        >
                          {isSelected ? '✓' : '·'}
                        </button>
                      );
                    })}
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 gap-4">
            <div className="space-y-2">
              <Label htmlFor="qualifications">Fächer / Qualifikationen</Label>
              <Input id="qualifications" value={newTeacher.qualifications} onChange={event => setNewTeacher({...newTeacher, qualifications: event.target.value})} placeholder="z. B. Grundschule, Deutsch, Musik" />
            </div>
          </div>
          <TeacherQualificationFields value={newTeacher} onChange={details => setNewTeacher({ ...newTeacher, ...details })}
            specialistFieldOptions={specialistFieldOptions} specialistFields={newTeacher.specialistFields}
            onSpecialistFieldsChange={specialistFields => setNewTeacher({ ...newTeacher, specialistFields })} />
          <div className="space-y-2">
            <Label htmlFor="add-teacher-address">Postalische Anschrift (für Schreiben)</Label>
            <Input
              id="add-teacher-address"
              placeholder="Straße Hausnummer, PLZ Ort"
              value={newTeacher.address}
              onChange={e => setNewTeacher({...newTeacher, address: e.target.value})}
              autoComplete="street-address"
              required
            />
            <p className="text-xs text-muted-foreground">Die vollständige Anschrift bleibt für dienstliche Schreiben erhalten und wird nicht an den Geodienst übertragen.</p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="add-teacher-postal-code">Postleitzahl (für ungefähre Kartenposition)</Label>
            <Input
              id="add-teacher-postal-code"
              type="text"
              inputMode="numeric"
              autoComplete="postal-code"
              pattern="[0-9]{5}"
              minLength={5}
              maxLength={5}
              value={newTeacher.postalCode}
              onChange={e => setNewTeacher({
                ...newTeacher,
                postalCode: e.target.value.replace(/\D/g, "").slice(0, 5),
                homeLat: null,
                homeLng: null,
              })}
              onInvalid={e => e.currentTarget.setCustomValidity("Bitte geben Sie eine fünfstellige deutsche Postleitzahl ein.")}
              onInput={e => e.currentTarget.setCustomValidity("")}
              aria-describedby="add-teacher-postal-code-hint"
              placeholder="z. B. 87700"
              required
            />
            <p id="add-teacher-postal-code-hint" className="text-xs text-muted-foreground">Die PLZ erzeugt nur einen ungefähren Vorschlag. Der bestätigte Heim-Pin wird zur Entfernungsberechnung verwendet.</p>
          </div>
          <PostalCodeLocationPicker
            postalCode={newTeacher.postalCode}
            latitude={newTeacher.homeLat}
            longitude={newTeacher.homeLng}
            onChange={(homeLat, homeLng) => setNewTeacher({...newTeacher, homeLat, homeLng})}
          />
          <DialogFooter className="pt-4">
            <Button type="submit" className="w-full" disabled={isAdding}>
              {isAdding ? "Wird gespeichert..." : "Lehrkraft speichern"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
