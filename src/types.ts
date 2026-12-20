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
  telemetry: boolean;
  source: "hstats" | "rcon" | "none";
}

export interface CachedStatus {
  status: ServerStatus;
  savedAt: number;
}
