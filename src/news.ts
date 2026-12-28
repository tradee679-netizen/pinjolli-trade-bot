
/**
 * ELITEPIPS 5.5 - CPI / NFP NEWS PROTECTION
 * Calendar provider: XOOMAR Economic Calendar API
 *
 * Blocks signals only 30 minutes before and after CPI/NFP.
 * Refreshes every 6 hours.
 * Uses verified KV cache for up to 48 hours during outages.
 */

export interface NewsStatus {
  blocked: boolean;
  reason: string;
  event: string | null;
  eventAt: string | null;
  minutesToEvent: number | null;
}

interface NewsEvent {
  name: string;
  timestamp: number;
}

interface CachedCalendar {
  fetchedAt: number;
  dataUpdatedAt: number;
  events: NewsEvent[];
}

interface XoomarEvent {
  source?: string;
  eventName?: string;
  importance?: string;
  scheduledAt?: string;
}

interface XoomarResponse {
  data?: XoomarEvent[];
  updatedAt?: string;
  source?: string;
}

const CALENDAR_URL =
  "https://xoomar.com/api/markets/calendar";

const CACHE_KEY =
  "elite:news:xoomar-calendar:v3";

const REFRESH_AFTER_MS =
  6 * 60 * 60 * 1000;

const MAX_CACHE_AGE_MS =
  48 * 60 * 60 * 1000;

const MAX_PROVIDER_DATA_AGE_MS =
  7 * 24 * 60 * 60 * 1000;

const BLOCK_BEFORE_MS =
  30 * 60 * 1000;

const BLOCK_AFTER_MS =
  30 * 60 * 1000;

const LOOKAHEAD_MS =
  120 * 24 * 60 * 60 * 1000;

function utcDate(value: Date): string {
  return value.toISOString().slice(0, 10);
}

function isFreshTimestamp(
  timestamp: number,
  now: number,
  maxAgeMs: number
): boolean {
  return (
    Number.isFinite(timestamp) &&
    timestamp <= now + 5 * 60 * 1000 &&
    now - timestamp <= maxAgeMs
  );
}

function isValidCachedCalendar(
  cached: CachedCalendar | null,
  now: number
): cached is CachedCalendar {
  return Boolean(
    cached &&
    Array.isArray(cached.events) &&
    cached.events.length >= 2 &&
    Number.isFinite(cached.fetchedAt) &&
    cached.fetchedAt <= now &&
    now - cached.fetchedAt <= MAX_CACHE_AGE_MS &&
    isFreshTimestamp(
      cached.dataUpdatedAt,
      now,
      MAX_PROVIDER_DATA_AGE_MS
    ) &&
    cached.events.some(e => e.name === "CPI") &&
    cached.events.some(e => e.name === "NFP")
  );
}

function normalizeEvents(
  rows: XoomarEvent[],
  now: number
): NewsEvent[] {
  const end = now + LOOKAHEAD_MS;
  const events: NewsEvent[] = [];

  for (const row of rows) {
    if (
      String(row.source || "").toLowerCase() !== "bls"
    ) {
      continue;
    }

    const label = String(row.eventName || "");

    const isCpi =
      /\bcpi\b|consumer price index/i.test(label);

    const isNfp =
      /nonfarm payrolls|employment situation/i.test(label);

    if (!isCpi && !isNfp) {
      continue;
    }

    const timestamp = Date.parse(
      String(row.scheduledAt || "")
    );

    if (
      !Number.isFinite(timestamp) ||
      timestamp < now - BLOCK_AFTER_MS ||
      timestamp > end
    ) {
      continue;
    }

    events.push({
      name: isCpi ? "CPI" : "NFP",
      timestamp
    });
  }

  return events.sort(
    (a, b) => a.timestamp - b.timestamp
  );
}

async function fetchCalendar(
  now: number
): Promise<CachedCalendar> {
  const from = utcDate(
    new Date(now - 24 * 60 * 60 * 1000)
  );

  const to = utcDate(
    new Date(now + LOOKAHEAD_MS)
  );

  const url =
    CALENDAR_URL +
    "?from=" + encodeURIComponent(from) +
    "&to=" + encodeURIComponent(to) +
    "&importance=high";

  const response = await fetch(url, {
    method: "GET",
    headers: {
      "Accept": "application/json"
    },
    redirect: "follow",
    signal: AbortSignal.timeout(12000)
  });

  if (!response.ok) {
    throw new Error(
      `XOOMAR CALENDAR HTTP ${response.status}`
    );
  }

  const payload =
    await response.json() as XoomarResponse;

  if (
    !payload ||
    payload.source !== "xoomar.com" ||
    !Array.isArray(payload.data)
  ) {
    throw new Error(
      "XOOMAR CALENDAR RESPONSE INVALID"
    );
  }

  const dataUpdatedAt = Date.parse(
    String(payload.updatedAt || "")
  );

  if (
    !Number.isFinite(dataUpdatedAt) ||
    !isFreshTimestamp(
      dataUpdatedAt,
      now,
      MAX_PROVIDER_DATA_AGE_MS
    )
  ) {
    throw new Error(
      "XOOMAR CALENDAR DATA IS STALE"
    );
  }

  const events = normalizeEvents(
    payload.data,
    now
  );

  if (
    !events.some(e => e.name === "CPI") ||
    !events.some(e => e.name === "NFP")
  ) {
    throw new Error(
      "XOOMAR CALENDAR MISSING FUTURE CPI OR NFP EVENT"
    );
  }

  return {
    fetchedAt: now,
    dataUpdatedAt,
    events
  };
}

async function loadCalendar(
  kv: KVNamespace
): Promise<CachedCalendar> {
  const now = Date.now();

  const cached = await kv.get<CachedCalendar>(
    CACHE_KEY,
    "json"
  );

  if (
    isValidCachedCalendar(cached, now) &&
    now - cached.fetchedAt < REFRESH_AFTER_MS
  ) {
    return cached;
  }

  try {
    const fresh = await fetchCalendar(now);

    await kv.put(
      CACHE_KEY,
      JSON.stringify(fresh),
      {
        expirationTtl:
          MAX_CACHE_AGE_MS / 1000
      }
    );

    return fresh;
  } catch (error) {
    if (isValidCachedCalendar(cached, now)) {
      return cached;
    }

    throw error;
  }
}

export async function getNewsStatus(
  kv: KVNamespace,
  now = Date.now()
): Promise<NewsStatus> {
  const calendar = await loadCalendar(kv);
  const events = calendar.events;

  const active = events.find(event => {
    const start =
      event.timestamp - BLOCK_BEFORE_MS;

    const end =
      event.timestamp + BLOCK_AFTER_MS;

    return now >= start && now <= end;
  });

  if (active) {
    const minutes = Math.round(
      (active.timestamp - now) / 60000
    );

    return {
      blocked: true,
      reason:
        `NEWS LOCK: ${active.name} ` +
        (minutes >= 0
          ? `in ${minutes} min`
          : `${Math.abs(minutes)} min ago`),
      event: active.name,
      eventAt: new Date(
        active.timestamp
      ).toISOString(),
      minutesToEvent: minutes
    };
  }

  const next = events.find(
    event => event.timestamp > now
  );

  return {
    blocked: false,
    reason: next
      ? `NEWS CLEAR: next ${next.name} at ${new Date(next.timestamp).toISOString()}`
      : "NEWS CLEAR: no scheduled CPI/NFP event",
    event: next?.name || null,
    eventAt: next
      ? new Date(next.timestamp).toISOString()
      : null,
    minutesToEvent: next
      ? Math.round(
          (next.timestamp - now) / 60000
        )
      : null
  };
}
