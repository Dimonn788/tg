import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createBot } from "../src/bot.js";
import { WhitelistCommandError } from "../src/rcon.js";
import {
  ADMIN_ONE_ID,
  ADMIN_TWO_ID,
  FakeTelegram,
  FakeWhitelist,
  UpdateFactory,
  USER_ID,
  USER_TWO_ID,
  adminCardFor,
  adminOne,
  adminTwo,
  createTestStore,
  fillForm,
  makeConfig,
  reachRulesStep,
  secondUser,
  silentLogger,
  submitApplication,
  testUser,
} from "./helpers.js";

async function createWorld(whitelist = new FakeWhitelist()) {
  const store = createTestStore(() => new Date("2026-12-19T12:00:00.000Z"));
  const telegram = new FakeTelegram();
  const config = makeConfig();
  const bot = createBot(config, {
    store,
    whitelist,
    logger: silentLogger,
    now: () => new Date("2026-12-19T12:05:00.000Z"),
  });
  telegram.install(bot);
  await bot.init();
  const updates = new UpdateFactory(telegram, bot);
  return { store, telegram, config, bot, updates, whitelist };
}

function countOccurrences(texts: Array<string | undefined>, needle: string): number {
  return texts.filter((text) => text?.includes(needle)).length;
}

describe("Бот: полный сценарий заявки", () => {
  it("отправляет анкету обоим администраторам, принимает по RCON и уведомляет игрока", async () => {
    const { store, telegram, updates, whitelist } = await createWorld();

    const { applicationId } = await submitApplication(updates, telegram, testUser);
    assert.equal(applicationId, 1);
    assert.deepEqual(whitelist.calls, []);

    const saved = (await store.getApplication(1));
    assert.equal(saved?.status, "pending");
    assert.deepEqual(saved?.form, {
      nickname: "Alex_2026",
      realName: "Алекс",
      age: 17,
      adequate: true,
      adequacy: 7,
      tgUsername: "@alex_tg",
      rulesAccepted: true,
    });
    assert.equal(saved?.telegramUsername, "alex_tg");

    const submittedText = telegram.lastMessage(USER_ID).text ?? "";
    assert.match(submittedText, /Заявка №1 отправлена администрации/);

    const cardOne = adminCardFor(telegram, ADMIN_ONE_ID, 1);
    const cardTwo = adminCardFor(telegram, ADMIN_TWO_ID, 1);
    for (const card of [cardOne, cardTwo]) {
      assert.match(card.text ?? "", /Новая заявка №1/);
      assert.match(card.text ?? "", /<code>Alex_2026<\/code>/);
      assert.match(card.text ?? "", /Алекс/);
      assert.match(card.text ?? "", /17/);
      assert.match(card.text ?? "", /Да/);
      assert.match(card.text ?? "", /7\/10/);
      assert.match(card.text ?? "", /@alex_tg/);
      assert.match(card.text ?? "", /С правилами ознакомлен/);
      assert.match(card.text ?? "", /https:\/\/horiz4nrules\.layero\.app\//);
      assert.match(card.text ?? "", /555001/);
      assert.match(card.text ?? "", /tg:\/\/user\?id=555001/);
      assert.deepEqual(
        telegram.buttons(card).map((button) => button.callback_data),
        ["decide:accept:1", "decide:reject:1"],
      );
    }

    await updates.clickButton(adminOne, cardOne, "decide:accept:1");

    assert.deepEqual(whitelist.calls, ["Alex_2026"]);
    const accepted = (await store.getApplication(1));
    assert.equal(accepted?.status, "accepted");
    assert.equal(accepted?.decidedBy, ADMIN_ONE_ID);
    assert.equal(accepted?.decidedByName, "Владелец");
    assert.match(accepted?.rconResponse ?? "", /Added Alex_2026 to the whitelist/);

    for (const card of [cardOne, cardTwo]) {
      assert.match(card.text ?? "", /Заявка №1 принята/);
      assert.match(card.text ?? "", /Ответ RCON/);
      assert.match(card.text ?? "", /Added Alex_2026 to the whitelist/);
      assert.deepEqual(telegram.buttons(card), []);
    }

    const userTexts = telegram.messagesOf(USER_ID).map((message) => message.text);
    assert.equal(countOccurrences(userTexts, "отправлена администрации"), 1);
    assert.equal(countOccurrences(userTexts, "Ваша заявка одобрена!"), 1);
    assert.match(telegram.lastMessage(USER_ID).text ?? "", /Alex_2026/);
    assert.match(telegram.lastMessage(USER_ID).text ?? "", /moscow-3\.cloudblaze\.org:20843/);
    assert.equal(telegram.callbackAnswers.at(-1)?.text, "Принимаю заявку…");

    // Второй администратор нажимает кнопку на устаревшей карточке: RCON не вызывается повторно.
    await updates.clickRaw(adminTwo, cardTwo, "decide:accept:1");
    assert.deepEqual(whitelist.calls, ["Alex_2026"]);
    assert.equal((await store.getApplication(1))?.decidedBy, ADMIN_ONE_ID);
    assert.equal(countOccurrences(userTexts, "Ваша заявка одобрена!"), 1);
    assert.match(cardOne.text ?? "", /Заявка №1 принята/);
    assert.match(cardTwo.text ?? "", /Заявка №1 принята/);

    await updates.sendText(testUser, "/start");
    assert.match(telegram.lastMessage(USER_ID).text ?? "", /уже одобрена/);
    assert.equal((await store.getSession(USER_ID)), undefined);
  });

  it("при отклонении уведомляет игрока и позволяет подать заново", async () => {
    const { store, telegram, updates, whitelist } = await createWorld();

    const { applicationId } = await submitApplication(updates, telegram, secondUser, {
      nickname: "Maria_2026",
      realName: "Мария",
      age: "15",
      adequateCallback: "form:adequate:no",
      ratingCallback: "form:rating:5",
      tgUsername: "@maria_tg",
    });
    assert.equal(applicationId, 1);

    const cardOne = adminCardFor(telegram, ADMIN_ONE_ID, 1);
    const cardTwo = adminCardFor(telegram, ADMIN_TWO_ID, 1);
    assert.match(cardTwo.text ?? "", /Нет/);
    assert.match(cardTwo.text ?? "", /5\/10/);
    assert.match(cardTwo.text ?? "", /@maria_tg/);
    assert.match(cardTwo.text ?? "", /555002/);

    await updates.clickButton(adminTwo, cardTwo, "decide:reject:1");

    assert.deepEqual(whitelist.calls, []);
    const rejected = (await store.getApplication(1));
    assert.equal(rejected?.status, "rejected");
    assert.equal(rejected?.decidedBy, ADMIN_TWO_ID);
    assert.equal(rejected?.decidedByName, "Помощник");

    for (const card of [cardOne, cardTwo]) {
      assert.match(card.text ?? "", /Заявка №1 отклонена/);
      assert.deepEqual(telegram.buttons(card), []);
    }

    const rejectionMessage = telegram.lastMessage(USER_TWO_ID);
    assert.match(rejectionMessage.text ?? "", /Ваша заявка была отклонена\./);
    assert.equal(telegram.findButton(rejectionMessage, "form:new")?.text, "Подать заново");

    await updates.clickButton(secondUser, rejectionMessage, "form:new");
    assert.equal(telegram.findButton(rejectionMessage, "form:new"), undefined);
    assert.match(telegram.lastMessage(USER_TWO_ID).text ?? "", /Ваш никнейм/);
    assert.equal((await store.getSession(USER_TWO_ID))?.step, "nickname");

    // Повторная заявка с тем же никнеймом допустима после отказа.
    const second = await submitApplication(updates, telegram, secondUser, {
      nickname: "Maria_2026",
      realName: "Мария",
      age: "15",
      adequateCallback: "form:adequate:no",
      ratingCallback: "form:rating:5",
      tgUsername: "@maria_tg",
    });
    assert.equal(second.applicationId, 2);
    assert.equal((await store.getApplication(2))?.status, "pending");
    assert.deepEqual(whitelist.calls, []);
  });

  it("не даёт отправить вторую заявку с тем же никнеймом", async () => {
    const { store, telegram, updates } = await createWorld();

    await submitApplication(updates, telegram, testUser);
    const adminMessagesBefore = telegram.messagesOf(ADMIN_ONE_ID).length;

    const summary = await fillForm(updates, telegram, secondUser, {
      nickname: "alex_2026",
      realName: "Мария",
      age: "16",
      ratingCallback: "form:rating:9",
      tgUsername: "@maria_tg",
    });
    await updates.clickButton(secondUser, summary, "form:submit");

    assert.equal((await store.listApplications()).length, 1);
    assert.equal((await store.getApplication(1))?.userId, USER_ID);
    assert.equal((await store.getSession(USER_TWO_ID))?.step, "nickname");
    assert.match(summary.text ?? "", /уже используется в заявке №1/);
    assert.match(summary.text ?? "", /Укажите другой никнейм/);
    const lastAnswer = telegram.callbackAnswers.at(-1);
    assert.equal(lastAnswer?.show_alert, true);
    assert.match(lastAnswer?.text ?? "", /никнейм уже используется/);
    assert.equal(telegram.messagesOf(ADMIN_ONE_ID).length, adminMessagesBefore);
    assert.equal(
      telegram.messagesOf(USER_TWO_ID).some((message) => message.text?.includes("отправлена администрации")),
      false,
    );
  });

  it("при ошибке RCON оставляет карточку активной и даёт администратору повторить", async () => {
    const whitelist = new FakeWhitelist();
    whitelist.queueFailure(
      new WhitelistCommandError("Сервер не подтвердил добавление в вайтлист. Ответ: Unknown or incomplete command"),
    );
    const { store, telegram, updates } = await createWorld(whitelist);

    await submitApplication(updates, telegram, testUser);
    const cardOne = adminCardFor(telegram, ADMIN_ONE_ID, 1);

    await updates.clickButton(adminOne, cardOne, "decide:accept:1");

    assert.deepEqual(whitelist.calls, ["Alex_2026"]);
    assert.equal((await store.getApplication(1))?.status, "pending");
    assert.equal((await store.getApplication(1))?.decidedBy, undefined);
    assert.ok(telegram.findButton(cardOne, "decide:accept:1"), "кнопка «Принять» должна остаться");
    assert.match(cardOne.text ?? "", /Новая заявка №1/);

    const failureNotice = telegram.lastMessage(ADMIN_ONE_ID);
    assert.match(failureNotice.text ?? "", /Не удалось принять заявку №1/);
    assert.match(failureNotice.text ?? "", /Unknown or incomplete command/);
    assert.match(failureNotice.text ?? "", /осталась в ожидании/);
    assert.equal(
      telegram.messagesOf(USER_ID).some((message) => message.text?.includes("Ваша заявка одобрена")),
      false,
    );

    await updates.clickButton(adminOne, cardOne, "decide:accept:1");

    assert.deepEqual(whitelist.calls, ["Alex_2026", "Alex_2026"]);
    assert.equal((await store.getApplication(1))?.status, "accepted");
    assert.match(cardOne.text ?? "", /Заявка №1 принята/);
    assert.deepEqual(telegram.buttons(cardOne), []);
    assert.match(telegram.lastMessage(USER_ID).text ?? "", /Ваша заявка одобрена!/);
  });

  it("объясняет администратору, что сервер не нашёл аккаунт Minecraft, и не путает это с ошибкой RCON", async () => {
    const whitelist = new FakeWhitelist();
    whitelist.queueFailure(
      new WhitelistCommandError(
        "Сервер не нашёл такой аккаунт Minecraft (проверьте никнейм и лицензию). Ответ: That player does not exist",
        "player_not_found",
      ),
    );
    const { store, telegram, updates } = await createWorld(whitelist);

    await submitApplication(updates, telegram, testUser, { nickname: "NoSuchAcc_2026" });
    const cardOne = adminCardFor(telegram, ADMIN_ONE_ID, 1);
    await updates.clickButton(adminOne, cardOne, "decide:accept:1");

    const notice = telegram.lastMessage(ADMIN_ONE_ID);
    assert.match(notice.text ?? "", /Не удалось принять заявку №1/);
    assert.match(notice.text ?? "", /That player does not exist/);
    assert.match(notice.text ?? "", /не нашёл такой аккаунт Minecraft/);
    assert.match(notice.text ?? "", /Отклоните заявку/);
    assert.equal((await store.getApplication(1))?.status, "pending");
    assert.ok(telegram.findButton(cardOne, "decide:accept:1"));
  });

  it("не выдаёт права администратора обычному пользователю и доставляет заявку, когда второй админ запустил бота позже", async () => {
    const { store, telegram, updates, whitelist } = await createWorld();

    // Помощник ещё не нажимал «Запустить» у бота, поэтому Telegram не даёт отправить ему сообщение.
    telegram.blockedChats.add(ADMIN_TWO_ID);
    await submitApplication(updates, telegram, testUser);

    assert.equal((await store.getApplication(1))?.status, "pending");
    assert.deepEqual(Object.keys((await store.getApplication(1))?.adminMessages ?? {}), [String(ADMIN_ONE_ID)]);
    assert.equal(telegram.messagesOf(ADMIN_TWO_ID).length, 0);

    const cardOne = adminCardFor(telegram, ADMIN_ONE_ID, 1);
    await updates.clickRaw(secondUser, cardOne, "decide:accept:1");

    assert.deepEqual(whitelist.calls, []);
    assert.equal((await store.getApplication(1))?.status, "pending");
    assert.equal(telegram.callbackAnswers.at(-1)?.show_alert, true);
    assert.match(telegram.callbackAnswers.at(-1)?.text ?? "", /Недостаточно прав/);
    assert.ok(telegram.findButton(cardOne, "decide:accept:1"));

    // Помощник запускает бота — и получает карточку ожидающей заявки.
    telegram.blockedChats.delete(ADMIN_TWO_ID);
    await updates.sendText(adminTwo, "/start");

    const cardTwo = adminCardFor(telegram, ADMIN_TWO_ID, 1);
    assert.match(cardTwo.text ?? "", /Новая заявка №1/);
    assert.deepEqual(
      telegram.buttons(cardTwo).map((button) => button.callback_data),
      ["decide:accept:1", "decide:reject:1"],
    );
    assert.deepEqual(
      Object.keys((await store.getApplication(1))?.adminMessages ?? {}).sort(),
      [String(ADMIN_ONE_ID), String(ADMIN_TWO_ID)].sort(),
    );

    await updates.clickButton(adminTwo, cardTwo, "decide:accept:1");
    assert.equal((await store.getApplication(1))?.decidedBy, ADMIN_TWO_ID);
    assert.deepEqual(whitelist.calls, ["Alex_2026"]);
  });

  it("спрашивает про ознакомление с правилами со ссылкой и не пускает дальше без согласия", async () => {
    const { store, telegram, updates } = await createWorld();

    const rulesQuestion = await reachRulesStep(updates, telegram, testUser);
    assert.equal((await store.getSession(USER_ID))?.step, "rules");
    assert.match(rulesQuestion.text ?? "", /Ознакомились с правилами сервера\?/);
    assert.match(rulesQuestion.text ?? "", /https:\/\/horiz4nrules\.layero\.app\//);
    const buttons = telegram.buttons(rulesQuestion);
    assert.ok(buttons.some((button) => button.url === "https://horiz4nrules.layero.app/" && /Открыть правила/.test(button.text)));
    assert.ok(buttons.some((button) => button.callback_data === "form:rules:yes"));
    assert.ok(buttons.some((button) => button.callback_data === "form:rules:no"));

    await updates.clickButton(testUser, rulesQuestion, "form:rules:no");
    assert.equal((await store.getSession(USER_ID))?.step, "rules");
    assert.equal(telegram.findButton(rulesQuestion, "form:submit"), undefined);
    assert.equal(telegram.callbackAnswers.at(-1)?.show_alert, true);
    assert.match(telegram.callbackAnswers.at(-1)?.text ?? "", /Без ознакомления с правилами/);
    assert.ok(telegram.findButton(rulesQuestion, "form:rules:yes"));

    await updates.clickButton(testUser, rulesQuestion, "form:rules:yes");
    const summary = telegram.lastMessage(USER_ID);
    assert.equal((await store.getSession(USER_ID))?.step, "confirm");
    assert.equal((await store.getSession(USER_ID))?.draft.rulesAccepted, true);
    assert.ok(telegram.findButton(summary, "form:submit"));
    assert.match(summary.text ?? "", /Ознакомились с правилами\?:/);
    assert.match(summary.text ?? "", /https:\/\/horiz4nrules\.layero\.app\//);
  });

  it("проверяет ответы, поддерживает отмену и статус", async () => {
    const { store, telegram, updates } = await createWorld();

    await updates.sendText(testUser, "/start");
    await updates.sendText(testUser, "Алекс");
    assert.equal((await store.getSession(USER_ID))?.step, "nickname");
    assert.match(telegram.lastMessage(USER_ID).text ?? "", /Никнейм должен состоять/);

    await updates.sendText(testUser, "/status");
    assert.match(telegram.lastMessage(USER_ID).text ?? "", /У вас пока нет заявок/);

    await updates.sendText(testUser, "Alex_2026");
    assert.equal((await store.getSession(USER_ID))?.step, "real_name");

    await updates.sendText(testUser, "/cancel");
    assert.equal((await store.getSession(USER_ID)), undefined);
    assert.match(telegram.lastMessage(USER_ID).text ?? "", /Заполнение анкеты отменено/);

    await updates.sendText(testUser, "просто текст");
    assert.match(telegram.lastMessage(USER_ID).text ?? "", /отправьте \/start/);
  });
});
