import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { fetchServerStatus, readCachedStatus, writeCachedStatus } from "./api";
import { siteConfig } from "./config";
import {
  clampPercent,
  formatClock,
  formatMb,
  formatNumber,
  tpsStatus,
} from "./format";
import type { ServerStatus } from "./types";

type IconName =
  | "copy"
  | "check"
  | "refresh"
  | "arrow"
  | "users"
  | "gauge"
  | "cpu"
  | "ram"
  | "disk"
  | "bolt"
  | "clock"
  | "activity"
  | "send"
  | "server";

const iconPaths: Record<IconName, ReactNode> = {
  copy: (
    <>
      <rect x="9" y="9" width="11" height="11" rx="2.2" />
      <path d="M5 15V6.5A2.5 2.5 0 0 1 7.5 4H15" />
    </>
  ),
  check: <path d="m5 12.5 4.4 4.4L19 6.8" />,
  refresh: (
    <>
      <path d="M20 11a8 8 0 0 0-14.3-4.9L4 8" />
      <path d="M4 4v4h4" />
      <path d="M4 13a8 8 0 0 0 14.3 4.9L20 16" />
      <path d="M20 20v-4h-4" />
    </>
  ),
  arrow: <path d="M5 12h14M13 6l6 6-6 6" />,
  users: (
    <>
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" />
    </>
  ),
  gauge: (
    <>
      <path d="M4.5 17a9 9 0 1 1 15 0" />
      <path d="m12 13 4-4" />
      <circle cx="12" cy="13" r="1.4" />
    </>
  ),
  cpu: (
    <>
      <rect x="6" y="6" width="12" height="12" rx="2.5" />
      <rect x="9.5" y="9.5" width="5" height="5" rx="1" />
      <path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4" />
    </>
  ),
  ram: (
    <>
      <rect x="3" y="7" width="18" height="10" rx="2" />
      <path d="M7 11v2M11 11v2M15 11v2M6 17v3M10 17v3M14 17v3M18 17v3" />
    </>
  ),
  disk: (
    <>
      <ellipse cx="12" cy="5.5" rx="8" ry="2.8" />
      <path d="M4 5.5v6c0 1.55 3.58 2.8 8 2.8s8-1.25 8-2.8v-6" />
      <path d="M4 11.5v6c0 1.55 3.58 2.8 8 2.8s8-1.25 8-2.8v-6" />
    </>
  ),
  bolt: <path d="M13 2 4.5 13.5H11L10 22l9-12h-6.5L13 2Z" />,
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3.5 2" />
    </>
  ),
  activity: <path d="M2 12h4l2.5-7 5 14 2.5-7H22" />,
  send: <path d="m21 3-9.5 9.5M21 3l-6.2 18-4.3-8.5L2 8.2 21 3Z" />,
  server: (
    <>
      <rect x="3" y="4" width="18" height="7" rx="2" />
      <rect x="3" y="13" width="18" height="7" rx="2" />
      <path d="M7 7.5h.01M7 16.5h.01M11 7.5h4M11 16.5h4" />
    </>
  ),
};

function Icon({ name, size = 20, className }: { name: IconName; size?: number; className?: string }) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {iconPaths[name]}
    </svg>
  );
}

function LogoMark({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 32 32" aria-hidden="true" shapeRendering="crispEdges">
      <rect x="3" y="3" width="26" height="26" rx="4" fill="#120607" />
      <rect x="7" y="7" width="5" height="18" fill="#ff2b2b" />
      <rect x="20" y="7" width="5" height="18" fill="#ff2b2b" />
      <rect x="12" y="13.5" width="8" height="5" fill="#ff5a45" />
      <rect x="7" y="7" width="5" height="5" fill="#ff6a55" />
      <rect x="20" y="20" width="5" height="5" fill="#a80d18" />
    </svg>
  );
}

type CopyState = "idle" | "copied" | "error";

