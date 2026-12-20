import { Bot, GrammyError, InlineKeyboard, type Api, type Context } from "grammy";
import type { User } from "grammy/types";
import { ApplicationService } from "./applications.js";
import type { AppConfig } from "./config.js";
import type { WhitelistGateway } from "./rcon.js";
import { StoreConflictError, type Application, type Draft, type Store } from "./store.js";
import {
  ADMIN_DELIVERY_FAILED_TEXT,
  BUTTONS_ONLY_HINT,
  CANCEL_TEXT,
  CONFIRM_BUTTONS_HINT,
  HELP_TEXT,
  NO_SESSION_TEXT,
  NON_TEXT_HINT,
  REJECTED_USER_TEXT,
  RULES_URL,
  UNKNOWN_COMMAND_TEXT,
  WELCOME_INTRO,
  escapeHtml,
  formatUserDisplay,
  isDraftComplete,
  renderAdequateAnswer,
  renderAdminApplication,
  renderAlreadyAcceptedUser,
  renderApprovedUser,
  renderPendingUser,
  renderQuestion,
  renderRatingAnswer,
  renderRconFailure,
  renderRulesAnswer,
  renderStatus,
  renderSummary,
} from "./texts.js";
import {
  validateAge,
  validateNickname,
  validateRealName,
  validateTelegramUsername,
} from "./validation.js";

export interface Logger {
  info(message: string): void;
  warn(message: string): void;
  error(message: string): void;
}

export const consoleLogger: Logger = {
  info: (message) => console.log(message),
  warn: (message) => console.warn(message),
  error: (message) => console.error(message),
};

export interface BotDependencies {
  store: Store;
  whitelist: WhitelistGateway;
  logger?: Logger;
  now?: () => Date;
}

type Keyboard = InlineKeyboard;

function adequateKeyboard(): Keyboard {
  return new InlineKeyboard().text("Да", "form:adequate:yes").text("Нет", "form:adequate:no");
}

function rulesKeyboard(): Keyboard {
  return new InlineKeyboard()
    .url("📖 Открыть правила", RULES_URL)
    .row()
    .text("✅ Да, ознакомился", "form:rules:yes")
    .text("Нет", "form:rules:no");
}

function ratingKeyboard(): Keyboard {
  const keyboard = new InlineKeyboard();
  for (let rating = 1; rating <= 10; rating += 1) {
    keyboard.text(String(rating), `form:rating:${rating}`);
    if (rating === 5) keyboard.row();
  }
  return keyboard;
}

function confirmKeyboard(): Keyboard {
  return new InlineKeyboard()
    .text("✅ Отправить", "form:submit")
    .row()
    .text("✏️ Заполнить заново", "form:restart")
    .text("Отмена", "form:cancel");
}

function reapplyKeyboard(): Keyboard {
  return new InlineKeyboard().text("Подать заново", "form:new");
}

