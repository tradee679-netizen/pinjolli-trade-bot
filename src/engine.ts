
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

type Signal = "BUY" | "SELL" | "WAIT";

function emaSeries(values: number[], period: number): (number | null)[] {
  const result: (number | null)[] = Array(values.length).fill(null);

  if (values.length < period) return result;

  let current =
    values.slice(0, period).reduce((a, b) => a + b, 0) / period;

  result[period - 1] = current;

  const multiplier = 2 / (period + 1);

  for (let i = period; i < values.length; i++) {
    current += (values[i] - current) * multiplier;
    result[i] = current;
  }

  return result;
}

function ema(values: number[], period: number): number | null {
  const series = emaSeries(values, period);
  return series[series.length - 1] ?? null;
}

function rsi(values: number[], period = 14): number | null {
  if (values.length <= period) return null;

  let gains = 0;
  let losses = 0;

  for (let i = 1; i <= period; i++) {
    const change = values[i] - values[i - 1];
    if (change > 0) gains += change;
    else losses -= change;
  }

  let avgGain = gains / period;
  let avgLoss = losses / period;

  for (let i = period + 1; i < values.length; i++) {
    const change = values[i] - values[i - 1];

    avgGain =
      (avgGain * (period - 1) + Math.max(change, 0)) / period;

    avgLoss =
      (avgLoss * (period - 1) + Math.max(-change, 0)) / period;
  }

  if (avgLoss === 0) return avgGain === 0 ? 50 : 100;
  if (avgGain === 0) return 0;

  return 100 - 100 / (1 + avgGain / avgLoss);
}

function macd(values: number[]) {
  const fast = emaSeries(values, 12);
  const slow = emaSeries(values, 26);

  const line: number[] = [];

  for (let i = 0; i < values.length; i++) {
    if (fast[i] !== null && slow[i] !== null) {
      line.push(fast[i]! - slow[i]!);
    }
  }

  if (line.length < 35) return null;

  const signal = ema(line, 9);

  if (signal === null) return null;

  const current = line[line.length - 1];
  const previous = line[line.length - 2];

  return {
    line: current,
    signal,
    histogram: current - signal,
    previousHistogram:
      previous - (ema(line.slice(0, -1), 9) ?? previous)
  };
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

  return ranges.reduce((a, b) => a + b, 0) / period;
}

function validate(candles: C[]): boolean {
  if (!Array.isArray(candles) || candles.length < 60) return false;

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];

    if (
      !Number.isFinite(c.t) ||
      !Number.isFinite(c.o) ||
      !Number.isFinite(c.h) ||
      !Number.isFinite(c.l) ||
      !Number.isFinite(c.c) ||
      c.o <= 0 ||
      c.l <= 0 ||
      c.h < c.l ||
      c.o < c.l ||
      c.o > c.h ||
      c.c < c.l ||
      c.c > c.h
    ) return false;

    if (i > 0 && c.t <= candles[i - 1].t) return false;
  }

  return true;
}

function wait(reason: string, score = 0) {
  return {
    signal: "WAIT" as Signal,
    reason,
    warning: "No confirmed trade. Protect capital and wait.",
    qualityScore: score
  };
}

