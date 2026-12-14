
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

type Analysis = {
  signal: "BUY" | "SELL" | "WAIT";
  reason: string;
  warning: string;
  qualityScore: number;
  rsi?: number;
  macd?: number;
  atr?: number;
  trend?: string;
  entry?: number;
  stopLoss?: number;
  takeProfit1?: number;
  takeProfit2?: number;
  takeProfit3?: number;
  riskPercent?: number;
  riskReward?: string;
  indicators?: Record<string, number | string>;
};

function ema(values: number[], period: number): number | null {
  if (values.length < period) return null;

  let result = values
    .slice(0, period)
    .reduce((a, b) => a + b, 0) / period;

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

  const rs = gains / losses;
  return 100 - 100 / (1 + rs);
}

function macd(values: number[]) {
  const fast = ema(values, 12);
  const slow = ema(values, 26);

  if (fast === null || slow === null) return null;

  const line = fast - slow;

  const macdValues: number[] = [];

  for (let i = 26; i <= values.length; i++) {
    const shortEma = ema(values.slice(0, i), 12);
    const longEma = ema(values.slice(0, i), 26);

    if (shortEma !== null && longEma !== null) {
      macdValues.push(shortEma - longEma);
    }
  }

  const signal = ema(macdValues, 9);

  if (signal === null) return null;

  return {
    line,
    signal,
    histogram: line - signal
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

function validCandles(candles: C[]): boolean {
  if (candles.length < 2) return false;

  for (const c of candles) {
    if (
      !Number.isFinite(c.t) ||
      !Number.isFinite(c.o) ||
      !Number.isFinite(c.h) ||
      !Number.isFinite(c.l) ||
      !Number.isFinite(c.c) ||
      c.o <= 0 ||
      c.c <= 0 ||
      c.l <= 0 ||
      c.h < c.l ||
      c.o > c.h ||
      c.o < c.l ||
      c.c > c.h ||
      c.c < c.l
    ) {
      return false;
    }
  }

  return true;
}

function marketStructure(candles: C[]) {
  const recent = candles.slice(-20, -1);

  const high = Math.max(...recent.map(c => c.h));
  const low = Math.min(...recent.map(c => c.l));

  const last = candles[candles.length - 1];

  return {
    bullishBreak: last.c > high,
    bearishBreak: last.c < low,
    rangeHigh: high,
    rangeLow: low
  };
}

function wait(reason: string, warning: string): Analysis {
  return {
    signal: "WAIT",
    reason,
    warning,
    qualityScore: 0
  };
}

export function evaluate(
  candles: C[],
  higherCandles: C[],
  timeframe: string
): Analysis {

  const periods: Record<string, number> = {
    M15: 900,
    M30: 1800,
    H1: 3600,
    H4: 14400,
    D1: 86400
  };

  if (!periods[timeframe]) {
    return wait("Invalid timeframe", "Check timeframe settings");
  }

  if (candles.length < 220) {
    return wait(
      "Not enough market history",
      "At least 220 candles are required"
    );
  }

  if (higherCandles.length < 50) {
    return wait(
      "Higher timeframe confirmation unavailable",
      "More confirmation data is required"
    );
  }

  if (!validCandles(candles) || !validCandles(higherCandles)) {
    return wait(
      "Invalid market data",
      "Candle validation failed"
    );
  }

  const last = candles[candles.length - 1];
  const previous = candles[candles.length - 2];

  const age = Date.now() / 1000 - last.t;

  if (age > periods[timeframe] * 3 || age < -60) {
    return wait(
      "Market data is stale",
      "Fresh market data is required"
    );
  }

  const closes = candles.map(c => c.c);
  const higherCloses = higherCandles.map(c => c.c);

  const ema20 = ema(closes, 20);
  const ema50 = ema(closes, 50);
  const ema200 = ema(closes, 200);

  const higherEma20 = ema(higherCloses, 20);
  const higherEma50 = ema(higherCloses, 50);

  const currentRsi = rsi(closes);
  const currentMacd = macd(closes);
  const currentAtr = atr(candles);

  if (
    ema20 === null ||
    ema50 === null ||
    ema200 === null ||
    higherEma20 === null ||
    higherEma50 === null ||
    currentRsi === null ||
    currentMacd === null ||
    currentAtr === null ||
    currentAtr <= 0
  ) {
    return wait(
      "Indicator calculation failed",
      "More valid market data is required"
    );
  }

  const structure = marketStructure(candles);

  const bullishTrend =
    ema20 > ema50 &&
    ema50 > ema200 &&
    last.c > ema20;

  const bearishTrend =
    ema20 < ema50 &&
    ema50 < ema200 &&
    last.c < ema20;

  const higherBullish = higherEma20 > higherEma50;
  const higherBearish = higherEma20 < higherEma50;

  const bullishMomentum =
    currentMacd.histogram > 0 &&
    currentRsi >= 50 &&
    currentRsi <= 70;

  const bearishMomentum =
    currentMacd.histogram < 0 &&
    currentRsi <= 50 &&
    currentRsi >= 30;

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

  if (higherBullish) buyScore += 2;
  if (higherBearish) sellScore += 2;

  if (bullishMomentum) buyScore += 2;
  if (bearishMomentum) sellScore += 2;

  if (bullishCandle) buyScore += 1;
  if (bearishCandle) sellScore += 1;

  if (structure.bullishBreak) buyScore += 2;
  if (structure.bearishBreak) sellScore += 2;

  if (buyScore < 6 && sellScore < 6) {
    return {
      signal: "WAIT",
      reason: "No sufficiently confirmed setup",
      warning: "Trading conditions are not aligned",
      qualityScore: Math.max(buyScore, sellScore) * 10,
      rsi: Number(currentRsi.toFixed(2)),
      macd: Number(currentMacd.histogram.toFixed(6)),
      atr: Number(currentAtr.toFixed(5)),
      trend: bullishTrend ? "BULLISH" :
        bearishTrend ? "BEARISH" : "NEUTRAL"
    };
  }

  if (Math.abs(buyScore - sellScore) < 2) {
    return wait(
      "Conflicting market signals",
      "Wait for stronger confirmation"
    );
  }

  const bullish = buyScore > sellScore;

  const score = bullish ? buyScore : sellScore;

  if (score < 6) {
    return wait(
      "Signal quality below minimum",
      "No trade recommended"
    );
  }

  const direction = bullish ? 1 : -1;
  const entry = last.c;
  const stopDistance = currentAtr * 1.5;

  const stopLoss = entry - direction * stopDistance;

  return {
    signal: bullish ? "BUY" : "SELL",
    entry: Number(entry.toFixed(5)),
    stopLoss: Number(stopLoss.toFixed(5)),
    takeProfit1: Number(
      (entry + direction * stopDistance).toFixed(5)
    ),
    takeProfit2: Number(
      (entry + direction * stopDistance * 1.5).toFixed(5)
    ),
    takeProfit3: Number(
      (entry + direction * stopDistance * 2).toFixed(5)
    ),
    riskPercent: 1,
    riskReward: "1:2",
    qualityScore: Math.min(100, score * 10),
    rsi: Number(currentRsi.toFixed(2)),
    macd: Number(currentMacd.histogram.toFixed(6)),
    atr: Number(currentAtr.toFixed(5)),
    trend: bullish ? "BULLISH" : "BEARISH",
    reason: "Multi-indicator trend and momentum confirmation",
    warning: "Signal is not guaranteed. Verify spread and risk before trading.",
    indicators: {
      EMA20: Number(ema20.toFixed(5)),
      EMA50: Number(ema50.toFixed(5)),
      EMA200: Number(ema200.toFixed(5)),
      HigherEMA20: Number(higherEma20.toFixed(5)),
      HigherEMA50: Number(higherEma50.toFixed(5)),
      MACDSignal: Number(currentMacd.signal.toFixed(6)),
      Structure: bullish
        ? structure.bullishBreak ? "BULLISH BREAK" : "BULLISH"
        : structure.bearishBreak ? "BEARISH BREAK" : "BEARISH"
    }
  };
}
