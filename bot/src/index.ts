import { config as loadEnv } from "dotenv";
import { createBot } from "./bot.js";
import { ConfigError, loadConfig, type AppConfig } from "./config.js";
import { startHealthServer } from "./health.js";
import { PostgresStore } from "./postgres-store.js";
import { RconWhitelistGateway } from "./rcon.js";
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

  let polling = false;
  const health = await startHealthServer({
    port: config.port,
    host: config.healthHost,
    getStatus: () => ({ polling }),
  });
  console.log(`HTTP health: http://${config.healthHost}:${health.port}/`);

  const store = createStore(config);
  console.log(
    config.storage.driver === "postgres"
      ? "Хранилище: PostgreSQL (Layero / внешняя база)"
      : `Хранилище: файл ${config.storage.dataFile}`,
  );

  let bot: ReturnType<typeof createBot> | undefined;
  let stopping = false;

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
    console.log(`Адрес сервера для игроков: ${config.serverAddress}`);

    const stop = (signal: string) => {
      if (stopping) return;
      stopping = true;
      polling = false;
      console.log(`Получен ${signal}, останавливаю бота…`);
      void bot?.stop();
    };
    process.once("SIGINT", () => stop("SIGINT"));
    process.once("SIGTERM", () => stop("SIGTERM"));

    polling = true;
    await bot.start({ allowed_updates: ["message", "callback_query"] });
    polling = false;
    console.log("Polling остановлен.");
  } finally {
    polling = false;
    await store.close().catch((error) => console.error(`Ошибка закрытия хранилища: ${errorMessage(error)}`));
    await health.close().catch(() => undefined);
  }
}

main().catch((error) => {
  console.error(`Не удалось запустить бота: ${errorMessage(error)}`);
  process.exitCode = 1;
});