export function evaluate(
  candles: C[],
  higherCandles: C[],
  timeframe: string
) {
  const periods: Record<string, number> = {
    M15: 900,
    M30: 1800,
    H1: 3600,
    H4: 14400,
    D1: 86400
  };

  if (!periods[timeframe]) {
    return wait("Invalid timeframe");
  }

  if (!validate(candles) || !validate(higherCandles)) {
    return wait("Insufficient or invalid market data");
  }

  const last = candles[candles.length - 1];
  const previous = candles[candles.length - 2];

  const age = Date.now() / 1000 - last.t;

  if (age > periods[timeframe] * 3 || age < -60) {
    return wait("Gold market data is stale");
  }

  const closes = candles.map(c => c.c);
  const higherCloses = higherCandles.map(c => c.c);

  const ema20 = ema(closes, 20);
  const ema50 = ema(closes, 50);

  const baseline = ema(closes, 50);

  const higher20 = ema(higherCloses, 20);
  const higher50 = ema(higherCloses, 50);

  const currentRsi = rsi(closes);
  const currentMacd = macd(closes);
  const currentAtr = atr(candles);

  if (
    ema20 === null ||
    ema50 === null ||
    baseline === null ||
    higher20 === null ||
    higher50 === null ||
    currentRsi === null ||
    currentMacd === null ||
    currentAtr === null ||
    currentAtr <= 0
  ) {
    return wait("Indicators are not ready");
  }

  const recent = candles.slice(-21, -1);

  const recentHigh = Math.max(...recent.map(c => c.h));
  const recentLow = Math.min(...recent.map(c => c.l));

  const bullishBreak = last.c > recentHigh;
  const bearishBreak = last.c < recentLow;

  const bullishTrend =
    ema20 > ema50 && last.c > ema50;

  const bearishTrend =
    ema20 < ema50 && last.c < ema50;

  const bullishBaseline = last.c > baseline;
  const bearishBaseline = last.c < baseline;

  const bullishHigher = higher20 > higher50;
  const bearishHigher = higher20 < higher50;

  const bullishMomentum =
    currentRsi >= 50 &&
    currentRsi <= 70 &&
    currentMacd.histogram > 0 &&
    currentMacd.histogram >= currentMacd.previousHistogram;

  const bearishMomentum =
    currentRsi >= 30 &&
    currentRsi <= 50 &&
    currentMacd.histogram < 0 &&
    currentMacd.histogram <= currentMacd.previousHistogram;

  const bullishCandle =
    last.c > last.o &&
    last.c > previous.c;

  const bearishCandle =
    last.c < last.o &&
    last.c < previous.c;

  let buyScore = 0;
  let sellScore = 0;

  if (bullishTrend) buyScore += 2;
  if (bearishTrend) sellScore += 2;

  if (bullishBaseline) buyScore += 1;
  if (bearishBaseline) sellScore += 1;

  if (bullishHigher) buyScore += 2;
  if (bearishHigher) sellScore += 2;

  if (bullishMomentum) buyScore += 2;
  if (bearishMomentum) sellScore += 2;

  if (bullishCandle) buyScore += 1;
  if (bearishCandle) sellScore += 1;

  if (bullishBreak) buyScore += 2;
  if (bearishBreak) sellScore += 2;

  const bestScore = Math.max(buyScore, sellScore);
  const difference = Math.abs(buyScore - sellScore);

  if (bestScore < 6 || difference < 3) {
    return wait(
      `Waiting for PRO confirmation | BUY ${buyScore}/10 | SELL ${sellScore}/10`,
      bestScore * 10
    );
  }

  const bullish = buyScore > sellScore;
  const selectedScore = bullish ? buyScore : sellScore;

  const direction = bullish ? 1 : -1;
  const entry = last.c;

  const stopDistance = currentAtr * 1.5;

  const stopLoss = entry - direction * stopDistance;

  const takeProfit1 = entry + direction * stopDistance;
  const takeProfit2 = entry + direction * stopDistance * 1.5;
  const takeProfit3 = entry + direction * stopDistance * 2;

  return {
    signal: (bullish ? "BUY" : "SELL") as Signal,

    reason: "PINJOLLI GOLD PRO - Trend, momentum and market structure confirmed",

    warning: "Manual MT5 only. Confirm spread, execution and risk before entry.",

    qualityScore: Math.min(100, selectedScore * 10),

    entry: Number(entry.toFixed(2)),
    stopLoss: Number(stopLoss.toFixed(2)),

    takeProfit1: Number(takeProfit1.toFixed(2)),
    takeProfit2: Number(takeProfit2.toFixed(2)),
    takeProfit3: Number(takeProfit3.toFixed(2)),

    riskPercent: 0.5,
    riskReward: "1:2",

    rsi: Number(currentRsi.toFixed(2)),
    macd: Number(currentMacd.histogram.toFixed(5)),
    atr: Number(currentAtr.toFixed(2)),

    trend: bullish ? "BULLISH" : "BEARISH",

    indicators: {
      EMA20: Number(ema20.toFixed(2)),
      EMA50: Number(ema50.toFixed(2)),
      Baseline: Number(baseline.toFixed(2)),
      BaselinePeriod: 50,

      HigherEMA20: Number(higher20.toFixed(2)),
      HigherEMA50: Number(higher50.toFixed(2)),

      Structure: bullish
        ? bullishBreak ? "BULLISH BREAK" : "BULLISH"
        : bearishBreak ? "BEARISH BREAK" : "BEARISH",

      BuyScore: buyScore,
      SellScore: sellScore
    }
  };
}
