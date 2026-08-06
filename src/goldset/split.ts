/**
 * Deterministic split assignment.
 *
 * A document's split is a pure function of its content hash: reprocessing,
 * re-fetching, or re-importing the same document can never move it across
 * the train/eval boundary. No RNG, no insertion-order dependence.
 */

const HASH_SPACE = 0x100000000; // first 8 hex chars -> 32-bit space

export function assignSplit(
  contentHash: string,
  evalFraction: number,
): "train" | "eval" {
  if (!/^[0-9a-f]{64}$/.test(contentHash)) {
    throw new Error(`assignSplit: not a sha256 hex hash: ${contentHash}`);
  }
  if (evalFraction < 0 || evalFraction > 1) {
    throw new Error(`assignSplit: evalFraction out of range: ${evalFraction}`);
  }
  const bucket = parseInt(contentHash.slice(0, 8), 16) / HASH_SPACE;
  return bucket < evalFraction ? "eval" : "train";
}

/** Assign splits for a set of hashes. Returns the immutable splits record. */
export function freezeSplits(
  contentHashes: string[],
  evalFraction: number,
): Record<string, "train" | "eval"> {
  const splits: Record<string, "train" | "eval"> = {};
  for (const hash of contentHashes) {
    splits[hash] = assignSplit(hash, evalFraction);
  }
  return splits;
}
