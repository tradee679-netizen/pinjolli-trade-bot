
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

function ema(values: number[], period: number): number | null {
  if (values.length < period) return null;

  let result =
    values.slice(0, period).reduce((a, b) => a + b, 0) / period;

  const multiplier = 2 / (period + 1);

  for (let i = period; i < values.length; i++) {
    result += (values[i] - result) * multiplier;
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
  if (gains === 0) return 0;

  return 100 - 100 / (1 + gains / losses);
}

function macd(values: number[]) {
  const line: number[] = [];

  for (let i = 0; i < values.length; i++) {
    const fast = ema(values.slice(0, i + 1), 12);
    const slow = ema(values.slice(0, i + 1), 26);

    if (fast !== null && slow !== null) {
      line.push(fast - slow);
    }
  }

  const signal = ema(line, 9);

  if (signal === null || line.length === 0) return null;

  const current = line[line.length - 1];

  return {
    line: current,
    signal,
    histogram: current - signal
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
  return candles.length >= 50 && candles.every(c =>
    Number.isFinite(c.t) &&
    Number.isFinite(c.o) &&
    Number.isFinite(c.h) &&
    Number.isFinite(c.l) &&
    Number.isFinite(c.c) &&
    c.o > 0 &&
    c.l > 0 &&
    c.h >= c.l &&
    c.o >= c.l &&
    c.o <= c.h &&
    c.c >= c.l &&
    c.c <= c.h
  );
}

function wait(reason: string, score = 0) {
  return {
    signal: "WAIT" as Signal,
    reason,
    warning: "Wait for confirmed market conditions",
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

  const baselinePeriod =
    closes.length >= 200 ? 200 :
    closes.length >= 100 ? 100 : 50;

  const baseline = ema(closes, baselinePeriod);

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
    currentRsi <= 75 &&
    currentMacd.histogram > 0;

  const bearishMomentum =
    currentRsi >= 25 &&
    currentRsi <= 50 &&
    currentMacd.histogram < 0;

  const bullishCandle =
    last.c > last.o && last.c > previous.c;

  const bearishCandle =
    last.c < last.o && last.c < previous.c;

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

  const bullish = buyScore > sellScore;
  const selectedScore = bullish ? buyScore : sellScore;

  if (bestScore < 5 || difference < 2) {
    return wait(
      `Waiting for confirmation | BUY ${buyScore}/10 | SELL ${sellScore}/10`,
      bestScore * 10
    );
  }

  const direction = bullish ? 1 : -1;
  const entry = last.c;

  const stopDistance = currentAtr * 1.5;

  const stopLoss = entry - direction * stopDistance;

  const takeProfit1 = entry + direction * stopDistance;
  const takeProfit2 = entry + direction * stopDistance * 1.5;
  const takeProfit3 = entry + direction * stopDistance * 2;

  return {
    signal: (bullish ? "BUY" : "SELL") as Signal,

    reason: "Multi-indicator Gold trend and momentum analysis",

    warning: "Manual MT5 only. Confirm spread, volatility and risk.",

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
      BaselinePeriod: baselinePeriod,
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
