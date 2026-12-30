import { SchoolDistrictField } from "@/components/schulamt/SchoolDistrictField";
import { TeacherQualificationFields } from "@/components/teacher/TeacherQualificationFields";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { SchoolData, EditTeacherForm } from "@/types/models";
import { PostalCodeLocationPicker } from "@/components/teacher/PostalCodeLocationPicker";

// Kurzform fürs Raster, Langform für die Screenreader-Beschriftung der Zellen.
const WEEKDAYS = [
  { short: 'Mo', long: 'Montag' },
  { short: 'Di', long: 'Dienstag' },
  { short: 'Mi', long: 'Mittwoch' },
  { short: 'Do', long: 'Donnerstag' },
  { short: 'Fr', long: 'Freitag' },
] as const;

interface EditTeacherDialogProps {
  isEditTeacherOpen: boolean;
  setIsEditTeacherOpen: (val: boolean) => void;
  editTeacherData: EditTeacherForm | null;
  setEditTeacherData: (val: EditTeacherForm | null) => void;
  handleEditTeacher: (e: React.FormEvent) => void;
  isEditingTeacher: boolean;
  sortedSchools: SchoolData[];
  /** Office-defined districts; free text while empty. */
  districtOptions?: string[];
  /** Active Fachrichtungen of the office (module switched on). */
  specialistFieldOptions?: string[];
  editSchedule: Record<string, number[]>;
  setEditSchedule: React.Dispatch<React.SetStateAction<Record<string, number[]>>>;
}

