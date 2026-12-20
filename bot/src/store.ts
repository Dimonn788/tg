import fs from "node:fs";
import path from "node:path";

export interface ApplicationForm {
  nickname: string;
  realName: string;
  age: number;
  adequate: boolean;
  adequacy: number;
  tgUsername: string;
  /** True when the applicant confirmed reading the server rules. Optional for old applications. */
  rulesAccepted?: boolean;
}

export type ApplicationStatus = "pending" | "accepted" | "rejected";

export interface Application {
  id: number;
  status: ApplicationStatus;
  userId: number;
  chatId: number;
  form: ApplicationForm;
  /** Applicant's current Telegram @username at the moment of submission, if they have one. */
  telegramUsername?: string;
  createdAt: string;
  decidedAt?: string;
  decidedBy?: number;
  decidedByName?: string;
  rconResponse?: string;
  alreadyWhitelisted?: boolean;
  /** Message IDs of the cards sent to each admin, keyed by admin Telegram ID. */
  adminMessages: Record<string, number>;
}

export type SessionStep =
  | "nickname"
  | "real_name"
  | "age"
  | "adequate"
  | "adequacy"
  | "tg_username"
  | "rules"
  | "confirm";

export interface Draft {
  nickname?: string;
  realName?: string;
  age?: number;
  adequate?: boolean;
  adequacy?: number;
  tgUsername?: string;
  rulesAccepted?: boolean;
}

export interface Session {
  step: SessionStep;
  draft: Draft;
  updatedAt: string;
}

export interface State {
  version: 1;
  nextId: number;
  applications: Record<string, Application>;
  sessions: Record<string, Session>;
}

export interface CreateApplicationInput {
  userId: number;
  chatId: number;
  form: ApplicationForm;
  telegramUsername?: string;
}

export type StoreConflictReason = "user_pending" | "nickname_taken";

/** Thrown when an application cannot be created because of an active duplicate. */
export class StoreConflictError extends Error {
  constructor(
    public readonly reason: StoreConflictReason,
    public readonly existing: Application,
  ) {
    super(
      reason === "user_pending"
        ? "У игрока уже есть заявка в ожидании."
        : "Этот никнейм уже используется в активной заявке.",
    );
    this.name = "StoreConflictError";
  }
}

export interface Store {
  init(): Promise<void>;
  close(): Promise<void>;

  getSession(userId: number): Promise<Session | undefined>;
  setSession(userId: number, step: SessionStep, draft: Draft): Promise<Session>;
  deleteSession(userId: number): Promise<void>;

  createApplication(input: CreateApplicationInput): Promise<Application>;
  getApplication(id: number): Promise<Application | undefined>;
  saveApplication(application: Application): Promise<void>;
  deleteApplication(id: number): Promise<void>;
  listApplications(): Promise<Application[]>;
  findPendingByUser(userId: number): Promise<Application | undefined>;
  findLatestByUser(userId: number): Promise<Application | undefined>;
  /** Returns a pending or accepted application that already uses this nickname (case-insensitive). */
  findActiveByNickname(nickname: string): Promise<Application | undefined>;
}

export function createEmptyState(): State {
  return { version: 1, nextId: 1, applications: {}, sessions: {} };
}

