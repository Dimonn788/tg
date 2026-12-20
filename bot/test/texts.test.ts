import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderRconFailure } from "../src/texts.js";

describe("renderRconFailure", () => {
  it("для отсутствующего плагина OfflineWhitelist подсказывает установить его", () => {
    const text = renderRconFailure(2, "Команда «offlinewhitelist» не найдена", "offline_plugin_missing");
    assert.match(text, /Не удалось принять заявку №2/);
    assert.match(text, /OfflineWhitelist\.jar/);
    assert.match(text, /plugins\//);
    assert.match(text, /осталась в ожидании/);
  });

  it("для ненайденного аккаунта Minecraft советует отклонить заявку", () => {
    const text = renderRconFailure(2, "That player does not exist", "player_not_found");
    assert.match(text, /Отклоните заявку/);
    assert.match(text, /<code>That player does not exist<\/code>/);
  });

  it("для ошибки RCON советует проверить настройки RCON", () => {
    const text = renderRconFailure(3, "не удалось подключиться к RCON", "rcon");
    assert.match(text, /Проверьте настройки RCON/);
  });
});