async function copyToClipboard(value: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    // Fallback below.
  }
  const textarea = document.createElement("textarea");
  textarea.value = value;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  let copied = false;
  try {
    copied = document.execCommand("copy");
  } catch {
    copied = false;
  }
  document.body.removeChild(textarea);
  return copied;
}

function CopyButton({
  value,
  compact = false,
  dark = false,
  label = "Копировать",
}: {
  value: string;
  compact?: boolean;
  dark?: boolean;
  label?: string;
}) {
  const [state, setState] = useState<CopyState>("idle");
  const timer = useRef<number | undefined>(undefined);

  useEffect(
    () => () => {
      if (timer.current !== undefined) window.clearTimeout(timer.current);
    },
    [],
  );

  const handleCopy = async () => {
    const ok = await copyToClipboard(value);
    setState(ok ? "copied" : "error");
    if (timer.current !== undefined) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setState("idle"), 2000);
  };

  const shown = state === "copied" ? "Скопировано" : state === "error" ? "Не удалось" : label;
  const ariaLabel =
    state === "copied"
      ? "Адрес скопирован"
      : state === "error"
        ? "Не удалось скопировать адрес"
        : `Скопировать адрес ${value}`;

  return (
    <button
      type="button"
      className={`copy-btn${compact ? " copy-btn--compact" : ""}${dark ? " copy-btn--dark" : ""}${state === "copied" ? " is-copied" : ""}${state === "error" ? " is-error" : ""}`}
      onClick={handleCopy}
      aria-label={ariaLabel}
      title={compact ? shown : undefined}
    >
      <Icon name={state === "copied" ? "check" : "copy"} size={compact ? 18 : 17} />
      <span className={compact ? "sr-only" : "copy-btn__label"}>{shown}</span>
    </button>
  );
}

interface HistoryPoint {
  t: number;
  players: number | null;
  tps: number | null;
  cpu: number | null;
  ram: number | null;
  disk: number | null;
}

function pointFromStatus(status: ServerStatus, at?: number): HistoryPoint {
  const parsed = new Date(status.checkedAt).getTime();
  return {
    t: Number.isFinite(parsed) ? parsed : (at ?? Date.now()),
    players: status.online ? status.players.online : null,
    tps: status.online && status.tps ? status.tps.tps1 : null,
    cpu: status.online ? status.cpuPercent : null,
    ram: status.online && status.ram ? status.ram.percent : null,
    disk: status.online && status.disk ? status.disk.percent : null,
  };
}

