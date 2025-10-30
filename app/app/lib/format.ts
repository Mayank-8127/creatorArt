const LAMPORTS_PER_SOL = BigInt(1_000_000_000);

function normalizeLamports(value: string | bigint): bigint {
  if (typeof value === "bigint") {
    return value;
  }
  return BigInt(value || "0");
}

export function formatLamports(value: string | bigint, fractionDigits = 2): string {
  const lamports = normalizeLamports(value);
  const zero = BigInt(0);
  const sign = lamports < zero ? "-" : "";
  const abs = lamports < zero ? lamports * BigInt(-1) : lamports;
  const whole = abs / LAMPORTS_PER_SOL;
  const remainder = abs % LAMPORTS_PER_SOL;

  if (fractionDigits <= 0) {
    return `${sign}${whole.toString()}`;
  }

  const fraction = remainder.toString().padStart(9, "0").slice(0, fractionDigits);
  const trimmedFraction = fraction.replace(/0+$/, "");
  return trimmedFraction
    ? `${sign}${whole.toString()}.${trimmedFraction}`
    : `${sign}${whole.toString()}`;
}

export function lamportsToNumber(value: string | bigint): number {
  const lamports = normalizeLamports(value);
  return Number(lamports) / 1_000_000_000;
}

export function formatNumber(value: number, options?: Intl.NumberFormatOptions): string {
  return new Intl.NumberFormat("en-US", options).format(value);
}

export function formatCompactNumber(value: number): string {
  return formatNumber(value, { notation: "compact", maximumFractionDigits: 1 });
}

export function formatRelativeTime(isoTimestamp: string | null | undefined): string {
  if (!isoTimestamp) {
    return "--";
  }
  const date = new Date(isoTimestamp);
  const now = Date.now();
  const diffMs = now - date.getTime();
  if (Number.isNaN(diffMs)) {
    return "--";
  }
  const diffMinutes = Math.floor(diffMs / (60 * 1000));
  if (diffMinutes < 1) {
    return "just now";
  }
  if (diffMinutes < 60) {
    return `${diffMinutes}m ago`;
  }
  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) {
    return `${diffHours}h ago`;
  }
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) {
    return `${diffDays}d ago`;
  }
  return date.toLocaleDateString();
}
