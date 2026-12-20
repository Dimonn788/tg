import { config as loadEnv } from "dotenv";
import { webhookCallback } from "grammy";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createBot } from "./bot.js";
import { ConfigError, WEBHOOK_PATH, loadConfig, parseServerAddress, type AppConfig } from "./config.js";
import { startHealthServer } from "./health.js";
import { PostgresStore } from "./postgres-store.js";
import { RconWhitelistGateway } from "./rcon.js";
import { ServerStatusService } from "./status.js";
import { FileStore, type Store } from "./store.js";

loadEnv({ quiet: true });

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function createStore(config: AppConfig): Store {
  if (config.storage.driver === "postgres") {
    return new PostgresStore({ connectionString: config.storage.databaseUrl });
  }
  return new FileStore(config.storage.dataFile);
}

function pathnameOf(url: string | undefined): string {
  try {
    return new URL(url ?? "/", "http://localhost").pathname;
  } catch {
    return "/";
  }
}

async function main(): Promise<void> {
  let config: AppConfig;
  try {
    config = loadConfig();
  } catch (error) {
    if (error instanceof ConfigError) {
      console.error(`Ошибка конфигурации: ${error.message}`);
      process.exitCode = 1;
      return;
    }
    throw error;
  }

  const mode = config.mode;
  let polling = false;
  let webhookReady = false;
  let webhookHandler: ((request: IncomingMessage, response: ServerResponse) => Promise<void>) | undefined;

  const serverAddress = parseServerAddress(config.serverAddress);
  const statusService = new ServerStatusService({
    host: serverAddress.host,
    port: serverAddress.port,
    address: config.serverAddress,
    rcon: config.rcon,
  });

  const health = await startHealthServer({
    port: config.port,
    host: config.healthHost,
    getStatus: () => ({
      polling,
      mode,
      ...(mode === "webhook" ? { webhookReady } : {}),
    }),
    onRequest: async (request, response) => {
      const pathname = pathnameOf(request.url);

      if (pathname === "/api/status") {
        const corsHeaders = {
          "access-control-allow-origin": "*",
          "access-control-allow-methods": "GET, OPTIONS",
          "access-control-allow-headers": "Content-Type",
        };
        if (request.method === "OPTIONS") {
          response.writeHead(204, corsHeaders);
          response.end();
          return true;
        }
        if (request.method !== "GET") {
          response.writeHead(405, {
            ...corsHeaders,
            "content-type": "application/json; charset=utf-8",
            allow: "GET, OPTIONS",
          });
          response.end(JSON.stringify({ ok: false, error: "method_not_allowed" }));
          return true;
        }
        try {
          const status = await statusService.getStatus();
          response.writeHead(200, {
            ...corsHeaders,
            "content-type": "application/json; charset=utf-8",
            "cache-control": "no-store",
          });
          response.end(JSON.stringify(status));
        } catch {
          response.writeHead(500, {
            ...corsHeaders,
            "content-type": "application/json; charset=utf-8",
            "cache-control": "no-store",
          });
          response.end(JSON.stringify({ ok: false, error: "status_unavailable" }));
        }
        return true;
      }

      if (mode !== "webhook" || request.method !== "POST" || pathname !== WEBHOOK_PATH) {
        return false;
      }
      if (!webhookHandler) {
        response.writeHead(503, {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
          "retry-after": "3",
        });
        response.end(JSON.stringify({ ok: false, error: "webhook_starting" }));
        return true;
      }
      await webhookHandler(request, response);
      return true;
    },
  });
  console.log(`HTTP health: http://${config.healthHost}:${health.port}/`);
  console.log("Status API: GET /api/status (для сайта)");
  console.log(
    mode === "webhook"
      ? `Режим: webhook (подходит для бесплатного Layero Free — контейнер просыпается от сообщений Telegram)`
      : "Режим: long polling (нужен Always On на Layero или локальный запуск)",
  );

  const store = createStore(config);
  console.log(
    config.storage.driver === "postgres"
      ? "Хранилище: PostgreSQL (Layero / внешняя база)"
      : `Хранилище: файл ${config.storage.dataFile}`,
  );

  let bot: ReturnType<typeof createBot> | undefined;
  let stopping = false;
  let resolveStop: (() => void) | undefined;
  const waitForStop = new Promise<void>((resolve) => {
    resolveStop = resolve;
  });

  try {
    // With PostgreSQL this also waits for the leader lock during a Layero deploy.
    // The health endpoint is already answering while we wait.
    await store.init();

    const whitelist = new RconWhitelistGateway(config.rcon);
    bot = createBot(config, { store, whitelist });

    await bot.init();
    console.log(`Бот запущен: @${bot.botInfo.username}`);
    console.log(`Администраторы: ${config.adminIds.join(", ")}`);
    console.log(`RCON: ${config.rcon.host}:${config.rcon.port} (таймаут ${config.rcon.timeoutMs} мс)`);
    console.log(`Команда добавления в вайтлист: ${config.rcon.addCommand}`);
    console.log(`Адрес сервера для игроков: ${config.serverAddress}`);

    const stop = (signal: string) => {
      if (stopping) return;
      stopping = true;
      polling = false;
      console.log(`Получен ${signal}, останавливаю бота…`);
      if (mode === "webhook") {
        resolveStop?.();
      } else {
        void bot?.stop();
      }
    };
    process.once("SIGINT", () => stop("SIGINT"));
    process.once("SIGTERM", () => stop("SIGTERM"));

    if (mode === "webhook") {
      const webhookUrl = config.webhookUrl;
      const webhookSecret = config.webhookSecret;
      if (!webhookUrl || !webhookSecret) {
        throw new ConfigError("Webhook-режим запущен без WEBHOOK_URL или секрета.");
      }

      // Replaces any old polling/webhook state in Telegram. The secret is derived from BOT_TOKEN
      // (or taken from WEBHOOK_SECRET) and checked on every incoming POST.
      await bot.api.setWebhook(webhookUrl, {
        secret_token: webhookSecret,
        allowed_updates: ["message", "callback_query"],
        drop_pending_updates: false,
      });
      webhookHandler = webhookCallback(bot, "http", {
        secretToken: webhookSecret,
        timeoutMilliseconds: 55000,
        onTimeout: "return",
      });
      webhookReady = true;
      console.log(`Webhook установлен: ${webhookUrl}`);

      const api = bot.api;
      const logWebhookInfo = async (label: string) => {
        try {
          const info = await api.getWebhookInfo();
          const errorAt = info.last_error_date ? new Date(info.last_error_date * 1000).toISOString() : "—";
          console.log(
            `Webhook info (${label}): url=${info.url || "—"}, pending=${info.pending_update_count}, ` +
              `last_error=${info.last_error_message ?? "нет"} (${errorAt})`,
          );
        } catch (error) {
          console.warn(`Не удалось получить getWebhookInfo (${label}): ${errorMessage(error)}`);
        }
      };
      await logWebhookInfo("после установки");
      const lateInfoTimer = setTimeout(() => {
        void logWebhookInfo("через 10 секунд");
      }, 10_000);
      lateInfoTimer.unref?.();

      await waitForStop;
      webhookReady = false;
      console.log("Webhook остановлен.");
    } else {
      // Switching from webhook mode back to polling must remove the webhook first.
      await bot.api.deleteWebhook({ drop_pending_updates: false });
      polling = true;
      await bot.start({ allowed_updates: ["message", "callback_query"] });
      polling = false;
      console.log("Polling остановлен.");
    }
  } finally {
    polling = false;
    webhookReady = false;
    await store.close().catch((error) => console.error(`Ошибка закрытия хранилища: ${errorMessage(error)}`));
    await health.close().catch(() => undefined);
  }
}

main().catch((error) => {
  console.error(`Не удалось запустить бота: ${errorMessage(error)}`);
  process.exitCode = 1;
});
