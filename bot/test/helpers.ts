import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Bot } from "grammy";
import type { Update, User } from "grammy/types";
import type { AppConfig } from "../src/config.js";
import type { Logger } from "../src/bot.js";
import type { WhitelistGateway, WhitelistResult } from "../src/rcon.js";
import { FileStore } from "../src/store.js";

export const silentLogger: Logger = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

export const USER_ID = 555001;
export const USER_TWO_ID = 555002;
export const ADMIN_ONE_ID = 8007364621;
export const ADMIN_TWO_ID = 8606225283;

export const testUser: User = {
  id: USER_ID,
  is_bot: false,
  first_name: "Алекс",
  username: "alex_tg",
  language_code: "ru",
};

export const secondUser: User = {
  id: USER_TWO_ID,
  is_bot: false,
  first_name: "Мария",
  username: "maria_tg",
  language_code: "ru",
};

export const adminOne: User = {
  id: ADMIN_ONE_ID,
  is_bot: false,
  first_name: "Владелец",
  username: "owner",
  language_code: "ru",
};

export const adminTwo: User = {
  id: ADMIN_TWO_ID,
  is_bot: false,
  first_name: "Помощник",
  username: "helper",
  language_code: "ru",
};

export function makeConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    botToken: "123456:TEST_TOKEN_FOR_UNIT_TESTS_ONLY",
    adminIds: [ADMIN_ONE_ID, ADMIN_TWO_ID],
    rcon: {
      host: "rcon.test",
      port: 25575,
      password: "test-password",
      timeoutMs: 1000,
      addCommand: "whitelist add {nickname}",
    },
    serverAddress: "moscow-3.cloudblaze.org:20843",
    port: 8080,
    healthHost: "127.0.0.1",
    storage: { driver: "file", dataFile: path.join(createTempDir(), "state.json") },
    mode: "polling",
    webhookUrl: null,
    webhookSecret: null,
    ...overrides,
  };
}

export function createTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "horiz4n-bot-test-"));
}

export function createTestStore(now?: () => Date): FileStore {
  const dir = createTempDir();
  return new FileStore(path.join(dir, "state.json"), now);
}

export class FakeWhitelist implements WhitelistGateway {
  readonly calls: string[] = [];
  private readonly failures: Error[] = [];

  constructor(private readonly respond?: (nickname: string) => Promise<WhitelistResult>) {}

  queueFailure(error: Error): void {
    this.failures.push(error);
  }

  async add(nickname: string): Promise<WhitelistResult> {
    this.calls.push(nickname);
    const failure = this.failures.shift();
    if (failure) throw failure;
    if (this.respond) return this.respond(nickname);
    return { response: `Added ${nickname} to the whitelist`, alreadyWhitelisted: false };
  }
}

export interface FakeButton {
  text: string;
  callback_data?: string;
  url?: string;
}

export interface FakeMarkup {
  inline_keyboard?: FakeButton[][];
}

export interface FakeMessage {
  message_id: number;
  date: number;
  chat: { id: number; type: "private" };
  text?: string;
  reply_markup?: FakeMarkup;
}

export interface ApiCall {
  method: string;
  payload: Record<string, unknown>;
}

/**
 * In-memory Telegram Bot API used through a grammY API transformer.
 * No network requests are made.
 */
export class FakeTelegram {
  readonly messages = new Map<string, FakeMessage>();
  readonly calls: ApiCall[] = [];
  readonly callbackAnswers: Array<{ text?: string; show_alert?: boolean; callback_query_id?: string }> = [];
  readonly blockedChats = new Set<number>();
  private nextMessageId = 1000;

