import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { interpretWhitelistResponse, WhitelistCommandError } from "../src/rcon.js";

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
