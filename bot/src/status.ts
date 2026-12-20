import { status as pingMinecraftServer } from "minecraft-server-util";
import { Rcon } from "rcon-client";
import type { RconConfig } from "./config.js";

export interface TpsSnapshot {
  tps1: number;
  tps5: number;
  tps15: number;
}

export interface UsageSnapshot {
  usedMb: number;
  totalMb: number;
  percent: number;
}

export interface ServerStatus {
  online: boolean;
  checkedAt: string;
  address: string;
  version: string | null;
  protocol: number | null;
  latencyMs: number | null;
  players: {
    online: number;
    max: number;
    names: string[];
  };
  tps: TpsSnapshot | null;
  mspt: number | null;
  cpuPercent: number | null;
  ram: UsageSnapshot | null;
  disk: UsageSnapshot | null;
  /** True when the Horiz4nStatus plugin (hstats) returned CPU/RAM/Disk. */
  telemetry: boolean;
  source: "hstats" | "rcon" | "none";
}

export interface StatusLogger {
  warn(message: string): void;
}

export interface StatusServiceOptions {
  host: string;
  port: number;
  address: string;
  rcon: RconConfig;
  cacheTtlMs?: number;
  offlineCacheTtlMs?: number;
  pingTimeoutMs?: number;
  logger?: StatusLogger;
}

function round(value: number, digits = 2): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function toNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function stripMinecraftColors(raw: string): string {
  return raw.replace(/§./g, "").trim();
}

/** Parses Paper's `tps` output: "TPS from last 1m, 5m, 15m: 20.0, 20.0, 20.0". */
export function parseTpsResponse(raw: string): TpsSnapshot | null {
  const clean = stripMinecraftColors(raw);
  const match = clean.match(/TPS from last 1m, 5m, 15m:\s*\*?([\d.,]+),\s*\*?([\d.,]+),\s*\*?([\d.,]+)/i);
  if (!match) return null;
  const values = [match[1], match[2], match[3]].map((part) => Number((part ?? "").replace(",", ".")));
  if (values.some((value) => !Number.isFinite(value))) return null;
  const [tps1, tps5, tps15] = values as [number, number, number];
  return { tps1: round(tps1), tps5: round(tps5), tps15: round(tps15) };
}

/** Parses Paper's `mspt` output; returns the average tick time from the first window (5s). */
export function parseMsptResponse(raw: string): number | null {
  const clean = stripMinecraftColors(raw);
  const match = clean.match(/(\d+(?:[.,]\d+)?)\s*\/\s*(\d+(?:[.,]\d+)?)\s*\/\s*(\d+(?:[.,]\d+)?)/);
  if (!match) return null;
  return round(Number((match[1] ?? "").replace(",", ".")), 2);
}

function usage(used: number, total: number): UsageSnapshot {
  const percent = total > 0 ? clamp((used / total) * 100, 0, 100) : 0;
  return { usedMb: round(used, 1), totalMb: round(total, 1), percent: round(percent, 1) };
}

export interface HstatsPayload {
  tps: TpsSnapshot;
  mspt: number | null;
  cpuPercent: number;
  ram: UsageSnapshot;
  disk: UsageSnapshot;
}

/** Parses the JSON line printed by the Horiz4nStatus plugin's `hstats` RCON command. */
export function parseHstatsResponse(raw: string): HstatsPayload | null {
  const clean = stripMinecraftColors(raw);
  const start = clean.indexOf("{");
  const end = clean.lastIndexOf("}");
  if (start < 0 || end <= start) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(clean.slice(start, end + 1));
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const data = parsed as Record<string, unknown>;

  const tps1 = toNumber(data.tps1);
  const tps5 = toNumber(data.tps5);
  const tps15 = toNumber(data.tps15);
  const mspt = toNumber(data.mspt);
  const cpu = toNumber(data.cpu);
  const ramUsed = toNumber(data.ramUsed);
  const ramTotal = toNumber(data.ramTotal);
  const diskUsed = toNumber(data.diskUsed);
  const diskTotal = toNumber(data.diskTotal);

  if (tps1 === null || tps5 === null || tps15 === null || cpu === null) return null;
  if (ramUsed === null || ramTotal === null || diskUsed === null || diskTotal === null) return null;

  return {
    tps: { tps1: round(tps1), tps5: round(tps5), tps15: round(tps15) },
    mspt: mspt === null ? null : round(mspt),
    cpuPercent: round(clamp(cpu, 0, 100), 1),
    ram: usage(ramUsed, ramTotal),
    disk: usage(diskUsed, diskTotal),
  };
}

interface RconSnapshot {
  source: "hstats" | "rcon" | "none";
  tps: TpsSnapshot | null;
  mspt: number | null;
  cpuPercent: number | null;
  ram: UsageSnapshot | null;
  disk: UsageSnapshot | null;
}

