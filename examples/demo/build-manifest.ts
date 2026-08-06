/**
 * Rebuilds examples/demo/manifest.json from the corpus + gold data.
 *
 * Run with: npx tsx examples/demo/build-manifest.ts
 *
 * Deterministic end to end: content hashes come from file content, split
 * assignment is a pure function of the hash, and `createdAt` is pinned so
 * rebuilding from identical inputs yields a byte-identical manifest.
 */
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type {
  DatasetManifest,
  GoldRecord,
  SourceDocument,
} from "../../src/types.js";
import { contentHash } from "../../src/goldset/hash.js";
import { freezeSplits } from "../../src/goldset/split.js";
import { saveManifest } from "../../src/goldset/manifest.js";

const here = dirname(fileURLToPath(import.meta.url));
const corpusDir = join(here, "corpus");

// 0.6 keeps the original course-list assignment (pages 1 and 3 in eval,
// page 2 in train) and lands the BOP directory sample in eval; the two FEMA
// detail pages stay in train. Split assignment is a pure function of the
// content hash, so adding documents never moves existing ones.
const EVAL_FRACTION = 0.6;

/** Which entity type each corpus file's gold data describes. */
function entityTypeFor(file: string): string {
  if (file.startsWith("is-course-list-")) return "course";
  if (file.startsWith("fema-is-")) return "courseDetail";
  // Academic catalog pages (course code + title + description + credits +
  // prerequisites) — the full production-style field schema.
  if (
    file.startsWith("au-") ||
    file.startsWith("nps-") ||
    file.startsWith("haskell-")
  )
    return "catalogCourse";
  throw new Error(`no entity type mapping for corpus file: ${file}`);
}

const goldByFile = JSON.parse(
  readFileSync(join(here, "gold.json"), "utf8"),
) as Record<string, Record<string, unknown>[]>;

const documents: SourceDocument[] = readdirSync(corpusDir)
  .filter((f) => f.endsWith(".txt") || f.endsWith(".md"))
  .sort()
  .map((file) => {
    const content = readFileSync(join(corpusDir, file), "utf8");
    return {
      contentHash: contentHash(content),
      source: `corpus/${file}`,
      content,
    };
  });

const gold: GoldRecord[] = documents.map((doc) => {
  const file = doc.source.replace("corpus/", "");
  const entities = goldByFile[file];
  if (!entities) throw new Error(`no gold data for ${file}`);
  return {
    contentHash: doc.contentHash,
    entityType: entityTypeFor(file),
    entities,
  };
});

const manifest: DatasetManifest = {
  name: "extraction-eval-demo",
  version: "2.0.0",
  createdAt: "2026-07-31T00:00:00Z",
  splits: freezeSplits(
    documents.map((d) => d.contentHash),
    EVAL_FRACTION,
  ),
  documents,
  gold,
};

saveManifest(join(here, "manifest.json"), manifest);
console.log(
  `wrote manifest.json: ${documents.length} documents, splits =`,
  Object.fromEntries(
    documents.map((d) => [d.source, manifest.splits[d.contentHash]]),
  ),
);
