import { config as loadEnv } from "dotenv";
import { Rcon } from "rcon-client";
import { ConfigError, loadRconConfig } from "./config.js";
import { describeRconError } from "./rcon.js";

loadEnv({ quiet: true });

async function main(): Promise<void> {
  let rconConfig;
  try {
    rconConfig = loadRconConfig();
  } catch (error) {
    if (error instanceof ConfigError) {
      console.error(`Ошибка конфигурации: ${error.message}`);
      process.exitCode = 1;
      return;
    }
    throw error;
  }

  console.log(`Проверяю RCON ${rconConfig.host}:${rconConfig.port}…`);
  try {
    const rcon = await Rcon.connect({
      host: rconConfig.host,
      port: rconConfig.port,
      password: rconConfig.password,
      timeout: rconConfig.timeoutMs,
      connectTimeout: rconConfig.timeoutMs,
      reconnect: false,
    });
    try {
      // Read-only command: shows the whitelist without changing anything.
      const response = await rcon.send("whitelist list");
      console.log("Подключение успешно. Ответ сервера на whitelist list:");
      console.log(response.trim() || "(пустой ответ)");
    } finally {
      await rcon.end().catch(() => undefined);
    }
  } catch (error) {
    console.error(`Не удалось подключиться к RCON: ${describeRconError(error)}`);
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
