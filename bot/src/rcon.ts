import { Rcon, RconError } from "rcon-client";
import type { RconConfig } from "./config.js";

export interface WhitelistResult {
  response: string;
  alreadyWhitelisted: boolean;
}

export interface WhitelistGateway {
  /** Adds a nickname to the server whitelist. Throws if the server did not confirm the command. */
  add(nickname: string): Promise<WhitelistResult>;
}

export type WhitelistErrorKind = "player_not_found" | "rejected" | "offline_plugin_missing";

export class WhitelistCommandError extends Error {
  constructor(
    message: string,
    public readonly kind: WhitelistErrorKind = "rejected",
  ) {
    super(message);
    this.name = "WhitelistCommandError";
  }
}

function truncate(value: string, maxLength = 300): string {
  return value.length > maxLength ? `${value.slice(0, maxLength - 1)}…` : value;
}

/** Validates the Minecraft server's reply to `whitelist add`. */
export function interpretWhitelistResponse(raw: string): WhitelistResult {
  const response = raw.trim();
  const alreadyWhitelisted =
    /\balready\s+(?:(?:is|in|on)\s+)?(?:(?:the|a)\s+)?whitelist/i.test(response) ||
    /уже\s+в\s+белом\s+списке/i.test(response);
  const added =
    /\badded\b[\s\S]*\bto the whitelist\b/i.test(response) ||
    /добавлен[а-яё]*\s+в\s+белый\s+список/i.test(response);

  if (alreadyWhitelisted) {
    return { response: truncate(response), alreadyWhitelisted: true };
  }
  if (added) {
    return { response: truncate(response), alreadyWhitelisted: false };
  }

  // Vanilla online-mode servers resolve the nickname through Mojang. This reply means there is
  // no such Minecraft account (typo, unlicensed nickname, or the server could not reach Mojang).
  if (/that player does not exist|player does not exist|can'?t find user|unknown player|игрок не найден/i.test(response)) {
    throw new WhitelistCommandError(
      response
        ? `Сервер не нашёл такой аккаунт Minecraft (проверьте никнейм и лицензию). Ответ: ${truncate(response)}`
        : "Сервер не нашёл такой аккаунт Minecraft.",
      "player_not_found",
    );
  }

  throw new WhitelistCommandError(
    response
      ? `Сервер не подтвердил добавление в вайтлист. Ответ: ${truncate(response)}`
      : "Сервер вернул пустой ответ на команду whitelist add.",
    "rejected",
  );
}

const OFFLINE_PLUGIN_COMMANDS = new Set(["offlinewhitelist", "owhitelist", "offlinewl", "owl"]);

export function buildWhitelistCommand(template: string, nickname: string): string {
  return template.replaceAll("{nickname}", nickname);
}

function looksLikeUnknownCommand(response: string): boolean {
  return /unknown or incomplete command|unknown command|unknown subcommand|неизвестная команда/i.test(response);
}

/**
 * Sends the configured whitelist-add command and interprets the reply.
 * For offline-mode (pirated) servers the command can be switched to the OfflineWhitelist plugin,
 * e.g. `offlinewhitelist add {nickname}`. If that plugin is missing, a dedicated error explains it.
 */
export async function executeWhitelistAdd(
  send: (command: string) => Promise<string>,
  nickname: string,
  addCommandTemplate: string,
): Promise<WhitelistResult> {
  const command = buildWhitelistCommand(addCommandTemplate, nickname);
  const raw = await send(command);

  try {
    return interpretWhitelistResponse(raw);
  } catch (error) {
    const executable = command.trim().split(/\s+/)[0]?.toLowerCase() ?? "";
    if (error instanceof WhitelistCommandError && OFFLINE_PLUGIN_COMMANDS.has(executable) && looksLikeUnknownCommand(raw)) {
      throw new WhitelistCommandError(
        `Команда «${executable}» не найдена на сервере. Установите плагин OfflineWhitelist в папку plugins/ и перезапустите сервер. Ответ: ${truncate(raw.trim())}`,
        "offline_plugin_missing",
      );
    }
    throw error;
  }
}

export class RconWhitelistGateway implements WhitelistGateway {
  constructor(private readonly config: RconConfig) {}

  async add(nickname: string): Promise<WhitelistResult> {
    const rcon = await Rcon.connect({
      host: this.config.host,
      port: this.config.port,
      password: this.config.password,
      timeout: this.config.timeoutMs,
      connectTimeout: this.config.timeoutMs,
      reconnect: false,
    });

    try {
      return await executeWhitelistAdd((command) => rcon.send(command), nickname, this.config.addCommand);
    } finally {
      await rcon.end().catch(() => undefined);
    }
  }
}

export type RconFailureKind = WhitelistErrorKind | "rcon";

/** Classifies an error from the whitelist gateway for admin-facing advice. */
export function classifyRconError(error: unknown): RconFailureKind {
  return error instanceof WhitelistCommandError ? error.kind : "rcon";
}

/** Human-readable description of an RCON error that never includes the password. */
export function describeRconError(error: unknown): string {
  if (error instanceof WhitelistCommandError) return error.message;

  if (error instanceof RconError) {
    switch (error.code) {
      case "AUTH_FAILED":
        return "сервер отклонил пароль RCON (проверьте RCON_PASSWORD)";
      case "CONNECTION_FAILED":
        return "не удалось подключиться к RCON (проверьте RCON_HOST, RCON_PORT и доступность порта)";
      case "TIMEOUT":
        return "RCON не ответил вовремя";
      case "CONNECTION_LOST":
        return "соединение с RCON оборвалось до получения ответа";
      case "PROTOCOL":
        return "сервер вернул некорректный RCON-пакет (возможно, указан порт другого сервиса)";
      default:
        return `ошибка RCON (${error.code})`;
    }
  }

  if (error instanceof Error) return truncate(error.message);
  return "неизвестная ошибка RCON";
}
