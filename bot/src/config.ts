import path from "node:path";

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

export interface RconConfig {
  host: string;
  port: number;
  password: string;
  timeoutMs: number;
}

export type StorageConfig =
  | { driver: "file"; dataFile: string }
  | { driver: "postgres"; databaseUrl: string };

export interface AppConfig {
  botToken: string;
  adminIds: number[];
  rcon: RconConfig;
  serverAddress: string;
  /** HTTP port for the health endpoint. Layero passes it in PORT (default 8080). */
  port: number;
  healthHost: string;
  storage: StorageConfig;
}

function parsePositiveInt(raw: string | undefined, fallback: number | undefined, name: string, min: number, max: number): number {
  const value = (raw ?? "").trim();
  if (!value) {
    if (fallback !== undefined) return fallback;
    throw new ConfigError(`Переменная ${name} не задана.`);
  }
  if (!/^\d+$/.test(value)) {
    throw new ConfigError(`Переменная ${name} должна быть целым числом.`);
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    throw new ConfigError(`Переменная ${name} должна быть числом от ${min} до ${max}.`);
  }
  return parsed;
}

function isPlaceholder(value: string): boolean {
  return /^(PASTE_|your_|change_me|<)/i.test(value);
}

export function loadRconConfig(env: NodeJS.ProcessEnv = process.env): RconConfig {
  const host = (env.RCON_HOST ?? "").trim();
  if (!host) throw new ConfigError("RCON_HOST не задан.");

  const password = env.RCON_PASSWORD ?? "";
  if (!password) throw new ConfigError("RCON_PASSWORD не задан.");

  const port = parsePositiveInt(env.RCON_PORT, 25575, "RCON_PORT", 1, 65535);
  const timeoutMs = parsePositiveInt(env.RCON_TIMEOUT_MS, 8000, "RCON_TIMEOUT_MS", 500, 60000);

  return { host, port, password, timeoutMs };
}

export function loadStorageConfig(env: NodeJS.ProcessEnv = process.env): StorageConfig {
  const driver = (env.STORAGE_DRIVER ?? "").trim().toLowerCase();
  if (driver && driver !== "file" && driver !== "postgres") {
    throw new ConfigError("STORAGE_DRIVER должен быть «file» или «postgres».");
  }

  const rawDataFile = (env.DATA_FILE ?? "").trim() || "./data/state.json";
  const fileStorage: StorageConfig = { driver: "file", dataFile: path.resolve(process.cwd(), rawDataFile) };
  if (driver === "file") return fileStorage;

  // Layero passes LAYERO_DATABASE_URL automatically once a database is connected to the project.
  // DATABASE_URL is supported for other PostgreSQL providers and for local runs.
  const databaseUrl = (env.LAYERO_DATABASE_URL ?? "").trim() || (env.DATABASE_URL ?? "").trim();
  if (databaseUrl) return { driver: "postgres", databaseUrl };

  if (driver === "postgres") {
    throw new ConfigError(
      "STORAGE_DRIVER=postgres, но строка подключения не задана. Подключите базу к проекту на Layero (появится LAYERO_DATABASE_URL) или задайте DATABASE_URL.",
    );
  }

  // The disk of a Layero container is temporary. Refuse to start in production without a database
  // instead of silently losing applications and drafts on every deploy/restart.
  if ((env.NODE_ENV ?? "").trim().toLowerCase() === "production") {
    throw new ConfigError(
      "Хранилище не настроено. На Layero диск временный: подключите базу данных к проекту бота (платформа передаст LAYERO_DATABASE_URL) или задайте DATABASE_URL. Для локального Docker с постоянным диском можно явно указать STORAGE_DRIVER=file.",
    );
  }

  return fileStorage;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const botToken = (env.BOT_TOKEN ?? "").trim();
  if (!botToken || isPlaceholder(botToken)) {
    throw new ConfigError(
      "BOT_TOKEN не задан. Получите токен у @BotFather и укажите его в переменных окружения (BOT_TOKEN).",
    );
  }
  if (/\s/.test(botToken)) {
    throw new ConfigError("BOT_TOKEN содержит пробелы или переносы строк. Скопируйте токен целиком без лишних символов.");
  }

  const adminIds: number[] = [];
  for (const part of (env.ADMIN_IDS ?? "").split(/[,\s]+/).filter(Boolean)) {
    if (!/^\d+$/.test(part)) {
      throw new ConfigError("ADMIN_IDS должен содержать числовые Telegram ID через запятую.");
    }
    const id = Number(part);
    if (!Number.isSafeInteger(id) || id <= 0) {
      throw new ConfigError("ADMIN_IDS содержит некорректный Telegram ID.");
    }
    if (!adminIds.includes(id)) adminIds.push(id);
  }
  if (adminIds.length === 0) {
    throw new ConfigError("ADMIN_IDS не задан. Укажите Telegram ID администраторов через запятую.");
  }

  const rcon = loadRconConfig(env);
  const serverAddress = (env.SERVER_ADDRESS ?? "").trim() || `${rcon.host}:25565`;
  const port = parsePositiveInt(env.PORT, 8080, "PORT", 1, 65535);
  const healthHost = (env.HEALTH_HOST ?? "").trim() || "0.0.0.0";

  return {
    botToken,
    adminIds,
    rcon,
    serverAddress,
    port,
    healthHost,
    storage: loadStorageConfig(env),
  };
}
