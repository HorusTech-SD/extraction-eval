# goldset

Frozen gold-set management.

- Content-hash-keyed split assignment: a document's train/eval placement is a
  pure function of its content hash and is written into the dataset manifest
  once. Re-fetching or reprocessing the same document can never move it across
  the split boundary.
- Version-pinned manifests: every scorecard references the exact
  `name@version` of the gold data it was computed against.

Modules: `hash.ts` (content normalization + SHA-256), `split.ts`
(hash-based assignment), `manifest.ts` (load/save/validate + split selection).
