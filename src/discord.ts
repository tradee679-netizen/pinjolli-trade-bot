
/**
 * ELITEPIPS PRO
 * DISCORD NOTIFICATION SYSTEM 6.0
 *
 * XAUUSD
 * MANUAL MT5 ONLY
 * No automatic trading.
 * No guaranteed profits.
 */

import type { Signal } from "./engine";

export interface DiscordConfig {
  DISCORD_WEBHOOK_URL: string;
}

export type DiscordResult = {
  success: boolean;
  message: string;
};

function validWebhook(url: string): boolean {
  try {
    const parsed = new URL(url);

    return (
      parsed.protocol === "https:" &&
      parsed.hostname === "discord.com" &&
      /^\/api\/webhooks\/\d+\/[^/]+\/?$/.test(parsed.pathname)
    );
  } catch {
    return false;
  }
}

function validateSignal(signal: Signal): string | null {
  if (!signal || typeof signal !== "object") {
    return "SIGNAL OBJECT MISSING";
  }

  if (
    signal.bot !== "ELITEPIPS PRO" ||
    signal.symbol !== "XAUUSD" ||
    signal.timeframe !== "M5"
  ) {
    return "INVALID SIGNAL IDENTITY";
  }

  if (
    signal.direction !== "BUY" &&
    signal.direction !== "SELL"
  ) {
    return "INVALID SIGNAL DIRECTION";
  }

  const values = [
    signal.entry,
    signal.stopLoss,
    signal.takeProfit1,
    signal.takeProfit2,
    signal.riskReward,
    signal.score,
    signal.createdAt
  ];

  if (!values.every(Number.isFinite)) {
    return "NON-FINITE SIGNAL VALUES";
  }

  if (
    signal.entry <= 0 ||
    signal.stopLoss <= 0 ||
    signal.takeProfit1 <= 0 ||
    signal.takeProfit2 <= 0
  ) {
    return "SIGNAL PRICE MUST BE POSITIVE";
  }

  if (signal.score < 0 || signal.score > 100) {
    return "SIGNAL SCORE OUT OF RANGE";
  }

  if (signal.riskReward <= 0 || signal.riskReward > 10) {
    return "INVALID RISK REWARD";
  }

  if (
    signal.createdAt <= 0 ||
    !Number.isFinite(
      new Date(signal.createdAt * 1000).getTime()
    )
  ) {
    return "INVALID SIGNAL TIMESTAMP";
  }

  if (
    !Array.isArray(signal.strategy) ||
    signal.strategy.length === 0 ||
    !signal.strategy.every(
      item =>
        typeof item === "string" &&
        item.trim().length > 0
    )
  ) {
    return "INVALID STRATEGY INFORMATION";
  }

  if (signal.direction === "BUY") {
    if (
      signal.stopLoss >= signal.entry ||
      signal.takeProfit1 <= signal.entry ||
      signal.takeProfit2 <= signal.takeProfit1
    ) {
      return "BUY PRICE STRUCTURE INVALID";
    }
  }

  if (signal.direction === "SELL") {
    if (
      signal.stopLoss <= signal.entry ||
      signal.takeProfit1 >= signal.entry ||
      signal.takeProfit2 >= signal.takeProfit1
    ) {
      return "SELL PRICE STRUCTURE INVALID";
    }
  }

  const actualRisk = Math.abs(
    signal.entry - signal.stopLoss
  );

  const actualReward = Math.abs(
    signal.takeProfit2 - signal.entry
  );

  if (actualRisk <= 0) {
    return "INVALID STOP LOSS DISTANCE";
  }

  const actualRR = actualReward / actualRisk;

  if (
    !Number.isFinite(actualRR) ||
    Math.abs(actualRR - signal.riskReward) > 0.15
  ) {
    return "RISK REWARD DOES NOT MATCH PRICE LEVELS";
  }

  return null;
}

