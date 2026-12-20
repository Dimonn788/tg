import {
  classifyRconError,
  describeRconError,
  type RconFailureKind,
  type WhitelistGateway,
  type WhitelistResult,
} from "./rcon.js";
import type { Application, Store } from "./store.js";

export type DecisionAction = "accept" | "reject";

export interface AdminActor {
  id: number;
  name: string;
}

export type DecisionResult =
  | { ok: true; application: Application; alreadyWhitelisted: boolean }
  | {
      ok: false;
      code: "not_found" | "already_decided" | "in_progress" | "rcon_failed";
      message: string;
      application?: Application;
      /** Set for rcon_failed: "player_not_found" means the nickname itself was rejected by Mojang. */
      failureKind?: RconFailureKind;
    };

export class ApplicationService {
  private readonly inFlight = new Set<number>();

  constructor(
    private readonly store: Store,
    private readonly whitelist: WhitelistGateway,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /**
   * Applies an admin decision. Only one decision per application can run at a time.
   * RCON errors leave the application pending so the admin can retry.
   */
  async decide(applicationId: number, action: DecisionAction, admin: AdminActor): Promise<DecisionResult> {
    const application = await this.store.getApplication(applicationId);
    if (!application) {
      return { ok: false, code: "not_found", message: `Заявка №${applicationId} не найдена.` };
    }
    if (application.status !== "pending") {
      return {
        ok: false,
        code: "already_decided",
        message: `Заявка №${applicationId} уже рассмотрена.`,
        application,
      };
    }
    if (this.inFlight.has(applicationId)) {
      return { ok: false, code: "in_progress", message: `Заявка №${applicationId} уже обрабатывается.` };
    }

    this.inFlight.add(applicationId);
    try {
      const decidedAt = this.now().toISOString();

      if (action === "reject") {
        const updated: Application = {
          ...application,
          status: "rejected",
          decidedAt,
          decidedBy: admin.id,
          decidedByName: admin.name,
        };
        await this.store.saveApplication(updated);
        return { ok: true, application: updated, alreadyWhitelisted: false };
      }

      let rconResult: WhitelistResult;
      try {
        rconResult = await this.whitelist.add(application.form.nickname);
      } catch (error) {
        return {
          ok: false,
          code: "rcon_failed",
          message: describeRconError(error),
          failureKind: classifyRconError(error),
          application,
        };
      }

      const updated: Application = {
        ...application,
        status: "accepted",
        decidedAt,
        decidedBy: admin.id,
        decidedByName: admin.name,
        rconResponse: rconResult.response,
        alreadyWhitelisted: rconResult.alreadyWhitelisted,
      };
      await this.store.saveApplication(updated);
      return { ok: true, application: updated, alreadyWhitelisted: rconResult.alreadyWhitelisted };
    } finally {
      this.inFlight.delete(applicationId);
    }
  }
}
