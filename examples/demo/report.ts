/**
 * Generates docs/report.html — the self-contained HTML evaluation report.
 *
 *   npm run report
 *
 * Same data as `npm run demo` (cassette replay, zero live API calls),
 * rendered for a reader: model comparison, worked source-to-extraction
 * examples, full scorecards with per-entity drill-down. The file is
 * committed so GitHub Pages can serve it straight from docs/.
 */
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { DatasetManifest } from "../../src/types.js";
import { renderHtml, type TransformExample } from "../../src/scoring/html.js";
import { MODELS_CONFIG, runDemoFull } from "./run.js";

const here = dirname(fileURLToPath(import.meta.url));
const docsDir = join(here, "..", "..", "docs");

/** Pull a raw excerpt out of a corpus file by line range (1-based, inclusive). */
function excerpt(file: string, from: number, to: number): string {
  return readFileSync(join(here, "corpus", file), "utf8")
    .split("\n")
    .slice(from - 1, to)
    .join("\n");
}

// Curated examples from the two-column Haskell page (the layout that defeats
// naive extraction), shown for whichever models the cassettes carry — one
// panel per model, in models.json order.
const panelsFor = (identity: string) =>
  MODELS_CONFIG.models.map((model) => ({
    model,
    entityType: "catalogCourse",
    identity,
  }));
const EXAMPLES: TransformExample[] = [
  {
    title: "Two-column PDF text: description straddles the column break",
    note: "ACCT 204's description continues below AIS course text from the neighboring column — extraction has to stitch it back together.",
    raw: excerpt("haskell-courses.txt", 11, 22),
    rawLabel:
      "raw PDF extraction — two columns interleaved, not a rendering bug",
    panels: panelsFor("acct 204"),
  },
  {
    title: "Prerequisites with alternatives ('or') are a classic trap",
    note: 'AIS 321 allows SW 201 as an alternative prerequisite ("SW 110 or SW 201") — dropping the alternative would score as a wrong value (FP+FN), not a miss. In this recording every model kept it; what still separates them here is the invented credit_type, wrong against the gold UNKNOWN.',
    raw: excerpt("haskell-courses.txt", 102, 118),
    rawLabel: "raw PDF extraction — two columns interleaved",
    panels: panelsFor("ais 321"),
  },
];

const { cards, outcomes, judged, datasetVersion } = await runDemoFull();

// The report header must say what it is reading; record.ts rewrites this
// in models.json when real traffic replaces the authored fixtures.
const responseSource = MODELS_CONFIG.responseSource;

// Pinned to the dataset's createdAt so regenerating from identical inputs
// yields a byte-identical report (same rule as build-manifest.ts).
const manifest = JSON.parse(
  readFileSync(join(here, "manifest.json"), "utf8"),
) as DatasetManifest;

const html = renderHtml({
  datasetVersion,
  responseSource,
  generatedAt: manifest.createdAt.slice(0, 10),
  scorecards: cards,
  outcomes,
  examples: EXAMPLES,
  judged,
  corpus:
    "The corpus: course listings and catalog pages from Air University, " +
    "Naval Postgraduate School, Haskell Indian Nations University, and " +
    "FEMA's Independent Study program — all U.S. federal or public-domain " +
    "publications (provenance in examples/demo/README.md). The Haskell " +
    "pages are two-column PDF text where descriptions straddle the column " +
    "break — the layout that quietly breaks extraction.",
});

mkdirSync(docsDir, { recursive: true });
const outPath = join(docsDir, "report.html");
writeFileSync(outPath, html, "utf8");
console.log(`wrote ${outPath} (${(html.length / 1024).toFixed(0)} KB)`);
