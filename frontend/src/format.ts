const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

/** A payday's label: a date for real payrolls, a time for minute-long demo periods. */
export const shortDate = (ms: number, period: number) =>
  new Date(ms).toLocaleString(undefined, period >= DAY ? { day: "numeric", month: "short" } : { hour: "2-digit", minute: "2-digit", second: period < HOUR ? "2-digit" : undefined, hourCycle: "h23" });

export function duration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s >= 172_800) return `${Math.floor(s / 86_400)} days`;
  if (s >= 7_200) return `${Math.floor(s / 3_600)} hours`;
  if (s >= 120) return `${Math.floor(s / 60)} min ${s % 60 ? `${s % 60} s` : ""}`.trim();
  return `${s} s`;
}

/** Lovelace as ada. Other units are shown as raw amounts with their asset name. */
export function money(amount: bigint, unit: string): string {
  if (unit !== "lovelace") return `${amount.toLocaleString()} ${assetName(unit)}`;
  return `${(Number(amount) / 1e6).toLocaleString(undefined, { maximumFractionDigits: 6 })} ada`;
}

export function assetName(unit: string): string {
  const bytes = (unit.slice(56).match(/../g) ?? []).map((h) => parseInt(h, 16));
  const text = String.fromCharCode(...bytes);
  return /^[\x20-\x7e]+$/.test(text) ? text : `${unit.slice(0, 8)}...`;
}

export const shortAddress = (a: string) => `${a.slice(0, 14)}...${a.slice(-6)}`;

/** An amount typed by a person: ada as lovelace, a token as a whole number of its smallest unit. */
export function parseAmount(text: string, unit: string): bigint {
  if (unit === "lovelace") return parseAda(text);
  if (!/^\d{1,18}$/.test(text.trim())) throw new Error("Enter the salary as a whole number.");
  return BigInt(text.trim());
}

/** Ada as lovelace, without floating point. */
function parseAda(text: string): bigint {
  const match = /^(\d{1,11})(?:\.(\d{1,6}))?$/.exec(text.trim());
  if (!match) throw new Error("Enter the salary as a number of ada, like 250 or 250.5.");
  return BigInt(match[1]!) * 1_000_000n + BigInt((match[2] ?? "").padEnd(6, "0"));
}