  install(bot: Bot): void {
    bot.api.config.use(async (_prev, method, payload) => {
      const data = payload as Record<string, unknown>;
      this.calls.push({ method: String(method), payload: data });

      switch (method) {
        case "getMe":
          return {
            ok: true,
            result: {
              id: 777000,
              is_bot: true,
              first_name: "Horiz4nSMP Test Bot",
              username: "horiz4n_test_bot",
              can_join_groups: false,
              can_read_all_group_messages: false,
              supports_inline_queries: false,
            },
          } as never;
        case "sendMessage": {
          const chatId = Number(data.chat_id);
          if (this.blockedChats.has(chatId)) {
            return {
              ok: false,
              error_code: 403,
              description: "Forbidden: bot was blocked by the user",
            } as never;
          }
          const message: FakeMessage = {
            message_id: this.nextMessageId++,
            date: Math.floor(Date.now() / 1000),
            chat: { id: chatId, type: "private" },
            text: String(data.text ?? ""),
            ...(data.reply_markup ? { reply_markup: data.reply_markup as FakeMarkup } : {}),
          };
          this.messages.set(this.key(chatId, message.message_id), message);
          return { ok: true, result: message } as never;
        }
        case "editMessageText": {
          const chatId = Number(data.chat_id);
          const messageId = Number(data.message_id);
          const message = this.messages.get(this.key(chatId, messageId));
          if (!message) {
            return { ok: false, error_code: 400, description: "Bad Request: message to edit not found" } as never;
          }
          const nextMarkup = (data.reply_markup as FakeMarkup | undefined) ?? { inline_keyboard: [] };
          if (message.text === String(data.text) && JSON.stringify(message.reply_markup ?? null) === JSON.stringify(nextMarkup)) {
            return {
              ok: false,
              error_code: 400,
              description: "Bad Request: message is not modified",
            } as never;
          }
          message.text = String(data.text ?? "");
          message.reply_markup = nextMarkup;
          return { ok: true, result: message } as never;
        }
        case "answerCallbackQuery": {
          this.callbackAnswers.push({
            ...(data.text !== undefined ? { text: String(data.text) } : {}),
            ...(data.show_alert !== undefined ? { show_alert: Boolean(data.show_alert) } : {}),
            ...(data.callback_query_id !== undefined ? { callback_query_id: String(data.callback_query_id) } : {}),
          });
          return { ok: true, result: true } as never;
        }
        default:
          throw new Error(`FakeTelegram: неожиданный метод API ${String(method)}`);
      }
    });
  }

  key(chatId: number, messageId: number): string {
    return `${chatId}:${messageId}`;
  }

  message(chatId: number, messageId: number): FakeMessage {
    const message = this.messages.get(this.key(chatId, messageId));
    if (!message) throw new Error(`Сообщение ${chatId}/${messageId} не найдено`);
    return message;
  }

  lastMessage(chatId: number): FakeMessage {
    const chatMessages = [...this.messages.values()].filter((message) => message.chat.id === chatId);
    const last = chatMessages.at(-1);
    if (!last) throw new Error(`В чате ${chatId} нет сообщений`);
    return last;
  }

  messagesOf(chatId: number): FakeMessage[] {
    return [...this.messages.values()].filter((message) => message.chat.id === chatId);
  }

  buttons(message: FakeMessage): FakeButton[] {
    return (message.reply_markup?.inline_keyboard ?? []).flat();
  }

  findButton(message: FakeMessage, callbackData: string): FakeButton | undefined {
    return this.buttons(message).find((button) => button.callback_data === callbackData);
  }
}

export class UpdateFactory {
  private nextUpdateId = 1;
  private nextUserMessageId = 1;

  constructor(
    private readonly telegram: FakeTelegram,
    private readonly bot: Bot,
  ) {}

  private async dispatch(update: Update): Promise<void> {
    await this.bot.handleUpdate(update);
  }

  async sendText(user: User, text: string, chatId = user.id): Promise<FakeMessage> {
    const before = new Set(this.telegram.messagesOf(chatId).map((message) => message.message_id));
    const commandMatch = /^\/[A-Za-z0-9_]+(?:@[A-Za-z0-9_]+)?/.exec(text);
    await this.dispatch({
      update_id: this.nextUpdateId++,
      message: {
        message_id: this.nextUserMessageId++,
        date: Math.floor(Date.now() / 1000),
        chat: { id: chatId, type: "private" },
        from: user,
        text,
        ...(commandMatch
          ? { entities: [{ type: "bot_command", offset: 0, length: commandMatch[0].length }] }
          : {}),
      },
    } as Update);
    const fresh = this.telegram.messagesOf(chatId).filter((message) => !before.has(message.message_id));
    return fresh.at(-1) ?? this.telegram.lastMessage(chatId);
  }

  async clickButton(user: User, message: FakeMessage, callbackData: string): Promise<void> {
    const button = this.telegram.findButton(message, callbackData);
    if (!button) {
      const available = this.telegram.buttons(message).map((item) => item.callback_data);
      throw new Error(`Кнопка ${callbackData} не найдена. Доступные: ${available.join(", ") || "нет"}`);
    }
    await this.clickRaw(user, message, callbackData);
  }