async function collectViaRcon(rconConfig: RconConfig): Promise<RconSnapshot> {
  const timeout = Math.min(rconConfig.timeoutMs, 4000);
  const rcon = await Rcon.connect({
    host: rconConfig.host,
    port: rconConfig.port,
    password: rconConfig.password,
    timeout,
    connectTimeout: Math.min(timeout, 3000),
    reconnect: false,
  });

  try {
    let hstatsRaw = "";
    try {
      hstatsRaw = await rcon.send("hstats");
    } catch {
      // hstats may time out; fall back to vanilla commands below.
    }
    const hstats = parseHstatsResponse(hstatsRaw);
    if (hstats) {
      return {
        source: "hstats",
        tps: hstats.tps,
        mspt: hstats.mspt,
        cpuPercent: hstats.cpuPercent,
        ram: hstats.ram,
        disk: hstats.disk,
      };
    }

    let tps: TpsSnapshot | null = null;
    let mspt: number | null = null;
    try {
      tps = parseTpsResponse(await rcon.send("tps"));
    } catch {
      // Server may not support the command or RCON dropped; leave nulls.
    }
    try {
      mspt = parseMsptResponse(await rcon.send("mspt"));
    } catch {
      // Same as above.
    }
    return {
      source: tps || mspt !== null ? "rcon" : "none",
      tps,
      mspt,
      cpuPercent: null,
      ram: null,
      disk: null,
    };
  } finally {
    await rcon.end().catch(() => undefined);
  }
}

function offlineStatus(address: string, checkedAt: string): ServerStatus {
  return {
    online: false,
    checkedAt,
    address,
    version: null,
    protocol: null,
    latencyMs: null,
    players: { online: 0, max: 0, names: [] },
    tps: null,
    mspt: null,
    cpuPercent: null,
    ram: null,
    disk: null,
    telemetry: false,
    source: "none",
  };
}

/**
 * Collects live Minecraft status:
 * - Server List Ping for online/players/version/latency;
 * - RCON `hstats` (Horiz4nStatus plugin) for TPS/CPU/RAM/Disk, with `tps`/`mspt` fallback.
 * Results are cached briefly so a burst of site visitors does not hammer the server.
 */
export class ServerStatusService {
  private readonly options: StatusServiceOptions;
  private readonly logger: StatusLogger;
  private cached: { fetchedAt: number; status: ServerStatus } | null = null;
  private inFlight: Promise<ServerStatus> | null = null;

  constructor(options: StatusServiceOptions) {
    this.options = options;
    this.logger = options.logger ?? { warn: (message) => console.warn(message) };
  }

  async getStatus(): Promise<ServerStatus> {
    if (this.cached) {
      const ttl = this.cached.status.online
        ? (this.options.cacheTtlMs ?? 15000)
        : (this.options.offlineCacheTtlMs ?? 10000);
      if (Date.now() - this.cached.fetchedAt < ttl) return this.cached.status;
    }
    if (this.inFlight) return this.inFlight;

    this.inFlight = this.collect()
      .then((status) => {
        this.cached = { fetchedAt: Date.now(), status };
        return status;
      })
      .finally(() => {
        this.inFlight = null;
      });
    return this.inFlight;
  }

  private async collect(): Promise<ServerStatus> {
    const checkedAt = new Date().toISOString();
    const { host, port, address } = this.options;

    let ping;
    try {
      ping = await pingMinecraftServer(host, port, {
        timeout: this.options.pingTimeoutMs ?? 5000,
        enableSRV: false,
      });
    } catch {
      return offlineStatus(address, checkedAt);
    }

    let rconSnapshot: RconSnapshot | null = null;
    try {
      rconSnapshot = await collectViaRcon(this.options.rcon);
    } catch (error) {
      this.logger.warn(
        `[status] RCON недоступен при сборе статистики: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    const names = (ping.players.sample ?? [])
      .map((player) => player.name)
      .filter((name): name is string => typeof name === "string" && name.length > 0)
      .slice(0, 12);

    return {
      online: true,
      checkedAt: new Date().toISOString(),
      address,
      version: ping.version?.name ?? null,
      protocol: ping.version?.protocol ?? null,
      latencyMs: Math.round(ping.roundTripLatency),
      players: {
        online: Math.max(0, ping.players.online),
        max: Math.max(0, ping.players.max),
        names,
      },
      tps: rconSnapshot?.tps ?? null,
      mspt: rconSnapshot?.mspt ?? null,
      cpuPercent: rconSnapshot?.cpuPercent ?? null,
      ram: rconSnapshot?.ram ?? null,
      disk: rconSnapshot?.disk ?? null,
      telemetry: rconSnapshot?.source === "hstats",
      source: rconSnapshot?.source ?? "none",
    };
  }
}
