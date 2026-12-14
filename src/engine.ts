
export interface C {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
}

export const HTF: Record<string, string> = {
  M1: "M5",
  M5: "M15",
  M15: "H1",
  M30: "H1",
  H1: "H4",
  H4: "D1",
  D1: "D1"
};

const TF_SECONDS: Record<string, number> = {
  M1: 60, M5: 300, M15: 900,
  M30: 1800, H1: 3600, H4: 14400, D1: 86400
};

export function ema(values: number[], period: number): number | null {
  if (values.length < period) return null;

  const k = 2 / (period + 1);
  let result = values.slice(0, period)
    .reduce((a, b) => a + b, 0) / period;

  for (let i = period; i < values.length; i++) {
    result = values[i] * k + result * (1 - k);
  }
  return result;
}

export function rsi(candles: C[], period = 14): number | null {
  if (candles.length <= period) return null;

  let gains = 0;
  let losses = 0;

  for (let i = candles.length - period; i < candles.length; i++) {
    const change = candles[i].c - candles[i - 1].c;
    if (change > 0) gains += change;
    else losses -= change;
  }

  if (losses === 0) return 100;
  if (gains === 0) return 0;

  const rs = gains / losses;
  return 100 - 100 / (1 + rs);
}

export function atr(candles: C[], period = 14): number | null {
  if (candles.length <= period) return null;

  let total = 0;

  for (let i = candles.length - period; i < candles.length; i++) {
    const current = candles[i];
    const previous = candles[i - 1];

    total += Math.max(
      current.h - current.l,
      Math.abs(current.h - previous.c),
      Math.abs(current.l - previous.c)
    );
  }

  return total / period;
}

export function evaluate(
  pair: string,
  timeframe: string,
  candles: C[],
  higherCandles: C[],
  now: number
) {
  const wait = (reason: string) => ({
    pair,
    timeframe,
    signal: "WAIT",
    reason,
    entry: null,
    stopLoss: null,
    takeProfit: null,
    takeProfits: { tp1: null, tp2: null, tp3: null },
    riskReward: null,
    riskPercent: 1,
    qualityScore: null,
    rsi: null,
    atr: null,
    trend: "UNKNOWN",
    dataTime: candles.at(-1)?.t ?? null,
    generatedAt: now,
    warning: "Educational analysis. No guaranteed profit."
  });

  if (candles.length < 200 || higherCandles.length < 50) {
    return wait("Not enough historical market data");
  }

  const closes = candles.map(c => c.c);
  const higherCloses = higherCandles.map(c => c.c);

  const fast = ema(closes, 20);
  const slow = ema(closes, 50);
  const long = ema(closes, 200);

  const htfFast = ema(higherCloses, 20);
  const htfSlow = ema(higherCloses, 50);

  const momentum = rsi(candles);
  const volatility = atr(candles);

  const latest = candles.at(-1)!;
  const previous = candles.at(-2)!;

  if (
    fast === null || slow === null || long === null ||
    htfFast === null || htfSlow === null ||
    momentum === null || volatility === null ||
    volatility <= 0
  ) {
    return wait("Indicators are not ready");
  }

  const interval = TF_SECONDS[timeframe] || 900;
  const age = now - latest.t;

  if (age < -60 || age > interval * 2 + 120) {
    return wait("Market data is stale");
  }

  const bullish =
    fast > slow && slow > long && htfFast > htfSlow;

  const bearish =
    fast < slow && slow < long && htfFast < htfSlow;

  const bullishMomentum = momentum >= 52 && momentum <= 68;
  const bearishMomentum = momentum <= 48 && momentum >= 32;

  const bullishCandle =
    latest.c > latest.o && latest.c > previous.c;

  const bearishCandle =
    latest.c < latest.o && latest.c < previous.c;

  let score = 0;

  if (bullish || bearish) score += 35;
  if (bullishMomentum || bearishMomentum) score += 25;
  if (bullishCandle || bearishCandle) score += 20;
  if (Math.abs(fast - slow) > volatility * 0.05) score += 10;
  if (age <= interval * 1.5) score += 10;

  let signal = "WAIT";
  let reason = "Conditions are not strong enough";

  if (bullish && bullishMomentum && bullishCandle && score >= 80) {
    signal = "BUY";
    reason = "Trend, momentum and candle confirmation agree";
  } else if (
    bearish && bearishMomentum && bearishCandle && score >= 80
  ) {
    signal = "SELL";
    reason = "Trend, momentum and candle confirmation agree";
  }

  const entry = latest.c;
  const distance = volatility * 1.5;

  const stopLoss = signal === "BUY"
    ? entry - distance
    : signal === "SELL"
      ? entry + distance
      : null;

  const takeProfits = signal === "BUY"
    ? {
        tp1: entry + distance,
        tp2: entry + distance * 1.5,
        tp3: entry + distance * 2
      }
    : signal === "SELL"
      ? {
          tp1: entry - distance,
          tp2: entry - distance * 1.5,
          tp3: entry - distance * 2
        }
      : { tp1: null, tp2: null, tp3: null };

  return {
    pair,
    timeframe,
    signal,
    reason,
    entry: signal === "WAIT" ? null : entry,
    stopLoss,
    takeProfit: takeProfits.tp2,
    takeProfits,
    riskReward: signal === "WAIT" ? null : "1:1 / 1:1.5 / 1:2",
    riskPercent: 1,
    qualityScore: score,
    rsi: Number(momentum.toFixed(2)),
    atr: Number(volatility.toFixed(5)),
    trend: bullish ? "BULLISH" : bearish ? "BEARISH" : "SIDEWAYS",
    dataTime: latest.t,
    generatedAt: now,
    warning: "Quality score is not a win probability. Educational signals only."
  };
}
