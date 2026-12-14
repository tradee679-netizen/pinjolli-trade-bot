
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

  const multiplier = 2 / (period + 1);
  let result = values
    .slice(0, period)
    .reduce((sum, value) => sum + value, 0) / period;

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

  const rs = gains / losses;
  return 100 - 100 / (1 + rs);
}

function atr(candles: C[], period = 14): number | null {
  if (candles.length <= period) return null;

  const ranges: number[] = [];

  for (let i = candles.length - period; i < candles.length; i++) {
    const current = candles[i];
    const previous = candles[i - 1];

    ranges.push(
      Math.max(
        current.h - current.l,
        Math.abs(current.h - previous.c),
        Math.abs(current.l - previous.c)
      )
    );
  }

  return ranges.reduce((sum, value) => sum + value, 0) / period;
}

function validate(candles: C[], timeframe: string): string | null {
  const minimum = timeframe === "M15" ? 100 :
    timeframe === "M30" ? 100 :
    timeframe === "H1" ? 80 :
    timeframe === "H4" ? 60 : 50;

  if (candles.length < minimum) {
    return `Not enough candles: ${candles.length}/${minimum}`;
  }

  const latest = candles[candles.length - 1];
  const seconds: Record<string, number> = {
    M15: 900,
    M30: 1800,
    H1: 3600,
    H4: 14400,
    D1: 86400
  };

  if (!Number.isFinite(latest.c) || latest.c <= 0) {
    return "Invalid market price";
  }

  if (latest.h < latest.l || latest.h < latest.c ||
      latest.l > latest.c) {
    return "Invalid candle values";
  }

  const age = Date.now() / 1000 - latest.t;

  if (age > seconds[timeframe] * 3) {
    return "Market data is stale";
  }

  for (let i = 1; i < candles.length; i++) {
    if (candles[i].t <= candles[i - 1].t) {
      return "Candle order is invalid";
    }
  }

  return null;
}

export function evaluate(
  candles: C[],
  higherCandles: C[],
  timeframe: string
) {
  const warning = validate(candles, timeframe);

  if (warning) {
    return {
      signal: "WAIT",
      reason: warning,
      warning,
      qualityScore: 0
    };
  }

  if (higherCandles.length < 30) {
    return {
      signal: "WAIT",
      reason: "Not enough higher timeframe data",
      warning: "Higher timeframe confirmation unavailable",
      qualityScore: 0
    };
  }

  const closes = candles.map(c => c.c);
  const higherCloses = higherCandles.map(c => c.c);

  const ema20 = ema(closes, 20);
  const ema50 = ema(closes, 50);
  const ema200 = ema(closes, 200);

  const higherEma20 = ema(higherCloses, 20);
  const higherEma50 = ema(higherCloses, 50);

  const currentRsi = rsi(closes);
  const currentAtr = atr(candles);

  if (
    ema20 === null || ema50 === null ||
    ema200 === null || higherEma20 === null ||
    higherEma50 === null || currentRsi === null ||
    currentAtr === null || currentAtr <= 0
  ) {
    return {
      signal: "WAIT",
      reason: "Indicators unavailable",
      warning: "Insufficient valid data",
      qualityScore: 0
    };
  }

  const last = candles[candles.length - 1];
  const previous = candles[candles.length - 2];

  const higherBullish = higherEma20 > higherEma50;
  const higherBearish = higherEma20 < higherEma50;

  const bullish =
    ema20 > ema50 &&
    ema50 > ema200 &&
    higherBullish &&
    currentRsi >= 52 &&
    currentRsi <= 68 &&
    last.c > last.o &&
    last.c > previous.c;

  const bearish =
    ema20 < ema50 &&
    ema50 < ema200 &&
    higherBearish &&
    currentRsi >= 32 &&
    currentRsi <= 48 &&
    last.c < last.o &&
    last.c < previous.c;

  let qualityScore = 0;
  if (bullish || bearish) qualityScore = 75;
  else if (ema20 > ema50 || ema20 < ema50) qualityScore = 40;

  if (!bullish && !bearish) {
    return {
      signal: "WAIT",
      reason: "Trend confirmation is not strong enough",
      warning: "No high-quality setup detected",
      qualityScore,
      rsi: Number(currentRsi.toFixed(2)),
      atr: Number(currentAtr.toFixed(5)),
      trend: ema20 > ema50 ? "BULLISH" : "BEARISH"
    };
  }

  const signal = bullish ? "BUY" : "SELL";
  const entry = last.c;
  const distance = currentAtr * 1.5;

  const stopLoss = bullish
    ? entry - distance
    : entry + distance;

  const takeProfit1 = bullish
    ? entry + distance
    : entry - distance;

  const takeProfit2 = bullish
    ? entry + distance * 1.5
    : entry - distance * 1.5;

  const takeProfit3 = bullish
    ? entry + distance * 2
    : entry - distance * 2;

  return {
    signal,
    entry: Number(entry.toFixed(5)),
    stopLoss: Number(stopLoss.toFixed(5)),
    takeProfit1: Number(takeProfit1.toFixed(5)),
    takeProfit2: Number(takeProfit2.toFixed(5)),
    takeProfit3: Number(takeProfit3.toFixed(5)),
    riskPercent: 1,
    riskReward: "1:2",
    qualityScore,
    rsi: Number(currentRsi.toFixed(2)),
    atr: Number(currentAtr.toFixed(5)),
    trend: bullish ? "BULLISH" : "BEARISH",
    reason: "Trend, momentum and higher timeframe conditions aligned",
    warning: "Signal is not guaranteed. Confirm risk before trading."
  };
}
