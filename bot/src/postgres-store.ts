import pg from "pg";
import type { PoolClient } from "pg";
import { StatefulStore, createEmptyState, parseState, type State } from "./store.js";

export interface PostgresStoreLogger {
  info(message: string): void;
  warn(message: string): void;
}

export interface PostgresStoreOptions {
  connectionString: string;
  /** Session-level advisory lock key; one bot instance at a time holds it. */
  lockKey?: string;
  now?: () => Date;
  lockRetryMs?: number;
  logger?: PostgresStoreLogger;
  /** Override for tests; production uses node-postgres Pool. */
  poolFactory?: (connectionString: string) => pg.Pool;
}

const DEFAULT_LOCK_KEY = "7621984202601";

const TABLE_SQL = `
CREATE TABLE IF NOT EXISTS horiz4n_bot_state (
  id SMALLINT PRIMARY KEY CHECK (id = 1),
  state JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
)
`;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const consoleLogger: PostgresStoreLogger = {
  info: (message) => console.log(message),
  warn: (message) => console.warn(message),
};

/**
 * Durable storage for Layero and any PostgreSQL.
 *
 * The whole bot state is one JSONB document (small SMP-scale data) protected by a
 * session-level advisory lock. The lock makes new deploys safe: during Layero's
 * overlap window the new instance answers HTTP health checks, waits until the old
 * instance stops and releases the lock, then loads the latest state and starts polling.
 */
export class PostgresStore extends StatefulStore {
  private readonly connectionString: string;
  private readonly lockKey: string;
  private readonly lockRetryMs: number;
  private readonly logger: PostgresStoreLogger;
  private readonly poolFactory: ((connectionString: string) => pg.Pool) | undefined;
  private pool: pg.Pool | null = null;
  private lockClient: PoolClient | null = null;

  constructor(options: PostgresStoreOptions) {
    super(createEmptyState(), options.now ?? (() => new Date()));
    if (!options.connectionString.trim()) throw new Error("PostgresStore: пустая строка подключения.");
    this.connectionString = options.connectionString;
    this.lockKey = options.lockKey ?? DEFAULT_LOCK_KEY;
    if (!/^\d+$/.test(this.lockKey)) throw new Error("PostgresStore: lockKey должен быть целым числом.");
    this.lockRetryMs = options.lockRetryMs ?? 2000;
    this.logger = options.logger ?? consoleLogger;
    this.poolFactory = options.poolFactory;
  }

  override async init(): Promise<void> {
    if (this.pool) return;

    const pool =
      this.poolFactory?.(this.connectionString) ??
      new pg.Pool({
        connectionString: this.connectionString,
        max: 4,
        connectionTimeoutMillis: 15000,
        idleTimeoutMillis: 30000,
      });
    pool.on("error", (error) => {
      this.logger.warn(`PostgreSQL: ошибка простаивающего соединения: ${error.message}`);
    });
    this.pool = pool;

    try {
      await pool.query(TABLE_SQL);
      await this.acquireLeaderLock(pool);
      this.state = await this.loadState(pool);
    } catch (error) {
      await this.close().catch(() => undefined);
      throw error;
    }
  }

  override async close(): Promise<void> {
    await this.flush();

    const client = this.lockClient;
    this.lockClient = null;
    if (client) {
      try {
        await client.query("SELECT pg_advisory_unlock($1::bigint)", [this.lockKey]);
      } catch {
        // The connection may already be gone; closing it releases the lock anyway.
      }
      client.release();
    }

    const pool = this.pool;
    this.pool = null;
    if (pool) {
      await pool.end().catch(() => undefined);
    }
  }

  protected async persist(snapshot: State): Promise<void> {
    const pool = this.pool;
    if (!pool) throw new Error("PostgreSQL-хранилище уже закрыто.");
    await pool.query(
      `INSERT INTO horiz4n_bot_state (id, state, updated_at)
       VALUES (1, $1::jsonb, now())
       ON CONFLICT (id) DO UPDATE SET state = EXCLUDED.state, updated_at = now()`,
      [JSON.stringify(snapshot)],
    );
  }

  private async loadState(pool: pg.Pool): Promise<State> {
    const existing = await pool.query<{ state: unknown }>("SELECT state FROM horiz4n_bot_state WHERE id = 1");
    const loaded = existing.rows[0]?.state;
    if (loaded !== undefined) return parseState(loaded, "PostgreSQL (таблица horiz4n_bot_state)");

    const initial = createEmptyState();
    await pool.query(
      `INSERT INTO horiz4n_bot_state (id, state, updated_at)
       VALUES (1, $1::jsonb, now())
       ON CONFLICT (id) DO NOTHING`,
      [JSON.stringify(initial)],
    );
    const retry = await pool.query<{ state: unknown }>("SELECT state FROM horiz4n_bot_state WHERE id = 1");
    const stored = retry.rows[0]?.state;
    return stored !== undefined ? parseState(stored, "PostgreSQL (таблица horiz4n_bot_state)") : initial;
  }

  private async acquireLeaderLock(pool: pg.Pool): Promise<void> {
    for (;;) {
      const client = await pool.connect();
      let acquired = false;
      try {
        const result = await client.query<{ locked: boolean }>(
          "SELECT pg_try_advisory_lock($1::bigint) AS locked",
          [this.lockKey],
        );
        acquired = result.rows[0]?.locked === true;
      } catch (error) {
        client.release();
        throw error;
      }

      if (acquired) {
        this.lockClient = client;
        this.logger.info("Блокировка лидера получена — этот экземпляр обрабатывает Telegram-обновления.");
        return;
      }

      client.release();
      this.logger.info("Другой экземпляр бота ещё завершает работу — жду освобождения блокировки…");
      await delay(this.lockRetryMs);
    }
  }
}
