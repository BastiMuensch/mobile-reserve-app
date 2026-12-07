// Installationseigener Routing-Dienst (Valhalla) für den Fahrtennachweis.
// Ohne "server-only", damit Unit-Tests den Client laden können. Koordinaten werden nie geloggt
// und nur an die konfigurierte, installationsinterne Adresse (ROUTING_BASE_URL) gesendet.

export type RoutePoint = { lat: number; lng: number };

export type RouteResult =
  | { status: "ok"; meters: number }
  | { status: "unroutable" } // Dienst erreichbar, aber keine Strecke (z. B. Punkt außerhalb der Region)
  | { status: "unavailable" }; // Dienst nicht konfiguriert, nicht erreichbar oder fehlerhafte Antwort

const REQUEST_TIMEOUT_MS = 4000;
const MAX_RESPONSE_BYTES = 64 * 1024;
// Valhalla-Fehlercodes, bei denen eine erneute Anfrage mit denselben Koordinaten nichts ändert.
const UNROUTABLE_CODES = new Set([170, 171, 172, 442, 443]);

/** Konfigurierte Basisadresse oder null, wenn kein Routing-Dienst eingerichtet ist. */
export function routingBaseUrl(): URL | null {
  const configured = process.env.ROUTING_BASE_URL?.trim();
  if (!configured) return null;
  let url: URL;
  try {
    url = new URL(configured);
  } catch {
    return null;
  }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) return null;
  return url;
}

/** Kürzeste Strecke laut VV-BayRKG Nr. 6.0; "fastest" nur, wenn ausdrücklich konfiguriert. */
function preferShortest(): boolean {
  return (process.env.ROUTING_PREFER?.trim().toLowerCase() || "shortest") !== "fastest";
}

async function readLimitedJson(response: Response): Promise<unknown> {
  if (!response.body) return null;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let body = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > MAX_RESPONSE_BYTES) {
      await reader.cancel();
      throw new Error("Antwort des Routing-Dienstes zu groß.");
    }
    body += decoder.decode(value, { stream: true });
  }
  body += decoder.decode();
  return body ? JSON.parse(body) : null;
}

/** Fahrstrecke mit dem Pkw in Metern zwischen zwei Punkten. */
export async function routeDistance(start: RoutePoint, target: RoutePoint, options: { signal?: AbortSignal } = {}): Promise<RouteResult> {
  const base = routingBaseUrl();
  if (!base) return { status: "unavailable" };
  const url = new URL(base);
  url.pathname = `${url.pathname.replace(/\/$/, "")}/route`;

  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({
        locations: [{ lat: start.lat, lon: start.lng }, { lat: target.lat, lon: target.lng }],
        costing: "auto",
        costing_options: { auto: { shortest: preferShortest() } },
        units: "kilometers",
        directions_type: "none",
      }),
      signal,
      cache: "no-store",
      redirect: "error",
    });
    const data = (await readLimitedJson(response).catch(() => null)) as
      | { trip?: { summary?: { length?: unknown } }; error_code?: unknown }
      | null;
    if (!response.ok) {
      const code = typeof data?.error_code === "number" ? data.error_code : null;
      return response.status === 400 && code !== null && UNROUTABLE_CODES.has(code) ? { status: "unroutable" } : { status: "unavailable" };
    }
    const lengthKm = data?.trip?.summary?.length;
    if (typeof lengthKm !== "number" || !Number.isFinite(lengthKm) || lengthKm < 0 || lengthKm > 2000) return { status: "unavailable" };
    return { status: "ok", meters: Math.round(lengthKm * 1000) };
  } catch {
    return { status: "unavailable" };
  }
}
