import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { siteConfig } from "./config";
import { faq, mapRows, rules, steps, type IconName } from "./content";

const iconPaths: Record<IconName, ReactNode> = {
  chat: <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5Z" />,
  form: (
    <>
      <rect x="5" y="3" width="14" height="18" rx="2.5" />
      <path d="M9 8h6M9 12h6M9 16h3.5" />
    </>
  ),
  key: (
    <>
      <circle cx="8" cy="15" r="4" />
      <path d="m10.9 12.1 8.6-8.6M16.5 6.5l3 3M13.8 9.2l2.2 2.2" />
    </>
  ),
  check: <path d="m5 12.5 4.4 4.4L19 6.8" />,
  arrow: <path d="M5 12h14M13 6l6 6-6 6" />,
  copy: (
    <>
      <rect x="9" y="9" width="11" height="11" rx="2.2" />
      <path d="M5 15V6.5A2.5 2.5 0 0 1 7.5 4H15" />
    </>
  ),
  shield: (
    <>
      <path d="M12 3 4.5 6v5.4c0 4.4 3 8.2 7.5 9.6 4.5-1.4 7.5-5.2 7.5-9.6V6L12 3Z" />
      <path d="m8.8 12.1 2.2 2.2 4.2-4.3" />
    </>
  ),
  users: (
    <>
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" />
    </>
  ),
  terminal: <path d="m4 17 6-6-6-6M12 19h8" />,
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
    <svg className={className} viewBox="0 0 64 64" aria-hidden="true" shapeRendering="crispEdges">
      <rect x="6" y="9" width="52" height="19" fill="#b8f26d" />
      <rect x="6" y="9" width="16" height="19" fill="#d6ff96" />
      <rect x="22" y="28" width="20" height="8" fill="#8bcf4c" />
      <rect x="42" y="28" width="16" height="8" fill="#b8f26d" />
      <rect x="6" y="28" width="16" height="8" fill="#6da53a" />
      <rect x="6" y="36" width="52" height="20" fill="#7a5538" />
      <rect x="6" y="36" width="16" height="20" fill="#9a6d49" />
      <rect x="22" y="44" width="12" height="12" fill="#5c3f2a" />
      <rect x="46" y="42" width="12" height="10" fill="#64452e" />
    </svg>
  );
}

const tileClass: Record<string, string> = {
  G: "grass",
  F: "forest",
  W: "water",
  S: "sand",
  P: "path",
  H: "roof",
  L: "lantern",
};

type CopyState = "idle" | "copied" | "error";

async function copyToClipboard(value: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    // Clipboard API может быть недоступен — ниже резервный способ.
  }

  const textarea = document.createElement("textarea");
  textarea.value = value;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  textarea.style.pointerEvents = "none";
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

function CopyButton({ value, compact = false }: { value: string; compact?: boolean }) {
  const [state, setState] = useState<CopyState>("idle");
  const timer = useRef<number | undefined>(undefined);

  useEffect(
    () => () => {
      if (timer.current !== undefined) window.clearTimeout(timer.current);
    },
    [],
  );

  const handleCopy = async () => {
    const copied = await copyToClipboard(value);
    setState(copied ? "copied" : "error");
    if (timer.current !== undefined) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setState("idle"), 2200);
  };

  const label = state === "copied" ? "Скопировано" : state === "error" ? "Не удалось" : "Копировать";
  const ariaLabel =
    state === "copied" ? "Адрес скопирован" : state === "error" ? "Не удалось скопировать адрес" : `Скопировать адрес ${value}`;

  return (
    <button
      type="button"
      className={`copy-btn${compact ? " copy-btn--compact" : ""}${state === "copied" ? " is-copied" : ""}${state === "error" ? " is-error" : ""}`}
      onClick={handleCopy}
      aria-label={ariaLabel}
      title={compact ? label : undefined}
    >
      <Icon name={state === "copied" ? "check" : "copy"} size={compact ? 18 : 17} />
      <span className={compact ? "sr-only" : "copy-btn__label"} aria-live="polite">
        {label}
      </span>
      {compact && state !== "idle" ? <span className="copy-btn__toast" role="status">{label}</span> : null}
    </button>
  );
}

