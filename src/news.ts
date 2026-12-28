
/**
 * ELITEPIPS 5.4 - CPI / NFP NEWS PROTECTION
 *
 * Sources:
 * Official BLS CPI schedule
 * Official BLS Employment Situation (NFP) schedule
 *
 * Blocks signals 30 minutes before and after CPI/NFP.
 * FAIL CLOSED: if either calendar cannot be verified,
 * signal generation remains blocked.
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

const CPI_URL =
  "https://www.bls.gov/schedule/news_release/cpi.htm";

const NFP_URL =
  "https://www.bls.gov/schedule/news_release/empsit.htm";

const CACHE_KEY = "elite:news:bls-calendar:v2";

const CACHE_TTL_SECONDS = 6 * 60 * 60;

const BLOCK_BEFORE_MS = 30 * 60 * 1000;
const BLOCK_AFTER_MS = 30 * 60 * 1000;

const LOOKAHEAD_MS =
  120 * 24 * 60 * 60 * 1000;

const MONTHS: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12
};

function easternToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number
): number {
  const target = Date.UTC(
    year,
    month - 1,
    day,
    hour,
    minute,
    0
  );

  let guess = target;

  const formatter = new Intl.DateTimeFormat(
    "en-US",
    {
      timeZone: "America/New_York",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23"
    }
  );

  for (let i = 0; i < 4; i++) {
    const parts = formatter.formatToParts(
      new Date(guess)
    );

    const get = (type: string): number =>
      Number(
        parts.find(p => p.type === type)?.value || 0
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

function cleanHtml(value: string): string {
  return value
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;|&#xA0;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&ndash;|&#8211;/gi, "-")
    .replace(/&mdash;|&#8212;/gi, "-")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function parseSchedulePage(
  html: string,
  eventName: string,
  now: number
): NewsEvent[] {
  if (
    html.length < 500 ||
    !html.toLowerCase().includes("release date")
  ) {
    throw new Error(
      `BLS ${eventName} SCHEDULE INVALID`
    );
  }

  const events: NewsEvent[] = [];

  const rows = html.match(
    /<tr\b[^>]*>[\s\S]*?<\/tr>/gi
  ) || [];

  const datePattern =
    /\b(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\.?\s+(\d{1,2}),?\s+(\d{4})\b/i;

  const timePattern =
    /\b(0?[1-9]|1[0-2]):([0-5]\d)\s*(AM|PM)\b/i;

  for (const row of rows) {
    const text = cleanHtml(row);

    const dateMatch = text.match(datePattern);
    const timeMatch = text.match(timePattern);

    if (!dateMatch || !timeMatch) {
      continue;
    }

    const monthName = dateMatch[1]
      .toLowerCase()
      .replace(/\.$/, "");

    const month = MONTHS[monthName];
    const day = Number(dateMatch[2]);
    const year = Number(dateMatch[3]);

    let hour = Number(timeMatch[1]);
    const minute = Number(timeMatch[2]);
    const period = timeMatch[3].toUpperCase();

    if (!month || !day || !year) {
      continue;
    }

    if (period === "PM" && hour !== 12) {
      hour += 12;
    }

    if (period === "AM" && hour === 12) {
      hour = 0;
    }

    const timestamp = easternToUtc(
      year,
      month,
      day,
      hour,
      minute
    );

    if (
      timestamp >= now - BLOCK_AFTER_MS &&
      timestamp <= now + LOOKAHEAD_MS
    ) {
      events.push({
        name: eventName,
        timestamp
      });
    }
  }

  if (events.length === 0) {
    throw new Error(
      `BLS ${eventName} SCHEDULE HAS NO VERIFIED EVENTS`
    );
  }

  return events;
}

async function fetchSchedule(
  url: string,
  eventName: string,
  now: number
): Promise<NewsEvent[]> {
  const response = await fetch(url, {
    method: "GET",
    headers: {
      "Accept": "text/html,application/xhtml+xml"
    },
    redirect: "follow",
    signal: AbortSignal.timeout(12000)
  });

  if (!response.ok) {
    throw new Error(
      `BLS ${eventName} SCHEDULE HTTP ${response.status}`
    );
  }

  const html = await response.text();

  return parseSchedulePage(
    html,
    eventName,
    now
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
    cached.events.length >= 2 &&
    Number.isFinite(cached.fetchedAt) &&
    cached.fetchedAt <= now &&
    now - cached.fetchedAt <
      CACHE_TTL_SECONDS * 1000
  ) {
    return cached.events;
  }

  // Both official sources must be verified.
  // If either fails, no signals are permitted.
  const [cpiEvents, nfpEvents] =
    await Promise.all([
      fetchSchedule(
        CPI_URL,
        "CPI",
        now
      ),
      fetchSchedule(
        NFP_URL,
        "NFP / EMPLOYMENT SITUATION",
        now
      )
    ]);

  const events = [
    ...cpiEvents,
    ...nfpEvents
  ].sort(
    (a, b) => a.timestamp - b.timestamp
  );

  if (
    !events.some(e => e.name === "CPI") ||
    !events.some(
      e => e.name === "NFP / EMPLOYMENT SITUATION"
    )
  ) {
    throw new Error(
      "BLS CPI/NFP CALENDAR VERIFICATION FAILED"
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