export function cloneStateValue<T>(value: T): T {
  return structuredClone(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Validates the state document loaded from a file or from PostgreSQL. */
export function parseState(parsed: unknown, source: string): State {
  if (
    !isRecord(parsed) ||
    parsed.version !== 1 ||
    typeof parsed.nextId !== "number" ||
    !Number.isSafeInteger(parsed.nextId) ||
    parsed.nextId < 1 ||
    !isRecord(parsed.applications) ||
    !isRecord(parsed.sessions)
  ) {
    throw new Error(`Хранилище ${source} имеет неподдерживаемый формат.`);
  }
  return parsed as unknown as State;
}

function loadStateFile(filePath: string): State {
  let raw: string;
  try {
    raw = fs.readFileSync(filePath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return createEmptyState();
    throw error;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(`Файл данных ${filePath} повреждён: не удалось разобрать JSON. Исправьте или удалите его.`, {
      cause: error,
    });
  }

  return parseState(parsed, filePath);
}

/**
 * In-memory state with serialized, awaited persistence.
 * Mutations change memory synchronously and then write a snapshot through a queue,
 * so later writes never finish before earlier ones.
 */
export abstract class StatefulStore implements Store {
  protected state: State;
  protected readonly now: () => Date;
  private saveChain: Promise<void> = Promise.resolve();

  protected constructor(initialState: State, now: () => Date) {
    this.state = initialState;
    this.now = now;
  }

  protected abstract persist(snapshot: State): Promise<void>;

  async init(): Promise<void> {
    // Subclasses that need I/O override this.
  }

  async close(): Promise<void> {
    await this.flush();
  }

  /** Waits for all scheduled writes (errors from earlier writes are ignored here). */
  protected async flush(): Promise<void> {
    await this.saveChain.catch(() => undefined);
  }

  protected enqueuePersist(): Promise<void> {
    const snapshot = cloneStateValue(this.state);
    const run = this.saveChain.then(() => this.persist(snapshot));
    this.saveChain = run.catch(() => undefined);
    return run;
  }

  private listInternal(): Application[] {
    return Object.values(this.state.applications).sort((a, b) => a.id - b.id);
  }

  private findPendingInternal(userId: number): Application | undefined {
    return this.listInternal()
      .reverse()
      .find((application) => application.userId === userId && application.status === "pending");
  }

  private findActiveByNicknameInternal(nickname: string): Application | undefined {
    const needle = nickname.toLowerCase();
    return this.listInternal().find(
      (application) =>
        (application.status === "pending" || application.status === "accepted") &&
        application.form.nickname.toLowerCase() === needle,
    );
  }

  async getSession(userId: number): Promise<Session | undefined> {
    const session = this.state.sessions[String(userId)];
    return session ? cloneStateValue(session) : undefined;
  }

  async setSession(userId: number, step: SessionStep, draft: Draft): Promise<Session> {
    const session: Session = { step, draft: cloneStateValue(draft), updatedAt: this.now().toISOString() };
    this.state.sessions[String(userId)] = session;
    await this.enqueuePersist();
    return cloneStateValue(session);
  }

  async deleteSession(userId: number): Promise<void> {
    if (this.state.sessions[String(userId)]) {
      delete this.state.sessions[String(userId)];
      await this.enqueuePersist();
    }
  }

  async createApplication(input: CreateApplicationInput): Promise<Application> {
    // Synchronous checks plus mutations protect against concurrent submissions in this process.
    const pending = this.findPendingInternal(input.userId);
    if (pending) throw new StoreConflictError("user_pending", cloneStateValue(pending));

    const nicknameConflict = this.findActiveByNicknameInternal(input.form.nickname);
    if (nicknameConflict) throw new StoreConflictError("nickname_taken", cloneStateValue(nicknameConflict));

    const id = this.state.nextId;
    this.state.nextId += 1;
    const application: Application = {
      id,
      status: "pending",
      userId: input.userId,
      chatId: input.chatId,
      form: cloneStateValue(input.form),
      ...(input.telegramUsername ? { telegramUsername: input.telegramUsername } : {}),
      createdAt: this.now().toISOString(),
      adminMessages: {},
    };
    this.state.applications[String(id)] = application;
    await this.enqueuePersist();
    return cloneStateValue(application);
  }

  async getApplication(id: number): Promise<Application | undefined> {
    const application = this.state.applications[String(id)];
    return application ? cloneStateValue(application) : undefined;
  }

  async saveApplication(application: Application): Promise<void> {
    const existing = this.state.applications[String(application.id)];
    if (!existing) throw new Error(`Заявка №${application.id} не найдена.`);
    this.state.applications[String(application.id)] = {
      ...cloneStateValue(application),
      // Message IDs can be added concurrently while a decision is waiting for RCON.
      adminMessages: { ...existing.adminMessages, ...application.adminMessages },
    };
    await this.enqueuePersist();
  }

  async deleteApplication(id: number): Promise<void> {
    if (this.state.applications[String(id)]) {
      delete this.state.applications[String(id)];
      await this.enqueuePersist();
    }
  }

  async listApplications(): Promise<Application[]> {
    return this.listInternal().map(cloneStateValue);
  }

  async findPendingByUser(userId: number): Promise<Application | undefined> {
    const application = this.findPendingInternal(userId);
    return application ? cloneStateValue(application) : undefined;
  }

  async findLatestByUser(userId: number): Promise<Application | undefined> {
    const application = this.listInternal()
      .reverse()
      .find((item) => item.userId === userId);
    return application ? cloneStateValue(application) : undefined;
  }

  async findActiveByNickname(nickname: string): Promise<Application | undefined> {
    const application = this.findActiveByNicknameInternal(nickname);
    return application ? cloneStateValue(application) : undefined;
  }
}

/** Local JSON-file storage. Not durable on ephemeral hosting (Layero) — use PostgreSQL there. */
export class FileStore extends StatefulStore {
  private readonly filePath: string;

  constructor(filePath: string, now: () => Date = () => new Date()) {
    super(loadStateFile(filePath), now);
    this.filePath = filePath;
  }

  protected async persist(snapshot: State): Promise<void> {
    await fs.promises.mkdir(path.dirname(this.filePath), { recursive: true });
    const tempPath = `${this.filePath}.tmp`;
    await fs.promises.writeFile(tempPath, `${JSON.stringify(snapshot, null, 2)}\n`, "utf8");
    await fs.promises.rename(tempPath, this.filePath);
  }
}
