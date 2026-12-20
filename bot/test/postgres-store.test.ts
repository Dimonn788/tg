import assert from "node:assert/strict";
import net from "node:net";
import { describe, it } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import type pg from "pg";
import { PostgresStore } from "../src/postgres-store.js";
import { StoreConflictError, type ApplicationForm } from "../src/store.js";

const form: ApplicationForm = {
  nickname: "Alex_2026",
  realName: "Алекс",
  age: 17,
  adequate: true,
  adequacy: 8,
  tgUsername: "@alex_tg",
  rulesAccepted: true,
};

const silent = { info: () => undefined, warn: () => undefined };

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Minimal in-memory stand-in for pg.Pool + pg.PoolClient, including advisory lock state. */
class FakeDatabase {
  state: unknown;
  lockOwner: string | null = null;
  readonly pools: FakePool[] = [];
  private clientSeq = 0;

  readonly createPool = (): pg.Pool => {
    const pool = new FakePool(this);
    this.pools.push(pool);
    return pool as unknown as pg.Pool;
  };

  nextClientId(): string {
    this.clientSeq += 1;
    return `client-${this.clientSeq}`;
  }

  query(sql: string, params: unknown[], clientId: string | null): { rows: unknown[]; rowCount: number } {
    const normalized = sql.replace(/\s+/g, " ").trim().toLowerCase();

    if (normalized.startsWith("create table")) return { rows: [], rowCount: 0 };
    if (normalized.startsWith("select state from horiz4n_bot_state")) {
      if (this.state === undefined) return { rows: [], rowCount: 0 };
      return { rows: [{ state: structuredClone(this.state) }], rowCount: 1 };
    }
    if (normalized.startsWith("insert into horiz4n_bot_state")) {
      const payload = JSON.parse(String(params[0])) as unknown;
      if (normalized.includes("do nothing") && this.state !== undefined) return { rows: [], rowCount: 0 };
      this.state = payload;
      return { rows: [], rowCount: 1 };
    }
    if (normalized.includes("pg_try_advisory_lock")) {
      if (this.lockOwner === null) {
        this.lockOwner = clientId;
        return { rows: [{ locked: true }], rowCount: 1 };
      }
      return { rows: [{ locked: false }], rowCount: 1 };
    }
    if (normalized.includes("pg_advisory_unlock")) {
      if (this.lockOwner !== null && (clientId === null || this.lockOwner === clientId)) {
        this.lockOwner = null;
        return { rows: [{ unlocked: true }], rowCount: 1 };
      }
      return { rows: [{ unlocked: false }], rowCount: 1 };
    }
    throw new Error(`FakeDatabase: неожиданный SQL: ${normalized}`);
  }
}

class FakePool {
  closed = false;

  constructor(private readonly db: FakeDatabase) {}

  on(): this {
    return this;
  }

  async query(sql: string, params: unknown[] = []): Promise<{ rows: unknown[]; rowCount: number }> {
    return this.db.query(sql, params, null);
  }

  async connect(): Promise<{
    query: (sql: string, params?: unknown[]) => Promise<{ rows: unknown[]; rowCount: number }>;
    release: () => void;
  }> {
    const clientId = this.db.nextClientId();
    return {
      query: async (sql: string, params: unknown[] = []) => this.db.query(sql, params, clientId),
      release: () => undefined,
    };
  }

  async end(): Promise<void> {
    this.closed = true;
  }
}

async function findFreePort(): Promise<number> {
  const probe = net.createServer();
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const address = probe.address();
  const port = typeof address === "object" && address ? address.port : 0;
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  return port;
}

