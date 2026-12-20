import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildWhitelistCommand,
  executeWhitelistAdd,
  interpretWhitelistResponse,
  WhitelistCommandError,
} from "../src/rcon.js";

describe("interpretWhitelistResponse", () => {
  it("распознаёт успешное добавление в вайтлист", () => {
    assert.deepEqual(interpretWhitelistResponse("Added Alex_2026 to the whitelist\n"), {
      response: "Added Alex_2026 to the whitelist",
      alreadyWhitelisted: false,
    });
  });

  it("распознаёт игрока, который уже в вайтлисте", () => {
    assert.deepEqual(interpretWhitelistResponse("Player is already whitelisted"), {
      response: "Player is already whitelisted",
      alreadyWhitelisted: true,
    });
  });

  it("считает ошибкой неизвестный ответ сервера и пустой ответ", () => {
    assert.throws(
      () => interpretWhitelistResponse("Unknown or incomplete command, see below for error"),
      (error: unknown) =>
        error instanceof WhitelistCommandError &&
        error.kind === "rejected" &&
        /Unknown or incomplete command/.test(error.message),
    );
    assert.throws(() => interpretWhitelistResponse("   "), WhitelistCommandError);
  });

  it("распознаёт ответ «That player does not exist» как ненайденный аккаунт Minecraft", () => {
    assert.throws(
      () => interpretWhitelistResponse("That player does not exist"),
      (error: unknown) =>
        error instanceof WhitelistCommandError &&
        error.kind === "player_not_found" &&
        /не нашёл такой аккаунт/.test(error.message) &&
        /That player does not exist/.test(error.message),
    );
  });
});

describe("executeWhitelistAdd (обычный и офлайн-режим)", () => {
  it("подставляет никнейм в команду", () => {
    assert.equal(buildWhitelistCommand("offlinewhitelist add {nickname}", "Alex_2026"), "offlinewhitelist add Alex_2026");
    assert.equal(buildWhitelistCommand("whitelist add {nickname}", "Alex_2026"), "whitelist add Alex_2026");
  });

  it("принимает ответ плагина OfflineWhitelist об успешном добавлении", async () => {
    const calls: string[] = [];
    const result = await executeWhitelistAdd(
      async (command) => {
        calls.push(command);
        return "§aPlayer §fAlex_2026§a added to the whitelist.";
      },
      "Alex_2026",
      "offlinewhitelist add {nickname}",
    );
    assert.deepEqual(calls, ["offlinewhitelist add Alex_2026"]);
    assert.equal(result.alreadyWhitelisted, false);
  });

  it("принимает ответ плагина OfflineWhitelist «already in whitelist»", async () => {
    const result = await executeWhitelistAdd(
      async () => "Player Alex_2026 already in whitelist.",
      "Alex_2026",
      "offlinewhitelist add {nickname}",
    );
    assert.equal(result.alreadyWhitelisted, true);
  });

  it("объясняет, что плагин OfflineWhitelist не установлен, если команда неизвестна", async () => {
    await assert.rejects(
      () =>
        executeWhitelistAdd(
          async () => "Unknown or incomplete command, see below for error",
          "Alex_2026",
          "offlinewhitelist add {nickname}",
        ),
      (error: unknown) =>
        error instanceof WhitelistCommandError &&
        error.kind === "offline_plugin_missing" &&
        /OfflineWhitelist/.test(error.message),
    );
  });

  it("не считает неизвестную ванильную команду отсутствием плагина", async () => {
    await assert.rejects(
      () =>
        executeWhitelistAdd(
          async () => "Unknown or incomplete command, see below for error",
          "Alex_2026",
          "whitelist add {nickname}",
        ),
      (error: unknown) => error instanceof WhitelistCommandError && error.kind === "rejected",
    );
  });

  it("в обычном online-mode режиме возвращает ошибку player_not_found без подмены команды", async () => {
    await assert.rejects(
      () => executeWhitelistAdd(async () => "That player does not exist", "Alex_2026", "whitelist add {nickname}"),
      (error: unknown) => error instanceof WhitelistCommandError && error.kind === "player_not_found",
    );
  });
});
