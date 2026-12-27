
/**
 * ELITEPIPS 5.4 - CPI / NFP NEWS PROTECTION
 *
 * Official calendar: U.S. Bureau of Labor Statistics.
 * Blocks new signals 30 minutes before and after CPI/NFP.
 * Calendar errors must stop signal generation (fail closed).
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
  events: NewsEvent[];
}

const CALENDAR_URL =
  "https://www.bls.gov/schedule/news_release/bls.ics";

const CACHE_KEY = "elite:news:bls-calendar:v1";
const CACHE_TTL_SECONDS = 6 * 60 * 60;

const BLOCK_BEFORE_MS = 30 * 60 * 1000;
const BLOCK_AFTER_MS = 30 * 60 * 1000;
const LOOKAHEAD_MS = 120 * 24 * 60 * 60 * 1000;

function unfoldIcs(text: string): string[] {
  return text
    .replace(/\r?\n[ \t]/g, "")
    .split(/\r?\n/);
}

function easternLocalToUtc(value: string): number {
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(4, 6));
  const day = Number(value.slice(6, 8));
  const hour = Number(value.slice(9, 11));
  const minute = Number(value.slice(11, 13));
  const second = Number(value.slice(13, 15) || "0");

  const target = Date.UTC(
    year,
    month - 1,
    day,
    hour,
    minute,
    second
  );

  let guess = target;

  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23"
  });

  for (let i = 0; i < 3; i++) {
    const parts = formatter.formatToParts(new Date(guess));

    const get = (type: string): number =>
      Number(
        parts.find(part => part.type === type)?.value || 0
      );

    const represented = Date.UTC(
      get("year"),
      get("month") - 1,
      get("day"),
      get("hour"),
      get("minute"),
      get("second")
    );

    guess += target - represented;
  }

  return guess;
}

function parseIcsDate(line: string): number | null {
  const colon = line.indexOf(":");

  if (colon < 0) {
    return null;
  }

  const property = line.slice(0, colon);
  const value = line.slice(colon + 1).trim();

  // UTC date/time.
  if (/^\d{8}T\d{6}Z$/.test(value)) {
    const year = Number(value.slice(0, 4));
    const month = Number(value.slice(4, 6));
    const day = Number(value.slice(6, 8));
    const hour = Number(value.slice(9, 11));
    const minute = Number(value.slice(11, 13));
    const second = Number(value.slice(13, 15));

    return Date.UTC(
      year,
      month - 1,
      day,
      hour,
      minute,
      second
    );
  }

  // Local date/time. BLS release calendar uses Eastern time.
  if (/^\d{8}T\d{6}$/.test(value)) {
    if (
      /TZID=America\/New_York/i.test(property) ||
      !/TZID=/i.test(property)
    ) {
      return easternLocalToUtc(value);
    }

    throw new Error(
      `UNSUPPORTED BLS TIMEZONE: ${property}`
    );
  }

  return null;
}

function parseCalendar(
  ics: string,
  now: number
): NewsEvent[] {
  const lines = unfoldIcs(ics);
  const events: NewsEvent[] = [];

  let inside = false;
  let startLine = "";
  let summary = "";

  for (const line of lines) {
    if (line === "BEGIN:VEVENT") {
      inside = true;
      startLine = "";
      summary = "";
      continue;
    }

    if (line === "END:VEVENT") {
      if (inside && startLine && summary) {
        const normalized = summary
          .replace(/\\,/g, ",")
          .replace(/\\;/g, ";")
          .replace(/\\n/gi, " ")
          .toLowerCase();

        const isCpi =
          normalized.includes("consumer price index");

        const isNfp =
          normalized.includes("employment situation");

        const timestamp = parseIcsDate(startLine);

        if (
          timestamp !== null &&
          timestamp >= now - BLOCK_AFTER_MS &&
          timestamp <= now + LOOKAHEAD_MS &&
          (isCpi || isNfp)
        ) {
          events.push({
            name: isCpi
              ? "CPI"
              : "NFP / EMPLOYMENT SITUATION",
            timestamp
          });
        }
      }

      inside = false;
      continue;
    }

    if (!inside) {
      continue;
    }

    if (line.startsWith("DTSTART")) {
      startLine = line;
    }

    if (line.startsWith("SUMMARY:")) {
      summary = line.slice(8);
    }
  }

  return events.sort(
    (a, b) => a.timestamp - b.timestamp
  );
}

async function loadCalendar(
  kv: KVNamespace
): Promise<NewsEvent[]> {
  const now = Date.now();

  const cached = await kv.get<CachedCalendar>(
    CACHE_KEY,
    "json"
  );

  if (
    cached &&
    Array.isArray(cached.events) &&
    Number.isFinite(cached.fetchedAt) &&
    now - cached.fetchedAt <
      CACHE_TTL_SECONDS * 1000
  ) {
    return cached.events;
  }

  const response = await fetch(CALENDAR_URL, {
    headers: {
      Accept: "text/calendar,text/plain;q=0.9,*/*;q=0.8"
    },
    signal: AbortSignal.timeout(12000)
  });

  if (!response.ok) {
    throw new Error(
      `BLS CALENDAR HTTP ${response.status}`
    );
  }

  const body = await response.text();

  if (
    body.length < 100 ||
    !body.includes("BEGIN:VCALENDAR") ||
    !body.includes("END:VCALENDAR")
  ) {
    throw new Error(
      "BLS CALENDAR INVALID OR EMPTY"
    );
  }

  const events = parseCalendar(body, now);

  if (events.length === 0) {
    throw new Error(
      "BLS CALENDAR HAS NO VERIFIED CPI/NFP EVENTS"
    );
  }

  const record: CachedCalendar = {
    fetchedAt: now,
    events
  };

  await kv.put(
    CACHE_KEY,
    JSON.stringify(record),
    {
      expirationTtl: CACHE_TTL_SECONDS
    }
  );

  return events;
}

export async function getNewsStatus(
  kv: KVNamespace,
  now = Date.now()
): Promise<NewsStatus> {
  const events = await loadCalendar(kv);

  const active = events.find(event => {
    const from =
      event.timestamp - BLOCK_BEFORE_MS;

    const until =
      event.timestamp + BLOCK_AFTER_MS;

    return now >= from && now <= until;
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