function SiteHeader() {
  const botUrl = siteConfig.botUrl;
  const ctaHref = botUrl || "#how";
  const ctaLabel = botUrl ? "Открыть бота" : "Как попасть";

  return (
    <header className="site-header">
      <div className="container site-header__inner">
        <a className="brand" href="#top" aria-label="Horiz4nSMP — наверх">
          <span className="brand__mark">
            <LogoMark />
          </span>
          <span className="brand__text">
            Horiz4n<span>SMP</span>
          </span>
        </a>

        <nav className="site-nav" aria-label="Основная навигация">
          <a href="#server">Сервер</a>
          <a href="#how">Как попасть</a>
          <a href="#laws">Законы</a>
          <a href="#faq">Вопросы</a>
        </nav>

        <a
          className="header-cta"
          href={ctaHref}
          {...(botUrl ? { target: "_blank", rel: "noreferrer" } : {})}
        >
          {ctaLabel}
          <Icon name="arrow" size={16} />
        </a>
      </div>
    </header>
  );
}

function WorldCard() {
  const tiles = mapRows.flatMap((row, y) =>
    [...row].map((code, x) => {
      const tone = (x * 3 + y * 5) % 4;
      return (
        <span
          key={`${x}-${y}`}
          className={`tile tile--${tileClass[code] ?? "grass"}${tone === 0 ? " tile--alt" : ""}`}
          style={{ "--delay": `${((x * 7 + y * 3) % 13) / 10}s` } as CSSProperties}
        />
      );
    }),
  );

  return (
    <div className="world-card">
      <div className="world-card__bar">
        <span className="world-card__window" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
        <span className="world-card__path">horiz4nsmp / spawn</span>
        <span className="world-card__pill">SMP</span>
      </div>

      <div className="world-card__map-wrap">
        <div className="world-card__map" role="img" aria-label="Пиксельная карта мира Horiz4nSMP: лес, озеро, спавн и дом у озера">
          {tiles}
        </div>
        <div className="map-label map-label--spawn">
          <span className="map-label__dot" />
          Спавн
        </div>
        <div className="map-label map-label--home">
          <span className="map-label__dot map-label__dot--home" />
          Дом у озера
        </div>
        <div className="map-compass" aria-hidden="true">
          <span>N</span>
          <i />
        </div>
      </div>

      <div className="world-card__footer">
        <div className="world-card__ip">
          <span className="world-card__caption">IP сервера</span>
          <code>{siteConfig.serverAddress}</code>
        </div>
        <CopyButton value={siteConfig.serverAddress} />
      </div>
    </div>
  );
}

