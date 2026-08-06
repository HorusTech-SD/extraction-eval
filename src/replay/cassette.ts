import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

/**
 * Cassettes: recorded model responses keyed by a stable request fingerprint.
 *
 * A cassette file is a JSON map of fingerprint -> response. Fingerprints
 * hash (provider, model, request payload) with sorted keys, so semantically
 * identical requests hit the same entry regardless of key order.
 */

export interface CassetteEntry {
  provider: string;
  model: string;
  /** The raw response payload, provider-shaped. */
  response: unknown;
  inputTokens: number;
  outputTokens: number;
}

export type Cassette = Record<string, CassetteEntry>;

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`);
  return `{${entries.join(",")}}`;
}

export function fingerprint(
  provider: string,
  model: string,
  request: unknown,
): string {
  return createHash("sha256")
    .update(stableStringify({ provider, model, request }), "utf8")
    .digest("hex");
}

export function loadCassette(path: string): Cassette {
  if (!existsSync(path)) return {};
  return JSON.parse(readFileSync(path, "utf8")) as Cassette;
}

export function saveCassette(path: string, cassette: Cassette): void {
  writeFileSync(path, JSON.stringify(cassette, null, 2) + "\n", "utf8");
}
