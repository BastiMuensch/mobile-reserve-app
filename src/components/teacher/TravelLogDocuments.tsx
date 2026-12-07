"use client";

import Link from "next/link";
import { useCallback, useEffect, useId, useState } from "react";
import { CheckCircle2, FileDown, FileSpreadsheet, Loader2, RefreshCw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/components/ui/toast";
import { toLocalDateInputValue } from "@/lib/dateKey";

type TravelState = { enabled: boolean; needsReconsent: boolean };

type Site = {
  siteKey: string;
  schoolId: string;
  locationId: string | null;
  name: string;
  address: string;
  isStammschule: boolean;
  km: number | null;
  source: "MANUAL" | "ROUTED" | null;
  manualKm: number | null;
  manualNote: string | null;
  manualAt: string | null;
  routedKm: number | null;
  routeUnavailable: boolean;
  coordinatesAvailable: boolean;
};

type Routing = "off" | "ok" | "unavailable";

type Period = "day" | "week" | "month";
const PERIODS: Array<{ value: Period; label: string }> = [
  { value: "day", label: "Tag" },
  { value: "week", label: "Woche" },
  { value: "month", label: "Monat" },
];

function formatDate(value: string | null) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" });
}

function sourceText(site: Site) {
  if (site.source === "MANUAL") {
    const routed = site.routedKm !== null && site.routedKm !== site.manualKm ? ` (berechnet: ${site.routedKm} km)` : "";
    return `eingetragen${site.manualAt ? ` am ${formatDate(site.manualAt)}` : ""}${routed}`;
  }
  if (site.source === "ROUTED") return "berechnet, kürzeste Straßenverbindung; bitte prüfen";
  if (site.routeUnavailable) return "konnte nicht berechnet werden, bitte selbst eintragen";
  return "noch keine Angabe";
}

function SiteRow({ site, onSaved }: { site: Site; onSaved: (site: Site) => void }) {
  const id = useId();
  const { toast } = useToast();
  const [km, setKm] = useState(site.manualKm !== null ? String(site.manualKm) : "");
  const [note, setNote] = useState(site.manualNote ?? "");
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [message, setMessage] = useState("");

  const save = async () => {
    const trimmed = km.trim();
    if (trimmed !== "" && (!/^\d{1,3}$/.test(trimmed) || Number(trimmed) > 500)) {
      setStatus("error");
      setMessage("Bitte volle Kilometer von 0 bis 500 eingeben.");
      return;
    }
    setStatus("saving");
    setMessage("");
    try {
      const response = await fetch("/api/teacher/travel-log/sites", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ schoolId: site.schoolId, locationId: site.locationId, km: trimmed === "" ? null : Number(trimmed), note: note.trim() }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.site) throw new Error(data.error || "Die Entfernung konnte nicht gespeichert werden.");
      const saved = data.site as Site;
      setKm(saved.manualKm !== null ? String(saved.manualKm) : "");
      setNote(saved.manualNote ?? "");
      setStatus("saved");
      setMessage(trimmed === "" ? "Eintrag entfernt." : "Gespeichert.");
      onSaved(saved);
    } catch (error) {
      const text = error instanceof Error ? error.message : "Die Entfernung konnte nicht gespeichert werden.";
      setStatus("error");
      setMessage(text);
      toast({ variant: "error", title: text });
    }
  };

  return (
    <li className="space-y-3 rounded-lg border border-border p-3">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <p className="min-w-0 break-words font-medium">{site.name}</p>
          {site.isStammschule && <Badge variant="secondary">Stammschule</Badge>}
        </div>
        <p className="break-words text-xs text-muted-foreground">{site.address}</p>
        <p className="mt-1 text-xs text-muted-foreground">
          {site.km !== null ? `${site.km} km einfach, ` : ""}{sourceText(site)}
        </p>
      </div>
      <form className="grid grid-cols-1 gap-3 sm:grid-cols-[8rem_1fr_auto] sm:items-end" onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-km`}>km einfache Strecke</Label>
          <Input id={`${id}-km`} inputMode="numeric" pattern="[0-9]*" autoComplete="off" value={km} placeholder="z. B. 12"
            onChange={(event) => { setKm(event.target.value); setStatus("idle"); setMessage(""); }}
            aria-invalid={status === "error"} aria-describedby={message ? `${id}-msg` : undefined} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-note`}>Notiz (optional)</Label>
          <Input id={`${id}-note`} maxLength={200} autoComplete="off" value={note}
            onChange={(event) => { setNote(event.target.value); setStatus("idle"); setMessage(""); }} />
        </div>
        <Button type="submit" variant="outline" disabled={status === "saving"}>
          {status === "saving" ? <Loader2 className="animate-spin" /> : status === "saved" ? <CheckCircle2 /> : null}
          Speichern
        </Button>
      </form>
      <div id={`${id}-msg`} role={status === "error" ? "alert" : "status"} className={status === "error" ? "text-sm text-destructive" : "text-sm text-emerald-700 dark:text-emerald-400"}>
        {status === "saving" ? "Wird gespeichert …" : message}
      </div>
    </li>
  );
}

