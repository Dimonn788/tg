# Horiz4nStatus — плагин телеметрии для сайта

Маленький плагин для Paper 1.21.x, который добавляет одну консольную/RCON-команду:

```text
hstats
```

Она возвращает одну строку JSON:

```json
{"tps1":20.00,"tps5":20.00,"tps15":20.00,"mspt":2.60,"cpu":7.5,"ramUsed":812.4,"ramTotal":2048.0,"diskUsed":15360.0,"diskTotal":51200.0}
```

- **TPS / MSPT** — штатные значения Paper (`getTPS`, `getAverageTickTime`).
- **CPU** — загрузка процесса сервера в % от выделенных ядер (по `/proc/self/stat`; первый вызов может вернуть 0, дальше — среднее за интервал между запросами).
- **RAM** — RSS процесса из `/proc/self/status` и лимит памяти контейнера из cgroups (если лимита нет — `-Xmx`).
- **Disk** — размер папки сервера (`world`, `plugins`, `logs`, кэш и т.д.) и лимит виртуального сервера из `config.yml` (`disk-limit-gb: 75.0` по умолчанию). Размер папки пересчитывается асинхронно раз в 60 секунд, чтобы не нагружать основной поток сервера. Это именно квота вашей ВМ, а не общий диск хостинга.

## Установка

1. Скачай готовый `Horiz4nStatus.jar` из этой папки репозитория.
2. Закинь в `plugins/` на сервере (рядом с `OfflineWhitelist.jar`).
3. Перезапусти сервер. При первом запуске создастся `plugins/Horiz4nStatus/config.yml`:
   ```yaml
   disk-limit-gb: 75.0
   disk-refresh-seconds: 60
   ```
   Если лимит диска в панели другой — поменяй `disk-limit-gb` и перезапусти сервер.
4. Проверь через RCON/консоль: команда `hstats` должна вернуть JSON-строку; `diskUsed` — размер папки сервера в МБ, `diskTotal` — лимит в МБ (75 ГБ = 76800 МБ).

Плагин ничего не пишет на диск и не меняет настройки сервера. После его установки сайт начнёт показывать CPU, RAM и диск; без него сайт показывает онлайн, TPS и MSPT, а вместо остальных метрик — прочерки.

## Сборка из исходников

```bash
javac --release 21 -encoding UTF-8 -cp "paper-api-1.21.11.jar;deps/*" -d out src/main/java/ru/horiz4n/status/Horiz4nStatusPlugin.java
cp src/main/resources/plugin.yml src/main/resources/config.yml out/
jar --create --file Horiz4nStatus.jar -C out .
```