  /** Simulates clicking a button that is no longer on the (already edited) message, like a stale client. */
  async clickRaw(user: User, message: FakeMessage, callbackData: string): Promise<void> {
    await this.dispatch({
      update_id: this.nextUpdateId++,
      callback_query: {
        id: `cbq-${this.nextUpdateId}`,
        from: user,
        chat_instance: "test-chat-instance",
        data: callbackData,
        message: {
          message_id: message.message_id,
          date: message.date,
          chat: message.chat,
          text: message.text ?? "",
        },
      },
    } as Update);
  }
}

export interface SubmitOptions {
  nickname?: string;
  realName?: string;
  age?: string;
  adequateCallback?: "form:adequate:yes" | "form:adequate:no";
  ratingCallback?: string;
  tgUsername?: string;
}

/** Walks a user through the form from /start up to the rules question (without pressing "Да" or "Нет"). */
export async function reachRulesStep(
  updates: UpdateFactory,
  telegram: FakeTelegram,
  user: User,
  options: SubmitOptions = {},
): Promise<FakeMessage> {
  await updates.sendText(user, "/start");
  await updates.sendText(user, options.nickname ?? "Alex_2026");
  await updates.sendText(user, options.realName ?? "Алекс");
  const adequateQuestion = await updates.sendText(user, options.age ?? "17");
  const adequateCallback = options.adequateCallback ?? "form:adequate:yes";
  if (telegram.findButton(adequateQuestion, adequateCallback) === undefined) {
    throw new Error("Не найдена кнопка вопроса об адекватности");
  }
  await updates.clickButton(user, adequateQuestion, adequateCallback);
  const ratingQuestion = telegram.lastMessage(user.id);
  const rating = options.ratingCallback ?? "form:rating:7";
  if (telegram.findButton(ratingQuestion, rating) === undefined) {
    throw new Error("Не найдена кнопка оценки адекватности");
  }
  await updates.clickButton(user, ratingQuestion, rating);
  const rulesQuestion = await updates.sendText(user, options.tgUsername ?? "@alex_tg");
  if (telegram.findButton(rulesQuestion, "form:rules:yes") === undefined) {
    throw new Error("Не найдена кнопка подтверждения ознакомления с правилами");
  }
  return rulesQuestion;
}

/** Walks a user through the form from /start up to the confirmation card (without pressing "Отправить"). */
export async function fillForm(
  updates: UpdateFactory,
  telegram: FakeTelegram,
  user: User,
  options: SubmitOptions = {},
): Promise<FakeMessage> {
  const rulesQuestion = await reachRulesStep(updates, telegram, user, options);
  await updates.clickButton(user, rulesQuestion, "form:rules:yes");
  const summary = telegram.lastMessage(user.id);
  if (!telegram.findButton(summary, "form:submit")) throw new Error("Не найдено меню подтверждения анкеты");
  return summary;
}

/** Walks a user through the whole form and presses "Отправить". */
export async function submitApplication(
  updates: UpdateFactory,
  telegram: FakeTelegram,
  user: User,
  options: SubmitOptions = {},
): Promise<{ summaryMessage: FakeMessage; applicationId: number; submittedMessage: FakeMessage }> {
  const summary = await fillForm(updates, telegram, user, options);
  await updates.clickButton(user, summary, "form:submit");
  const submitted = telegram.lastMessage(user.id);
  const match = submitted.text?.match(/Заявка №(\d+)/);
  if (!match?.[1]) throw new Error(`Не удалось определить номер заявки из сообщения: ${submitted.text}`);
  return { summaryMessage: summary, applicationId: Number(match[1]), submittedMessage: submitted };
}

export function adminCardFor(telegram: FakeTelegram, adminId: number, applicationId: number): FakeMessage {
  const card = telegram
    .messagesOf(adminId)
    .find(
      (message) =>
        message.text?.includes(`заявка №${applicationId}`) === true &&
        telegram.findButton(message, `decide:accept:${applicationId}`) !== undefined,
    );
  if (!card) throw new Error(`Карточка заявки №${applicationId} не найдена у администратора ${adminId}`);
  return card;
}
