import type { Application, ApplicationForm, Draft, SessionStep } from "./store.js";

export type QuestionStep = Exclude<SessionStep, "confirm">;

export const SERVER_NAME = "Horiz4nSMP";

export const RULES_URL = "https://horiz4nrules.layero.app/";

export const WELCOME_INTRO = `<b>Добро пожаловать на ${SERVER_NAME}!</b>

Здесь подают заявку на регистрацию на сервере. После отправки она уйдёт администрации, а результат придёт в этот чат.

Заполнение занимает около минуты. Отменить его можно командой /cancel.`;

export const HELP_TEXT = `<b>Как подать заявку</b>

/start — заполнить анкету
/status — узнать статус последней заявки
/cancel — отменить заполнение
/help — эта справка

Правила сервера: ${RULES_URL}

После отправки анкеты администрация получит кнопки «Принять» и «Отклонить». Если заявку одобрят, никнейм автоматически добавят в вайтлист сервера.`;

export const CANCEL_TEXT = "Заполнение анкеты отменено. Чтобы начать заново, отправьте /start.";

export const NO_APPLICATIONS_TEXT = "У вас пока нет заявок. Отправьте /start, чтобы заполнить анкету.";

export const UNKNOWN_COMMAND_TEXT =
  "Неизвестная команда. Доступны: /start — подать заявку, /status — проверить статус, /cancel — отменить заполнение, /help — справка.";

export const CONFIRM_BUTTONS_HINT = "Нажмите кнопку под анкетой: «Отправить», «Заполнить заново» или «Отмена».";

export const BUTTONS_ONLY_HINT = "Пожалуйста, выберите ответ кнопкой под вопросом.";

export const NON_TEXT_HINT = "Отправьте ответ текстом, пожалуйста.";

export const NO_SESSION_TEXT = "Чтобы подать заявку, отправьте /start. Проверить статус — /status.";

export const ADMIN_ONLY_TEXT = "Команда доступна только администрации сервера.";

export const ADMIN_DELIVERY_FAILED_TEXT =
  "⚠️ Не удалось доставить заявку администрации. Попробуйте отправить её позже — возможно, администраторы ещё не запустили бота.";

export function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function formatDateMoscow(iso: string | undefined): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  const formatted = new Intl.DateTimeFormat("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Moscow",
  }).format(date);
  return `${formatted} МСК`;
}

export function formatUserDisplay(user: { first_name: string; last_name?: string }): string {
  return `${user.first_name} ${user.last_name ?? ""}`.trim() || "Без имени";
}

const STEP_NUMBERS: Record<QuestionStep, number> = {
  nickname: 1,
  real_name: 2,
  age: 3,
  adequate: 4,
  adequacy: 5,
  tg_username: 6,
  rules: 7,
};

export function renderQuestion(step: QuestionStep): string {
  const header = `<i>Шаг ${STEP_NUMBERS[step]} из 7</i>\n\n`;
  switch (step) {
    case "nickname":
      return `${header}<b>Ваш никнейм:</b>\nЛатиница, цифры и «_», от 3 до 16 символов. Например: Steve_2026.`;
    case "real_name":
      return `${header}<b>Ваше имя:</b>\nНапишите имя, к которому вы привыкли (от 2 до 50 символов).`;
    case "age":
      return `${header}<b>Ваш возраст:</b>\nУкажите целым числом от 5 до 99. Например: 16.`;
    case "adequate":
      return `${header}<b>Считаете ли вы себя адекватным?</b>`;
    case "adequacy":
      return `${header}<b>Как вы оцениваете себя по адекватности от 1 до 10?</b>\nВыберите оценку кнопкой ниже.`;
    case "tg_username":
      return `${header}<b>Ваш username в ТГ:</b>\nНапример: @username. Буквы, цифры и «_», от 5 символов. Знак @ можно не писать.`;
    case "rules":
      return `${header}<b>Ознакомились с правилами сервера?</b>\n\n📖 <a href="${RULES_URL}">${RULES_URL}</a>\n\nПрочитайте правила и нажмите «Да, ознакомился» — без этого заявку отправить нельзя.`;
  }
}

