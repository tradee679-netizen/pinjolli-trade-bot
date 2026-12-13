import { C, ema, rsi, atr, evaluate, HTF } from "./engine";

interface Env {
  TWELVEDATA_KEY: string;
  ASSETS: Fetcher;
}

const PAIRS = ["EUR/USD", "GBP/USD", "USD/JPY", "EUR/JPY", "GBP/JPY"];

const TD: Record<string, string> = {
  M1: "1min", M5: "5min", M15: "15min",
  M30: "30min", H1: "1h", H4: "4h", D1: "1day"
};

const json = (d: unknown, s = 200) =>
  new Response(JSON.stringify(d), {
    status: s,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store"
    }
  });

async function candles(env: Env, pair: string, tf: string): Promise<C[]> {
  const u = `https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(pair)}&interval=${TD[tf]}&outputsize=300&timezone=UTC&apikey=${env.TWELVEDATA_KEY}`;
  const r = await fetch(u);
  const j: any = await r.json();

  if (j.status === "error" || !j.values)
    throw new Error(j.message || "Provider returned no data");

  return j.values.map((v: any) => ({
    t: Date.parse(v.datetime.replace(" ", "T") + "Z") / 1000,
    o: +v.open,
    h: +v.high,
    l: +v.low,
    c: +v.close
  })).sort((a: C, b: C) => a.t - b.t);
}

const valid = (p: string | null, t: string | null) =>
  p && t && PAIRS.includes(p) && TD[t];

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const p = url.searchParams.get("pair");
    const tf = url.searchParams.get("tf");

    if (!url.pathname.startsWith("/api/"))
      return env.ASSETS.fetch(req);

    if (!env.TWELVEDATA_KEY)
      return json({ error: "TWELVEDATA_KEY secret is not set" }, 503);

    try {
      if (url.pathname === "/api/health")
        return json({ ok: true, provider: "Twelve Data", pairs: PAIRS });

      if (url.pathname === "/api/quote") {
        if (!p || !PAIRS.includes(p))
          return json({ error: "bad pair" }, 400);

        const j: any = await (
          await fetch(`https://api.twelvedata.com/price?symbol=${encodeURIComponent(p)}&apikey=${env.TWELVEDATA_KEY}`)
        ).json();

        if (!j.price)
          return json({ error: j.message || "no price" }, 502);

        return json({
          pair: p,
          price: +j.price,
          bid: null,
          ask: null,
          spread: null,
          provider: "Twelve Data",
          fetchedAt: Date.now() / 1000
        });
      }

      if (!valid(p, tf))
        return json({ error: "bad pair or timeframe" }, 400);

      if (url.pathname === "/api/candles") {
        const c = await candles(env, p!, tf!);
        const cl = c.map(x => x.c);

        return json({
          pair: p,
          tf,
          provider: "Twelve Data",
          fetchedAt: Date.now() / 1000,
          candles: c,
          ema20: ema(cl, 20),
          ema50: ema(cl, 50),
          ema200: ema(cl, 200),
          rsi14: rsi(c),
          atr14: atr(c)
        });
      }

      if (url.pathname === "/api/signal") {
        const [c, h] = await Promise.all([
          candles(env, p!, tf!),
          candles(env, p!, HTF[tf!])
        ]);

        return json(evaluate(p!, tf!, c, h, Date.now() / 1000));
      }

      return json({ error: "not found" }, 404);
    } catch (e: any) {
      return json({ error: e.message, signal: "WAIT" }, 502);
    }
  }
};
