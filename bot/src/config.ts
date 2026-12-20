import { createHash } from "node:crypto";
import path from "node:path";

export type BotMode = "polling" | "webhook";

export const WEBHOOK_PATH = "/telegram/webhook";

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
  /** RCON command template for adding a player; {nickname} is replaced with the application nickname. */
  addCommand: string;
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
  /** "polling" needs an always-on process; "webhook" works on Layero Free and wakes on Telegram requests. */
  mode: BotMode;
  webhookUrl: string | null;
  webhookSecret: string | null;
}

export function parseServerAddress(address: string): { host: string; port: number } {
  const value = address.trim();
  const separator = value.lastIndexOf(":");
  let host = value;
  let port = 25565;
  if (separator === 0) {
    throw new ConfigError("SERVER_ADDRESS должен быть в формате host:port, например moscow-3.cloudblaze.org:20843.");
  }
  if (separator > 0) {
    host = value.slice(0, separator).trim();
    const rawPort = value.slice(separator + 1).trim();
    if (!/^\d+$/.test(rawPort)) throw new ConfigError("SERVER_ADDRESS должен быть в формате host:port, например moscow-3.cloudblaze.org:20843.");
    port = Number(rawPort);
  }
  if (!host || /\s/.test(host) || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new ConfigError("SERVER_ADDRESS должен быть в формате host:port, например moscow-3.cloudblaze.org:20843.");
  }
  return { host, port };
}

export function normalizeWebhookUrl(raw: string): string {
  const value = raw.trim();
  if (!value) throw new ConfigError("WEBHOOK_URL не задан.");
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new ConfigError(
      "WEBHOOK_URL должен быть корректным https-адресом проекта бота, например https://my-bot.layero.app.",
    );
  }
  if (parsed.protocol !== "https:") {
    throw new ConfigError("WEBHOOK_URL должен начинаться с https:// (Telegram принимает webhook только по HTTPS).");
  }
  parsed.hash = "";
  parsed.search = "";
  let pathname = parsed.pathname.replace(/\/+$/, "");
  if (!pathname.endsWith(WEBHOOK_PATH)) {
    pathname = `${pathname}${WEBHOOK_PATH}`;
  }
  parsed.pathname = pathname;
  return parsed.toString();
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

  const addCommand = (env.RCON_ADD_COMMAND ?? "").trim() || "whitelist add {nickname}";
  if (/[\r\n]/.test(addCommand)) {
    throw new ConfigError("RCON_ADD_COMMAND должен быть одной строкой без переносов.");
  }
  if (!addCommand.includes("{nickname}")) {
    throw new ConfigError("RCON_ADD_COMMAND должен содержать {nickname}, например: whitelist add {nickname}.");
  }

  return { host, port, password, timeoutMs, addCommand };
}

/**
 * Neon's default "Copy connection string" uses the pooled endpoint (host contains "-pooler.").
 * PgBouncer transaction pooling does not support session-level advisory locks, which the bot
 * uses to serialize deploys. Neon's direct endpoint is the same host without "-pooler", so we
 * transparently switch to it. Other PostgreSQL URLs are returned unchanged.
 */
export function normalizeDatabaseUrl(raw: string): string {
  try {
    const url = new URL(raw);
    if (/-pooler\./i.test(url.hostname) && /\.neon\.tech$/i.test(url.hostname)) {
      url.hostname = url.hostname.replace(/-pooler\./i, ".");
      return url.toString();
    }
  } catch {
    // Let node-postgres report malformed URLs with its own error message.
  }
  return raw;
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
  if (databaseUrl) return { driver: "postgres", databaseUrl: normalizeDatabaseUrl(databaseUrl) };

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
  parseServerAddress(serverAddress);
  const port = parsePositiveInt(env.PORT, 8080, "PORT", 1, 65535);
  const healthHost = (env.HEALTH_HOST ?? "").trim() || "0.0.0.0";

  const rawMode = (env.BOT_MODE ?? "").trim().toLowerCase();
  if (rawMode && rawMode !== "polling" && rawMode !== "webhook") {
    throw new ConfigError("BOT_MODE должен быть «polling» или «webhook».");
  }
  const rawWebhookUrl = (env.WEBHOOK_URL ?? "").trim();
  const mode: BotMode = rawMode === "webhook" || (!rawMode && rawWebhookUrl) ? "webhook" : "polling";

  let webhookUrl: string | null = null;
  let webhookSecret: string | null = null;
  if (mode === "webhook") {
    if (!rawWebhookUrl) {
      throw new ConfigError(
        "BOT_MODE=webhook, но WEBHOOK_URL не задан. Укажите публичный адрес проекта бота на Layero, например https://my-bot.layero.app.",
      );
    }
    webhookUrl = normalizeWebhookUrl(rawWebhookUrl);
    const providedSecret = (env.WEBHOOK_SECRET ?? "").trim();
    if (providedSecret) {
      if (!/^[A-Za-z0-9_-]{16,256}$/.test(providedSecret)) {
        throw new ConfigError(
          "WEBHOOK_SECRET должен содержать от 16 до 256 символов: латинские буквы, цифры, «_» и «-».",
        );
      }
      webhookSecret = providedSecret;
    } else {
      // Telegram accepts A-Z, a-z, 0-9, _ and - in secret_token. Derive a stable secret from the token.
      webhookSecret = createHash("sha256").update(`horiz4nsmp-webhook:${botToken}`).digest("hex").slice(0, 48);
    }
  }

  return {
    botToken,
    adminIds,
    rcon,
    serverAddress,
    port,
    healthHost,
    storage: loadStorageConfig(env),
    mode,
    webhookUrl,
    webhookSecret,
  };
}