export function renderRulesAnswer(value: boolean): string {
  return `<b>Ознакомились с правилами сервера?</b>\nОтвет: <b>${value ? `<a href="${RULES_URL}">Да</a>` : "Нет"}</b>`;
}

export function renderAdequateAnswer(value: boolean): string {
  return `<b>Считаете ли вы себя адекватным?</b>\nОтвет: <b>${value ? "Да" : "Нет"}</b>`;
}

export function renderRatingAnswer(value: number): string {
  return `<b>Как вы оцениваете себя по адекватности от 1 до 10?</b>\nОтвет: <b>${value}/10</b>`;
}

function yesNo(value: boolean | undefined): string {
  if (value === undefined) return "—";
  return value ? "Да" : "Нет";
}

function show(value: string | number | undefined): string {
  if (value === undefined || value === "") return "—";
  return escapeHtml(String(value));
}

export function renderSummary(draft: Draft): string {
  return `<b>Проверьте анкету перед отправкой</b>

<b>Ваш никнейм:</b> <code>${show(draft.nickname)}</code>
<b>Ваше имя:</b> ${show(draft.realName)}
<b>Ваш возраст:</b> ${show(draft.age)}
<b>Считаете ли вы себя адекватным?:</b> ${yesNo(draft.adequate)}
<b>Как вы оцениваете себя по адекватности от 1 до 10:</b> ${draft.adequacy === undefined ? "—" : `${draft.adequacy}/10`}
<b>Ваш username в ТГ:</b> ${show(draft.tgUsername)}
<b>Ознакомились с правилами?:</b> ${draft.rulesAccepted === true ? `<a href="${RULES_URL}">Да</a>` : "—"}

Если всё верно, нажмите «Отправить».`;
}

export function isDraftComplete(draft: Draft): draft is ApplicationForm {
  return (
    typeof draft.nickname === "string" &&
    draft.nickname.length > 0 &&
    typeof draft.realName === "string" &&
    draft.realName.length > 0 &&
    typeof draft.age === "number" &&
    typeof draft.adequate === "boolean" &&
    typeof draft.adequacy === "number" &&
    typeof draft.tgUsername === "string" &&
    draft.tgUsername.length > 0 &&
    draft.rulesAccepted === true
  );
}

function applicationFieldsHtml(application: Application): string {
  const { form, userId, telegramUsername } = application;
  const profileName = escapeHtml(form.realName);
  const profileLink = `<a href="tg://user?id=${userId}">${profileName}</a>`;
  const telegramHandle = telegramUsername ? ` · @${escapeHtml(telegramUsername)}` : "";
  return [
    `<b>Ваш никнейм:</b> <code>${escapeHtml(form.nickname)}</code>`,
    `<b>Ваше имя:</b> ${escapeHtml(form.realName)}`,
    `<b>Ваш возраст:</b> ${form.age}`,
    `<b>Считает ли себя адекватным?:</b> ${form.adequate ? "Да" : "Нет"}`,
    `<b>Оценка адекватности:</b> ${form.adequacy}/10`,
    `<b>Username в ТГ (анкета):</b> ${escapeHtml(form.tgUsername)}`,
    `<b>С правилами ознакомлен:</b> ${form.rulesAccepted === true ? `<a href="${RULES_URL}">Да</a>` : form.rulesAccepted === false ? "Нет" : "—"}`,
    `<b>Профиль в Telegram:</b> ${profileLink}${telegramHandle} · ID <code>${userId}</code>`,
    `<b>Отправлена:</b> ${formatDateMoscow(application.createdAt)}`,
  ].join("\n");
}

