import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { FileStore, StoreConflictError, type ApplicationForm } from "../src/store.js";
import { createTempDir } from "./helpers.js";

const form: ApplicationForm = {
  nickname: "Alex_2026",
  realName: "Алекс",
  age: 17,
  adequate: true,
  adequacy: 8,
  tgUsername: "@alex_tg",
  rulesAccepted: true,
};

function fixedNow(): Date {
  return new Date("2026-12-19T12:00:00.000Z");
}

describe("FileStore", () => {
  it("сохраняет заявки и сессии на диск и читает их после перезапуска", async () => {
    const file = path.join(createTempDir(), "nested", "state.json");
    const store = new FileStore(file, fixedNow);

    await store.setSession(10, "age", { nickname: "Alex_2026", realName: "Алекс" });
    const created = await store.createApplication({
      userId: 10,
      chatId: 10,
      form,
      telegramUsername: "alex_tg",
    });
    assert.equal(created.id, 1);
    assert.equal(created.status, "pending");
    assert.equal(created.createdAt, "2026-12-19T12:00:00.000Z");
    assert.equal(created.telegramUsername, "alex_tg");

    const restored = new FileStore(file, fixedNow);
    assert.deepEqual((await restored.getSession(10))?.step, "age");
    assert.deepEqual((await restored.getApplication(1))?.form, form);
    assert.equal((await restored.getApplication(1))?.telegramUsername, "alex_tg");

    const second = await restored.createApplication({ userId: 11, chatId: 11, form: { ...form, nickname: "Second" } });
    assert.equal(second.id, 2);
    assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).nextId, 3);
  });

  it("не позволяет внешним изменениям объекта заявки испортить состояние", async () => {
    const store = new FileStore(path.join(createTempDir(), "state.json"), fixedNow);
    const created = await store.createApplication({ userId: 10, chatId: 10, form });
    created.status = "accepted";
    created.form.nickname = "Hacked";
    assert.equal((await store.getApplication(1))?.status, "pending");
    assert.equal((await store.getApplication(1))?.form.nickname, "Alex_2026");
  });

  it("находит ожидающие заявки, последнюю заявку и конфликт никнейма без учёта регистра", async () => {
    const store = new FileStore(path.join(createTempDir(), "state.json"), fixedNow);
    const first = await store.createApplication({ userId: 10, chatId: 10, form });
    assert.equal((await store.findActiveByNickname("alex_2026"))?.id, first.id);
    assert.equal((await store.findPendingByUser(10))?.id, first.id);

    await store.saveApplication({ ...first, status: "rejected", decidedAt: fixedNow().toISOString() });
    assert.equal(await store.findPendingByUser(10), undefined);
    assert.equal(await store.findActiveByNickname("ALEX_2026"), undefined);
    assert.equal((await store.findLatestByUser(10))?.status, "rejected");

    const second = await store.createApplication({ userId: 10, chatId: 10, form: { ...form, nickname: "NewNick" } });
    assert.equal((await store.findPendingByUser(10))?.id, second.id);
    assert.equal((await store.findLatestByUser(10))?.id, second.id);
    assert.equal((await store.findActiveByNickname("newnick"))?.id, second.id);

    await store.saveApplication({ ...second, status: "accepted", decidedAt: fixedNow().toISOString() });
    assert.equal((await store.findActiveByNickname("NewNick"))?.id, second.id);
    assert.equal(await store.findPendingByUser(10), undefined);
  });

  it("не создаёт вторую ожидающую заявку того же игрока и дубль активного никнейма", async () => {
    const store = new FileStore(path.join(createTempDir(), "state.json"), fixedNow);
    const first = await store.createApplication({ userId: 10, chatId: 10, form });

    await assert.rejects(
      () => store.createApplication({ userId: 10, chatId: 10, form: { ...form, nickname: "Another" } }),
      (error: unknown) => error instanceof StoreConflictError && error.reason === "user_pending" && error.existing.id === first.id,
    );
    await assert.rejects(
      () => store.createApplication({ userId: 11, chatId: 11, form: { ...form, nickname: "ALEX_2026" } }),
      (error: unknown) => error instanceof StoreConflictError && error.reason === "nickname_taken" && error.existing.id === first.id,
    );

    await store.saveApplication({ ...first, status: "rejected" });
    const second = await store.createApplication({ userId: 10, chatId: 10, form });
    assert.equal(second.id, 2);
  });

  it("объединяет adminMessages при сохранении, не теряя ID сообщений", async () => {
    const store = new FileStore(path.join(createTempDir(), "state.json"), fixedNow);
    const application = await store.createApplication({ userId: 10, chatId: 10, form });
    await store.saveApplication({ ...application, adminMessages: { "1": 100 } });

    // A decision made from a stale copy without adminMessages must not wipe them.
    await store.saveApplication({ ...application, status: "rejected", adminMessages: {} });
    const saved = await store.getApplication(application.id);
    assert.equal(saved?.status, "rejected");
    assert.deepEqual(saved?.adminMessages, { "1": 100 });
  });

  it("удаляет сессии и заявки", async () => {
    const store = new FileStore(path.join(createTempDir(), "state.json"), fixedNow);
    await store.setSession(10, "nickname", {});
    await store.deleteSession(10);
    assert.equal(await store.getSession(10), undefined);

    const created = await store.createApplication({ userId: 10, chatId: 10, form });
    await store.deleteApplication(created.id);
    assert.equal(await store.getApplication(created.id), undefined);
    assert.deepEqual(await store.listApplications(), []);
  });

  it("не молча перезаписывает повреждённый файл данных", () => {
    const file = path.join(createTempDir(), "state.json");
    fs.writeFileSync(file, "{broken json", "utf8");
    assert.throws(() => new FileStore(file), /повреждён/);
    assert.equal(fs.readFileSync(file, "utf8"), "{broken json");
  });

  it("отклоняет файл с неподдерживаемой структурой", () => {
    const file = path.join(createTempDir(), "state.json");
    fs.writeFileSync(file, JSON.stringify({ version: 2, nextId: 1, applications: {}, sessions: {} }), "utf8");
    assert.throws(() => new FileStore(file), /неподдерживаемый формат/);
  });
});