function filenameFrom(header: string | null, fallback: string) {
  const match = header?.match(/filename="?([^";]+)"?/i);
  return match ? match[1] : fallback;
}

export function TravelLogDocuments() {
  const baseId = useId();
  const [state, setState] = useState<TravelState | null>(null);
  const [sites, setSites] = useState<Site[]>([]);
  const [routing, setRouting] = useState<Routing>("off");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [period, setPeriod] = useState<Period>("month");
  const [day, setDay] = useState(() => toLocalDateInputValue());
  const [month, setMonth] = useState(() => toLocalDateInputValue().slice(0, 7));
  const [downloading, setDownloading] = useState<"" | "pdf" | "xlsx">("");
  const [downloadError, setDownloadError] = useState("");

  const load = useCallback(async (signal: AbortSignal) => {
    setLoading(true);
    setLoadError("");
    try {
      const response = await fetch("/api/teacher/travel-log", { cache: "no-store", signal });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Der Fahrtennachweis konnte nicht geladen werden.");
      if (signal.aborted) return;
      setState({ enabled: Boolean(data.enabled), needsReconsent: Boolean(data.needsReconsent) });
      if (data.enabled) {
        const sitesResponse = await fetch("/api/teacher/travel-log/sites", { cache: "no-store", signal });
        const sitesData = await sitesResponse.json().catch(() => ({}));
        if (!sitesResponse.ok) throw new Error(sitesData.error || "Die Einsatzorte konnten nicht geladen werden.");
        if (signal.aborted) return;
        setSites(sitesData.sites as Site[]);
        setRouting(sitesData.routing === "ok" || sitesData.routing === "unavailable" ? sitesData.routing : "off");
      }
    } catch (error) {
      if (signal.aborted) return;
      setLoadError(error instanceof Error ? error.message : "Der Fahrtennachweis konnte nicht geladen werden.");
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load, attempt]);

  if (loading && !state) {
    return <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" />Fahrtennachweis wird geladen …</p>;
  }
  if (loadError || !state) {
    return (
      <div className="space-y-3">
        <p role="alert" className="text-sm text-destructive">{loadError || "Der Fahrtennachweis konnte nicht geladen werden."}</p>
        <Button type="button" variant="outline" onClick={() => setAttempt((value) => value + 1)}><RefreshCw />Erneut laden</Button>
      </div>
    );
  }
  if (!state.enabled) {
    return (
      <div className="space-y-3">
        <p className="text-sm text-muted-foreground">Der Fahrtennachweis ist eine freiwillige Hilfe für Ihre Abrechnung von Trennungsgeld und Reisekosten. Er ist nur für Sie sichtbar und muss zuvor in Ihrem Profil aktiviert werden.</p>
        <Link href="/lehrkraft/profil" className={buttonVariants({ variant: "outline", className: "w-full" })}>Im Profil aktivieren</Link>
      </div>
    );
  }

  const missing = sites.filter((site) => site.km === null).length;
  const dateValue = period === "month" ? month : day;
  const validDate = period === "month" ? /^\d{4}-(0[1-9]|1[0-2])$/.test(month) : /^\d{4}-\d{2}-\d{2}$/.test(day);

  const download = async (format: "pdf" | "xlsx") => {
    if (!validDate) return;
    setDownloading(format);
    setDownloadError("");
    try {
      const date = period === "month" ? `${month}-01` : day;
      const response = await fetch(`/api/teacher/travel-log/export?period=${period}&date=${encodeURIComponent(date)}&format=${format}`, { cache: "no-store" });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || "Der Nachweis konnte nicht erstellt werden.");
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filenameFrom(response.headers.get("Content-Disposition"), `Fahrtennachweis.${format}`);
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (error) {
      setDownloadError(error instanceof Error ? error.message : "Der Nachweis konnte nicht erstellt werden.");
    } finally {
      setDownloading("");
    }
  };

  return (
    <div className="space-y-6">
      {state.needsReconsent && (
        <p role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200">
          Der Einwilligungstext wurde aktualisiert. Bitte bestätigen Sie ihn <Link href="/lehrkraft/profil" className="font-medium underline">in Ihrem Profil</Link>.
        </p>
      )}

      <section className="space-y-3" aria-labelledby={`${baseId}-sites`}>
        <div>
          <h3 id={`${baseId}-sites`} className="font-medium">Entfernungen je Einsatzort</h3>
          <p className="text-xs text-muted-foreground">Einfache Strecke von Ihrer Wohnung in vollen Kilometern, möglichst die kürzeste verkehrsübliche Straßenverbindung.
            {routing !== "off" && " Berechnete Werte entstehen innerhalb dieser Installation. Ein eingetragener Wert hat immer Vorrang."}</p>
        </div>
        {routing === "unavailable" && (
          <p role="status" className="text-sm text-muted-foreground">Die Entfernungsberechnung ist gerade nicht erreichbar. Sie können die Kilometer selbst eintragen oder es später erneut versuchen.</p>
        )}
        <p role="status" className={missing > 0 ? "text-sm text-amber-800 dark:text-amber-300" : "text-sm text-muted-foreground"}>
          {sites.length === 0 ? "Noch keine Einsatzorte vorhanden." : missing > 0 ? `Bei ${missing} von ${sites.length} Orten fehlt die Angabe.` : "Für alle Orte ist eine Entfernung hinterlegt."}
        </p>
        <ul className="space-y-3">
          {sites.map((site) => (
            <SiteRow key={site.siteKey} site={site}
              onSaved={(saved) => setSites((current) => current.map((entry) => (entry.siteKey === saved.siteKey ? saved : entry)))} />
          ))}
        </ul>
      </section>

      <section className="space-y-3" aria-labelledby={`${baseId}-download`}>
        <div>
          <h3 id={`${baseId}-download`} className="font-medium">Nachweis herunterladen</h3>
          <p className="text-xs text-muted-foreground">Hilfsaufstellung für die Formulare des Landesamts für Finanzen; sie ersetzt diese nicht. Berücksichtigt werden Einsatztage bis heute.</p>
        </div>
        <div role="group" aria-label="Zeitraum" className="grid grid-cols-3 gap-2">
          {PERIODS.map((entry) => (
            <Button key={entry.value} type="button" variant={period === entry.value ? "default" : "outline"} aria-pressed={period === entry.value}
              onClick={() => { setPeriod(entry.value); setDownloadError(""); }}>{entry.label}</Button>
          ))}
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${baseId}-date`}>{period === "month" ? "Monat" : period === "week" ? "Tag in der gewünschten Woche" : "Tag"}</Label>
          <Input id={`${baseId}-date`} type={period === "month" ? "month" : "date"} min={period === "month" ? "2000-01" : "2000-01-01"} max={period === "month" ? "2100-12" : "2100-12-31"}
            value={dateValue} className="min-w-0 w-full"
            onChange={(event) => { if (period === "month") setMonth(event.target.value); else setDay(event.target.value); setDownloadError(""); }} />
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <Button type="button" variant="outline" disabled={!validDate || downloading !== ""} onClick={() => void download("pdf")}>
            {downloading === "pdf" ? <Loader2 className="animate-spin" /> : <FileDown />}PDF herunterladen
          </Button>
          <Button type="button" variant="outline" disabled={!validDate || downloading !== ""} onClick={() => void download("xlsx")}>
            {downloading === "xlsx" ? <Loader2 className="animate-spin" /> : <FileSpreadsheet />}Excel herunterladen
          </Button>
        </div>
        <div role="alert" className="text-sm text-destructive">{downloadError}</div>
      </section>
    </div>
  );
}