function formatSignal(signal: Signal) {
  const isBuy = signal.direction === "BUY";
  const color = isBuy ? 0x16a34a : 0xdc2626;

  const strategyText = signal.strategy
    .map(item => `• ${item}`)
    .join("\n")
    .slice(0, 1000);

  return {
    username: "ELITEPIPS PRO",
    allowed_mentions: {
      parse: []
    },
    embeds: [
      {
        title: "🥇 ELITEPIPS — GOLD SIGNAL 6.0",

        description: [
          `📊 **INSTRUMENT:** ${signal.symbol}`,
          `${isBuy ? "🟢" : "🔴"} **DIRECTION:** ${signal.direction}`,
          "⚙️ **ENGINE:** QUANTUM GOLD INTELLIGENCE 6.0"
        ].join("\n"),

        color,

        fields: [
          {
            name: "🎯 ENTRY PRICE",
            value: `\`${signal.entry.toFixed(2)}\``,
            inline: true
          },
          {
            name: "🛑 STOP LOSS",
            value: `\`${signal.stopLoss.toFixed(2)}\``,
            inline: true
          },
          {
            name: "⚖️ RISK / REWARD",
            value: `\`1:${signal.riskReward.toFixed(2)}\``,
            inline: true
          },
          {
            name: "✅ TAKE PROFIT 1",
            value: `\`${signal.takeProfit1.toFixed(2)}\``,
            inline: true
          },
          {
            name: "✅ TAKE PROFIT 2",
            value: `\`${signal.takeProfit2.toFixed(2)}\``,
            inline: true
          },
          {
            name: "🛡️ SMART EXIT PLAN",
            value: [
              `Risk cap: \`${signal.managementPlan?.maxRiskPercent ?? 0.5}%\``,
              `Break-even: \`${signal.managementPlan?.breakEvenAtR ?? 1}R\``,
              `Partial at TP1: \`${signal.managementPlan?.partialCloseAtTP1Percent ?? 50}%\``,
              `ATR trail from: \`${signal.managementPlan?.trailingStartAtR ?? 2}R\``,
              "Manual MT5 management only"
            ].join("\n"),
            inline: false
          },
          {
            name: "⏱️ TIMEFRAME",
            value: `\`${signal.timeframe}\``,
            inline: true
          },
          {
            name: "🧠 ANALYSIS",
            value: strategyText,
            inline: false
          },
          {
            name: "📈 SIGNAL QUALITY SCORE",
            value: `\`${signal.score}/100\``,
            inline: true
          },
          {
            name: "📌 EXECUTION",
            value: "`MANUAL MT5 ONLY`",
            inline: true
          }
        ],

        footer: {
          text: "ELITEPIPS PRO • QUANTUM GOLD 6.0 • NO AUTO TRADING • NO GUARANTEED PROFITS"
        },

        timestamp: new Date(
          signal.createdAt * 1000
        ).toISOString()
      }
    ]
  };
}

export async function sendDiscordSignal(
  config: DiscordConfig,
  signal: Signal
): Promise<DiscordResult> {
  if (!config.DISCORD_WEBHOOK_URL) {
    return {
      success: false,
      message: "DISCORD WEBHOOK IS MISSING"
    };
  }

  if (!validWebhook(config.DISCORD_WEBHOOK_URL)) {
    return {
      success: false,
      message: "INVALID DISCORD WEBHOOK URL"
    };
  }

  const validationError = validateSignal(signal);

  if (validationError) {
    return {
      success: false,
      message: validationError
    };
  }

  try {
    const response = await fetch(
      config.DISCORD_WEBHOOK_URL + "?wait=true",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify(formatSignal(signal)),
        signal: AbortSignal.timeout(10000)
      }
    );

    if (!response.ok) {
      const error = await response.text();

      return {
        success: false,
        message:
          `DISCORD ERROR ${response.status}: ${error.slice(0, 300)}`
      };
    }

    return {
      success: true,
      message: "ELITEPIPS 6.0 SIGNAL SENT SUCCESSFULLY"
    };
  } catch (error) {
    return {
      success: false,
      message:
        error instanceof Error
          ? `DISCORD CONNECTION FAILED: ${error.message}`
          : "DISCORD CONNECTION FAILED"
    };
  }
}
