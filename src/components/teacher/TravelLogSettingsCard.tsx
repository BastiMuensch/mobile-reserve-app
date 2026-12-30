"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useId, useState } from "react";
import { CheckCircle2, Loader2, MapPin, RefreshCw, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { useToast } from "@/components/ui/toast";
import { parseManualCoordinates } from "@/lib/manualCoordinates";
import { errorMessage } from "@/lib/errorMessage";

const LocationPickerMap = dynamic(() => import("@/components/LocationPickerMap"), {
  ssr: false,
  loading: () => <div className="h-[250px] animate-pulse rounded-md border border-border bg-muted/40" aria-label="Karte wird geladen" />,
});

type Position = { lat: number; lng: number };

type TravelLogState = {
  enabled: boolean;
  startLat: number | null;
  startLng: number | null;
  consentedAt: string | null;
  consentVersion: string | null;
  currentConsentVersion: string;
  consentText: string;
  needsReconsent: boolean;
  distanceCount: number;
};

interface TravelLogSettingsCardProps {
  /** Ungefährer Heim-Pin aus dem Profil; dient nur als Kartenmitte, nie als Startpunkt. */
  fallbackLat: number | null;
  fallbackLng: number | null;
}

function formatDate(value: string | null) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" });
}

/** Karte mit verschiebbarem Pin und Koordinaten-Alternative; meldet nur bestätigte Positionen. */
function ExactStartPicker({ initial, fallback, onConfirmedChange, idPrefix }: {
  initial: Position | null;
  fallback: Position | null;
  onConfirmedChange: (position: Position | null) => void;
  idPrefix: string;
}) {
  const [draft, setDraft] = useState<Position | null>(initial);
  const [confirmed, setConfirmed] = useState(false);
  const [latInput, setLatInput] = useState(initial ? String(initial.lat) : "");
  const [lngInput, setLngInput] = useState(initial ? String(initial.lng) : "");
  const [coordinateError, setCoordinateError] = useState("");

  const move = (lat: number, lng: number) => {
    setDraft({ lat, lng });
    setLatInput(String(lat));
    setLngInput(String(lng));
    setCoordinateError("");
    setConfirmed(false);
    onConfirmedChange(null);
  };

  const useEntered = () => {
    const coordinates = parseManualCoordinates(latInput, lngInput);
    if (!coordinates || (coordinates.lat === 0 && coordinates.lng === 0)) {
      setCoordinateError("Bitte geben Sie ein gültiges Koordinatenpaar ein (Breite −90 bis 90, Länge −180 bis 180).");
      return;
    }
    move(coordinates.lat, coordinates.lng);
  };

  const confirm = () => {
    if (!draft) return;
    setConfirmed(true);
    onConfirmedChange(draft);
  };

  return (
    <div className="space-y-3">
      <LocationPickerMap
        lat={draft?.lat ?? null}
        lng={draft?.lng ?? null}
        center={fallback ? { lat: fallback.lat, lng: fallback.lng } : undefined}
        onChange={move}
        markerType="teacher"
        draggable
        showDefaultMarker={false}
        positionZoom={draft ? 17 : 13}
        markerLabel="Genauer Startpunkt"
      />
      <fieldset className="rounded-lg border border-border bg-muted/20 p-3">
        <legend className="px-1 text-sm font-medium">Position ohne Karte eingeben</legend>
        <p className="mb-3 text-xs text-muted-foreground">Für Tastaturbedienung oder falls die Karte nicht verfügbar ist. Dezimalkomma ist erlaubt.</p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor={`${idPrefix}-lat`}>Breitengrad</Label>
            <Input id={`${idPrefix}-lat`} inputMode="decimal" value={latInput} onChange={event => { setLatInput(event.target.value); setCoordinateError(""); }} aria-invalid={Boolean(coordinateError)} aria-describedby={coordinateError ? `${idPrefix}-error` : undefined} placeholder="z. B. 48,1234" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${idPrefix}-lng`}>Längengrad</Label>
            <Input id={`${idPrefix}-lng`} inputMode="decimal" value={lngInput} onChange={event => { setLngInput(event.target.value); setCoordinateError(""); }} aria-invalid={Boolean(coordinateError)} aria-describedby={coordinateError ? `${idPrefix}-error` : undefined} placeholder="z. B. 11,5678" />
          </div>
        </div>
        {coordinateError && <p id={`${idPrefix}-error`} role="alert" className="mt-2 text-sm text-destructive">{coordinateError}</p>}
        <Button type="button" size="sm" variant="outline" className="mt-3" onClick={useEntered}><MapPin /> Koordinaten verwenden</Button>
      </fieldset>
      {confirmed
        ? <p className="flex items-center gap-2 text-sm font-medium text-emerald-700 dark:text-emerald-400" role="status"><CheckCircle2 className="h-4 w-4" /> Startpunkt bestätigt</p>
        : draft && <p className="text-sm text-muted-foreground" role="status">Pin gesetzt. Bitte die Position bestätigen.</p>}
      <Button type="button" variant="outline" onClick={confirm} disabled={!draft || confirmed}>
        <MapPin /> {confirmed ? "Diese Position ist bestätigt" : "Diese Position verwenden"}
      </Button>
    </div>
  );
}

export function TravelLogSettingsCard({ fallbackLat, fallbackLng }: TravelLogSettingsCardProps) {
  const { toast } = useToast();
  const confirmDialog = useConfirm();
  const baseId = useId();
  const [state, setState] = useState<TravelLogState | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const [pin, setPin] = useState<Position | null>(null);
  const [consentChecked, setConsentChecked] = useState(false);
  const [editing, setEditing] = useState(false);
  // Erhöht sich nach jeder abgeschlossenen Aktion, damit der Picker frisch startet.
  const [pickerKey, setPickerKey] = useState(0);

  const fallback: Position | null = fallbackLat !== null && fallbackLng !== null ? { lat: fallbackLat, lng: fallbackLng } : null;
  const current: Position | null = state?.startLat != null && state.startLng != null ? { lat: state.startLat, lng: state.startLng } : null;

  const load = useCallback(async (signal: AbortSignal) => {
    setLoading(true);
    setLoadError("");
    try {
      const response = await fetch("/api/teacher/travel-log", { cache: "no-store", signal });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Der Fahrtennachweis konnte nicht geladen werden.");
      if (signal.aborted) return;
      setState(data as TravelLogState);
    } catch (error) {
      if (signal.aborted) return;
      setLoadError(errorMessage(error, "Der Fahrtennachweis konnte nicht geladen werden."));
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load, loadAttempt]);

  const request = async (method: "POST" | "PATCH" | "DELETE", body: unknown, failure: string) => {
    setBusy(true);
    setActionError("");
    try {
      const response = await fetch("/api/teacher/travel-log", {
        method,
        headers: { "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || failure);
      return data as { distancesCleared?: number };
    } catch (error) {
      const message = error instanceof Error ? error.message : failure;
      setActionError(message);
      toast({ variant: "error", title: message });
      return null;
    } finally {
      setBusy(false);
    }
  };

  const reload = () => setLoadAttempt(attempt => attempt + 1);

  const activate = async () => {
    if (!pin || !state) return;
    const result = await request("POST", { startLat: pin.lat, startLng: pin.lng, consent: true, consentVersion: state.currentConsentVersion }, "Der Fahrtennachweis konnte nicht aktiviert werden.");
    if (!result) return;
    toast({ variant: "success", title: "Fahrtennachweis aktiviert." });
    setPin(null); setConsentChecked(false); setPickerKey(key => key + 1);
    reload();
  };

  const renewConsent = async () => {
    if (!current || !state) return;
    const result = await request("POST", { startLat: current.lat, startLng: current.lng, consent: true, consentVersion: state.currentConsentVersion }, "Die Einwilligung konnte nicht gespeichert werden.");
    if (!result) return;
    toast({ variant: "success", title: "Einwilligung bestätigt." });
    setConsentChecked(false);
    reload();
  };

  const saveStart = async () => {
    if (!pin) return;
    const result = await request("PATCH", { startLat: pin.lat, startLng: pin.lng }, "Der Startpunkt konnte nicht geändert werden.");
    if (!result) return;
    toast({ variant: "success", title: result.distancesCleared ? "Startpunkt geändert. Gespeicherte Entfernungen wurden entfernt." : "Startpunkt gespeichert." });
    setEditing(false); setPin(null); setPickerKey(key => key + 1);
    reload();
  };

  const revoke = async () => {
    const ok = await confirmDialog({
      title: "Einwilligung widerrufen?",
      description: "Ihr genauer Startpunkt und alle gespeicherten Entfernungen werden sofort und unwiderruflich gelöscht. Der Fahrtennachweis steht Ihnen danach nicht mehr zur Verfügung.",
      confirmLabel: "Widerrufen und löschen",
      cancelLabel: "Abbrechen",
      variant: "destructive",
    });
    if (!ok) return;
    const result = await request("DELETE", undefined, "Die Einwilligung konnte nicht widerrufen werden.");
    if (!result) return;
    toast({ variant: "success", title: "Einwilligung widerrufen. Startpunkt und Entfernungen wurden gelöscht." });
    setEditing(false); setPin(null); setConsentChecked(false); setPickerKey(key => key + 1);
    reload();
  };

  const header = (
    <CardHeader>
      <CardTitle>Fahrtennachweis (freiwillig)</CardTitle>
      <CardDescription>Optionale Übersicht Ihrer dienstlich gefahrenen Entfernungen als Hilfe für die Reisekostenabrechnung. Startpunkt und Entfernungen sind nur für Sie sichtbar.</CardDescription>
    </CardHeader>
  );

  if (loading && !state) {
    return <Card>{header}<CardContent><p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Einstellungen werden geladen …</p></CardContent></Card>;
  }
  if (loadError || !state) {
    return (
      <Card>{header}<CardContent className="space-y-3">
        <p role="alert" className="text-sm text-destructive">{loadError || "Der Fahrtennachweis konnte nicht geladen werden."}</p>
        <Button type="button" variant="outline" onClick={reload}><RefreshCw /> Erneut laden</Button>
      </CardContent></Card>
    );
  }

  const consentDetails = (
    <details className="rounded-lg border border-border bg-muted/20 p-3 text-sm">
      <summary className="cursor-pointer font-medium">Einwilligungstext anzeigen</summary>
      <div className="mt-3 space-y-2 whitespace-pre-line text-muted-foreground">{state.consentText}</div>
    </details>
  );
  const consentCheckbox = (id: string) => (
    <label htmlFor={id} className="flex items-start gap-3 text-sm">
      <input id={id} type="checkbox" className="mt-1 h-5 w-5 shrink-0 accent-primary" checked={consentChecked} onChange={event => setConsentChecked(event.target.checked)} />
      <span>Ich willige in die oben beschriebene Verarbeitung ein.</span>
    </label>
  );
  const errorBox = actionError && <p role="alert" className="text-sm text-destructive">{actionError}</p>;

  if (!state.enabled) {
    return (
      <Card>{header}<CardContent className="space-y-5">
        {consentDetails}
        <section className="space-y-3" aria-labelledby={`${baseId}-pin`}>
          <div>
            <h3 id={`${baseId}-pin`} className="font-medium">Genauen Startpunkt setzen</h3>
            <p className="text-xs text-muted-foreground">Setzen Sie den Pin möglichst genau auf Ihre Wohnung (Hauseingang). Dieser Punkt wird nicht mit dem Schulamt geteilt und ist unabhängig von der ungefähren Heimposition im Profil.</p>
          </div>
          <ExactStartPicker key={pickerKey} initial={null} fallback={fallback} onConfirmedChange={setPin} idPrefix={`${baseId}-start`} />
        </section>
        {consentCheckbox(`${baseId}-consent`)}
        {errorBox}
        <div className="flex justify-end">
          <Button type="button" onClick={() => void activate()} disabled={busy || !pin || !consentChecked}>
            {busy ? <Loader2 className="animate-spin" /> : <ShieldCheck />} Fahrtennachweis aktivieren
          </Button>
        </div>
      </CardContent></Card>
    );
  }

  return (
    <Card>{header}<CardContent className="space-y-5">
      <p className="flex items-center gap-2 text-sm font-medium text-emerald-700 dark:text-emerald-400" role="status">
        <CheckCircle2 className="h-4 w-4 shrink-0" /> Aktiv seit {formatDate(state.consentedAt)}
      </p>

      {state.needsReconsent && (
        <div className="space-y-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200" role="alert">
          <p>Der Einwilligungstext wurde aktualisiert. Bitte lesen Sie ihn und bestätigen Sie Ihre Einwilligung erneut. Ihr Startpunkt und Ihre Entfernungen bleiben dabei erhalten.</p>
          {consentDetails}
          {consentCheckbox(`${baseId}-reconsent`)}
          <Button type="button" onClick={() => void renewConsent()} disabled={busy || !consentChecked}>
            {busy ? <Loader2 className="animate-spin" /> : <ShieldCheck />} Einwilligung bestätigen
          </Button>
        </div>
      )}

      <section className="space-y-3" aria-labelledby={`${baseId}-current`}>
        <h3 id={`${baseId}-current`} className="font-medium">Ihr Startpunkt</h3>
        {editing ? (
          <>
            <p className="text-xs text-muted-foreground">Verschieben Sie den Pin und bestätigen Sie die neue Position. Wenn sich der Startpunkt ändert, werden alle gespeicherten Entfernungen entfernt{state.distanceCount > 0 ? ` (derzeit ${state.distanceCount})` : ""}.</p>
            <ExactStartPicker key={pickerKey} initial={current} fallback={fallback} onConfirmedChange={setPin} idPrefix={`${baseId}-change`} />
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="outline" disabled={busy} onClick={() => { setEditing(false); setPin(null); setPickerKey(key => key + 1); }}>Abbrechen</Button>
              <Button type="button" onClick={() => void saveStart()} disabled={busy || !pin}>{busy && <Loader2 className="animate-spin" />} Startpunkt speichern</Button>
            </div>
          </>
        ) : (
          <>
            <LocationPickerMap lat={current?.lat ?? null} lng={current?.lng ?? null} center={fallback ?? undefined} onChange={() => undefined} markerType="teacher" draggable={false} showDefaultMarker={false} positionZoom={17} markerLabel="Ihr gespeicherter Startpunkt" />
            <Button type="button" variant="outline" onClick={() => { setActionError(""); setPin(null); setPickerKey(key => key + 1); setEditing(true); }}><MapPin /> Startpunkt ändern</Button>
          </>
        )}
      </section>

      {consentDetails}
      {errorBox}
      <div className="flex justify-end border-t border-border pt-4">
        <Button type="button" variant="destructive" onClick={() => void revoke()} disabled={busy}>Einwilligung widerrufen</Button>
      </div>
    </CardContent></Card>
  );
}
