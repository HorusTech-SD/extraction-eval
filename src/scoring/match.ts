import type { FieldSpec } from "../types.js";

/**
 * Field-value comparison for the three deterministic match modes.
 * The "judge" mode is handled by the judge adapter, not here.
 */

export function normalizeValue(value: unknown): string {
  return String(value ?? "")
    .toLowerCase()
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

/** Similarity in [0,1] via Levenshtein distance over normalized strings. */
export function similarity(a: string, b: string): number {
  const s = normalizeValue(a);
  const t = normalizeValue(b);
  if (s === t) return 1;
  if (s.length === 0 || t.length === 0) return 0;

  let prev = Array.from({ length: t.length + 1 }, (_, j) => j);
  for (let i = 1; i <= s.length; i++) {
    const curr = [i];
    for (let j = 1; j <= t.length; j++) {
      curr[j] = Math.min(
        prev[j]! + 1,
        curr[j - 1]! + 1,
        prev[j - 1]! + (s[i - 1] === t[j - 1] ? 0 : 1),
      );
    }
    prev = curr;
  }
  return 1 - prev[t.length]! / Math.max(s.length, t.length);
}

/**
 * Numeric equality over string-typed values: "1", "1.0", and " 1.00 " agree.
 * Non-numeric values fall back to normalized string comparison, so a value
 * like "varies" still matches itself without a special case upstream.
 */
export function numericMatches(predicted: unknown, gold: unknown): boolean {
  // Number("") === 0, so guard empty strings out of the numeric path — an
  // empty prediction must never numerically equal a real zero.
  const ps = String(predicted).trim();
  const gs = String(gold).trim();
  if (ps !== "" && gs !== "") {
    const p = Number(ps);
    const g = Number(gs);
    if (Number.isFinite(p) && Number.isFinite(g)) return p === g;
  }
  return normalizeValue(predicted) === normalizeValue(gold);
}

export function fieldMatches(
  spec: FieldSpec,
  predicted: unknown,
  gold: unknown,
): boolean {
  if (predicted == null || gold == null) return false;
  switch (spec.match) {
    case "exact":
      return String(predicted) === String(gold);
    case "normalized":
      return normalizeValue(predicted) === normalizeValue(gold);
    case "numeric":
      return numericMatches(predicted, gold);
    case "fuzzy":
      return (
        similarity(String(predicted), String(gold)) >=
        (spec.fuzzyThreshold ?? 0.9)
      );
    case "judge":
      throw new Error(
        `field "${spec.name}" uses judge matching — score it through the judge adapter`,
      );
  }
}
