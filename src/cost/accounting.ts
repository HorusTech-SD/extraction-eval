import type { TokenUsage } from "../types.js";

/**
 * Cost accounting with a caller-supplied price table.
 *
 * Prices are configuration, not code: hardcoded price tables go stale in a
 * public repo, so the harness refuses to guess. Per 1M tokens, USD.
 */

export interface PriceTable {
  [model: string]: { inputPer1M: number; outputPer1M: number };
}

export function priceUsage(
  model: string,
  prices: PriceTable,
  usage: { contentHash: string; inputTokens: number; outputTokens: number },
): TokenUsage {
  const price = prices[model];
  if (!price) {
    throw new Error(
      `no price entry for model "${model}" — add it to the price table`,
    );
  }
  return {
    ...usage,
    cost:
      (usage.inputTokens / 1_000_000) * price.inputPer1M +
      (usage.outputTokens / 1_000_000) * price.outputPer1M,
  };
}

export function totalCost(usage: TokenUsage[]): number {
  return usage.reduce((sum, u) => sum + u.cost, 0);
}