export function renderAdminApplication(application: Application): string {
  const { id, status } = application;
  let title: string;
  if (status === "pending") title = `🟡 <b>Новая заявка №${id}</b>`;
  else if (status === "accepted") title = `✅ <b>Заявка №${id} принята</b>`;
  else title = `❌ <b>Заявка №${id} отклонена</b>`;

  const parts = [title, "", applicationFieldsHtml(application)];

  if (status !== "pending") {
    const actor =
      application.decidedBy !== undefined
        ? application.decidedByName
          ? `<a href="tg://user?id=${application.decidedBy}">${escapeHtml(application.decidedByName)}</a> · ID <code>${application.decidedBy}</code>`
          : `ID <code>${application.decidedBy}</code>`
        : "—";
    parts.push("", `<b>Решение:</b> ${status === "accepted" ? "принята" : "отклонена"}`);
    parts.push(`<b>Кто рассмотрел:</b> ${actor}`);
    parts.push(`<b>Когда:</b> ${formatDateMoscow(application.decidedAt)}`);
    if (status === "accepted" && application.rconResponse) {
      parts.push(`<b>Ответ RCON:</b> <code>${escapeHtml(application.rconResponse)}</code>`);
      if (application.alreadyWhitelisted) {
        parts.push("<i>Игрок уже был в вайтлисте до выполнения команды.</i>");
      }
    }
  }

  return parts.join("\n");
}

export function renderPendingUser(application: Application): string {
  return `⏳ <b>Заявка №${application.id} уже на рассмотрении.</b>\n\nМы сообщим, как только администрация примет решение.`;
}

export function renderPendingShort(application: Application): string {
  return `Заявка №${application.id} на рассмотрении. Ожидайте решения администрации.`;
}

export function renderApprovedUser(application: Application, serverAddress: string): string {
  return `✅ <b>Ваша заявка одобрена!</b>

Никнейм <code>${escapeHtml(application.form.nickname)}</code> добавлен в вайтлист сервера <b>${SERVER_NAME}</b>.

<b>Адрес сервера:</b> <code>${escapeHtml(serverAddress)}</code>

Добро пожаловать! Приятной игры.`;
}

export const REJECTED_USER_TEXT = `❌ <b>Ваша заявка была отклонена.</b>

Если хотите, можно заполнить новую анкету и попробовать ещё раз.`;

export function renderAlreadyAcceptedUser(application: Application, serverAddress: string): string {
  return `✅ <b>Ваша заявка №${application.id} уже одобрена.</b>

Никнейм <code>${escapeHtml(application.form.nickname)}</code> в вайтлисте сервера <b>${SERVER_NAME}</b>.

<b>Адрес сервера:</b> <code>${escapeHtml(serverAddress)}</code>`;
}

export function renderStatus(application: Application | undefined, serverAddress: string): string {
  if (!application) return NO_APPLICATIONS_TEXT;
  if (application.status === "pending") return renderPendingUser(application);
  if (application.status === "accepted") return renderAlreadyAcceptedUser(application, serverAddress);
  return `❌ <b>Заявка №${application.id} отклонена.</b>\n\nЧтобы попробовать снова, отправьте /start.`;
}

export function renderRconFailure(
  applicationId: number,
  reason: string,
  failureKind: "player_not_found" | "rejected" | "offline_plugin_missing" | "rcon" = "rcon",
): string {
  let advice: string;
  if (failureKind === "offline_plugin_missing") {
    advice =
      "Заявка осталась в ожидании. На сервере не найдена команда плагина OfflineWhitelist. Загрузите OfflineWhitelist.jar в папку plugins/, перезапустите сервер и нажмите «Принять» ещё раз.";
  } else if (failureKind === "player_not_found") {
    advice =
      "Заявка осталась в ожидании. Сервер не нашёл такой аккаунт Minecraft — обычно это опечатка в никнейме или отсутствие лицензии при online-mode. Отклоните заявку и попросите игрока подать новую с правильным ником.";
  } else if (failureKind === "rejected") {
    advice =
      "Заявка осталась в ожидании. Сервер не принял команду вайтлиста — проверьте ответ выше и настройки сервера, затем нажмите «Принять» ещё раз.";
  } else {
    advice =
      "Заявка осталась в ожидании. Проверьте настройки RCON на сервере и нажмите «Принять» ещё раз.";
  }
  return `❌ <b>Не удалось принять заявку №${applicationId}.</b>\n\n<code>${escapeHtml(reason)}</code>\n\n${advice}`;
}
