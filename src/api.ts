import type { CachedStatus, ServerStatus } from "./types";

const CACHE_KEY = "horiz4n:last-status:v1";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isUsage(value: unknown): boolean {
  if (!isRecord(value)) return false;
  return (
    typeof value.usedMb === "number" &&
    typeof value.totalMb === "number" &&
    typeof value.percent === "number"
  );
}

function isStatus(value: unknown): value is ServerStatus {
  if (!isRecord(value)) return false;
  if (typeof value.online !== "boolean") return false;
  if (!isRecord(value.players)) return false;
  if (typeof value.players.online !== "number" || typeof value.players.max !== "number") return false;
  if (!Array.isArray(value.players.names)) return false;

  const tps = value.tps;
  const tpsOk =
    tps === null ||
    (isRecord(tps) &&
      typeof tps.tps1 === "number" &&
      typeof tps.tps5 === "number" &&
      typeof tps.tps15 === "number");

  return (
    typeof value.checkedAt === "string" &&
    tpsOk &&
    (value.cpuPercent === null || typeof value.cpuPercent === "number") &&
    (value.ram === null || isUsage(value.ram)) &&
    (value.disk === null || isUsage(value.disk))
  );
}

function normalizeStatus(data: ServerStatus): ServerStatus {
  return {
    ...data,
    version: typeof data.version === "string" ? data.version : null,
    protocol: typeof data.protocol === "number" ? data.protocol : null,
    latencyMs: typeof data.latencyMs === "number" ? data.latencyMs : null,
    mspt: typeof data.mspt === "number" ? data.mspt : null,
    source: data.source === "hstats" || data.source === "rcon" ? data.source : "none",
    telemetry: Boolean(data.telemetry),
    players: {
      online: data.players.online,
      max: data.players.max,
      names: data.players.names.filter((name): name is string => typeof name === "string").slice(0, 12),
    },
  };
}

export async function fetchServerStatus(url: string, timeoutMs: number): Promise<ServerStatus> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method: "GET",
      headers: { Accept: "application/json" },
      cache: "no-store",
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data: unknown = await response.json();
    if (!isStatus(data)) throw new Error("Некорректный ответ API");
    return normalizeStatus(data);
  } finally {
    window.clearTimeout(timer);
  }
}

export function readCachedStatus(): CachedStatus | null {
  try {
    const raw = window.localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || typeof parsed.savedAt !== "number" || !isStatus(parsed.status)) return null;
    // Do not show stale data older than one hour as if it were current.
    if (Date.now() - parsed.savedAt > 60 * 60 * 1000) return null;
    return { status: normalizeStatus(parsed.status), savedAt: parsed.savedAt };
  } catch {
    return null;
  }
}

export function writeCachedStatus(status: ServerStatus): void {
  try {
    const payload: CachedStatus = { status, savedAt: Date.now() };
    window.localStorage.setItem(CACHE_KEY, JSON.stringify(payload));
  } catch {
    // Private mode / storage full — caching is optional.
  }
}
