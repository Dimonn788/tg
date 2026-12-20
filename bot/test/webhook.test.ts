import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { webhookCallback } from "grammy";
import { createBot } from "../src/bot.js";
import { WEBHOOK_PATH } from "../src/config.js";
import { startHealthServer } from "../src/health.js";
import {
  FakeTelegram,
  FakeWhitelist,
  USER_ID,
  createTestStore,
  makeConfig,
  silentLogger,
  testUser,
} from "./helpers.js";

describe("Webhook-режим для бесплатного Layero", () => {
  it("принимает update через HTTP, проверяет секрет и обрабатывает /start без polling", async () => {
    const store = createTestStore();
    const telegram = new FakeTelegram();
    const bot = createBot(makeConfig({ mode: "webhook" }), {
      store,
      whitelist: new FakeWhitelist(),
      logger: silentLogger,
    });
    telegram.install(bot);
    await bot.init();

    const secret = "test_webhook_secret_123456";
    const callback = webhookCallback(bot, "http", {
      secretToken: secret,
      timeoutMilliseconds: 5000,
      onTimeout: "return",
    });

    const server = await startHealthServer({
      port: 0,
      host: "127.0.0.1",
      getStatus: () => ({ polling: false, mode: "webhook", webhookReady: true }),
      onRequest: async (request, response) => {
        if (request.method !== "POST" || request.url !== WEBHOOK_PATH) return false;
        await callback(request, response);
        return true;
      },
    });

    try {
      const update = {
        update_id: 1,
        message: {
          message_id: 1,
          date: Math.floor(Date.now() / 1000),
          chat: { id: USER_ID, type: "private" },
          from: testUser,
          text: "/start",
          entities: [{ type: "bot_command", offset: 0, length: 6 }],
        },
      };

      const unauthorized = await fetch(`http://127.0.0.1:${server.port}${WEBHOOK_PATH}`, {
        method: "POST",
        headers: { "content-type": "application/json", "X-Telegram-Bot-Api-Secret-Token": "wrong-secret" },
        body: JSON.stringify(update),
      });
      assert.notEqual(unauthorized.status, 200);
      await unauthorized.text();
      assert.equal((await store.getSession(USER_ID)), undefined);

      const ok = await fetch(`http://127.0.0.1:${server.port}${WEBHOOK_PATH}`, {
        method: "POST",
        headers: { "content-type": "application/json", "X-Telegram-Bot-Api-Secret-Token": secret },
        body: JSON.stringify(update),
      });
      assert.equal(ok.status, 200);
      await ok.text();

      assert.equal((await store.getSession(USER_ID))?.step, "nickname");
      assert.match(telegram.lastMessage(USER_ID).text ?? "", /Ваш никнейм/);
      assert.deepEqual(telegram.calls.filter((call) => call.method === "getUpdates"), []);

      const health = await fetch(`http://127.0.0.1:${server.port}/`);
      assert.equal(health.status, 200);
      const healthBody = (await health.json()) as { ok: boolean; mode: string; polling: boolean };
      assert.equal(healthBody.ok, true);
      assert.equal(healthBody.mode, "webhook");
      assert.equal(healthBody.polling, false);
    } finally {
      await server.close();
    }
  });
});
