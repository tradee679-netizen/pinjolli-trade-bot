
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

  let value =
    values.slice(0, period).reduce((a, b) => a + b, 0) / period;

  const multiplier = 2 / (period + 1);

  for (let i = period; i < values.length; i++) {
    value += (values[i] - value) * multiplier;
  }

  return value;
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
  const fast: number[] = [];
  const slow: number[] = [];

  for (let i = 0; i < values.length; i++) {
    const a = ema(values.slice(0, i + 1), 12);
    const b = ema(values.slice(0, i + 1), 26);

    if (a !== null && b !== null) {
      fast.push(a);
      slow.push(b);
    }
  }

  const line = fast.map((v, i) => v - slow[i]);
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

function validate(candles: C[]): boolean {
  return candles.length >= 2 && candles.every(c =>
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
    warning: "No trade until conditions are confirmed",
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

  if (candles.length < 50 || higherCandles.length < 25) {
    return wait("Insufficient historical candles");
  }

  if (!validate(candles) || !validate(higherCandles)) {
    return wait("Invalid Gold market data");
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
  const ema200 = ema(closes, 200);

  const higher20 = ema(higherCloses, 20);
  const higher50 = ema(higherCloses, 50);

  const currentRsi = rsi(closes);
  const currentMacd = macd(closes);
  const currentAtr = atr(candles);

  if (
    ema20 === null ||
    ema50 === null ||
    ema200 === null ||
    higher20 === null ||
    higher50 === null ||
    currentRsi === null ||
    currentMacd === null ||
    currentAtr === null ||
    currentAtr <= 0
  ) {
    return wait("Indicators unavailable");
  }

  const recent = candles.slice(-21, -1);
  const recentHigh = Math.max(...recent.map(c => c.h));
  const recentLow = Math.min(...recent.map(c => c.l));

  const bullishBreak = last.c > recentHigh;
  const bearishBreak = last.c < recentLow;

  const bullishTrend = ema20 > ema50 && ema50 > ema200;
  const bearishTrend = ema20 < ema50 && ema50 < ema200;

  const bullishHigher = higher20 > higher50;
  const bearishHigher = higher20 < higher50;

  const bullishMomentum =
    currentRsi >= 50 &&
    currentRsi <= 70 &&
    currentMacd.histogram > 0;

  const bearishMomentum =
    currentRsi >= 30 &&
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

  if (bullishHigher) buyScore += 2;
  if (bearishHigher) sellScore += 2;

  if (bullishMomentum) buyScore += 2;
  if (bearishMomentum) sellScore += 2;

  if (bullishCandle) buyScore += 1;
  if (bearishCandle) sellScore += 1;

  if (bullishBreak) buyScore += 2;
  if (bearishBreak) sellScore += 2;

  const difference = Math.abs(buyScore - sellScore);

  if (Math.max(buyScore, sellScore) < 6 || difference < 2) {
    return wait(
      "No sufficiently confirmed Gold setup",
      Math.max(buyScore, sellScore) * 10
    );
  }

  const bullish = buyScore > sellScore;
  const score = bullish ? buyScore : sellScore;
  const direction = bullish ? 1 : -1;

  const entry = last.c;
  const stopDistance = currentAtr * 1.5;

  const stopLoss = entry - direction * stopDistance;

  return {
    signal: (bullish ? "BUY" : "SELL") as Signal,
    reason: "Gold trend and momentum confirmation",
    warning: "Verify live spread and risk before manual MT5 execution",
    qualityScore: Math.min(100, score * 10),
    entry: Number(entry.toFixed(2)),
    stopLoss: Number(stopLoss.toFixed(2)),
    takeProfit1: Number((entry + direction * stopDistance).toFixed(2)),
    takeProfit2: Number((entry + direction * stopDistance * 1.5).toFixed(2)),
    takeProfit3: Number((entry + direction * stopDistance * 2).toFixed(2)),
    riskPercent: 0.5,
    riskReward: "1:2",
    rsi: Number(currentRsi.toFixed(2)),
    macd: Number(currentMacd.histogram.toFixed(5)),
    atr: Number(currentAtr.toFixed(2)),
    trend: bullish ? "BULLISH" : "BEARISH",
    indicators: {
      EMA20: Number(ema20.toFixed(2)),
      EMA50: Number(ema50.toFixed(2)),
      EMA200: Number(ema200.toFixed(2)),
      HigherEMA20: Number(higher20.toFixed(2)),
      HigherEMA50: Number(higher50.toFixed(2)),
      Structure: bullish
        ? bullishBreak ? "BULLISH BREAK" : "BULLISH"
        : bearishBreak ? "BEARISH BREAK" : "BEARISH"
    }
  };
}
