/**
 * ELITEPIPS Telegram Terminal
 *
 * Telegram is a control/display layer only.
 * All trading decisions remain in the existing XAUUSD engine.
 * Manual MT5 only. No automatic trading. No guaranteed profits.
 */
import coreWorker from "./index";

export { SignalDedupe } from "./dedupe";

type CoreEnv = Parameters<typeof coreWorker.fetch>[1];

interface TelegramEnv extends CoreEnv {
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_WEBHOOK_SECRET?: string;
  TELEGRAM_ALLOWED_USER_IDS?: string;
  ADMIN_TOKEN?: string;
}

type TelegramButton = { text: string; callback_data: string };

function keyboard() {
  return {
    inline_keyboard: [
      [{ text: "⚡ NEW SIGNAL", callback_data: "NEW_SIGNAL" }],
      [
        { text: "📚 HISTORY", callback_data: "HISTORY" },
        { text: "📊 STATUS", callback_data: "STATUS" }
      ]
    ] satisfies TelegramButton[][]
  };
}

async function telegramApi(
  env: TelegramEnv,
  method: string,
  body: Record<string, unknown>
): Promise<any> {
  if (!env.TELEGRAM_BOT_TOKEN) {
    throw new Error("TELEGRAM_BOT_TOKEN IS NOT CONFIGURED");
  }

  const response = await fetch(
    `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000)
    }
  );

  const payload: any = await response.json().catch(() => ({}));
  if (!response.ok || payload?.ok !== true) {
    throw new Error(
      `TELEGRAM API ERROR ${response.status}: ${String(payload?.description || "UNKNOWN").slice(0, 200)}`
    );
  }
  return payload.result;
}

async function sendPanel(
  env: TelegramEnv,
  chatId: number,
  text: string
): Promise<void> {
  await telegramApi(env, "sendMessage", {
    chat_id: chatId,
    text,
    reply_markup: keyboard(),
    disable_web_page_preview: true
  });
}

function isAllowed(env: TelegramEnv, userId: unknown): boolean {
  if (typeof userId !== "number" || !Number.isSafeInteger(userId)) {
    return false;
  }
  const allowed = (env.TELEGRAM_ALLOWED_USER_IDS || "")
    .split(",")
    .map(value => value.trim())
    .filter(Boolean);
  return allowed.length > 0 && allowed.includes(String(userId));
}

function formatSignal(signal: any): string {
  if (!signal) return "No signal details are available.";
  return [
    "🥇 ELITEPIPS PRO — XAUUSD",
    `📍 ${signal.direction || "—"} | ${signal.timeframe || "M5"}`,
    `🎯 Entry: ${Number(signal.entry).toFixed(2)}`,
    `🛑 Stop Loss: ${Number(signal.stopLoss).toFixed(2)}`,
    `✅ TP1: ${Number(signal.takeProfit1).toFixed(2)}`,
    `✅ TP2: ${Number(signal.takeProfit2).toFixed(2)}`,
    `⚖️ RR: 1:${Number(signal.riskReward).toFixed(2)}`,
    `🧠 Score: ${signal.score}/100`,
    "MANUAL MT5 ONLY — No guaranteed profits."
  ].join("\n");
}

async function runManualAnalysis(
  request: Request,
  env: TelegramEnv
): Promise<any> {
  if (!env.ADMIN_TOKEN) {
    throw new Error("ADMIN_TOKEN IS NOT CONFIGURED");
  }
  const internalUrl = new URL("/api/run", request.url);
  const response = await coreWorker.fetch(
    new Request(internalUrl, {
      method: "POST",
      headers: { Authorization: `Bearer ${env.ADMIN_TOKEN}` }
    }),
    env
  );
  const payload: any = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(String(payload?.error || `ENGINE ERROR ${response.status}`));
  }

  // Read the persisted result, not just the raw engine return:
  // duplicate protection may correctly convert a candidate into WAIT.
  const latestResponse = await coreWorker.fetch(
    new Request(new URL("/api/signal", request.url)),
    env
  );
  const latest: any = await latestResponse.json().catch(() => ({}));
  return latest && typeof latest.status === "string" ? latest : payload;
}

async function handleAction(
  request: Request,
  env: TelegramEnv,
  chatId: number,
  action: string
): Promise<void> {
  if (action === "NEW_SIGNAL") {
    await sendPanel(env, chatId, "⏳ ELITEPIPS po kontrollon XAUUSD në H1/M15/M5...");
    const result = await runManualAnalysis(request, env);
    if (result.status === "SIGNAL" && result.signal) {
      await sendPanel(env, chatId, formatSignal(result.signal));
    } else {
      await sendPanel(
        env,
        chatId,
        [
          result.status === "ERROR" ? "⚠️ ANALYSIS ERROR" : "🟡 NO VALID SETUP",
          String(result.reason || "No confirmed setup at this moment."),
          "Nuk krijojmë sinjale të detyruara. Ruajmë kapitalin."
        ].join("\n")
      );
    }
    return;
  }

  if (action === "HISTORY") {
    const response = await coreWorker.fetch(
      new Request(new URL("/api/history", request.url)),
      env
    );
    const history: any[] = await response.json().catch(() => []);
    const lines = history.slice(0, 8).map((item, index) =>
      `${index + 1}. ${item.direction} | Entry ${Number(item.entry).toFixed(2)} | ${new Date(Number(item.createdAt) * 1000).toISOString()}`
    );
    await sendPanel(
      env,
      chatId,
      lines.length ? "📚 LAST XAUUSD SIGNALS\n" + lines.join("\n") : "No saved signals yet."
    );
    return;
  }

  if (action === "STATUS") {
    const response = await coreWorker.fetch(
      new Request(new URL("/health", request.url)),
      env
    );
    const status: any = await response.json().catch(() => ({}));
    await sendPanel(
      env,
      chatId,
      [
        "🟢 ELITEPIPS STATUS",
        `Bot: ${status.status || "unknown"}`,
        `Symbol: ${status.symbol || "XAUUSD"}`,
        `Strategy: ${status.strategy || "—"}`,
        `Provider: ${status.provider || "—"}`,
        `Discord: ${status.discord ? "ON" : "OFF"}`,
        `KV: ${status.kv ? "ON" : "OFF"}`,
        "Execution: MANUAL MT5 ONLY",
        "No guaranteed profits."
      ].join("\n")
    );
    return;
  }

  await sendPanel(env, chatId, "Choose an action from the ELITEPIPS menu.");
}

async function handleTelegramWebhook(
  request: Request,
  env: TelegramEnv
): Promise<Response> {
  if (request.method !== "POST") {
    return new Response("METHOD NOT ALLOWED", { status: 405 });
  }
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_WEBHOOK_SECRET) {
    return new Response("TELEGRAM NOT CONFIGURED", { status: 503 });
  }
  const suppliedSecret = request.headers.get("X-Telegram-Bot-Api-Secret-Token");
  if (suppliedSecret !== env.TELEGRAM_WEBHOOK_SECRET) {
    return new Response("UNAUTHORIZED", { status: 401 });
  }

  const update: any = await request.json().catch(() => null);
  if (!update || typeof update !== "object") {
    return new Response("INVALID UPDATE", { status: 400 });
  }

  const callback = update.callback_query;
  if (callback) {
    const userId = callback.from?.id;
    const chatId = callback.message?.chat?.id;
    if (!isAllowed(env, userId) || typeof chatId !== "number") {
      await telegramApi(env, "answerCallbackQuery", {
        callback_query_id: callback.id,
        text: "Access denied."
      }).catch(() => undefined);
      return new Response("OK");
    }
    await telegramApi(env, "answerCallbackQuery", {
      callback_query_id: callback.id
    }).catch(() => undefined);
    try {
      await handleAction(request, env, chatId, String(callback.data || ""));
    } catch (error) {
      await sendPanel(
        env,
        chatId,
        `⚠️ ELITEPIPS error: ${error instanceof Error ? error.message : "Unknown error"}`
      ).catch(() => undefined);
    }
    return new Response("OK");
  }

  const message = update.message;
  if (message) {
    const userId = message.from?.id;
    const chatId = message.chat?.id;
    if (!isAllowed(env, userId) || typeof chatId !== "number") {
      return new Response("OK");
    }
    const command = String(message.text || "").trim().toLowerCase();
    if (command === "/start" || command === "/menu") {
      await sendPanel(
        env,
        chatId,
        [
          "🥇 ELITEPIPS AI TERMINAL",
          "XAUUSD • QUANTUM GOLD INTELLIGENCE",
          "",
          "Shtyp NEW SIGNAL për një analizë të re të tregut.",
          "Sinjalet janë vetëm për ekzekutim manual në MT5.",
          "No guaranteed profits."
        ].join("\n")
      );
    } else if (command === "/signal" || command === "⚡ new signal") {
      await handleAction(request, env, chatId, "NEW_SIGNAL");
    } else if (command === "/history" || command === "📚 history") {
      await handleAction(request, env, chatId, "HISTORY");
    } else if (command === "/status" || command === "📊 status") {
      await handleAction(request, env, chatId, "STATUS");
    }
  }
  return new Response("OK");
}

export default {
  async fetch(
    request: Request,
    env: TelegramEnv,
    _ctx: ExecutionContext
  ): Promise<Response> {
    const path = new URL(request.url).pathname;
    if (path === "/telegram/webhook") {
      try {
        return await handleTelegramWebhook(request, env);
      } catch (error) {
        console.error("Telegram webhook error:", error);
        return new Response("TELEGRAM HANDLER ERROR", { status: 500 });
      }
    }
    return coreWorker.fetch(request, env);
  },

  async scheduled(
    event: ScheduledController,
    env: TelegramEnv,
    ctx: ExecutionContext
  ): Promise<void> {
    await coreWorker.scheduled(event, env, ctx);
  }
};
