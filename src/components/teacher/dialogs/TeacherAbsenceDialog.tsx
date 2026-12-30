import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { AlertTriangle } from "lucide-react";
import { formatDay } from "@/lib/displayDate";
import { deploymentSchoolName } from "@/lib/schoolLocations";
import type { AssignmentData } from "@/types/models";

export function TeacherAbsenceDialog({
  isOpen,
  setIsOpen,
  absenceDate,
  setAbsenceDate,
  absenceReason,
  setAbsenceReason,
  handleReportAbsence,
  isSubmittingAbsence,
  affectedAssignments,
}: {
  isOpen: boolean;
  setIsOpen: (v: boolean) => void;
  absenceDate: string;
  setAbsenceDate: (v: string) => void;
  absenceReason: string;
  setAbsenceReason: (v: string) => void;
  handleReportAbsence: (e: React.FormEvent) => void;
  isSubmittingAbsence: boolean;
  affectedAssignments: AssignmentData[];
}) {
  return (
    <Dialog open={isOpen} onOpenChange={setIsOpen}>
      <DialogContent className="sm:max-w-md max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="text-rose-600 dark:text-rose-400 flex items-center gap-2">
            <AlertTriangle className="h-5 w-5" /> Ungeplanten Ausfall melden
          </DialogTitle>
          <DialogDescription>
            Melden Sie hier einen ungeplanten Ausfall. Eventuelle Einsätze an diesem Tag werden automatisch an das Schulamt zurückgegeben.
          </DialogDescription>
        </DialogHeader>
        
        <div className="bg-rose-50 dark:bg-rose-950/30 text-rose-800 dark:text-rose-300 p-4 rounded-xl text-sm border border-rose-200 dark:border-rose-900/50 mb-4 font-medium">
          <strong>ACHTUNG:</strong> Bitte melden Sie sich trotz dieser System-Meldung weiterhin offiziell telefonisch bei Ihrer Stammschule ab!
        </div>

        <form onSubmit={handleReportAbsence} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="absence-date">Datum des Ausfalls</Label>
            <Input
              id="absence-date"
              type="date"
              value={absenceDate}
              onChange={e => setAbsenceDate(e.target.value)}
              required
            />
            {absenceDate && <div role="status" className="rounded-lg border border-border bg-muted/40 p-3 text-sm">
              {affectedAssignments.length > 0 ? <>
                <p className="font-medium">{affectedAssignments.length === 1 ? 'Dieser Einsatz wird an das Schulamt zurückgegeben:' : 'Diese Einsätze werden an das Schulamt zurückgegeben:'}</p>
                <ul className="mt-1 list-disc pl-5">{affectedAssignments.map(item => <li key={item.id}>{formatDay(item.date)} · {item.request ? deploymentSchoolName(item.request) : 'Schule nicht angegeben'} · {item.hours} Std.</li>)}</ul>
              </> : <p>Für diesen Tag ist kein Einsatz geplant. Das Schulamt sieht trotzdem, dass Sie ausfallen.</p>}
            </div>}
          </div>
          <div className="space-y-2">
            <Label htmlFor="absence-reason">Begründung ohne Gesundheitsangaben</Label>
            <Textarea
              id="absence-reason"
              aria-describedby="absence-privacy-notice"
              placeholder="Eine neutrale Angabe genügt, z. B. „Ungeplanter Ausfall“."
              value={absenceReason}
              onChange={e => setAbsenceReason(e.target.value)}
              required
              minLength={5}
              className="h-24"
            />
            <div id="absence-privacy-notice" className="bg-rose-50 dark:bg-rose-950/30 border-l-4 border-rose-500 p-3 rounded-r-md">
              <p className="text-sm font-semibold text-rose-800 dark:text-rose-300">Achtung Datenschutz:</p>
              <p className="text-xs text-rose-700 dark:text-rose-400 mt-1">
                Bitte tragen Sie hier keine Gesundheitsdaten, Diagnosen, Symptome oder sonstigen sensiblen persönlichen Details ein.
                Ihre Angabe wird gespeichert und ist für das Schulamt in der App lesbar. Die E-Mail-Benachrichtigung enthält keine Begründung.
                Erforderliche vertrauliche Angaben und Nachweise übermitteln Sie bitte ausschließlich über den vorgesehenen Dienstweg.
              </p>
            </div>
          </div>
          <DialogFooter className="pt-4">
            <Button type="button" variant="outline" onClick={() => setIsOpen(false)}>Abbrechen</Button>
            <Button type="submit" disabled={isSubmittingAbsence} className="bg-rose-600 hover:bg-rose-700 text-white">
              {isSubmittingAbsence ? "Wird gemeldet..." : "Ausfall melden"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