describe("PostgresStore: лидер-блокировка при деплое", () => {
  it("новый экземпляр ждёт, пока старый не освободит блокировку, затем читает свежие данные", async () => {
    const db = new FakeDatabase();
    const firstNow = () => new Date("2026-12-20T10:00:00.000Z");
    const secondNow = () => new Date("2026-12-20T10:05:00.000Z");

    const storeA = new PostgresStore({
      connectionString: "postgresql://fake/db",
      poolFactory: db.createPool,
      lockRetryMs: 10,
      logger: silent,
      now: firstNow,
    });
    await storeA.init();
    assert.notEqual(db.lockOwner, null);

    const first = await storeA.createApplication({ userId: 10, chatId: 10, form });
    assert.equal(first.id, 1);

    const logs: string[] = [];
    const storeB = new PostgresStore({
      connectionString: "postgresql://fake/db",
      poolFactory: db.createPool,
      lockRetryMs: 10,
      logger: { info: (message) => logs.push(message), warn: () => undefined },
      now: secondNow,
    });
    let secondReady = false;
    const secondInit = storeB.init().then(() => {
      secondReady = true;
    });

    await delay(60);
    assert.equal(secondReady, false, "новый экземпляр не должен стартовать, пока старый держит блокировку");
    assert.ok(logs.some((message) => message.includes("жду освобождения блокировки")));

    await storeA.close();
    assert.equal(db.lockOwner, null);
    await secondInit;
    assert.equal(secondReady, true);

    const loaded = await storeB.getApplication(1);
    assert.equal(loaded?.form.nickname, "Alex_2026");
    assert.equal(loaded?.createdAt, "2026-12-20T10:00:00.000Z");

    const second = await storeB.createApplication({ userId: 11, chatId: 11, form: { ...form, nickname: "Second" } });
    assert.equal(second.id, 2);
    const persisted = db.state as { applications: Record<string, { form: { nickname: string } }> };
    assert.equal(persisted.applications["2"]?.form.nickname, "Second");

    await storeB.close();
    assert.equal(db.lockOwner, null);
    assert.ok(db.pools.every((pool) => pool.closed));
  });
});

describe("PostgresStore: настоящий PostgreSQL (PGlite)", () => {
  it("хранит заявки и сессии в JSONB, переживает перезапуск и соблюдает уникальность", async () => {
    const port = await findFreePort();
    const database = await PGlite.create();
    const socket = new PGLiteSocketServer({ db: database, port, host: "127.0.0.1", maxConnections: 8 });
    await socket.start();
    const connectionString = `postgresql://postgres:postgres@127.0.0.1:${port}/postgres`;

    try {
      const createdAt = new Date("2026-12-20T11:00:00.000Z");
      const store = new PostgresStore({
        connectionString,
        lockRetryMs: 20,
        logger: silent,
        now: () => createdAt,
      });
      await store.init();

      await store.setSession(10, "age", { nickname: "Alex_2026", realName: "Алекс" });
      const application = await store.createApplication({
        userId: 10,
        chatId: 10,
        form,
        telegramUsername: "alex_tg",
      });
      assert.equal(application.id, 1);
      assert.equal(application.createdAt, createdAt.toISOString());

      await assert.rejects(
        () => store.createApplication({ userId: 11, chatId: 11, form: { ...form, nickname: "ALEX_2026" } }),
        (error: unknown) => error instanceof StoreConflictError && error.reason === "nickname_taken",
      );
      await assert.rejects(
        () => store.createApplication({ userId: 10, chatId: 10, form: { ...form, nickname: "Other" } }),
        (error: unknown) => error instanceof StoreConflictError && error.reason === "user_pending",
      );

      // Saving a stale object must keep adminMessages added by another code path.
      await store.saveApplication({ ...application, adminMessages: { "8007364621": 1001 } });
      await store.saveApplication({ ...application, status: "rejected", adminMessages: {} });

      await store.close();

      const restored = new PostgresStore({
        connectionString,
        lockRetryMs: 20,
        logger: silent,
        now: () => new Date("2026-12-20T12:00:00.000Z"),
      });
      await restored.init();

      assert.equal((await restored.getSession(10))?.step, "age");
      const saved = await restored.getApplication(1);
      assert.equal(saved?.status, "rejected");
      assert.deepEqual(saved?.form, form);
      assert.equal(saved?.telegramUsername, "alex_tg");
      assert.equal(saved?.createdAt, createdAt.toISOString());
      assert.deepEqual(saved?.adminMessages, { "8007364621": 1001 });

      const second = await restored.createApplication({ userId: 10, chatId: 10, form });
      assert.equal(second.id, 2);
      assert.equal((await restored.listApplications()).length, 2);

      await restored.deleteApplication(second.id);
      assert.equal(await restored.getApplication(2), undefined);
      await restored.close();
    } finally {
      await socket.stop().catch(() => undefined);
      await database.close().catch(() => undefined);
    }
  });
});
