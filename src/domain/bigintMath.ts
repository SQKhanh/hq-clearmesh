import type { WrapQuote } from "./types";

export const MAX_UINT64 = (1n << 64n) - 1n;
export const SCALE_18_TO_6 = 1_000_000_000_000n;
export const MAX_OPERATOR_TTL_SECONDS = 86_400;
const MICRO_FACTOR = 1_000_000n;

export function assertUint64Range(value: bigint): bigint {
  if (value < 0n || value > MAX_UINT64) {
    throw new RangeError(`Value ${value.toString()} outside euint64 bounds [0, 2^64-1]`);
  }
  return value;
}

export function parseDecimalToMicroUsdt(raw: string): bigint {
  const trimmed = raw.trim();
  if (!/^\d+(?:\.\d{1,6})?$/.test(trimmed)) {
    throw new RangeError(`Invalid cUSDT amount: "${trimmed}" (max 6 decimals)`);
  }
  const parts = trimmed.split(".");
  const whole = BigInt(parts[0] ?? "0");
  const fracRaw = (parts[1] ?? "").padEnd(6, "0");
  const frac = BigInt(fracRaw);
  return assertUint64Range(whole * MICRO_FACTOR + frac);
}

export function formatMicroUsdt(amount6: bigint): string {
  const neg = amount6 < 0n;
  const abs = neg ? -amount6 : amount6;
  const whole = abs / MICRO_FACTOR;
  const frac = abs % MICRO_FACTOR;
  const wholeStr = whole.toLocaleString("en-US");
  const fracPadded = frac.toString().padStart(6, "0");
  const trimmedFrac = fracPadded.replace(/0+$/, "");
  const displayFrac = trimmedFrac.length <= 2 ? fracPadded.slice(0, 2) : trimmedFrac;
  return `${neg ? "-" : ""}${wholeStr}.${displayFrac}`;
}

export function quoteWrap18To6(underlyingAmount18: bigint): WrapQuote {
  if (underlyingAmount18 < 0n) {
    throw new RangeError("Wrap amount cannot be negative");
  }
  const confidentialOutput6 = assertUint64Range(underlyingAmount18 / SCALE_18_TO_6);
  const dustRemainder18 = underlyingAmount18 % SCALE_18_TO_6;
  const consumedUnderlying18 = confidentialOutput6 * SCALE_18_TO_6;
  return {
    underlyingInput18: underlyingAmount18,
    confidentialOutput6,
    consumedUnderlying18,
    dustRemainder18,
  };
}

export function quoteUnwrap6To18(confidentialAmount6: bigint): bigint {
  assertUint64Range(confidentialAmount6);
  return confidentialAmount6 * SCALE_18_TO_6;
}

export function validateOperatorExpiry(
  nowSeconds: number,
  untilSeconds: number,
): {
  readonly valid: boolean;
  readonly ttlSeconds: number;
  readonly reason: string;
} {
  if (!Number.isInteger(nowSeconds) || !Number.isInteger(untilSeconds) || untilSeconds < 0) {
    return {
      valid: false,
      ttlSeconds: 0,
      reason: "Expiry timestamp must be a non-negative integer",
    };
  }
  if (untilSeconds === 0 || untilSeconds <= nowSeconds) {
    return {
      valid: false,
      ttlSeconds: 0,
      reason: "Operator authorization is revoked or expired",
    };
  }
  const ttlSeconds = untilSeconds - nowSeconds;
  if (ttlSeconds > MAX_OPERATOR_TTL_SECONDS) {
    return {
      valid: false,
      ttlSeconds,
      reason: `Operator TTL ${ttlSeconds}s exceeds 24h cap (${MAX_OPERATOR_TTL_SECONDS}s)`,
    };
  }
  return {
    valid: true,
    ttlSeconds,
    reason: "Active short-expiry operator grant",
  };
}
