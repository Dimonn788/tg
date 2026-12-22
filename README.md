# Horiz4nSMP — live-статус сервера и Telegram-бот

Репозиторий: [github.com/Dimonn788/tg](https://github.com/Dimonn788/tg). Проект состоит из двух частей, которые публикуются на **Layero** двумя проектами из одного репозитория.

| Часть | Папка приложения в Layero | Что делает | Тариф Layero |
| --- | --- | --- | --- |
| Сайт-мониторинг | корень репозитория | Красно-чёрный дашборд: онлайн, TPS, CPU, RAM, диск, пинг и версия сервера | статический сайт (Vite), бесплатно |
| Telegram-бот | `bot` | Анкета из 7 шагов (включая подтверждение ознакомления с правилами), заявки с кнопками «Принять» / «Отклонить», RCON-вайтлист и JSON API `/api/status` для сайта | бесплатно: Layero Free (webhook) + внешний PostgreSQL; опционально Always On |

> **Бесплатная схема.** Бот работает в webhook-режиме: контейнер Layero Free спит и просыпается от запроса Telegram или от запроса сайта к `/api/status`. База — бесплатный внешний PostgreSQL (Neon / Supabase). Always On и база Layero не обязательны; первое обращение после сна может занять 5–10 секунд.

---

## 1. Сайт: красно-чёрный live-дашборд

Что показывает сайт:

- статус сервера (онлайн / офлайн) и количество игроков (список ников, если сервер их отдаёт);
- **TPS** (1 / 5 / 15 минут) и **MSPT**;
- **CPU**, **RAM**, **DISK** — проценты, использованное/общее значение и полосы загрузки;
- пинг, версию Paper и время последнего обновления;
- графики за сессию по TPS, CPU, RAM и диску;
- автообновление раз в 30 секунд, пока вкладка открыта; кнопку ручного обновления и копирование IP;
- необязательную кнопку «Заявка в Telegram», если задан `VITE_TELEGRAM_BOT_URL`;
- молочную плашку MusksApps с нежно-голубым акцентом и ссылкой **MusksApps** → `https://trakermusks.layero.app/r/horizon` (кнопка «Закрыть» активна только через 2 секунды). Она **включена** переключателем `showMusksAppsNotice: true` в `src/config.ts`. Дополнительно сайт спрашивает главный сайт `https://musksapps.layero.app/api/notice?site=horiz4n`: ответ `{ "show": false }` скрывает плашку (и кэшируется в localStorage на 24 часа), `show: true` или ошибка/недоступность API — плашка остаётся. При открытии сайта по пути `/musksapps` (а также с `#/musksapps` или `?from=musksapps` / `?ref=musksapps` / `?utm_source=musksapps`) плашка не показывается.

Данные сайт берёт из `GET https://48723984793281479823.layero.app/api/status` (адрес бота на Layero). Если бот переехал на другой адрес Layero, задайте `VITE_STATUS_API_URL` в переменных окружения проекта сайта и передеплойте.

Если сервер выключен, сайт показывает «Сервер офлайн» и прочерки вместо метрик. Последний удачный снимок хранится в `localStorage` и показывается, если API временно не ответил.

### Публикация сайта на Layero

1. **Новый проект → Import from repository** → репозиторий `Dimonn788/tg`.
2. Папка приложения — **корень репозитория**. Layero определит Vite (`npm run build` → `dist`).
3. Переменные окружения (обе необязательны):
   ```env
   VITE_STATUS_API_URL=https://48723984793281479823.layero.app/api/status
   VITE_TELEGRAM_BOT_URL=https://t.me/Horiz4nSMPbot
   ```
   Без `VITE_STATUS_API_URL` используется `https://48723984793281479823.layero.app/api/status`; без `VITE_TELEGRAM_BOT_URL` кнопка заявки просто не показывается.
4. Deploy.

Локально: `npm install && npm run dev`, сборка — `npm run build`.

---

## 2. Телеметрия: плагин Horiz4nStatus

Онлайн, список игроков, версия и пинг берутся из Minecraft Server List Ping. TPS и MSPT — из RCON-команд Paper `tps` и `mspt`. **CPU, RAM и диск** обычный Paper через RCON не отдаёт, поэтому в репозитории есть маленький плагин `mc-plugin/Horiz4nStatus.jar` (Paper 1.21.x, исходники рядом в `mc-plugin/`).

Плагин добавляет одну команду:

```text
hstats
```

Она возвращает одну JSON-строку с TPS, MSPT, CPU, RAM и диском. Бот вызывает её по RCON для `/api/status`.

### Установка плагина

1. Скачай [`mc-plugin/Horiz4nStatus.jar`](mc-plugin/Horiz4nStatus.jar) из репозитория.
2. Загрузи jar в папку `plugins/` на сервере (рядом с `OfflineWhitelist.jar`).
3. Перезапусти сервер (или `/reload confirm`, но надёжнее перезапуск).
4. Проверь в консоли/RCON: `hstats` должна вернуть JSON вида:
   ```json
   {"tps1":20.00,"tps5":20.00,"tps15":20.00,"mspt":2.60,"cpu":7.5,"ramUsed":812.4,"ramTotal":2048.0,"diskUsed":15360.0,"diskTotal":51200.0}
   ```

Плагин ничего не пишет на диск и не меняет настройки. Без него сайт показывает онлайн, TPS и MSPT, а вместо CPU/RAM/Disk — прочерки и подсказку.

Как считаются метрики:

- **CPU** — загрузка процесса сервера в % от выделенных ядер: разница `utime+stime` из `/proc/self/stat` между вызовами `hstats`, делённая на число доступных ядер. Первый вызов после старта может вернуть 0; дальше это среднее за интервал между запросами (сайт опрашивает раз в 30 секунд). Если `/proc` недоступен, используется `OperatingSystemMXBean.getProcessCpuLoad()`.
- **RAM** — RSS процесса (`VmRSS`), лимит — `memory.max` контейнера (cgroup v2/v1), а если лимита нет — `-Xmx`.
- **Disk** — размер папки сервера (`world`, `plugins`, `logs`, кэш и т.д.) и лимит вашей ВМ из `plugins/Horiz4nStatus/config.yml` (`disk-limit-gb: 75.0` по умолчанию → 75 ГБ). Плагин считает именно файлы сервера, а не общий диск хостинга; пересчёт идёт асинхронно раз в 60 секунд.

### API статуса

`GET https://48723984793281479823.layero.app/api/status` (CORS `*`, кэш 15 секунд, `Cache-Control: no-store`) возвращает:

```json
{
  "online": true,
  "checkedAt": "2026-12-20T14:28:08.225Z",
  "address": "moscow-3.cloudblaze.org:20843",
  "version": "Paper 1.21.11",
  "protocol": 774,
  "latencyMs": 48,
  "players": { "online": 3, "max": 50, "names": ["_SHUT_", "RIMU", "petaxay"] },
  "tps": { "tps1": 20, "tps5": 20, "tps15": 20 },
  "mspt": 2.6,
  "cpuPercent": 7.5,
  "ram": { "usedMb": 812.4, "totalMb": 2048, "percent": 39.7 },
  "disk": { "usedMb": 15360, "totalMb": 51200, "percent": 30 },
  "telemetry": true,
  "source": "hstats"
}
```

Если `hstats` ещё не установлен: `"source": "rcon"`, `telemetry: false`, а `cpuPercent`/`ram`/`disk` равны `null`. Если сервер выключен: `online: false`, остальные метрики `null`.

> Каждый запрос сайта к `/api/status` может разбудить контейнер бота на Layero Free. Не ставьте автообновление чаще 30 секунд и не открывайте дашборд в десятках вкладок круглосуточно — на Free действует лимит 50 ГБ·ч/мес.

---

## 3. Бот на Layero: бесплатный режим (webhook + внешний PostgreSQL)

### 3.1. Создайте проект бота

1. В Layero: **Новый проект → Import from repository** → `Dimonn788/tg`.
2. **Папка приложения:** `bot`.
3. Layero прочитает `bot/layero.json` (`runtime: docker`) и соберёт `bot/Dockerfile`. Проверено: `npx layero@latest deploy --dry-run --json --root bot` → `framework: docker`, `confident: true`.
4. Порт — `8080`, ресурсы — **Free**, режим — «Засыпает при простое». Always On включать не нужно.

### 3.2. Бесплатная база данных

1. Создайте бесплатный PostgreSQL, например в [Neon](https://neon.tech) или [Supabase](https://supabase.com).
2. Скопируйте строку подключения с SSL (`?sslmode=require`).
3. Добавьте её в переменные окружения проекта бота как `DATABASE_URL`.

Бот сам создаст таблицу `horiz4n_bot_state` в JSONB и будет хранить там заявки и черновики. Если в адресе Neon есть `-pooler`, бот автоматически заменит его на direct-адрес того же проекта: session-level advisory-блокировка не работает через PgBouncer.

### 3.3. Переменные окружения бота

В Layero → проект бота → **Переменные окружения**:

| Переменная | Значение |
| --- | --- |
| `BOT_TOKEN` | токен от [@BotFather](https://t.me/BotFather) |
| `RCON_PASSWORD` | пароль RCON из `server.properties` |
| `DATABASE_URL` | строка подключения внешнего PostgreSQL |
| `WEBHOOK_URL` | публичный адрес проекта бота на Layero, например `https://48723984793281479823.layero.app` (без `/telegram/webhook`) |

Если `WEBHOOK_URL` задан — бот вызывает `setWebhook` на `https://<адрес>/telegram/webhook` и работает на Free. Если не задан — включается long polling (для Always On или локального запуска). `WEBHOOK_SECRET` необязателен: секрет стабильно выводится из `BOT_TOKEN` и проверяется по заголовку `X-Telegram-Bot-Api-Secret-Token`.

Несекретные настройки лежат в `bot/layero.json` и перекрывают одноимённые переменные проекта:

| Переменная | Значение |
| --- | --- |
| `ADMIN_IDS` | `8007364621,8606225283` |
| `RCON_HOST` | `moscow-3.cloudblaze.org` |
| `RCON_PORT` | `20329` |
| `RCON_TIMEOUT_MS` | `8000` |
| `RCON_ADD_COMMAND` | `offlinewhitelist add {nickname}` |
| `SERVER_ADDRESS` | `moscow-3.cloudblaze.org:20843` |

Чтобы менять эти значения через панель Layero, сначала уберите ключ из `env` в `bot/layero.json` и запушьте изменение.

### 3.4. Деплой и проверка

В логах запуска должно быть:

```text
HTTP health: http://0.0.0.0:8080/
Status API: GET /api/status (для сайта)
Режим: webhook (подходит для бесплатного Layero Free — контейнер просыпается от сообщений Telegram)
Хранилище: PostgreSQL (Layero / внешняя база)
Блокировка лидера получена — этот экземпляр обрабатывает Telegram-обновления.
Бот запущен: @Horiz4nSMPbot
RCON: moscow-3.cloudblaze.org:20329 (таймаут 8000 мс)
Команда добавления в вайтлист: offlinewhitelist add {nickname}
Webhook установлен: https://48723984793281479823.layero.app/telegram/webhook
```

Проверка:

```bash
curl https://48723984793281479823.layero.app/
# {"ok":true,"service":"horiz4nsmp-bot","polling":false,"mode":"webhook","webhookReady":true,...}

curl https://48723984793281479823.layero.app/api/status
# JSON статуса сервера (см. раздел 2)
```

Во время холодного старта Telegram может получить `503` на webhook, пока контейнер просыпается, — он повторит доставку сам (`pending` станет `0`). Это нормально для Free.

### 3.5. Если что-то не так

| Симптом | Решение |
| --- | --- |
| `Хранилище не настроено` | Не задан `DATABASE_URL` (и нет базы Layero) |
| `BOT_TOKEN не задан` | Добавьте `BOT_TOKEN` в переменные проекта бота |
| Health показывает `"polling":true`, бот отвечает с задержкой | Не задан `WEBHOOK_URL` — добавьте адрес проекта и передеплойте |
| В логах старая команда `whitelist add {nickname}` | Задеплоилась старая версия или не подтянулся `bot/layero.json` — передеплойте последний `main` |
| `That player does not exist` | Бот всё ещё вызывает ванильную команду; на пиратском сервере нужна команда `offlinewhitelist add {nickname}` (см. раздел 4) |
| `Не удалось подключиться к RCON` | Сервер выключен или RCON недоступен; заявка останется в ожидании |
| Долго висит «жду освобождения блокировки» | Где-то работает старая копия бота с тем же токеном и той же базой |

### 3.6. Платный Always On (необязательно)

Если холодный старт не устраивает: уберите `WEBHOOK_URL` (или задайте `BOT_MODE=polling`), передеплойте и включите **Всегда включено → Basic** (около 590 ₽/мес с Pro или 690 ₽/мес без Pro, списание по часам). База Layero не обязательна — можно продолжить пользоваться внешним PostgreSQL.

---

## 4. Telegram-бот: настройка

### 4.1. BotFather

1. [@BotFather](https://t.me/BotFather) → `/newbot` → название **«Регистрация на сервер Horiz4nSMP»**.
2. Токен → переменная `BOT_TOKEN` в Layero.
3. Команды:
   ```text
   /setcommands
   start - Заполнить заявку
   status - Статус последней заявки
   cancel - Отменить заполнение
   help - Справка
   ```

Оба администратора (`8007364621` и `8606225283`) должны хотя бы раз открыть бота и нажать «Запустить». Если помощник сделает это позже, бот дошлёт ему ожидающие заявки при первом `/start`.

### 4.2. RCON и пиратский сервер (Paper 1.21.11)

Внешний адрес RCON: `moscow-3.cloudblaze.org:20329`; в `server.properties` указано `rcon.port=20329`, `enable-rcon=true`, `online-mode=false`.

На offline-mode сервере ванильная `whitelist add <ник>` всё равно ищет профиль в Mojang и отвечает `That player does not exist`. Поэтому используется плагин **OfflineWhitelist** ([SpigotMC](https://www.spigotmc.org/resources/offlinewhitelist.130956/), версия 1.21.11) и команда `offlinewhitelist add {nickname}` (уже прописана в `bot/layero.json`).

Что должно быть на сервере:

1. `plugins/OfflineWhitelist.jar` установлен, плагин виден в `plugins`.
2. В `server.properties`:
   ```properties
   white-list=false
   enforce-whitelist=false
   ```
   Вайтлист ведёт плагин, а не ваниль.
3. Старые игроки из ванильного вайтлиста добавлены в список плагина:
   ```text
   offlinewhitelist add petaxay
   ```
4. Проверка: `offlinewhitelist list` показывает игроков, `offlinewhitelist add <ник>` добавляет пирата.
5. Плагин **Horiz4nStatus.jar** из `mc-plugin/` установлен, команда `hstats` возвращает JSON.

Короткие алиасы OfflineWhitelist: `owl`, `owhitelist`, `offlinewl`, `wl` (`owl remove <ник>`, `owl list`).

> На пиратском сервере обязательно поставьте плагин авторизации (AuthMeReloaded / nLogin) с `/register` и `/login`, иначе любой сможет зайти под ником одобренного игрока.

Локальная проверка RCON: `cd bot && npm run rcon:check` (безопасная команда `whitelist list`). Смените пароль RCON и `management-server-secret`: они были отправлены в переписке.

---

## 5. Как работает бот

1. `/start` → 7 шагов: никнейм (латиница, цифры, `_`, 3–16), имя, возраст (5–99), «Считаете ли вы себя адекватным?» (Да/Нет), оценка 1–10, username в ТГ, «Ознакомились с правилами сервера?» со ссылкой на [horiz4nrules.layero.app](https://horiz4nrules.layero.app/) и кнопками «📖 Открыть правила», «✅ Да, ознакомился», «Нет». Без нажатия «Да» заявку отправить нельзя.
2. Предпросмотр анкеты → «Отправить» / «Заполнить заново» / «Отмена». После отправки подтверждение приходит **одним** сообщением. В карточке администратора есть строка «С правилами ознакомлен: Да» со ссылкой на правила.
3. Оба администратора получают карточку с кнопками «✅ Принять» / «❌ Отклонить».
4. **Отклонить** → обе карточки обновляются, игроку приходит «Ваша заявка была отклонена.» и кнопка «Подать заново».
5. **Принять** → RCON `offlinewhitelist add <ник>`; при ответе `added to the whitelist` или `already in whitelist` заявка одобряется, игроку приходит адрес сервера.
6. Если RCON недоступен/вернул ошибку — заявка остаётся в ожидании, администратор видит причину и может нажать «Принять» ещё раз. Ответ `That player does not exist` от ванильной команды объясняется отдельно; если не найдена команда плагина — бот подсказывает установить `OfflineWhitelist.jar`.
7. Повторные нажатия и нажатия не-администраторов безопасны. Дубли никнеймов среди активных заявок запрещены.

Данные (анкеты) хранятся в PostgreSQL. Не публикуйте `BOT_TOKEN`, `RCON_PASSWORD`, `DATABASE_URL`.

---

## 6. Локальная разработка и тесты

```bash
# Сайт
npm install
npm run dev
npm run build

# Бот
cd bot
npm install
npm run dev        # локально: JSON-файл, long polling, health на :8080
npm run typecheck
npm run build
npm test           # 68 тестов
```

`bot/.env` с локальными настройками в `.gitignore`. `npm run rcon:check` проверяет RCON без `BOT_TOKEN` и базы.

Пересборка плагина (нужен JDK 21 и `paper-api-1.21.11.jar`):

```bash
javac --release 21 -cp paper-api-1.21.11.jar -d out mc-plugin/src/main/java/ru/horiz4n/status/Horiz4nStatusPlugin.java
jar --create --file mc-plugin/Horiz4nStatus.jar -C out . -C mc-plugin/src/main/resources .
```

Тесты покрывают: анкету, кнопки и шаг ознакомления с правилами (ссылку и блокировку без согласия), PostgreSQL-хранилище (PGlite), webhook с проверкой секрета, лидер-блокировку, команды ванильного и офлайн-вайтлиста, парсеры TPS/MSPT/`hstats`, API-конфиг и health-сервер.

---

## 7. Структура

```text
.
├── index.html                 # сайт-дашборд (Vite, корень = проект сайта на Layero)
├── src/
│   ├── App.tsx                # hero с онлайном, карточки TPS/CPU/RAM/DISK, sparklines, подключение
│   ├── api.ts                 # запрос /api/status + localStorage-кэш
│   ├── config.ts              # serverAddress, statusUrl, refreshMs
│   ├── format.ts              # форматирование значений
│   ├── types.ts               # типы ответа API
│   └── styles.css             # красно-чёрная тема
├── public/favicon.svg
├── bot/                       # проект бота на Layero (папка приложения — bot)
│   ├── layero.json            # runtime: docker + несекретные env
│   ├── Dockerfile             # EXPOSE 8080, health на $PORT
│   ├── src/
│   │   ├── index.ts           # health, /api/status, webhook/polling, лидер-блокировка
│   │   ├── status.ts          # ping + RCON hstats/tps/mspt -> JSON статуса
│   │   ├── health.ts          # HTTP health + маршрутизация webhook/status
│   │   ├── bot.ts, texts.ts, validation.ts
│   │   ├── applications.ts, rcon.ts, store.ts, postgres-store.ts
│   │   ├── config.ts, rcon-check.ts
│   ├── test/                  # 67 тестов
│   ├── .env.example
│   └── package.json
├── mc-plugin/
│   ├── Horiz4nStatus.jar      # готовый плагин телеметрии (RCON hstats)
│   ├── src/main/java/ru/horiz4n/status/Horiz4nStatusPlugin.java
│   ├── src/main/resources/plugin.yml
│   └── README.md
├── .env.example               # VITE_STATUS_API_URL, VITE_TELEGRAM_BOT_URL
└── README.md
```

---

## 8. Чек-лист

- [ ] Передеплоить сайт на Layero из корня (новая красно-чёрная версия) с `VITE_STATUS_API_URL=https://48723984793281479823.layero.app/api/status`.
- [ ] Передеплоить бота из последнего `main` (в логах `Status API: GET /api/status`, `Команда добавления в вайтлист: offlinewhitelist add {nickname}`).
- [ ] Загрузить `mc-plugin/Horiz4nStatus.jar` в `plugins/`, перезапустить сервер, проверить `hstats` по RCON.
- [ ] Убедиться, что `OfflineWhitelist` установлен, `white-list=false`, старые игроки добавлены в его список.
- [ ] Проверить `https://48723984793281479823.layero.app/api/status` — `telemetry: true` и заполненные CPU/RAM/DISK.
- [ ] Открыть сайт: онлайн, TPS, CPU, RAM, диск и графики обновляются.
- [ ] Оба администратора нажали `/start`; тестовая заявка → «Принять» → игрок в `offlinewhitelist list`; тестовая заявка → «Отклонить».
- [ ] Сменить пароль RCON и `management-server-secret`.
