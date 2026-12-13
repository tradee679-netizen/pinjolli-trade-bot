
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

export function ema(values: number[], period: number): number | null {
  if (values.length < period) return null;
  const k = 2 / (period + 1);
  let result = values.slice(0, period).reduce((a, b) => a + b, 0) / period;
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
  const closes = candles.map(c => c.c);
  const higherCloses = higherCandles.map(c => c.c);

  const fast = ema(closes, 20);
  const slow = ema(closes, 50);
  const htfFast = ema(higherCloses, 20);
  const htfSlow = ema(higherCloses, 50);
  const momentum = rsi(candles);
  const volatility = atr(candles);

  const latest = candles[candles.length - 1];
  const previous = candles[candles.length - 2];

  if (
    !latest || !previous || fast === null || slow === null ||
    htfFast === null || htfSlow === null ||
    momentum === null || volatility === null
  ) {
    return { pair, timeframe, signal: "WAIT", reason: "Insufficient market data" };
  }

  const age = now - latest.t;
  if (age > 900) {
    return { pair, timeframe, signal: "WAIT", reason: "Market data is stale" };
  }

  const bullish = fast > slow && htfFast > htfSlow;
  const bearish = fast < slow && htfFast < htfSlow;

  const bullishMomentum = momentum >= 52 && momentum <= 68;
  const bearishMomentum = momentum <= 48 && momentum >= 32;

  const bullishCandle = latest.c > latest.o && latest.c > previous.c;
  const bearishCandle = latest.c < latest.o && latest.c < previous.c;

  let signal = "WAIT";
  let reason = "Conditions are not strong enough";

  if (bullish && bullishMomentum && bullishCandle) {
    signal = "BUY";
    reason = "Trend and momentum confirm upward direction";
  } else if (bearish && bearishMomentum && bearishCandle) {
    signal = "SELL";
    reason = "Trend and momentum confirm downward direction";
  }

  const entry = latest.c;
  const stopLoss = signal === "BUY"
    ? entry - volatility * 1.5
    : signal === "SELL"
      ? entry + volatility * 1.5
      : null;

  const takeProfit = signal === "BUY"
    ? entry + volatility * 2
    : signal === "SELL"
      ? entry - volatility * 2
      : null;

  return {
    pair,
    timeframe,
    signal,
    reason,
    entry,
    stopLoss,
    takeProfit,
    rsi: Number(momentum.toFixed(2)),
    atr: Number(volatility.toFixed(5)),
    trend: bullish ? "BULLISH" : bearish ? "BEARISH" : "SIDEWAYS",
    dataTime: latest.t,
    generatedAt: now,
    riskReward: signal === "WAIT" ? null : "1:1.33",
    warning: "Educational signal only. No guaranteed profit."
  };
}
