import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";
import { ConfigError, loadConfig, loadStorageConfig, normalizeDatabaseUrl, parseServerAddress } from "../src/config.js";

const baseEnv: NodeJS.ProcessEnv = {
  BOT_TOKEN: "123456789:AA_TEST_TOKEN_FOR_CONFIG_TESTS",
  ADMIN_IDS: "8007364621, 8606225283",
  RCON_HOST: "82.198.13.54",
  RCON_PORT: "20329",
  RCON_PASSWORD: "test-rcon-password",
  RCON_TIMEOUT_MS: "8000",
  SERVER_ADDRESS: "moscow-3.cloudblaze.org:20843",
};

describe("loadConfig", () => {
  it("в локальном режиме использует JSON-файл и порт 8080 по умолчанию", () => {
    const config = loadConfig({ ...baseEnv });
    assert.deepEqual(config.adminIds, [8007364621, 8606225283]);
    assert.equal(config.port, 8080);
    assert.equal(config.healthHost, "0.0.0.0");
    assert.equal(config.storage.driver, "file");
    if (config.storage.driver === "file") {
      assert.equal(config.storage.dataFile, path.resolve(process.cwd(), "./data/state.json"));
    }
  });

  it("на Layero берёт LAYERO_DATABASE_URL и PORT из окружения", () => {
    const config = loadConfig({
      ...baseEnv,
      NODE_ENV: "production",
      PORT: "9000",
      LAYERO_DATABASE_URL: "postgresql://layero-user:pass@db.layero.ru:5432/base?sslmode=require",
      DATABASE_URL: "postgresql://other:pass@other-host:5432/other",
    });
    assert.equal(config.port, 9000);
    assert.deepEqual(config.storage, {
      driver: "postgres",
      databaseUrl: "postgresql://layero-user:pass@db.layero.ru:5432/base?sslmode=require",
    });
  });

  it("поддерживает DATABASE_URL как запасной вариант", () => {
    const storage = loadStorageConfig({
      NODE_ENV: "production",
      DATABASE_URL: "postgresql://user:pass@localhost:5432/bot",
    });
    assert.deepEqual(storage, { driver: "postgres", databaseUrl: "postgresql://user:pass@localhost:5432/bot" });
  });

  it("переключает pooled-адрес Neon на direct, чтобы работали advisory-блокировки", () => {
    const pooled =
      "postgresql://neondb_owner:secret@ep-weathered-lake-bhor2qot-pooler.c-10.eu-central-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require";
    const storage = loadStorageConfig({ NODE_ENV: "production", DATABASE_URL: pooled });
    assert.equal(storage.driver, "postgres");
    if (storage.driver === "postgres") {
      const url = new URL(storage.databaseUrl);
      assert.equal(url.hostname, "ep-weathered-lake-bhor2qot.c-10.eu-central-1.aws.neon.tech");
      assert.equal(url.searchParams.get("sslmode"), "require");
      assert.equal(url.username, "neondb_owner");
      assert.equal(url.password, "secret");
    }

    const direct = "postgresql://user:pass@db.layero.ru:5432/base?sslmode=require";
    assert.equal(normalizeDatabaseUrl(direct), direct);
    const otherPooler = "postgresql://user:pass@pooler.example.com:6432/db";
    assert.equal(normalizeDatabaseUrl(otherPooler), otherPooler);
  });

  it("в production без базы данных отказывается стартовать, чтобы не потерять заявки", () => {
    assert.throws(
      () => loadConfig({ ...baseEnv, NODE_ENV: "production" }),
      (error: unknown) => error instanceof ConfigError && /диск временный/.test(error.message),
    );
  });

  it("разрешает файловое хранилище в production только при явном STORAGE_DRIVER=file", () => {
    const storage = loadStorageConfig({
      NODE_ENV: "production",
      STORAGE_DRIVER: "file",
      DATA_FILE: "./custom/state.json",
    });
    assert.deepEqual(storage, { driver: "file", dataFile: path.resolve(process.cwd(), "./custom/state.json") });
  });

  it("настраивает команду добавления в вайтлист и проверяет шаблон", () => {
    assert.equal(loadConfig({ ...baseEnv }).rcon.addCommand, "whitelist add {nickname}");
    const offline = loadConfig({ ...baseEnv, RCON_ADD_COMMAND: "offlinewhitelist add {nickname}" });
    assert.equal(offline.rcon.addCommand, "offlinewhitelist add {nickname}");
    assert.throws(() => loadConfig({ ...baseEnv, RCON_ADD_COMMAND: "offlinewhitelist add Alex" }), /\{nickname\}/);
    assert.throws(() => loadConfig({ ...baseEnv, RCON_ADD_COMMAND: "owl add {nickname}\nstop" }), /одной строкой/);
  });

  it("разбирает SERVER_ADDRESS для пинга сервера и проверяет формат", () => {
    assert.deepEqual(parseServerAddress("moscow-3.cloudblaze.org:20843"), {
      host: "moscow-3.cloudblaze.org",
      port: 20843,
    });
    assert.deepEqual(parseServerAddress("play.example.com"), { host: "play.example.com", port: 25565 });
    assert.throws(() => parseServerAddress("play.example.com:abc"), /host:port/);
    assert.throws(() => parseServerAddress("play.example.com:70000"), /host:port/);
    assert.throws(() => parseServerAddress(":25565"), /host:port/);
  });

  it("проверяет STORAGE_DRIVER и отсутствие строки подключения", () => {
    assert.throws(() => loadStorageConfig({ STORAGE_DRIVER: "redis" }), /«file» или «postgres»/);
    assert.throws(() => loadStorageConfig({ STORAGE_DRIVER: "postgres" }), /строка подключения не задана/);
  });

  it("отклоняет placeholder вместо токена и некорректный порт", () => {
    assert.throws(() => loadConfig({ ...baseEnv, BOT_TOKEN: "PASTE_BOTFATHER_TOKEN_HERE" }), /BOT_TOKEN не задан/);
    assert.throws(() => loadConfig({ ...baseEnv, BOT_TOKEN: "" }), /BOT_TOKEN не задан/);
    assert.throws(() => loadConfig({ ...baseEnv, PORT: "abc" }), /PORT должна быть целым числом/);
    assert.throws(() => loadConfig({ ...baseEnv, PORT: "70000" }), /PORT должна быть числом/);
  });

  it("включает webhook-режим при заданном WEBHOOK_URL и строит стабильный секрет", () => {
    const config = loadConfig({
      ...baseEnv,
      WEBHOOK_URL: "https://horiz4n-bot.layero.app/",
      LAYERO_DATABASE_URL: "postgresql://user:pass@db.layero.ru:5432/base?sslmode=require",
    });
    assert.equal(config.mode, "webhook");
    assert.equal(config.webhookUrl, "https://horiz4n-bot.layero.app/telegram/webhook");
    assert.match(config.webhookSecret ?? "", /^[a-f0-9]{48}$/);

    const same = loadConfig({ ...baseEnv, WEBHOOK_URL: "https://horiz4n-bot.layero.app" });
    assert.equal(same.webhookSecret, config.webhookSecret);
    assert.equal(loadConfig({ ...baseEnv }).mode, "polling");
  });

  it("не дублирует путь webhook и поддерживает явные BOT_MODE и WEBHOOK_SECRET", () => {
    const config = loadConfig({
      ...baseEnv,
      WEBHOOK_URL: "https://horiz4n-bot.layero.app/telegram/webhook",
      WEBHOOK_SECRET: "my_super_secret_token_123",
    });
    assert.equal(config.webhookUrl, "https://horiz4n-bot.layero.app/telegram/webhook");
    assert.equal(config.webhookSecret, "my_super_secret_token_123");

    const polling = loadConfig({ ...baseEnv, WEBHOOK_URL: "https://horiz4n-bot.layero.app", BOT_MODE: "polling" });
    assert.equal(polling.mode, "polling");
    assert.equal(polling.webhookUrl, null);
    assert.equal(polling.webhookSecret, null);
  });

  it("отклоняет некорректный webhook-конфиг", () => {
    assert.throws(() => loadConfig({ ...baseEnv, WEBHOOK_URL: "http://horiz4n-bot.layero.app" }), /https/);
    assert.throws(() => loadConfig({ ...baseEnv, WEBHOOK_URL: "не ссылка" }), /корректным https-адресом/);
    assert.throws(() => loadConfig({ ...baseEnv, BOT_MODE: "webhook" }), /WEBHOOK_URL не задан/);
    assert.throws(() => loadConfig({ ...baseEnv, BOT_MODE: "unknown" }), /«polling» или «webhook»/);
    assert.throws(
      () => loadConfig({ ...baseEnv, WEBHOOK_URL: "https://bot.layero.app", WEBHOOK_SECRET: "short" }),
      /WEBHOOK_SECRET/,
    );
  });
});
