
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
  M1: 60,
  M5: 300,
  M15: 900,
  M30: 1800,
  H1: 3600,
  H4: 14400,
  D1: 86400
};

export function ema(values: number[], period: number): number {
  if (values.length < period) return NaN;

  const multiplier = 2 / (period + 1);
  let result = values.slice(0, period).reduce((a, b) => a + b, 0) / period;

  for (let i = period; i < values.length; i++) {
    result = (values[i] - result) * multiplier + result;
  }

  return result;
}

export function rsi(candles: C[], period = 14): number {
  if (candles.length <= period) return NaN;

  let gains = 0;
  let losses = 0;

  for (let i = candles.length - period; i < candles.length; i++) {
    const change = candles[i].c - candles[i - 1].c;

    if (change > 0) gains += change;
    else losses += Math.abs(change);
  }

  const avgGain = gains / period;
  const avgLoss = losses / period;

  if (avgLoss === 0) return 100;

  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
}

export function atr(candles: C[], period = 14): number {
  if (candles.length <= period) return NaN;

  const ranges: number[] = [];

  for (let i = 1; i < candles.length; i++) {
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

  return ranges.slice(-period).reduce((a, b) => a + b, 0) / period;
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
    takeProfit1: null,
    takeProfit2: null,
    takeProfit3: null,
    riskPercent: 1,
    riskReward: null,
    qualityScore: 0,
    trend: "UNKNOWN",
    warning: "Educational tool only. Signals are not guaranteed."
  });

  if (candles.length < 200 || higherCandles.length < 50) {
    return wait("Not enough market candles for reliable analysis.");
  }

  const closes = candles.map(x => x.c);
  const higherCloses = higherCandles.map(x => x.c);

  const ema20 = ema(closes, 20);
  const ema50 = ema(closes, 50);
  const ema200 = ema(closes, 200);

  const higherEma20 = ema(higherCloses, 20);
  const higherEma50 = ema(higherCloses, 50);

  const currentRSI = rsi(candles);
  const currentATR = atr(candles);

  if (
    !Number.isFinite(ema20) ||
    !Number.isFinite(ema50) ||
    !Number.isFinite(ema200) ||
    !Number.isFinite(currentRSI) ||
    !Number.isFinite(currentATR) ||
    currentATR <= 0
  ) {
    return wait("Technical indicators could not be calculated.");
  }

  const last = candles[candles.length - 1];
  const previous = candles[candles.length - 2];

  const interval = TF_SECONDS[timeframe];

  if (!interval) return wait("Unsupported timeframe.");

  const age = now - last.t;

  if (age > interval * 3 + 120 || age < -120) {
    return wait("Market candle data is outdated. Waiting for fresh data.");
  }

  const bullish =
    ema20 > ema50 &&
    ema50 > ema200 &&
    higherEma20 > higherEma50;

  const bearish =
    ema20 < ema50 &&
    ema50 < ema200 &&
    higherEma20 < higherEma50;

  const bullishCandle =
    last.c > last.o &&
    last.c > previous.c;

  const bearishCandle =
    last.c < last.o &&
    last.c < previous.c;

  let score = 0;

  if (bullish || bearish) score += 40;
  if (bullish && currentRSI >= 52 && currentRSI <= 68) score += 25;
  if (bearish && currentRSI >= 32 && currentRSI <= 48) score += 25;
  if (bullish && bullishCandle) score += 25;
  if (bearish && bearishCandle) score += 25;
  if (last.c > ema20 && bullish) score += 10;
  if (last.c < ema20 && bearish) score += 10;

  score = Math.min(score, 100);

  let signal = "WAIT";

  if (bullish && bullishCandle && currentRSI >= 52 && currentRSI <= 68 && score >= 75) {
    signal = "BUY";
  }

  if (bearish && bearishCandle && currentRSI >= 32 && currentRSI <= 48 && score >= 75) {
    signal = "SELL";
  }

  const trend = bullish ? "BULLISH" : bearish ? "BEARISH" : "SIDEWAYS";

  if (signal === "WAIT") {
    return {
      ...wait("Market conditions are not strong enough for an entry."),
      trend,
      qualityScore: score,
      rsi: Number(currentRSI.toFixed(2)),
      atr: currentATR
    };
  }

  const entry = last.c;
  const risk = currentATR * 1.5;

  const stopLoss = signal === "BUY"
    ? entry - risk
    : entry + risk;

  const takeProfit1 = signal === "BUY"
    ? entry + risk
    : entry - risk;

  const takeProfit2 = signal === "BUY"
    ? entry + risk * 1.5
    : entry - risk * 1.5;

  const takeProfit3 = signal === "BUY"
    ? entry + risk * 2
    : entry - risk * 2;

  return {
    pair,
    timeframe,
    signal,
    reason: "Trend, higher timeframe, RSI and candle confirmation aligned.",
    entry,
    stopLoss,
    takeProfit: takeProfit2,
    takeProfit1,
    takeProfit2,
    takeProfit3,
    riskPercent: 1,
    riskReward: "1:2",
    qualityScore: score,
    trend,
    rsi: Number(currentRSI.toFixed(2)),
    atr: currentATR,
    warning: "Educational tool only. Signals are not guaranteed."
  };
}
