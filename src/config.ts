const rawStatusUrl = (import.meta.env.VITE_STATUS_API_URL ?? "").trim();
const rawBotUrl = (import.meta.env.VITE_TELEGRAM_BOT_URL ?? "").trim();

const isValidBotUrl = /^https:\/\/t\.me\/[A-Za-z0-9_]{4,64}\/?$/.test(rawBotUrl);

export const siteConfig = {
  serverName: "Horiz4nSMP",
  serverAddress: "moscow-3.cloudblaze.org:20843",
  /**
   * JSON API of the Telegram bot on Layero. If the bot project gets a different address,
   * set VITE_STATUS_API_URL in Layero (or in a local .env) and redeploy the site.
   */
  statusUrl: rawStatusUrl || "https://48723984793281479823.layero.app/api/status",
  refreshMs: 30_000,
  requestTimeoutMs: 25_000,
  botUrl: isValidBotUrl ? rawBotUrl : "",
  /** Локальный переключатель плашки MusksApps: true — показывать, false — скрыть. */
  showMusksAppsNotice: true,
  /**
   * Публичный API главного сайта MusksApps: { show: boolean }.
   * Пока не оплачено / API недоступен — плашка показывается; show: false скрывает её.
   */
  musksNoticeApiUrl: "https://musksapps.layero.app/api/notice?site=horiz4n",
};
