/**
 * ELITEPIPS 6.0 - USD HIGH-IMPACT ECONOMIC CALENDAR
 * CPI, NFP, FOMC and other high-importance US releases.
 * The API key is supplied only through a Cloudflare secret.
 */

interface CalendarEvent {
  Date?: string;
  Event?: string;
  Category?: string;
  Importance?: number | string;
  Currency?: string;
  Country?: string;
  DateSpan?: string;
}

export interface EconomicNewsSnapshot {
  configured: boolean;
  status: "ACTIVE" | "NOT_CONFIGURED" | "UNAVAILABLE";
  checkedAt: string | null;
  blocked: boolean;
  reason: string;
  events: Array<{
    event: string;
    category: string;
    time: string;
    importance: number;
    minutesToEvent: number;
    protectionWindow: string;
    dateSpan: string;
  }>;
}

const CACHE_KEY = "elite:news:calendar:v1";
const CACHE_TTL_SECONDS = 900;
const API_ROOT = "https://api.tradingeconomics.com";

function utcDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function parseEventTime(value: unknown): number {
  if (typeof value !== "string" || !value.trim()) return NaN;
  const normalized = value.trim().replace(" ", "T");
  const parsed = Date.parse(normalized);
  return Number.isFinite(parsed) ? parsed : NaN;
}

function isMajorEvent(event: CalendarEvent): boolean {
  const label = `${event.Event ?? ""} ${event.Category ?? ""}`;
  return /(CPI|CONSUMER PRICE|NON.?FARM|NFP|FOMC|FEDERAL RESERVE|FED FUNDS|INTEREST RATE)/i.test(label);
}

export async function getEconomicNewsStatus(
  apiKey: string | undefined,
  kv: KVNamespace,
  now = Date.now()
): Promise<EconomicNewsSnapshot> {
  if (!apiKey) {
    return {
      configured: false,
      status: "NOT_CONFIGURED",
      checkedAt: null,
      blocked: false,
      reason: "Add TRADING_ECONOMICS_API_KEY Cloudflare secret to activate the live USD economic calendar.",
      events: []
    };
  }

  try {
    const cached = await kv.get<EconomicNewsSnapshot>(CACHE_KEY, "json");
    if (
      cached &&
      cached.status === "ACTIVE" &&
      cached.checkedAt &&
      now - Date.parse(cached.checkedAt) < CACHE_TTL_SECONDS * 1000
    ) {
      return cached;
    }

    const start = new Date(now - 24 * 60 * 60 * 1000);
    const end = new Date(now + 48 * 60 * 60 * 1000);
    const url = new URL(
      `/calendar/country/united%20states/${utcDate(start)}/${utcDate(end)}`,
      API_ROOT
    );
    url.searchParams.set("c", apiKey);
    url.searchParams.set("importance", "3");
    url.searchParams.set("f", "json");

    const response = await fetch(url.toString(), {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) {
      throw new Error(`Trading Economics HTTP ${response.status}`);
    }

    const payload: unknown = await response.json();
    if (!Array.isArray(payload)) {
      throw new Error("Economic calendar returned an invalid payload");
    }

    const events = (payload as CalendarEvent[])
      .filter(event => {
        const importance = Number(event.Importance ?? 0);
        return importance >= 3 && (!event.Currency || event.Currency === "USD");
      })
      .map(event => {
        const timestamp = parseEventTime(event.Date);
        const minutes = Math.round((timestamp - now) / 60000);
        const major = isMajorEvent(event);
        const before = major ? 30 : 15;
        const after = major ? 20 : 10;
        const dateSpan = String(event.DateSpan ?? "0");
        const estimatedTime = dateSpan !== "0";
        const sameUtcDay = Number.isFinite(timestamp) &&
          new Date(timestamp).toISOString().slice(0, 10) === new Date(now).toISOString().slice(0, 10);
        return {
          event: event.Event || event.Category || "USD high-impact release",
          category: event.Category || "Economic release",
          time: Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : "",
          importance: Number(event.Importance ?? 3),
          minutesToEvent: minutes,
          dateSpan,
          protectionWindow: estimatedTime ? "ALL DAY - ESTIMATED RELEASE TIME" : `${before}m before / ${after}m after`,
          blocked: Number.isFinite(timestamp) && (estimatedTime ? sameUtcDay : minutes >= -after && minutes <= before)
        };
      })
      .filter(event => event.time)
      .sort((a, b) => a.minutesToEvent - b.minutesToEvent);

    const activeBlock = events.find(event => event.blocked);
    const snapshot: EconomicNewsSnapshot = {
      configured: true,
      status: "ACTIVE",
      checkedAt: new Date(now).toISOString(),
      blocked: Boolean(activeBlock),
      reason: activeBlock
        ? `HIGH-IMPACT USD NEWS WINDOW: ${activeBlock.event} (${activeBlock.protectionWindow})`
        : "No high-impact USD event is inside its protection window.",
      events: events.slice(0, 30).map(({ blocked: _blocked, ...event }) => event)
    };

    await kv.put(CACHE_KEY, JSON.stringify(snapshot), {
      expirationTtl: CACHE_TTL_SECONDS
    });
    return snapshot;
  } catch (error) {
    return {
      configured: true,
      status: "UNAVAILABLE",
      checkedAt: new Date(now).toISOString(),
      blocked: false,
      reason: error instanceof Error ? error.message : "Economic calendar request failed.",
      events: []
    };
  }
}
