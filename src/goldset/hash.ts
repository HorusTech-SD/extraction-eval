import { createHash } from "node:crypto";

/**
 * Content normalization before hashing.
 *
 * The hash must survive the accidents of re-fetching: CRLF vs LF, trailing
 * whitespace, a missing final newline. It must NOT survive real content
 * changes — so normalization stops at whitespace and never touches words.
 */
export function normalizeContent(content: string): string {
  return content
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[ \t]+$/, ""))
    .join("\n")
    .replace(/\n+$/, "");
}

/** SHA-256 of normalized content, hex-encoded. The document's identity. */
export function contentHash(content: string): string {
  return createHash("sha256")
    .update(normalizeContent(content), "utf8")
    .digest("hex");
}
