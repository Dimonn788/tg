import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ApplicationService } from "../src/applications.js";
import { WhitelistCommandError, type WhitelistResult } from "../src/rcon.js";
import type { ApplicationForm } from "../src/store.js";
import { FakeWhitelist, createTestStore } from "./helpers.js";

const form: ApplicationForm = {
  nickname: "Alex_2026",
  realName: "Алекс",
  age: 17,
  adequate: true,
  adequacy: 7,
  tgUsername: "@alex_tg",
  rulesAccepted: true,
};

const admin = { id: 8007364621, name: "Владелец" };

async function setup(whitelist: FakeWhitelist) {
  const store = createTestStore(() => new Date("2026-12-19T12:00:00.000Z"));
  const application = await store.createApplication({ userId: 555001, chatId: 555001, form });
  const service = new ApplicationService(store, whitelist, () => new Date("2026-12-19T12:05:00.000Z"));
  return { store, application, service };
}

describe("ApplicationService", () => {
  it("при принятии вызывает whitelist add и сохраняет результат RCON", async () => {
    const whitelist = new FakeWhitelist();
    const { store, application, service } = await setup(whitelist);

    const result = await service.decide(application.id, "accept", admin);

    assert.equal(result.ok, true);
    assert.deepEqual(whitelist.calls, ["Alex_2026"]);
    const saved = await store.getApplication(application.id);
    assert.equal(saved?.status, "accepted");
    assert.equal(saved?.decidedBy, admin.id);
    assert.equal(saved?.decidedByName, admin.name);
    assert.equal(saved?.decidedAt, "2026-12-19T12:05:00.000Z");
    assert.match(saved?.rconResponse ?? "", /Added Alex_2026 to the whitelist/);
    assert.equal(saved?.alreadyWhitelisted, false);
  });

  it("при отклонении не обращается к RCON", async () => {
    const whitelist = new FakeWhitelist();
    const { store, application, service } = await setup(whitelist);

    const result = await service.decide(application.id, "reject", admin);

    assert.equal(result.ok, true);
    assert.deepEqual(whitelist.calls, []);
    const saved = await store.getApplication(application.id);
    assert.equal(saved?.status, "rejected");
    assert.equal(saved?.decidedBy, admin.id);
  });

  it("при ошибке RCON оставляет заявку в ожидании и позволяет повторить попытку", async () => {
    const whitelist = new FakeWhitelist();
    whitelist.queueFailure(new WhitelistCommandError("Сервер не подтвердил добавление в вайтлист."));
    const { store, application, service } = await setup(whitelist);

    const failed = await service.decide(application.id, "accept", admin);
    assert.equal(failed.ok, false);
    if (!failed.ok) {
      assert.equal(failed.code, "rcon_failed");
      assert.equal(failed.failureKind, "rejected");
      assert.match(failed.message, /не подтвердил/);
    }
    const afterFailure = await store.getApplication(application.id);
    assert.equal(afterFailure?.status, "pending");
    assert.equal(afterFailure?.decidedBy, undefined);

    const retried = await service.decide(application.id, "accept", admin);
    assert.equal(retried.ok, true);
    assert.equal((await store.getApplication(application.id))?.status, "accepted");
    assert.equal(whitelist.calls.length, 2);
  });

  it("различает «игрок не найден» и ошибку RCON, оставляя заявку в ожидании", async () => {
    const whitelist = new FakeWhitelist();
    whitelist.queueFailure(new WhitelistCommandError("Сервер не нашёл такой аккаунт Minecraft. Ответ: That player does not exist", "player_not_found"));
    const { store, application, service } = await setup(whitelist);

    const failed = await service.decide(application.id, "accept", admin);
    assert.equal(failed.ok, false);
    if (!failed.ok) {
      assert.equal(failed.code, "rcon_failed");
      assert.equal(failed.failureKind, "player_not_found");
      assert.match(failed.message, /That player does not exist/);
    }
    assert.equal((await store.getApplication(application.id))?.status, "pending");
  });

  it("не выполняет решение повторно для уже рассмотренной заявки", async () => {
    const whitelist = new FakeWhitelist();
    const { application, service } = await setup(whitelist);
    await service.decide(application.id, "accept", admin);

    const second = await service.decide(application.id, "reject", admin);
    assert.equal(second.ok, false);
    if (!second.ok) {
      assert.equal(second.code, "already_decided");
      assert.equal(second.application?.status, "accepted");
    }
    assert.equal(whitelist.calls.length, 1);
  });

  it("не запускает второе решение, пока первое ждёт ответа RCON", async () => {
    let resolveRcon: ((value: WhitelistResult) => void) | undefined;
    const whitelist = new FakeWhitelist(
      () =>
        new Promise<WhitelistResult>((resolve) => {
          resolveRcon = resolve;
        }),
    );
    const { store, application, service } = await setup(whitelist);

    const first = service.decide(application.id, "accept", admin);
    await Promise.resolve();
    const second = await service.decide(application.id, "reject", { id: 8606225283, name: "Помощник" });
    assert.equal(second.ok, false);
    if (!second.ok) assert.equal(second.code, "in_progress");

    resolveRcon?.({ response: "Added Alex_2026 to the whitelist", alreadyWhitelisted: false });
    const firstResult = await first;
    assert.equal(firstResult.ok, true);
    const saved = await store.getApplication(application.id);
    assert.equal(saved?.status, "accepted");
    assert.equal(saved?.decidedBy, admin.id);
  });

  it("возвращает not_found для несуществующей заявки", async () => {
    const { service } = await setup(new FakeWhitelist());
    const result = await service.decide(999, "accept", admin);
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.code, "not_found");
  });

  it("сохраняет пометку alreadyWhitelisted, если игрок уже был в вайтлисте", async () => {
    const whitelist = new FakeWhitelist(async () => ({
      response: "Player is already whitelisted",
      alreadyWhitelisted: true,
    }));
    const { store, application, service } = await setup(whitelist);
    const result = await service.decide(application.id, "accept", admin);
    assert.equal(result.ok, true);
    if (result.ok) assert.equal(result.alreadyWhitelisted, true);
    assert.equal((await store.getApplication(application.id))?.alreadyWhitelisted, true);
  });
});