export function EditTeacherDialog({
  isEditTeacherOpen,
  setIsEditTeacherOpen,
  editTeacherData,
  setEditTeacherData,
  handleEditTeacher,
  isEditingTeacher,
  sortedSchools,
  districtOptions,
  specialistFieldOptions,
  editSchedule,
  setEditSchedule
}: EditTeacherDialogProps) {
  if (!editTeacherData) return null;

  return (
    <Dialog open={isEditTeacherOpen} onOpenChange={setIsEditTeacherOpen}>
      <DialogContent className="sm:max-w-[600px] max-h-[90vh] overflow-y-auto p-5 sm:p-7 gap-6 [&_input]:min-h-10">
        <DialogHeader>
          <DialogTitle>Lehrkraft bearbeiten</DialogTitle>
          <DialogDescription>
            Passen Sie die Daten, Arbeitszeiten oder Kontaktdaten an.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleEditTeacher} className="space-y-4 py-4">
          <div className="space-y-2">
            <Label htmlFor="edit-name">Name</Label>
            <Input id="edit-name" value={editTeacherData.name} onChange={e => setEditTeacherData({...editTeacherData, name: e.target.value})} required />
          </div>
          <div className="space-y-2">
            <Label htmlFor="edit-gender">Geschlecht</Label>
            <Select value={editTeacherData.gender} onValueChange={v => setEditTeacherData({...editTeacherData, gender: v ?? ""})}>
              <SelectTrigger id="edit-gender"><SelectValue placeholder="Bitte wählen">{({ FEMALE: "Weiblich", MALE: "Männlich", DIVERSE: "Divers" } as Record<string, string>)[editTeacherData.gender] ?? "Bitte wählen"}</SelectValue></SelectTrigger>
              <SelectContent>
                <SelectItem value="FEMALE">Weiblich</SelectItem>
                <SelectItem value="MALE">Männlich</SelectItem>
                <SelectItem value="DIVERSE">Divers</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="edit-email">E-Mail</Label>
              <Input id="edit-email" type="email" value={editTeacherData.email} onChange={e => setEditTeacherData({...editTeacherData, email: e.target.value})} placeholder="lehrer@schule.de" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="edit-password">Neues Passwort (optional)</Label>
              <Input id="edit-password" type="password" value={editTeacherData.password} onChange={e => setEditTeacherData({...editTeacherData, password: e.target.value})} placeholder="Passwort ändern" />
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="edit-phone">Telefonnummer (optional)</Label>
            <Input id="edit-phone" type="tel" value={editTeacherData.phone} onChange={e => setEditTeacherData({...editTeacherData, phone: e.target.value})} placeholder="0151 12345678" autoComplete="off" />
          </div>
          <div className="space-y-2">
            <Label htmlFor="edit-stammschule">Stammschule</Label>
            <Select value={editTeacherData.stammschuleId} onValueChange={v => v && setEditTeacherData({...editTeacherData, stammschuleId: v})}>
              <SelectTrigger id="edit-stammschule"><SelectValue placeholder="Schule auswählen">{sortedSchools.find(s => s.id === editTeacherData.stammschuleId)?.name ?? "Schule auswählen"}</SelectValue></SelectTrigger>
              <SelectContent>
                {sortedSchools.map(s => (
                  <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <SchoolDistrictField id="edit-teacher-district" options={districtOptions} value={editTeacherData.schoolDistrict} onChange={schoolDistrict => setEditTeacherData({...editTeacherData, schoolDistrict})} />
          <div className="rounded-lg border border-border p-3 space-y-2">
            <label className="flex items-center gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={editTeacherData.onlyStammschule}
                onChange={e => setEditTeacherData({...editTeacherData, onlyStammschule: e.target.checked})}
                aria-describedby="edit-only-stammschule-hint"
                className="size-4 min-h-0! shrink-0 accent-primary"
              />
              <span className="text-sm font-medium">Nur Stammschule</span>
            </label>
            <p id="edit-only-stammschule-hint" className="text-sm text-muted-foreground">
              Einsätze sind ausschließlich an der ausgewählten Stammschule möglich. Dies gilt auch für Idealbesetzung und manuelle Zuweisungen.
            </p>
            {editTeacherData.onlyStammschule && <p className="text-sm text-muted-foreground">Bereits gespeicherte Einsätze bleiben bestehen. Bitte prüfen Sie diese bei einer Änderung der Einschränkung oder der Stammschule.</p>}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="edit-work-model">Arbeitszeitmodell</Label>
              <Select value={editTeacherData.isPartTime ? "Teilzeit" : "Vollzeit"} onValueChange={v => setEditTeacherData({...editTeacherData, isPartTime: v === "Teilzeit"})}>
                <SelectTrigger id="edit-work-model"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="Vollzeit">Vollzeit</SelectItem>
                  <SelectItem value="Teilzeit">Teilzeit (Stundenplan)</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="edit-maxWeeklyHours">Stunden/Woche</Label>
              <Input id="edit-maxWeeklyHours" type="number" min="1" max="40" value={editTeacherData.maxWeeklyHours} onChange={e => setEditTeacherData({...editTeacherData, maxWeeklyHours: e.target.value})} required />
            </div>
          </div>
          
          {editTeacherData.isPartTime && (
            <div className="space-y-2 pt-1">
              <Label className="text-xs text-muted-foreground">Verfügbarkeit anpassen</Label>
              <div className="border border-border rounded-md overflow-x-auto text-xs">
                <div className="min-w-[400px]">
                  <div className="flex bg-muted text-center font-semibold">
                    <div className="w-10 border-r border-border py-1">Std.</div>
                    {WEEKDAYS.map((day, i) => (
                      <button
                        key={day.short}
                        type="button"
                        aria-label={`Alle Stunden am ${day.long} umschalten`}
                        className="flex-1 border-r border-border last:border-r-0 py-1 cursor-pointer hover:bg-accent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
                        onClick={() => {
                          const dStr = (i+1).toString();
                          setEditSchedule(prev => {
                            const allSelected = prev[dStr].length === 10;
                            return { ...prev, [dStr]: allSelected ? [] : [1,2,3,4,5,6,7,8,9,10] };
                          });
                        }}
                      >
                        {day.short}
                      </button>
                    ))}
                  </div>
                  {[1,2,3,4,5,6,7,8,9,10].map(h => (
                    <div key={h} className="flex text-center border-t border-border">
                      <div className="w-10 border-r border-border py-1 bg-muted/50">{h}.</div>
                      {[1,2,3,4,5].map(day => {
                        const isSelected = editSchedule[day.toString()]?.includes(h);
                        return (
                          <button
                            key={`${day}-${h}`}
                            type="button"
                            aria-pressed={!!isSelected}
                            aria-label={`${WEEKDAYS[day - 1].long}, ${h}. Stunde`}
                            className={`flex-1 border-r border-border last:border-r-0 py-1 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary ${isSelected ? 'bg-primary/15 text-primary' : 'bg-card text-muted-foreground/40 hover:bg-muted'}`}
                            onClick={() => {
                              const dStr = day.toString();
                              setEditSchedule(prev => {
                                const hours = prev[dStr] || [];
                                return { ...prev, [dStr]: hours.includes(h) ? hours.filter(x => x !== h) : [...hours, h].sort((a,b) => a-b) };
                              });
                            }}
                          >
                            {isSelected ? '✓' : '·'}
                          </button>
                        );
                      })}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          <div className="space-y-2">
            <Label htmlFor="edit-qualifications">Fächer / Qualifikationen</Label>
            <Input id="edit-qualifications" value={editTeacherData.qualifications} onChange={event => setEditTeacherData({...editTeacherData, qualifications: event.target.value})} placeholder="z. B. Grundschule, Deutsch, Musik" />
          </div>
          <TeacherQualificationFields value={editTeacherData} onChange={details => setEditTeacherData({ ...editTeacherData, ...details })}
            specialistFieldOptions={specialistFieldOptions} specialistFields={editTeacherData.specialistFields}
            onSpecialistFieldsChange={specialistFields => setEditTeacherData({ ...editTeacherData, specialistFields })} />
          <div className="space-y-2">
            <Label htmlFor="edit-address">Postalische Anschrift (für Schreiben)</Label>
            <Input
              id="edit-address"
              placeholder="Straße Hausnummer, PLZ Ort"
              value={editTeacherData.address}
              onChange={e => setEditTeacherData({...editTeacherData, address: e.target.value})}
              autoComplete="street-address"
              required
            />
            <p className="text-xs text-muted-foreground">Nur ändern, wenn die postalische Anschrift für dienstliche Schreiben aktualisiert werden soll. Sie wird nicht an den Geodienst übertragen.</p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="edit-postal-code">Postleitzahl (für ungefähre Kartenposition)</Label>
            <Input
              id="edit-postal-code"
              type="text"
              inputMode="numeric"
              autoComplete="postal-code"
              pattern="[0-9]{5}"
              minLength={5}
              maxLength={5}
              value={editTeacherData.postalCode}
              onChange={e => setEditTeacherData({
                ...editTeacherData,
                postalCode: e.target.value.replace(/\D/g, "").slice(0, 5),
                homeLat: null,
                homeLng: null,
              })}
              onInvalid={e => e.currentTarget.setCustomValidity("Bitte geben Sie eine fünfstellige deutsche Postleitzahl ein.")}
              onInput={e => e.currentTarget.setCustomValidity("")}
              aria-describedby="edit-postal-code-hint"
              placeholder="z. B. 87700"
              required
            />
            <p id="edit-postal-code-hint" className="text-xs text-muted-foreground">Die PLZ erzeugt nur einen ungefähren Vorschlag. Der bestätigte Heim-Pin wird zur Entfernungsberechnung verwendet.</p>
          </div>
          <PostalCodeLocationPicker
            key={editTeacherData.id}
            postalCode={editTeacherData.postalCode}
            latitude={editTeacherData.homeLat}
            longitude={editTeacherData.homeLng}
            onChange={(homeLat, homeLng) => setEditTeacherData({...editTeacherData, homeLat, homeLng})}
          />
          <DialogFooter className="pt-4">
            <Button type="submit" className="w-full" disabled={isEditingTeacher}>
              {isEditingTeacher ? "Wird gespeichert..." : "Änderungen speichern"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
