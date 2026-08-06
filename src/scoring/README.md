# scoring

Field-level precision/recall/F1.

- Entity alignment: predicted entities are matched to gold entities via the
  entity spec's `identityFields` before any field comparison.
- Match modes per field: `exact`, `normalized` (case/whitespace/punctuation
  folding), `numeric` ("1" == "1.0"; non-numeric values fall back to
  normalized), `fuzzy` (similarity threshold), `judge` (delegated to the
  judge adapter).
- Output: per-field and micro-averaged `FieldScore`s assembled into a
  `Scorecard`.

Modules: `match.ts` (exact/normalized/numeric/fuzzy), `align.ts` (greedy one-to-one
identity matching), `score.ts` (tallies + rates; wrong value = FP+FN),
`report.ts` (console scorecard, two-model comparison, JSON).
