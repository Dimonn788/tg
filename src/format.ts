export function formatMb(mb: number): string {
  if (!Number.isFinite(mb)) return "—";
  if (mb >= 1024) {
    const gb = mb / 1024;
    return `${gb >= 100 ? gb.toFixed(0) : gb.toFixed(1)} ГБ`;
  }
  return `${Math.round(mb)} МБ`;
}

export function formatPercent(value: number | null | undefined, digits = 0): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return `${value.toFixed(digits)}%`;
}

export function formatNumber(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return value.toFixed(digits);
}

export function formatClock(timestamp: number | string | null | undefined): string {
  if (timestamp === null || timestamp === undefined) return "—";
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

export function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, value));
}

export function tpsStatus(tps: number | null | undefined): { label: string; level: "good" | "warn" | "bad" | "unknown" } {
  if (tps === null || tps === undefined || !Number.isFinite(tps)) return { label: "нет данных", level: "unknown" };
  if (tps >= 19.5) return { label: "стабильно", level: "good" };
  if (tps >= 18) return { label: "нормально", level: "warn" };
  return { label: "проседает", level: "bad" };
}
