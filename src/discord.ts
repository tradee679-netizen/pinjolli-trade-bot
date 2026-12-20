
/**
 * ELITEPIPS PRO
 * DISCORD NOTIFICATION SYSTEM
 * Cloudflare Workers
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
      parsed.pathname.startsWith("/api/webhooks/")
    );
  } catch {
    return false;
  }
}

function formatSignal(signal: Signal) {
  const isBuy = signal.direction === "BUY";

  const color = isBuy ? 0x16a34a : 0xdc2626;

  const embed = {
    title: "🥇 ELITEPIPS — GOLD SIGNAL",
    description: [
      `📊 **INSTRUMENT:** ${signal.symbol}`,
      `${isBuy ? "🟢" : "🔴"} **DIRECTION:** ${signal.direction}`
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
        name: "⏱️ TIMEFRAME",
        value: `\`${signal.timeframe}\``,
        inline: true
      },
      {
        name: "🧠 ANALYSIS",
        value: signal.strategy.map(x => `• ${x}`).join("\n").slice(0, 1000),
        inline: false
      },
      {
        name: "📈 SIGNAL QUALITY SCORE",
        value: `\`${signal.score}/100\``,
        inline: true
      },
      {
        name: "📌 TRADE STATUS",
        value: "`READY — MANUAL MT5 EXECUTION`",
        inline: true
      }
    ],

    footer: {
      text: "ELITEPIPS PRO • ULTRA SELECTIVE ENGINE"
    },

    timestamp: new Date(signal.createdAt * 1000).toISOString()
  };

  return {
    username: "ELITEPIPS PRO",
    embeds: [embed],
    allowed_mentions: {
      parse: []
    }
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

  if (
    !Number.isFinite(signal.entry) ||
    !Number.isFinite(signal.stopLoss) ||
    !Number.isFinite(signal.takeProfit1) ||
    !Number.isFinite(signal.takeProfit2) ||
    !Number.isFinite(signal.score) ||
    signal.score < 0 ||
    signal.score > 100
  ) {
    return {
      success: false,
      message: "INVALID SIGNAL DATA"
    };
  }

  if (
    signal.direction !== "BUY" &&
    signal.direction !== "SELL"
  ) {
    return {
      success: false,
      message: "INVALID SIGNAL DIRECTION"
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
        body: JSON.stringify(formatSignal(signal))
      }
    );

    if (!response.ok) {
      const error = await response.text();

      return {
        success: false,
        message: `DISCORD ERROR ${response.status}: ${error.slice(0, 300)}`
      };
    }

    return {
      success: true,
      message: "ELITEPIPS SIGNAL SENT SUCCESSFULLY"
    };

  } catch {
    return {
      success: false,
      message: "DISCORD CONNECTION FAILED"
    };
  }
}
