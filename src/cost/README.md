# cost

Token and dollar accounting per run.

- Caller-supplied price table (no hardcoded prices going stale in the repo).
- Per-document and per-run token/cost totals.
- `costPerAccurateField`: run cost divided by true-positive field
  extractions — the number that makes model comparisons honest.

Module: `accounting.ts` (`PriceTable`, `priceUsage`, `totalCost`).
