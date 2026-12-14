
export interface C {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
}

export const HTF: Record<string, string> = {
  M15: "H1",
  M30: "H1",
  H1: "H4",
  H4: "D1",
  D1: "D1"
};

function ema(values: number[], period: number): number | null {
  if (values.length < period) return null;

  let result = values.slice(0, period)
    .reduce((a, b) => a + b, 0) / period;

  const multiplier = 2 / (period + 1);

  for (let i = period; i < values.length; i++) {
    result = (values[i] - result) * multiplier + result;
  }

  return result;
}

function rsi(values: number[], period = 14): number | null {
  if (values.length <= period) return null;

  let gains = 0;
  let losses = 0;

  for (let i = values.length - period; i < values.length; i++) {
    const change = values[i] - values[i - 1];
    if (change > 0) gains += change;
    else losses -= change;
  }

  if (losses === 0) return 100;

  return 100 - 100 / (1 + gains / losses);
}

function atr(candles: C[], period = 14): number | null {
  if (candles.length <= period) return null;

  const ranges: number[] = [];

  for (let i = candles.length - period; i < candles.length; i++) {
    const c = candles[i];
    const p = candles[i - 1];

    ranges.push(Math.max(
      c.h - c.l,
      Math.abs(c.h - p.c),
      Math.abs(c.l - p.c)
    ));
  }

  return ranges.reduce((a, b) => a + b, 0) / period;
}

export function evaluate(
  candles: C[],
  higherCandles: C[],
  timeframe: string
) {
  const minimum: Record<string, number> = {
    M15: 60,
    M30: 60,
    H1: 60,
    H4: 40,
    D1: 40
  };

  if (candles.length < (minimum[timeframe] || 60)) {
    return {
      signal: "WAIT",
      reason: "Not enough market candles",
      warning: "More market data is required",
      qualityScore: 0
    };
  }

  if (higherCandles.length < 25) {
    return {
      signal: "WAIT",
      reason: "Higher timeframe confirmation unavailable",
      warning: "Insufficient confirmation data",
      qualityScore: 0
    };
  }

  const last = candles[candles.length - 1];
  const previous = candles[candles.length - 2];

  if (
    !Number.isFinite(last.c) ||
    last.c <= 0 ||
    last.h < last.l ||
    last.c > last.h ||
    last.c < last.l
  ) {
    return {
      signal: "WAIT",
      reason: "Invalid candle data",
      warning: "Market data failed validation",
      qualityScore: 0
    };
  }

  const age = Date.now() / 1000 - last.t;
  const seconds: Record<string, number> = {
    M15: 900,
    M30: 1800,
    H1: 3600,
    H4: 14400,
    D1: 86400
  };

  if (age > (seconds[timeframe] || 900) * 3 || age < -60) {
    return {
      signal: "WAIT",
      reason: "Market data is stale or has an invalid timestamp",
      warning: "Fresh data required",
      qualityScore: 0
    };
  }

  const closes = candles.map(c => c.c);
  const higherCloses = higherCandles.map(c => c.c);

  const ema20 = ema(closes, 20);
  const ema50 = ema(closes, 50);
  const higherEma10 = ema(higherCloses, 10);
  const higherEma20 = ema(higherCloses, 20);

  const currentRsi = rsi(closes);
  const currentAtr = atr(candles);

  if (
    ema20 === null ||
    ema50 === null ||
    higherEma10 === null ||
    higherEma20 === null ||
    currentRsi === null ||
    currentAtr === null ||
    currentAtr <= 0
  ) {
    return {
      signal: "WAIT",
      reason: "Indicators could not be calculated",
      warning: "Insufficient valid data",
      qualityScore: 0
    };
  }

  const bullish =
    ema20 > ema50 &&
    higherEma10 > higherEma20 &&
    currentRsi >= 52 &&
    currentRsi <= 68 &&
    last.c > last.o &&
    last.c > previous.c;

  const bearish =
    ema20 < ema50 &&
    higherEma10 < higherEma20 &&
    currentRsi >= 32 &&
    currentRsi <= 48 &&
    last.c < last.o &&
    last.c < previous.c;

  if (!bullish && !bearish) {
    return {
      signal: "WAIT",
      reason: "No confirmed trading setup",
      warning: "Conditions are not aligned",
      qualityScore: 0,
      rsi: Number(currentRsi.toFixed(2)),
      atr: Number(currentAtr.toFixed(5))
    };
  }

  const direction = bullish ? 1 : -1;
  const entry = last.c;
  const distance = currentAtr * 1.5;

  return {
    signal: bullish ? "BUY" : "SELL",
    entry: Number(entry.toFixed(5)),
    stopLoss: Number((entry - direction * distance).toFixed(5)),
    takeProfit1: Number((entry + direction * distance).toFixed(5)),
    takeProfit2: Number((entry + direction * distance * 1.5).toFixed(5)),
    takeProfit3: Number((entry + direction * distance * 2).toFixed(5)),
    riskPercent: 1,
    riskReward: "1:2",
    qualityScore: 75,
    rsi: Number(currentRsi.toFixed(2)),
    atr: Number(currentAtr.toFixed(5)),
    trend: bullish ? "BULLISH" : "BEARISH",
    reason: "Trend and momentum confirmation",
    warning: "Not a guaranteed result. Manage risk carefully."
  };
}
