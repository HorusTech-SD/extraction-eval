# demo

Worked example: a two-model extraction comparison over a small public-domain
document set, scored per field, with cost accounting — and **zero live API
calls**. Every model response is served from `cassettes/` in replay mode,
where a cache miss is a hard error.

```bash
npm run demo            # scorecards + comparison table
npm run demo -- --json  # machine-readable output
```

## What it shows

Two fictional extraction models run over the eval split of the corpus:

- **scout-mini** — cheap, with the classic cheap-model failure profile:
  a dropped entity, a hallucinated one, a misread course code, garbled dates.
- **atlas-pro** — expensive and nearly clean.

The comparison view puts per-field F1 deltas next to cost-per-accurate-field,
which is the honest way to pick between them.

## Corpus provenance

U.S. federal government works are not subject to copyright (17 U.S.C. §105).
Each corpus document is plain text extracted from a page authored and
published by a federal agency, with no embedded third-party content.

| File                                  | Source URL                                                                               | Fetched    | Redistribution basis              |
| ------------------------------------- | ---------------------------------------------------------------------------------------- | ---------- | --------------------------------- |
| `is-course-list-page1.txt`            | https://training.fema.gov/is/crslist.aspx?lang=en                                        | 2026-07-30 | U.S. federal work, 17 U.S.C. §105 |
| `is-course-list-page2.txt`            | https://training.fema.gov/is/crslist.aspx?lang=en&page=2                                 | 2026-07-30 | U.S. federal work, 17 U.S.C. §105 |
| `is-course-list-page3.txt`            | https://training.fema.gov/is/crslist.aspx?lang=en&page=3                                 | 2026-07-30 | U.S. federal work, 17 U.S.C. §105 |
| `fema-is-100c.md`                     | https://training.fema.gov/is/courseoverview.aspx?code=IS-100.c                           | 2026-07-30 | U.S. federal work, 17 U.S.C. §105 |
| `fema-is-700b.md`                     | https://training.fema.gov/is/courseoverview.aspx?code=IS-700.b                           | 2026-07-30 | U.S. federal work, 17 U.S.C. §105 |
| `au-acsc.pdf` → `au-acsc-courses.txt` | Air University Catalog (airuniversity.af.edu), ACSC course descriptions, 2 pages         | 2026-07-31 | U.S. federal work, 17 U.S.C. §105 |
| `nps-ae.pdf` → `nps-ae-courses.txt`   | Naval Postgraduate School Academic Catalog (nps.edu), Feb 2026, AE course pages, 2 pages | 2026-07-31 | U.S. federal work, 17 U.S.C. §105 |
| `haskell.pdf` → `haskell-courses.txt` | Haskell Indian Nations University Academic Catalog AY24-25 (haskell.edu), 2 pages        | 2026-07-31 | U.S. federal work, 17 U.S.C. §105 |

Three entity types, three difficulty tiers:

- `course` (`is-course-list-*.txt`): FEMA Emergency Management Institute
  Independent Study course listings — code, title, release date, credit
  value + credit unit. Entity lists with typed fields.
- `catalogCourse` (`au-*`, `nps-*`, `haskell-*`): real academic-catalog
  course descriptions — subject code + course number identity, long
  description, a credit range (min/max) + unit of measurement,
  prerequisites. The Haskell
  pages are two-column PDF text where descriptions straddle the column
  break — the layout that defeats naive extraction. The two-model
  comparison runs on both this and `course`.
- `courseDetail` (`fema-is-*.md`): per-course overview pages with long-text
  fields (description, prerequisites, length) — the target for `judge`-mode
  scoring.

The field categories are the ones course-catalog extraction lives and dies
by in practice: a compound identity (subject code + course number),
human-text fields (fuzzy or judge-scored), numeric credit values paired
with a separate unit-of-measurement field (a right number with the wrong
unit is its own error class), and long-text requirement fields where "None"
vs. missing matters.

Credit coverage in the `catalogCourse` schema: `credits_min` and
`credits_max` (a numeric range; a single stated credit value sets both to
that value), `credit_type` (the CTDL credit-type term, e.g.
`ContinuingEducationUnit`, `ClockHour`, or `UNKNOWN`), `non_credit` (a
boolean flag), and `ceu_credits` (a numeric CEU count — Continuing
Education Units, the unit professional-education courses are measured in;
distinct from academic credits, a course can carry both). The field set
covers the xTRA course entity's credit coverage — ranges, CTDL credit-type
terms, a noncredit flag, and CEUs — under this harness's own field names.

Gold-labeling note: these credit-coverage fields are labeled only where the
source text explicitly states them; absence is the honest label, so an
unstated field is omitted rather than guessed. In particular, `non_credit` is
labeled only when true (mirroring the extraction prompt); credit courses omit
it.

## A note on prices

Model prices for cost accounting live in `prices.json` (USD per 1M tokens,
input/output). Claude Sonnet 5 uses Amazon Bedrock on-demand pricing
(us-east-1); the listed $2.00 / $10.00 is promotional launch pricing through
2026-08-31 and should be revisited after that date. Claude Haiku 4.5 is not
yet listed on the Bedrock pricing page, so its entry ($1.00 / $5.00) is
estimated and should be reconciled once Bedrock publishes it.

## The chain, end to end

```
PDF ──ingest──▶ text ──model──▶ entities ──score──▶ P/R/F1 + cost
```

The catalog corpus starts as real PDFs (`corpus-pdfs/`). `npm run ingest`
converts them with `pdftotext -layout` into `corpus/` — layout-preserving
text where two-column pages interleave, exactly the failure surface
extraction has to survive. A test pins `corpus/` to the byte-identical
output of the committed PDFs, so the first link of the chain is reproducible,
not asserted.

To run the chain on your own PDF:

```bash
npm run ingest -- path/to/catalog.pdf        # -> catalog.txt
# label gold entities for it, add both to corpus/ + gold.json,
# rebuild the manifest, then record a model run against it.
```

## Files

| File / dir              | What it is                                                                |
| ----------------------- | ------------------------------------------------------------------------- |
| `corpus-pdfs/`          | Source PDFs for the catalog documents (trimmed to the pages used)         |
| `ingest.ts`             | PDF → text via `pdftotext -layout` (`npm run ingest`)                     |
| `corpus/`               | The source documents (plain text, one per fetched page)                   |
| `gold.json`             | Hand-validated gold entities per corpus file                              |
| `manifest.json`         | Pinned dataset: content hashes, frozen train/eval splits, documents, gold |
| `cassettes/`            | Recorded model responses, one cassette per model                          |
| `build-manifest.ts`     | Rebuilds `manifest.json` from corpus + gold (deterministic)               |
| `generate-cassettes.ts` | Authors the fixture cassettes (see note below)                            |
| `record.ts`             | Records real model traffic into the cassettes (one paid run)              |
| `run.ts`                | The demo: load → replay → score → report                                  |

## A note on the cassettes

The cassettes are **hand-authored fixtures**, not captures of real API
traffic: each fixture model starts from the gold data and applies a
documented set of mutations (see `generate-cassettes.ts`). This keeps the
demo deterministic, offline, and free of real model output. To evaluate real
models, route your extraction calls through a `ReplaySession` in `record`
mode once, then replay forever.