function adminKeyboard(applicationId: number): Keyboard {
  return new InlineKeyboard()
    .text("✅ Принять", `decide:accept:${applicationId}`)
    .text("❌ Отклонить", `decide:reject:${applicationId}`);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isNotModified(error: unknown): boolean {
  return error instanceof GrammyError && error.description.toLowerCase().includes("message is not modified");
}

async function answerCallback(ctx: Context, text: string, showAlert = false): Promise<void> {
  try {
    await ctx.answerCallbackQuery({ text, ...(showAlert ? { show_alert: true } : {}) });
  } catch {
    // The callback query may already be too old; nothing useful can be done about it.
  }
}

async function editCard(
  api: Api,
  chatId: number,
  messageId: number,
  text: string,
  keyboard: Keyboard | undefined,
  logger: Logger,
): Promise<boolean> {
  try {
    await api.editMessageText(chatId, messageId, text, {
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
      reply_markup: keyboard ?? new InlineKeyboard(),
    });
    return true;
  } catch (error) {
    if (isNotModified(error)) return true;
    logger.warn(`Не удалось обновить сообщение ${chatId}/${messageId}: ${errorMessage(error)}`);
    return false;
  }
}

async function sendHtml(
  api: Api,
  chatId: number,
  text: string,
  keyboard: Keyboard | undefined,
  logger: Logger,
  context: string,
): Promise<number | undefined> {
  try {
    const message = await api.sendMessage(chatId, text, {
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
      ...(keyboard ? { reply_markup: keyboard } : {}),
    });
    return message.message_id;
  } catch (error) {
    logger.warn(`[${context}] Не удалось отправить сообщение в чат ${chatId}: ${errorMessage(error)}`);
    return undefined;
  }
}

export function createBot(config: AppConfig, deps: BotDependencies): Bot {
  const { store, whitelist } = deps;
  const logger = deps.logger ?? consoleLogger;
  const now = deps.now ?? (() => new Date());
  const adminIds = new Set(config.adminIds);
  const service = new ApplicationService(store, whitelist, now);
  const bot = new Bot(config.botToken);

  async function findApplicationBlocker(
    userId: number,
  ): Promise<
    { kind: "pending"; application: Application } | { kind: "accepted"; application: Application } | undefined
  > {
    const pending = await store.findPendingByUser(userId);
    if (pending) return { kind: "pending", application: pending };
    const latest = await store.findLatestByUser(userId);
    if (latest?.status === "accepted") return { kind: "accepted", application: latest };
    return undefined;
  }

  async function beginNewForm(api: Api, chatId: number, userId: number): Promise<void> {
    await store.setSession(userId, "nickname", {});
    await sendHtml(api, chatId, `${WELCOME_INTRO}\n\n${renderQuestion("nickname")}`, undefined, logger, "start");
  }

  async function deliverPendingToAdmin(api: Api, adminId: number): Promise<void> {
    for (const summary of await store.listApplications()) {
      if (summary.status !== "pending") continue;
      let application = await store.getApplication(summary.id);
      if (!application || application.status !== "pending") continue;
      if (application.adminMessages[String(adminId)]) continue;

      const messageId = await sendHtml(
        api,
        adminId,
        renderAdminApplication(application),
        adminKeyboard(application.id),
        logger,
        "admin-delivery",
      );
      if (messageId === undefined) continue;

      application = await store.getApplication(application.id);
      if (!application) continue;
      if (application.status === "pending") {
        application.adminMessages = { ...application.adminMessages, [String(adminId)]: messageId };
        await store.saveApplication(application);
      } else {
        await editCard(api, adminId, messageId, renderAdminApplication(application), undefined, logger);
      }
    }
  }

  async function notifyAdmins(api: Api, application: Application): Promise<number> {
    let delivered = 0;
    for (const adminId of config.adminIds) {
      let current = await store.getApplication(application.id);
      if (!current) break;
      const keyboard = current.status === "pending" ? adminKeyboard(current.id) : undefined;
      const messageId = await sendHtml(
        api,
        adminId,
        renderAdminApplication(current),
        keyboard,
        logger,
        "admin-delivery",
      );
      if (messageId === undefined) continue;
      delivered += 1;

      current = await store.getApplication(current.id);
      if (!current) break;
      if (current.status === "pending") {
        current.adminMessages = { ...current.adminMessages, [String(adminId)]: messageId };
        await store.saveApplication(current);
      } else {
        await editCard(api, adminId, messageId, renderAdminApplication(current), undefined, logger);
      }
    }
    return delivered;
  }

  async function syncAdminMessages(
    api: Api,
    application: Application,
    extraTargets: Array<{ chatId: number; messageId: number }> = [],
  ): Promise<void> {
    const targets = new Map<string, { chatId: number; messageId: number }>();
    for (const [adminId, messageId] of Object.entries(application.adminMessages)) {
      targets.set(`${adminId}:${messageId}`, { chatId: Number(adminId), messageId });
    }
    for (const target of extraTargets) {
      targets.set(`${target.chatId}:${target.messageId}`, target);
    }

    const text = renderAdminApplication(application);
    await Promise.all(
      [...targets.values()].map((target) =>
        editCard(api, target.chatId, target.messageId, text, undefined, logger),
      ),
    );
  }

  // Only private chats are supported: applications and admin buttons must not appear in groups.
  bot.use(async (ctx, next) => {
    if (ctx.chat && ctx.chat.type !== "private") {
      if (ctx.callbackQuery) {
        await answerCallback(ctx, "Откройте бота в личных сообщениях.");
      } else if (ctx.message?.text?.startsWith("/")) {
        await ctx.reply("Заявки принимаются только в личных сообщениях с ботом.").catch(() => undefined);
      }
      return;
    }
    await next();
  });

  bot.command("start", async (ctx) => {
    const from = ctx.from;
    const chat = ctx.chat;
    if (!from || !chat) return;

    const blocker = await findApplicationBlocker(from.id);
    if (blocker?.kind === "pending") {
      await sendHtml(ctx.api, chat.id, renderPendingUser(blocker.application), undefined, logger, "start");
    } else if (blocker?.kind === "accepted") {
      await sendHtml(
        ctx.api,
        chat.id,
        renderAlreadyAcceptedUser(blocker.application, config.serverAddress),
        undefined,
        logger,
        "start",
      );
    } else {
      await beginNewForm(ctx.api, chat.id, from.id);
    }

    if (adminIds.has(from.id)) {
      await deliverPendingToAdmin(ctx.api, from.id);
    }
  });

  bot.command("cancel", async (ctx) => {
    const from = ctx.from;
    const chat = ctx.chat;
    if (!from || !chat) return;
    await store.deleteSession(from.id);
    await sendHtml(ctx.api, chat.id, CANCEL_TEXT, undefined, logger, "cancel");
  });

  bot.command("status", async (ctx) => {
    const from = ctx.from;
    const chat = ctx.chat;
    if (!from || !chat) return;
    const latest = await store.findLatestByUser(from.id);
    await sendHtml(ctx.api, chat.id, renderStatus(latest, config.serverAddress), undefined, logger, "status");
  });

  bot.command("help", async (ctx) => {
    const chat = ctx.chat;
    if (!chat) return;
    await sendHtml(ctx.api, chat.id, HELP_TEXT, undefined, logger, "help");
  });

  bot.on("callback_query:data", async (ctx) => {
    const from = ctx.from;
    const message = ctx.callbackQuery.message;
    if (!from || !message) {
      await answerCallback(ctx, "Не удалось обработать кнопку. Попробуйте ещё раз.");
      return;
    }
    const chatId = from.id;
    const messageId = message.message_id;
    const data = ctx.callbackQuery.data;

    if (data.startsWith("decide:")) {
      if (!adminIds.has(from.id)) {
        await answerCallback(ctx, "Недостаточно прав. Эта кнопка доступна только администрации сервера.", true);
        return;
      }
      await handleDecisionCallback(ctx, data, from, chatId, messageId);
      return;
    }

    if (data.startsWith("form:")) {
      await handleFormCallback(ctx, data, from, chatId, messageId);
      return;
    }

    await answerCallback(ctx, "Кнопка устарела. Отправьте /start, чтобы начать заново.", true);
  });

  async function handleDecisionCallback(
    ctx: Context,
    data: string,
    admin: User,
    chatId: number,
    messageId: number,
  ): Promise<void> {
    const [, action, rawId] = data.split(":");
    const applicationId = Number(rawId);
    if ((action !== "accept" && action !== "reject") || !Number.isSafeInteger(applicationId) || applicationId <= 0) {
      await answerCallback(ctx, "Некорректная кнопка. Откройте заявку заново.", true);
      return;
    }

    await answerCallback(ctx, action === "accept" ? "Принимаю заявку…" : "Отклоняю заявку…");

    const result = await service.decide(applicationId, action, {
      id: admin.id,
      name: formatUserDisplay(admin),
    });

    if (!result.ok) {
      if (result.code === "rcon_failed") {
        await sendHtml(
          ctx.api,
          chatId,
          renderRconFailure(applicationId, result.message, result.failureKind),
          undefined,
          logger,
          "decision",
        );
        return;
      }
      if (result.code === "not_found") {
        await sendHtml(
          ctx.api,
          chatId,
          `Заявка №${applicationId} не найдена. Возможно, файл данных был очищен.`,
          undefined,
          logger,
          "decision",
        );
        return;
      }
      if (result.code === "in_progress") {
        await sendHtml(
          ctx.api,
          chatId,
          `⏳ Заявка №${applicationId} уже обрабатывается другим администратором. Подождите немного — карточка обновится автоматически.`,
          undefined,
          logger,
          "decision",
        );
        return;
      }
      if (result.application) {
        await syncAdminMessages(ctx.api, result.application, [{ chatId, messageId }]);
      }
      return;
    }

    const decided = result.application;
    await syncAdminMessages(ctx.api, decided, [{ chatId, messageId }]);

    let notified: boolean;
    if (action === "accept") {
      notified =
        (await sendHtml(
          ctx.api,
          decided.userId,
          renderApprovedUser(decided, config.serverAddress),
          undefined,
          logger,
          "user-notify",
        )) !== undefined;
    } else {
      notified =
        (await sendHtml(ctx.api, decided.userId, REJECTED_USER_TEXT, reapplyKeyboard(), logger, "user-notify")) !==
        undefined;
    }

    if (!notified) {
      await sendHtml(
        ctx.api,
        chatId,
        `ℹ️ Решение по заявке №${decided.id} сохранено, но уведомление игроку не доставлено: возможно, он заблокировал бота.`,
        undefined,
        logger,
        "decision",
      );
    }
  }

  async function handleFormCallback(
    ctx: Context,
    data: string,
    user: User,
    chatId: number,
    messageId: number,
  ): Promise<void> {
    const userId = user.id;

    if (data === "form:new") {
      const blocker = await findApplicationBlocker(userId);
      if (blocker?.kind === "pending") {
        await answerCallback(ctx, "У вас уже есть заявка на рассмотрении.", true);
        await editCard(ctx.api, chatId, messageId, renderPendingUser(blocker.application), undefined, logger);
        return;
      }
      if (blocker?.kind === "accepted") {
        await answerCallback(ctx, "Ваша заявка уже одобрена — повторно подавать её не нужно.", true);
        await editCard(
          ctx.api,
          chatId,
          messageId,
          renderAlreadyAcceptedUser(blocker.application, config.serverAddress),
          undefined,
          logger,
        );
        return;
      }
      await store.deleteSession(userId);
      await answerCallback(ctx, "Начинаем новую анкету.");
      await beginNewForm(ctx.api, chatId, userId);
      await editCard(
        ctx.api,
        chatId,
        messageId,
        "Начинаем новую анкету — вопросы пришлю следующими сообщениями.",
        undefined,
        logger,
      );
      return;
    }

    const session = await store.getSession(userId);
    if (!session) {
      await answerCallback(ctx, "Анкета не найдена. Отправьте /start, чтобы начать.", true);
      await editCard(
        ctx.api,
        chatId,
        messageId,
        "Эта анкета уже неактуальна. Чтобы начать новую, отправьте /start.",
        undefined,
        logger,
      );
      return;
    }

    if (data === "form:adequate:yes" || data === "form:adequate:no") {
      if (session.step !== "adequate") {
        await answerCallback(ctx, "Этот шаг уже пройден.", true);
        return;
      }
      const adequate = data.endsWith(":yes");
      const draft: Draft = { ...session.draft, adequate };
      await store.setSession(userId, "adequacy", draft);
      await answerCallback(ctx, adequate ? "Записано: Да" : "Записано: Нет");

      const text = `${renderAdequateAnswer(adequate)}\n\n${renderQuestion("adequacy")}`;
      const edited = await editCard(ctx.api, chatId, messageId, text, ratingKeyboard(), logger);
      if (!edited) await sendHtml(ctx.api, chatId, text, ratingKeyboard(), logger, "question");
      return;
    }

    if (data.startsWith("form:rating:")) {
      const rating = Number(data.slice("form:rating:".length));
      if (!Number.isInteger(rating) || rating < 1 || rating > 10) {
        await answerCallback(ctx, "Некорректная оценка. Выберите число от 1 до 10.", true);
        return;
      }
      if (session.step !== "adequacy") {
        await answerCallback(ctx, "Этот шаг уже пройден.", true);
        return;
      }
      const draft: Draft = { ...session.draft, adequacy: rating };
      await store.setSession(userId, "tg_username", draft);
      await answerCallback(ctx, `Записано: ${rating}/10`);

      const text = `${renderRatingAnswer(rating)}\n\n${renderQuestion("tg_username")}`;
      const edited = await editCard(ctx.api, chatId, messageId, text, undefined, logger);
      if (!edited) await sendHtml(ctx.api, chatId, text, undefined, logger, "question");
      return;
    }

    if (data === "form:rules:yes" || data === "form:rules:no") {
      if (session.step !== "rules") {
        await answerCallback(ctx, "Этот шаг уже пройден.", true);
        return;
      }
      if (data.endsWith(":no")) {
        await answerCallback(
          ctx,
          "Без ознакомления с правилами заявку отправить нельзя. Откройте правила по ссылке выше и нажмите «Да, ознакомился».",
          true,
        );
        return;
      }
      const draft: Draft = { ...session.draft, rulesAccepted: true };
      await store.setSession(userId, "confirm", draft);
      await answerCallback(ctx, "Отлично! Проверьте анкету перед отправкой.");

      const text = `${renderRulesAnswer(true)}\n\n${renderSummary(draft)}`;
      const edited = await editCard(ctx.api, chatId, messageId, text, confirmKeyboard(), logger);
      if (!edited) await sendHtml(ctx.api, chatId, text, confirmKeyboard(), logger, "summary");
      return;
    }

    if (data === "form:restart") {
      if (session.step !== "confirm") {
        await answerCallback(ctx, "Кнопка устарела. Отправьте /start, чтобы начать заново.", true);
        return;
      }
      await store.setSession(userId, "nickname", {});
      await answerCallback(ctx, "Заполняем заново.");
      const text = `<b>Анкета сброшена.</b>\n\n${renderQuestion("nickname")}`;
      const edited = await editCard(ctx.api, chatId, messageId, text, undefined, logger);
      if (!edited) await sendHtml(ctx.api, chatId, text, undefined, logger, "question");
      return;
    }

    if (data === "form:cancel") {
      await store.deleteSession(userId);
      await answerCallback(ctx, "Заполнение отменено.");
      await editCard(
        ctx.api,
        chatId,
        messageId,
        "<b>Заполнение анкеты отменено.</b>\n\nЧтобы начать заново, отправьте /start.",
        undefined,
        logger,
      );
      return;
    }

    if (data === "form:submit") {
      // Drafts created before the rules step was added do not have rulesAccepted yet.
      if (session.step === "confirm" && !isDraftComplete(session.draft)) {
        await store.setSession(userId, "rules", session.draft);
        await answerCallback(ctx, "Остался последний шаг: подтвердите, что ознакомились с правилами.", true);
        const text = renderQuestion("rules");
        const edited = await editCard(ctx.api, chatId, messageId, text, rulesKeyboard(), logger);
        if (!edited) await sendHtml(ctx.api, chatId, text, rulesKeyboard(), logger, "question");
        return;
      }
      if (session.step !== "confirm" || !isDraftComplete(session.draft)) {
        await answerCallback(ctx, "Анкета ещё не заполнена. Ответьте на вопросы по порядку.", true);
        return;
      }

      const blocker = await findApplicationBlocker(userId);
      if (blocker) {
        await store.deleteSession(userId);
        await answerCallback(
          ctx,
          blocker.kind === "pending" ? "У вас уже есть заявка на рассмотрении." : "Ваша заявка уже одобрена.",
          true,
        );
        const text =
          blocker.kind === "pending"
            ? renderPendingUser(blocker.application)
            : renderAlreadyAcceptedUser(blocker.application, config.serverAddress);
        await editCard(ctx.api, chatId, messageId, text, undefined, logger);
        return;
      }

      const conflict = await store.findActiveByNickname(session.draft.nickname);
      if (conflict) {
        await store.setSession(userId, "nickname", {});
        await answerCallback(
          ctx,
          "Этот никнейм уже используется в другой заявке. Укажите другой никнейм.",
          true,
        );
        const text = `⚠️ Никнейм <code>${escapeHtml(session.draft.nickname)}</code> уже используется в заявке №${conflict.id}. Укажите другой никнейм.\n\n${renderQuestion("nickname")}`;
        await editCard(ctx.api, chatId, messageId, text, undefined, logger);
        return;
      }

      const form = session.draft;
      let application: Application;
      try {
        application = await store.createApplication({
          userId,
          chatId,
          form,
          ...(user.username ? { telegramUsername: user.username } : {}),
        });
      } catch (error) {
        if (!(error instanceof StoreConflictError)) throw error;
        // Another submission for this user or nickname finished between our check and insert.
        if (error.reason === "user_pending") {
          await store.deleteSession(userId);
          await answerCallback(ctx, "У вас уже есть заявка на рассмотрении.", true);
          await editCard(ctx.api, chatId, messageId, renderPendingUser(error.existing), undefined, logger);
          return;
        }
        await store.setSession(userId, "nickname", {});
        await answerCallback(
          ctx,
          "Этот никнейм уже используется в другой заявке. Укажите другой никнейм.",
          true,
        );
        const text = `⚠️ Никнейм <code>${escapeHtml(form.nickname)}</code> уже используется в заявке №${error.existing.id}. Укажите другой никнейм.\n\n${renderQuestion("nickname")}`;
        await editCard(ctx.api, chatId, messageId, text, undefined, logger);
        return;
      }
      await store.deleteSession(userId);
      await answerCallback(ctx, "Отправляю заявку…");
      await editCard(
        ctx.api,
        chatId,
        messageId,
        `⏳ Отправляю заявку №${application.id} администрации…`,
        undefined,
        logger,
      );

      const delivered = await notifyAdmins(ctx.api, application);
      if (delivered === 0) {
        await store.deleteApplication(application.id);
        const edited = await editCard(ctx.api, chatId, messageId, ADMIN_DELIVERY_FAILED_TEXT, undefined, logger);
        if (!edited) await sendHtml(ctx.api, chatId, ADMIN_DELIVERY_FAILED_TEXT, undefined, logger, "submit");
        return;
      }

      const sentText = `✅ <b>Заявка №${application.id} отправлена администрации.</b>\n\nОжидайте решения — бот пришлёт уведомление в этот чат.`;
      // Edit the confirmation card in place: sending a new message as well would duplicate the text.
      const edited = await editCard(ctx.api, chatId, messageId, sentText, undefined, logger);
      if (!edited) await sendHtml(ctx.api, chatId, sentText, undefined, logger, "submit");
      return;
    }

    await answerCallback(ctx, "Кнопка устарела. Отправьте /start, чтобы начать заново.", true);
  }

  bot.on("message:text", async (ctx) => {
    const from = ctx.from;
    const chat = ctx.chat;
    const text = ctx.message.text;
    if (!from || !chat) return;

    if (text.startsWith("/")) {
      await sendHtml(ctx.api, chat.id, UNKNOWN_COMMAND_TEXT, undefined, logger, "unknown-command");
      return;
    }

    const session = await store.getSession(from.id);
    if (!session) {
      await sendHtml(ctx.api, chat.id, NO_SESSION_TEXT, undefined, logger, "text");
      return;
    }

    const draft = session.draft;
    switch (session.step) {
      case "nickname": {
        const result = validateNickname(text);
        if (!result.ok) {
          await sendHtml(
            ctx.api,
            chat.id,
            `⚠️ ${escapeHtml(result.error)}\n\n${renderQuestion("nickname")}`,
            undefined,
            logger,
            "text",
          );
          return;
        }
        await store.setSession(from.id, "real_name", { ...draft, nickname: result.value });
        await sendHtml(ctx.api, chat.id, renderQuestion("real_name"), undefined, logger, "question");
        return;
      }
      case "real_name": {
        const result = validateRealName(text);
        if (!result.ok) {
          await sendHtml(
            ctx.api,
            chat.id,
            `⚠️ ${escapeHtml(result.error)}\n\n${renderQuestion("real_name")}`,
            undefined,
            logger,
            "text",
          );
          return;
        }
        await store.setSession(from.id, "age", { ...draft, realName: result.value });
        await sendHtml(ctx.api, chat.id, renderQuestion("age"), undefined, logger, "question");
        return;
      }
      case "age": {
        const result = validateAge(text);
        if (!result.ok) {
          await sendHtml(
            ctx.api,
            chat.id,
            `⚠️ ${escapeHtml(result.error)}\n\n${renderQuestion("age")}`,
            undefined,
            logger,
            "text",
          );
          return;
        }
        await store.setSession(from.id, "adequate", { ...draft, age: result.value });
        await sendHtml(ctx.api, chat.id, renderQuestion("adequate"), adequateKeyboard(), logger, "question");
        return;
      }
      case "adequate":
        await sendHtml(
          ctx.api,
          chat.id,
          `${BUTTONS_ONLY_HINT}\n\n${renderQuestion("adequate")}`,
          adequateKeyboard(),
          logger,
          "text",
        );
        return;
      case "adequacy":
        await sendHtml(
          ctx.api,
          chat.id,
          `${BUTTONS_ONLY_HINT}\n\n${renderQuestion("adequacy")}`,
          ratingKeyboard(),
          logger,
          "text",
        );
        return;
      case "tg_username": {
        const result = validateTelegramUsername(text);
        if (!result.ok) {
          await sendHtml(
            ctx.api,
            chat.id,
            `⚠️ ${escapeHtml(result.error)}\n\n${renderQuestion("tg_username")}`,
            undefined,
            logger,
            "text",
          );
          return;
        }
        const nextDraft: Draft = { ...draft, tgUsername: result.value };
        await store.setSession(from.id, "rules", nextDraft);
        await sendHtml(ctx.api, chat.id, renderQuestion("rules"), rulesKeyboard(), logger, "question");
        return;
      }
      case "rules":
        await sendHtml(
          ctx.api,
          chat.id,
          `${BUTTONS_ONLY_HINT}\n\n${renderQuestion("rules")}`,
          rulesKeyboard(),
          logger,
          "text",
        );
        return;
      case "confirm":
        if (!isDraftComplete(draft)) {
          await store.setSession(from.id, "rules", draft);
          await sendHtml(ctx.api, chat.id, renderQuestion("rules"), rulesKeyboard(), logger, "question");
          return;
        }
        await sendHtml(
          ctx.api,
          chat.id,
          `${BUTTONS_ONLY_HINT}\n\n${renderSummary(draft)}`,
          confirmKeyboard(),
          logger,
          "text",
        );
        return;
    }
  });

  bot.on("message", async (ctx) => {
    const from = ctx.from;
    const chat = ctx.chat;
    if (!from || !chat) return;
    const session = await store.getSession(from.id);
    if (!session) {
      await sendHtml(ctx.api, chat.id, NO_SESSION_TEXT, undefined, logger, "non-text");
      return;
    }
    let hint = NON_TEXT_HINT;
    if (session.step === "adequate" || session.step === "adequacy" || session.step === "rules") hint = BUTTONS_ONLY_HINT;
    else if (session.step === "confirm") hint = CONFIRM_BUTTONS_HINT;
    await sendHtml(ctx.api, chat.id, hint, undefined, logger, "non-text");
  });

  bot.catch((error) => {
    logger.error(`Ошибка обработки обновления ${error.ctx.update.update_id}: ${errorMessage(error.error)}`);
  });

  return bot;
}
