const rawBotUrl = (import.meta.env.VITE_TELEGRAM_BOT_URL ?? "").trim();
const isValidTelegramBotUrl = /^https:\/\/t\.me\/[A-Za-z0-9_]{4,64}\/?$/.test(rawBotUrl);

export const siteConfig = {
  serverName: "Horiz4nSMP",
  serverAddress: "moscow-3.cloudblaze.org:20843",
  botName: "Регистрация на сервер Horiz4nSMP",
  botUrl: isValidTelegramBotUrl ? rawBotUrl : "",
};