function Sparkline({ values, domain }: { values: Array<number | null>; domain?: [number, number] }) {
  const width = 240;
  const height = 56;
  const pad = 8;
  const finite = values.filter((value): value is number => typeof value === "number" && Number.isFinite(value));

  const baseLine = (
    <line x1="0" y1={height / 2} x2={width} y2={height / 2} className="sparkline__empty" />
  );

  if (finite.length === 0) {
    return (
      <svg className="sparkline" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" aria-hidden="true">
        {baseLine}
      </svg>
    );
  }

  let min: number;
  let max: number;
  if (domain) {
    [min, max] = domain;
  } else {
    min = Math.min(...finite);
    max = Math.max(...finite);
    if (max - min < 1e-6) {
      const delta = Math.max(Math.abs(max) * 0.1, 1);
      min -= delta;
      max += delta;
    }
  }
  const span = max - min || 1;
  const stepX = values.length > 1 ? width / (values.length - 1) : width;

  const segments: Array<Array<{ x: number; y: number }>> = [];
  let current: Array<{ x: number; y: number }> = [];
  const flush = () => {
    if (current.length === 0) return;
    if (current.length === 1) {
      const point = current[0]!;
      const left = Math.max(0, point.x - 4);
      const right = Math.min(width, point.x + 4);
      segments.push([
        { x: left, y: point.y },
        { x: right, y: point.y },
      ]);
    } else {
      segments.push(current);
    }
    current = [];
  };

  values.forEach((value, index) => {
    if (value === null || !Number.isFinite(value)) {
      flush();
      return;
    }
    const x = values.length > 1 ? index * stepX : width / 2;
    const y = pad + (1 - Math.min(1, Math.max(0, (value - min) / span))) * (height - pad * 2);
    current.push({ x, y });
  });
  flush();

  return (
    <svg className="sparkline" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id="sparkGlow" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#ff3b30" stopOpacity="0.35" />
          <stop offset="100%" stopColor="#ff3b30" stopOpacity="0" />
        </linearGradient>
      </defs>
      {values.length < 2 ? baseLine : null}
      {segments.map((segment, index) => (
        <polyline
          key={index}
          points={segment.map((point) => `${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(" ")}
          className="sparkline__line"
        />
      ))}
    </svg>
  );
}

function StatusPill({ status, loading }: { status: ServerStatus | null; loading: boolean }) {
  let tone: "online" | "offline" | "loading" = "loading";
  let label = "Подключение…";
  if (status) {
    tone = status.online ? "online" : "offline";
    label = status.online ? "Сервер онлайн" : "Сервер офлайн";
  } else if (!loading) {
    tone = "offline";
    label = "Нет связи";
  }
  return (
    <span className={`status-pill status-pill--${tone}`} role="status" aria-live="polite">
      <span className="status-pill__dot" />
      {label}
    </span>
  );
}

function MetricCard({
  index,
  label,
  icon,
  value,
  unit,
  badge,
  badgeTone = "neutral",
  detail,
  percent,
  values,
  domain,
  placeholder,
}: {
  index: string;
  label: string;
  icon: IconName;
  value: string;
  unit?: string;
  badge?: string;
  badgeTone?: "good" | "warn" | "bad" | "neutral";
  detail: string;
  percent: number;
  values: Array<number | null>;
  domain?: [number, number];
  placeholder?: string;
}) {
  return (
    <article className="metric-card">
      <div className="metric-card__glow" aria-hidden="true" />
      <header className="metric-card__head">
        <span className="metric-card__icon">
          <Icon name={icon} size={20} />
        </span>
        <span className="metric-card__label">{label}</span>
        <span className="metric-card__index">{index}</span>
      </header>

      <div className="metric-card__value-row">
        <span className="metric-card__value">{value}</span>
        {unit ? <span className="metric-card__unit">{unit}</span> : null}
      </div>

      <div className="metric-card__meta">
        <span className={`metric-card__badge metric-card__badge--${badgeTone}`}>{badge ?? "live"}</span>
        <span className="metric-card__detail">{detail}</span>
      </div>

      <div
        className="meter"
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(percent)}
      >
        <span className="meter__fill" style={{ width: `${clampPercent(percent)}%` }} />
      </div>

      <div className="metric-card__chart">
        <Sparkline values={values} domain={domain} />
        {placeholder ? <span className="metric-card__placeholder">{placeholder}</span> : null}
      </div>
    </article>
  );
}

function SiteHeader() {
  return (
    <header className="site-header">
      <div className="container site-header__inner">
        <a className="brand" href="#top" aria-label="Horiz4nSMP — наверх">
          <LogoMark className="brand__mark" />
          <span className="brand__text">
            HORIZ4N<span>SMP</span>
          </span>
        </a>

        <nav className="site-nav" aria-label="Навигация">
          <a href="#status">Статус</a>
          <a href="#metrics">Метрики</a>
          <a href="#connect">Подключение</a>
        </nav>

        <div className="site-header__actions">
          <span className="live-tag" aria-hidden="true">
            <span className="live-tag__dot" />
            LIVE
          </span>
          {siteConfig.botUrl ? (
            <a className="header-btn" href={siteConfig.botUrl} target="_blank" rel="noreferrer">
              Заявка
              <Icon name="arrow" size={15} />
            </a>
          ) : (
            <a className="header-btn" href="#connect">
              IP
              <Icon name="arrow" size={15} />
            </a>
          )}
        </div>
      </div>
    </header>
  );
}

function Hero({ status, loading }: { status: ServerStatus | null; loading: boolean }) {
  const online = Boolean(status?.online);
  const offline = Boolean(status && !status.online);
  const onlinePlayers = online ? status!.players.online : null;
  const maxPlayers = online ? status!.players.max : null;
  const ringPercent = online && maxPlayers ? clampPercent((onlinePlayers ?? 0) / maxPlayers * 100) : 0;
  const radius = 86;
  const circumference = 2 * Math.PI * radius;
  const dash = (ringPercent / 100) * circumference;
  const names = online ? status!.players.names : [];

  const caption = online
    ? onlinePlayers === 1
      ? "игрок в игре"
      : "игроков в игре"
    : offline
      ? "сервер сейчас выключен"
      : "подключаемся к серверу";

  return (
    <section className="hero" id="status">
      <div className="container hero__grid">
        <div className="hero__copy">
          <span className="kicker">// LIVE MONITORING</span>
          <h1>
            Сервер под <span>контролем.</span>
          </h1>
          <p className="hero__lead">
            Онлайн, TPS, процессор, память и диск Horiz4nSMP — в одном месте. Данные приходят напрямую с сервера и
            обновляются автоматически.
          </p>

          <div className="hero__status-row">
            <StatusPill status={status} loading={loading} />
            <span className="hero__updated">
              <Icon name="clock" size={15} />
              {status ? `обновлено в ${formatClock(status.checkedAt)}` : "ждём первый ответ"}
            </span>
          </div>

          <div className="hero__connect">
            <div className="server-ip">
              <span className="server-ip__label">IP сервера</span>
              <code className="server-ip__value">{siteConfig.serverAddress}</code>
            </div>
            <CopyButton value={siteConfig.serverAddress} label="Копировать IP" />
          </div>

          <div className="hero__actions">
            <a className="btn btn--primary" href="#metrics">
              Смотреть метрики
              <Icon name="arrow" size={18} />
            </a>
            {siteConfig.botUrl ? (
              <a className="btn btn--ghost" href={siteConfig.botUrl} target="_blank" rel="noreferrer">
                <Icon name="send" size={17} />
                Заявка в Telegram
              </a>
            ) : (
              <a className="btn btn--ghost" href="#connect">
                Как подключиться
              </a>
            )}
          </div>
        </div>

        <div className="hero__visual">
          <div className={`online-card${offline ? " online-card--offline" : ""}`}>
            <div className="online-card__stripe" aria-hidden="true" />
            <div className="online-card__head">
              <span className="mono-label">// ONLINE NOW</span>
              <StatusPill status={status} loading={loading} />
            </div>

            <div className="online-gauge">
              <svg className="online-gauge__ring" viewBox="0 0 220 220" aria-hidden="true">
                <defs>
                  <linearGradient id="ringGradient" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stopColor="#ff6a55" />
                    <stop offset="55%" stopColor="#ff2b2b" />
                    <stop offset="100%" stopColor="#9c0c16" />
                  </linearGradient>
                </defs>
                <circle cx="110" cy="110" r={radius} className="online-gauge__track" />
                <circle
                  cx="110"
                  cy="110"
                  r={radius}
                  className="online-gauge__progress"
                  strokeDasharray={`${dash} ${circumference}`}
                />
              </svg>
              <div className="online-gauge__center">
                <span className="online-gauge__number">{onlinePlayers !== null ? onlinePlayers : offline ? "0" : "—"}</span>
                <span className="online-gauge__max">{maxPlayers !== null ? `из ${maxPlayers}` : "игроков"}</span>
              </div>
            </div>

            <p className="online-card__caption">{caption}</p>

            <div className="online-card__players">
              {online && names.length > 0 ? (
                names.map((name) => (
                  <span className="player-chip" key={name} title={name}>
                    <span className="player-chip__avatar">{name.slice(0, 1).toUpperCase()}</span>
                    {name}
                  </span>
                ))
              ) : (
                <span className="online-card__empty">
                  {online ? "Сейчас на сервере никого нет" : offline ? "Загляни позже — сервер вернётся в сеть" : "Получаем список игроков…"}
                </span>
              )}
            </div>

            <div className="online-card__foot">
              <span>
                <Icon name="activity" size={14} />
                ping: {online && status?.latencyMs !== null && status?.latencyMs !== undefined ? `${status.latencyMs} ms` : "—"}
              </span>
              <span>
                <Icon name="server" size={14} />
                {online && status?.version ? status.version : "Paper 1.21.11"}
              </span>
            </div>
          </div>

          <div className="hero__hazard" aria-hidden="true" />
        </div>
      </div>
    </section>
  );
}

function MetricsSection({
  status,
  history,
  loading,
  error,
  lastSuccessAt,
  onRefresh,
}: {
  status: ServerStatus | null;
  history: HistoryPoint[];
  loading: boolean;
  error: string | null;
  lastSuccessAt: number | null;
  onRefresh: () => void;
}) {
  const online = Boolean(status?.online);
  const tps = online ? status!.tps : null;
  const ram = online ? status!.ram : null;
  const disk = online ? status!.disk : null;
  const cpu = online ? status!.cpuPercent : null;

  const tpsValue = tps?.tps1 ?? null;
  const tpsInfo = tpsStatus(tpsValue);
  const cpuTone = cpu === null ? "neutral" : cpu >= 85 ? "bad" : cpu >= 60 ? "warn" : "good";
  const ramTone = ram === null ? "neutral" : ram.percent >= 90 ? "bad" : ram.percent >= 75 ? "warn" : "good";
  const diskTone = disk === null ? "neutral" : disk.percent >= 90 ? "bad" : disk.percent >= 80 ? "warn" : "good";

  const missingHint = online ? "телеметрия недоступна" : "сервер офлайн";

  let updateLabel = "ещё не обновлялось";
  if (lastSuccessAt) updateLabel = `обновлено в ${formatClock(lastSuccessAt)}`;
  if (loading) updateLabel = status ? "обновляем…" : "получаем данные…";

  return (
    <section className="metrics section" id="metrics">
      <div className="container">
        <div className="section-head">
          <div>
            <span className="kicker">// METRICS</span>
            <h2>
              Железо и <span>производительность</span>
            </h2>
          </div>
          <div className="section-head__side">
            <span className="section-head__updated">{updateLabel}</span>
            <button type="button" className="refresh-btn" onClick={onRefresh} disabled={loading}>
              <Icon name="refresh" size={17} className={loading ? "is-spinning" : undefined} />
              {loading ? "Обновляем" : "Обновить"}
            </button>
          </div>
        </div>

        {error ? (
          <div className="alert" role="alert">
            <span className="alert__mark">!</span>
            <div>
              <strong>Не удалось получить свежие данные.</strong>
              <p>
                {status
                  ? "Показан последний удачный снимок. Бот на Layero мог заснуть — повторим автоматически через 30 секунд."
                  : "Бот на Layero мог заснуть или сайт ещё не связан с API. Попробуем ещё раз автоматически."}
              </p>
            </div>
            <button type="button" className="alert__retry" onClick={onRefresh} disabled={loading}>
              Повторить
            </button>
          </div>
        ) : null}

        <div className="metrics-grid">
          <MetricCard
            index="01"
            label="TPS"
            icon="gauge"
            value={tpsValue !== null ? formatNumber(tpsValue, 2) : "—"}
            badge={tpsValue !== null ? tpsInfo.label : missingHint}
            badgeTone={tpsInfo.level === "unknown" ? "neutral" : tpsInfo.level}
            detail={
              tps
                ? `1 мин ${formatNumber(tps.tps1, 1)} · 5 мин ${formatNumber(tps.tps5, 1)} · 15 мин ${formatNumber(tps.tps15, 1)}`
                : "тиков в секунду · максимум 20.0"
            }
            percent={tpsValue !== null ? clampPercent((tpsValue / 20) * 100) : 0}
            values={history.map((point) => point.tps)}
            domain={[0, 20]}
          />

          <MetricCard
            index="02"
            label="CPU"
            icon="cpu"
            value={cpu !== null ? formatNumber(cpu, 1) : "—"}
            unit={cpu !== null ? "%" : undefined}
            badge={cpu !== null ? (cpu >= 85 ? "высокая" : cpu >= 60 ? "средняя" : "низкая") : missingHint}
            badgeTone={cpuTone}
            detail={cpu !== null ? "загрузка процессора сервера" : "нужен плагин hstats"}
            percent={cpu ?? 0}
            values={history.map((point) => point.cpu)}
            domain={[0, 100]}
          />

          <MetricCard
            index="03"
            label="RAM"
            icon="ram"
            value={ram !== null ? formatNumber(ram.percent, 1) : "—"}
            unit={ram !== null ? "%" : undefined}
            badge={ram !== null ? (ram.percent >= 90 ? "мало памяти" : ram.percent >= 75 ? "под нагрузкой" : "в норме") : missingHint}
            badgeTone={ramTone}
            detail={ram !== null ? `${formatMb(ram.usedMb)} из ${formatMb(ram.totalMb)}` : "нужен плагин hstats"}
            percent={ram?.percent ?? 0}
            values={history.map((point) => point.ram)}
            domain={[0, 100]}
          />

          <MetricCard
            index="04"
            label="DISK"
            icon="disk"
            value={disk !== null ? formatNumber(disk.percent, 1) : "—"}
            unit={disk !== null ? "%" : undefined}
            badge={disk !== null ? (disk.percent >= 90 ? "мало места" : disk.percent >= 80 ? "следить" : "в норме") : missingHint}
            badgeTone={diskTone}
            detail={disk !== null ? `${formatMb(disk.usedMb)} из ${formatMb(disk.totalMb)}` : "нужен плагин hstats"}
            percent={disk?.percent ?? 0}
            values={history.map((point) => point.disk)}
            domain={[0, 100]}
          />
        </div>

        {online && status && !status.telemetry ? (
          <div className="notice">
            <Icon name="bolt" size={17} />
            <span>
              TPS и онлайн уже работают. CPU, RAM и диск появятся, когда на сервер установят плагин телеметрии{" "}
              <code>Horiz4nStatus</code>.
            </span>
          </div>
        ) : null}
      </div>
    </section>
  );
}

function ConnectSection({ status }: { status: ServerStatus | null }) {
  const online = Boolean(status?.online);
  const facts = [
    { label: "Статус", value: status ? (online ? "Онлайн" : "Офлайн") : "Подключение…" },
    { label: "Игроков", value: online && status ? `${status.players.online} / ${status.players.max}` : "—" },
    { label: "Пинг", value: online && status?.latencyMs !== null && status?.latencyMs !== undefined ? `${status.latencyMs} ms` : "—" },
    { label: "MSPT", value: online && status?.mspt !== null && status?.mspt !== undefined ? `${formatNumber(status.mspt, 1)} ms` : "—" },
  ];

  return (
    <section className="connect section" id="connect">
      <div className="container">
        <div className="connect-panel">
          <div className="connect-panel__grid" aria-hidden="true" />
          <div className="connect-panel__stripe" aria-hidden="true" />

          <div className="connect-panel__main">
            <span className="kicker kicker--ink">// CONNECT</span>
            <h2>
              Заходи на <span>Horiz4nSMP.</span>
            </h2>
            <p>
              Minecraft Java Edition · прямое подключение. Скопируй адрес и добавь сервер в список любимых.
            </p>

            <div className="connect-address">
              <code>{siteConfig.serverAddress}</code>
              <CopyButton value={siteConfig.serverAddress} dark label="Скопировать" />
            </div>

            {siteConfig.botUrl ? (
              <a className="btn btn--ink" href={siteConfig.botUrl} target="_blank" rel="noreferrer">
                <Icon name="send" size={17} />
                Подать заявку в Telegram
              </a>
            ) : null}
          </div>

          <div className="connect-panel__facts">
            {facts.map((fact) => (
              <div className="fact" key={fact.label}>
                <span className="fact__label">{fact.label}</span>
                <strong className="fact__value">{fact.value}</strong>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="container site-footer__inner">
        <a className="brand brand--footer" href="#top" aria-label="Horiz4nSMP — наверх">
          <LogoMark className="brand__mark" />
          <span className="brand__text">
            HORIZ4N<span>SMP</span>
          </span>
        </a>
        <p className="site-footer__note">
          Live-мониторинг сервера. Minecraft — товарный знак Mojang Studios и Microsoft; сервер не является официальным
          продуктом Minecraft.
        </p>
        <span className="site-footer__copy">© 2026 Horiz4nSMP</span>
      </div>
    </footer>
  );
}

function isMusksAppsEntry(): boolean {
  if (typeof window === "undefined") return false;

  const path = window.location.pathname.replace(/\/+$/, "").toLowerCase();
  if (path === "/musksapps" || path.startsWith("/musksapps/")) return true;

  const hash = window.location.hash.toLowerCase();
  if (hash === "#musksapps" || hash.startsWith("#/musksapps")) return true;

  const params = new URLSearchParams(window.location.search);
  return ["from", "ref", "utm_source"].some(
    (key) => params.get(key)?.trim().toLowerCase() === "musksapps",
  );
}

const NOTICE_CACHE_KEY = "musks:notice:hidden:horiz4n";
const NOTICE_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

function wasNoticeHiddenByRemote(): boolean {
  try {
    const raw = window.localStorage.getItem(NOTICE_CACHE_KEY);
    if (!raw) return false;
    const savedAt = Number(raw);
    return Number.isFinite(savedAt) && Date.now() - savedAt < NOTICE_CACHE_TTL_MS;
  } catch {
    return false;
  }
}

function rememberNoticeHiddenByRemote(hidden: boolean): void {
  try {
    if (hidden) window.localStorage.setItem(NOTICE_CACHE_KEY, String(Date.now()));
    else window.localStorage.removeItem(NOTICE_CACHE_KEY);
  } catch {
    // Хранилище недоступно — не страшно, плашка просто проверит API при следующем входе.
  }
}

function MusksNoticeGate() {
  const localEnabled = siteConfig.showMusksAppsNotice;
  const bypass = isMusksAppsEntry();
  const [hiddenByRemote, setHiddenByRemote] = useState(() => localEnabled && !bypass && wasNoticeHiddenByRemote());

  useEffect(() => {
    if (!localEnabled || bypass) return;

    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 6000);
    fetch(siteConfig.musksNoticeApiUrl, {
      method: "GET",
      headers: { Accept: "application/json" },
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => (response.ok ? ((await response.json()) as unknown) : null))
      .then((data) => {
        if (!data || typeof data !== "object") return;
        const show = (data as { show?: unknown }).show;
        if (show === false) {
          rememberNoticeHiddenByRemote(true);
          setHiddenByRemote(true);
        } else if (show === true) {
          rememberNoticeHiddenByRemote(false);
          setHiddenByRemote(false);
        }
      })
      .catch(() => undefined)
      .finally(() => window.clearTimeout(timer));

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [localEnabled, bypass]);

  if (!localEnabled || bypass || hiddenByRemote) return null;
  return <PaymentNotice />;
}

function PaymentNotice() {
  const [open, setOpen] = useState(true);
  const [remaining, setRemaining] = useState(2);
  const closeRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const firstTick = window.setTimeout(() => setRemaining(1), 1000);
    const unlock = window.setTimeout(() => {
      setRemaining(0);
      window.setTimeout(() => closeRef.current?.focus(), 0);
    }, 2000);

    return () => {
      window.clearTimeout(firstTick);
      window.clearTimeout(unlock);
      document.body.style.overflow = previousOverflow;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && remaining === 0) setOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, remaining]);

  if (!open) return null;
  const canClose = remaining === 0;

  return (
    <div
      className="paywall"
      role="presentation"
      onClick={() => {
        if (canClose) setOpen(false);
      }}
    >
      <section
        className="paywall__card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="paywall-title"
        aria-describedby="paywall-text"
        onClick={(event) => event.stopPropagation()}
      >
        <span className="paywall__stripe" aria-hidden="true" />
        <div className="paywall__top">
          <span className="paywall__badge" aria-hidden="true">
            M
          </span>
          <span className="paywall__eyebrow">Уведомление от MusksApps</span>
        </div>

        <h2 id="paywall-title">Сайт сделан MusksApps</h2>
        <p className="paywall__text" id="paywall-text">
          Если вы это читаете — значит сайт не оплачен. Если вы автор — заплатите за сайт.
        </p>
        <p className="paywall__cta">
          Хочешь сделать сайт? Обращайся —{" "}
          <a href="https://trakermusks.layero.app/r/horizon" target="_blank" rel="noreferrer">
            MusksApps
          </a>
        </p>

        <div className="paywall__footer">
          <span className="paywall__timer">
            {canClose ? "Теперь окно можно закрыть" : "Кнопка откроется через 2 секунды"}
          </span>
          <button
            ref={closeRef}
            type="button"
            className="paywall__close"
            disabled={!canClose}
            onClick={() => setOpen(false)}
          >
            {canClose ? "Закрыть" : `Подождите… ${remaining} сек`}
          </button>
        </div>
      </section>
    </div>
  );
}

export default function App() {
  const cachedRef = useRef(readCachedStatus());
  const [status, setStatus] = useState<ServerStatus | null>(cachedRef.current?.status ?? null);
  const [lastSuccessAt, setLastSuccessAt] = useState<number | null>(cachedRef.current?.savedAt ?? null);
  const [history, setHistory] = useState<HistoryPoint[]>(() =>
    cachedRef.current ? [pointFromStatus(cachedRef.current.status, cachedRef.current.savedAt)] : [],
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);

  const loadStatus = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setLoading(true);
    try {
      const next = await fetchServerStatus(siteConfig.statusUrl, siteConfig.requestTimeoutMs);
      setStatus(next);
      setError(null);
      setLastSuccessAt(Date.now());
      writeCachedStatus(next);
      const point = pointFromStatus(next);
      setHistory((previous) => {
        const last = previous[previous.length - 1];
        if (last && last.t === point.t) return previous;
        return [...previous.slice(-35), point];
      });
    } catch {
      setError("status_unavailable");
    } finally {
      inFlight.current = false;
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();

    const refreshIfVisible = () => {
      if (document.visibilityState === "visible") void loadStatus();
    };
    const interval = window.setInterval(refreshIfVisible, siteConfig.refreshMs);
    document.addEventListener("visibilitychange", refreshIfVisible);

    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", refreshIfVisible);
    };
  }, [loadStatus]);

  return (
    <div className="site" id="top">
      <a className="skip-link" href="#metrics">
        Перейти к метрикам
      </a>
      <div className="page-backdrop" aria-hidden="true" />
      <SiteHeader />
      <main>
        <Hero status={status} loading={loading} />
        <MetricsSection
          status={status}
          history={history}
          loading={loading}
          error={error}
          lastSuccessAt={lastSuccessAt}
          onRefresh={() => void loadStatus()}
        />
        <ConnectSection status={status} />
      </main>
      <SiteFooter />
      <MusksNoticeGate />
    </div>
  );
}