function Hero() {
  const botUrl = siteConfig.botUrl;

  return (
    <section className="hero">
      <div className="container hero__grid">
        <div className="hero__copy">
          <span className="eyebrow">
            <span className="eyebrow__dot" />
            Идёт набор · SMP · Java Edition
          </span>

          <h1>
            Новый мир начинается <span className="hero__accent">с одной заявки.</span>
          </h1>

          <p className="hero__lead">
            Horiz4nSMP — SMP-сервер для тех, кто ценит честную игру и хорошую компанию. Заполните короткую анкету в
            Telegram: администрация рассмотрит её, а после одобрения бот сам добавит ваш никнейм в вайтлист.
          </p>

          <div className="hero__actions">
            {botUrl ? (
              <a className="btn btn--primary" href={botUrl} target="_blank" rel="noreferrer">
                Подать заявку в Telegram
                <Icon name="arrow" />
              </a>
            ) : (
              <a className="btn btn--primary" href="#how">
                Как попасть на сервер
                <Icon name="arrow" />
              </a>
            )}
            <a className="btn btn--ghost" href="#laws">
              Законы сервера
            </a>
          </div>

          <ul className="hero__perks" aria-label="Преимущества заявки через бота">
            <li>
              <Icon name="check" size={17} />
              Заявка за минуту
            </li>
            <li>
              <Icon name="check" size={17} />
              Ответ придёт в Telegram
            </li>
            <li>
              <Icon name="check" size={17} />
              Вайтлист автоматически
            </li>
          </ul>
        </div>

        <div className="hero__visual">
          <div className="floating-chip floating-chip--top" aria-hidden="true">
            <span className="floating-chip__prompt">$</span>
            <code>whitelist add Alex_2026</code>
            <span className="floating-chip__ok">OK</span>
          </div>

          <WorldCard />

          <div className="floating-chip floating-chip--bottom" aria-hidden="true">
            <span className="floating-chip__pulse" />
            <span>
              <small>Заявка №014</small>
              <strong>ждёт решения администрации</strong>
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}

function ServerStrip() {
  return (
    <section className="server-strip" id="server" aria-label="Информация о сервере">
      <div className="container">
        <div className="server-strip__grid">
          <div className="server-fact server-fact--address">
            <span className="server-fact__icon">
              <Icon name="terminal" />
            </span>
            <div className="server-fact__body">
              <span className="server-fact__label">Адрес сервера</span>
              <code className="server-fact__address">{siteConfig.serverAddress}</code>
            </div>
            <CopyButton value={siteConfig.serverAddress} compact />
          </div>

          <div className="server-fact">
            <span className="server-fact__icon">
              <Icon name="shield" />
            </span>
            <div className="server-fact__body">
              <span className="server-fact__label">Доступ</span>
              <strong>По вайтлисту</strong>
            </div>
          </div>

          <div className="server-fact">
            <span className="server-fact__icon">
              <Icon name="users" />
            </span>
            <div className="server-fact__body">
              <span className="server-fact__label">Платформа</span>
              <strong>Minecraft Java</strong>
            </div>
          </div>

          <div className="server-fact">
            <span className="server-fact__icon">
              <Icon name="check" />
            </span>
            <div className="server-fact__body">
              <span className="server-fact__label">Формат</span>
              <strong>SMP / выживание</strong>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

function HowItWorks() {
  const botUrl = siteConfig.botUrl;

  return (
    <section className="section how" id="how">
      <div className="container">
        <div className="section-head">
          <div className="section-head__title">
            <span className="kicker">Как попасть</span>
            <h2>
              От заявки до вайтлиста — <span className="section-head__soft">три шага</span>
            </h2>
          </div>
          <p className="section-head__lead">
            Без Google-форм и ручной переписки: весь путь проходит в Telegram, а команду на сервер бот отправляет сам.
          </p>
        </div>

        <div className="steps">
          {steps.map((step, index) => (
            <article className="step-card" key={step.number}>
              <div className="step-card__top">
                <span className="step-card__icon">
                  <Icon name={step.icon} size={24} />
                </span>
                <span className="step-card__num">{step.number}</span>
              </div>
              <h3>{step.title}</h3>
              <p>{step.text}</p>
              <div className="step-card__meta">
                <span className="step-card__meta-dot" />
                {step.meta}
              </div>
              {index < steps.length - 1 ? (
                <span className="step-card__arrow" aria-hidden="true">
                  <Icon name="arrow" size={16} />
                </span>
              ) : null}
            </article>
          ))}
        </div>

        <div className="apply-panel" id="apply">
          <div className="apply-panel__pattern" aria-hidden="true" />
          <div className="apply-panel__content">
            <span className="kicker kicker--dark">Заявка в Telegram</span>
            <h3>Готовы начать?</h3>
            <p>
              Откройте бота <strong>«{siteConfig.botName}»</strong> и отправьте <code>/start</code>. Анкета займёт
              около минуты, а результат придёт сообщением в этот же чат.
            </p>
          </div>
          <div className="apply-panel__action">
            {botUrl ? (
              <a className="btn btn--dark" href={botUrl} target="_blank" rel="noreferrer">
                Открыть бота
                <Icon name="arrow" />
              </a>
            ) : (
              <span className="btn btn--soon" aria-disabled="true">
                Бот скоро появится
              </span>
            )}
            <span className="apply-panel__note">
              {botUrl ? "Откроется в Telegram" : "Ссылка появится здесь после запуска бота"}
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}

function Laws() {
  return (
    <section className="section laws" id="laws">
      <div className="container">
        <div className="section-head">
          <div className="section-head__title">
            <span className="kicker">Правила мира</span>
            <h2>Законы Horiz4nSMP</h2>
          </div>
          <p className="section-head__lead">
            Базовый свод правил, который помогает играть спокойно и получать удовольствие от выживания. Администрация
            может дополнять его — актуальная версия всегда опубликована здесь.
          </p>
        </div>

        <div className="rules-grid">
          {rules.map((rule) => (
            <article className={`rule-card${rule.featured ? " rule-card--featured" : ""}`} key={rule.id}>
              <div className="rule-card__top">
                <span className="rule-card__id">{rule.id}</span>
                <span className="rule-card__tag">{rule.tag}</span>
              </div>
              <h3>{rule.title}</h3>
              <p>{rule.text}</p>
              {rule.featured ? (
                <span className="rule-card__emblem" aria-hidden="true">
                  <Icon name="shield" size={132} />
                </span>
              ) : null}
            </article>
          ))}
        </div>

        <p className="rules-note">
          <span className="rules-note__square" aria-hidden="true" />
          Незнание правил не освобождает от ответственности. Спорные ситуации разбирает администрация по логам и
          доказательствам.
        </p>
      </div>
    </section>
  );
}

function Faq() {
  return (
    <section className="section faq" id="faq">
      <div className="container faq__grid">
        <div className="faq__intro">
          <span className="kicker">Вопросы</span>
          <h2>Коротко о главном</h2>
          <p>
            Собрали ответы на самые частые вопросы о заявке, вайтлисте и правилах. Всё остальное можно уточнить у
            администрации.
          </p>
          <div className="faq__note">
            <span className="faq__note-icon">
              <Icon name="chat" size={22} />
            </span>
            <span>
              <strong>Заявки рассматривают два администратора.</strong>
              Каждый получает карточку с кнопками «Принять» и «Отклонить».
            </span>
          </div>
        </div>

        <div className="faq__list">
          {faq.map((item, index) => (
            <details className="faq-item" key={item.question} open={index === 0}>
              <summary>
                <span>{item.question}</span>
                <span className="faq-item__toggle" aria-hidden="true" />
              </summary>
              <div className="faq-item__body">
                <p>{item.answer}</p>
              </div>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}

function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="container site-footer__top">
        <div className="site-footer__about">
          <a className="brand" href="#top" aria-label="Horiz4nSMP — наверх">
            <span className="brand__mark">
              <LogoMark />
            </span>
            <span className="brand__text">
              Horiz4n<span>SMP</span>
            </span>
          </a>
          <p>Независимый SMP-сервер для спокойного выживания, больших проектов и хорошей компании.</p>
        </div>

        <div className="site-footer__col">
          <span className="site-footer__title">Разделы</span>
          <a href="#server">Сервер</a>
          <a href="#how">Как попасть</a>
          <a href="#laws">Законы</a>
          <a href="#faq">Вопросы</a>
        </div>

        <div className="site-footer__col">
          <span className="site-footer__title">Сервер</span>
          <code className="site-footer__ip">{siteConfig.serverAddress}</code>
          <span>Minecraft Java Edition</span>
          <span>Вход по вайтлисту</span>
        </div>
      </div>

      <div className="container site-footer__bottom">
        <span>© 2026 Horiz4nSMP</span>
        <span>
          Minecraft — товарный знак Mojang Studios и Microsoft. Сервер не связан с Mojang Studios и не является
          официальным продуктом Minecraft.
        </span>
      </div>
    </footer>
  );
}

export default function App() {
  return (
    <div className="site" id="top">
      <a className="skip-link" href="#main-content">
        Перейти к содержанию
      </a>
      <div className="page-backdrop" aria-hidden="true" />
      <SiteHeader />
      <main id="main-content">
        <Hero />
        <ServerStrip />
        <HowItWorks />
        <Laws />
        <Faq />
      </main>
      <SiteFooter />
    </div>
  );
}
