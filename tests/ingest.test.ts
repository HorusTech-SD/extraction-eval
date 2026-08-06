import { readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  hasPdftotext,
  normalizeLayoutText,
  pdfToText,
} from "../examples/demo/ingest.js";

const demo = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "examples",
  "demo",
);

/**
 * The committed corpus text must be what `pdftotext -layout` produces from the
 * committed source PDFs — the PDF -> text -> extraction -> score chain is only
 * demonstrable if the first link is reproducible.
 *
 * Compared after `normalizeLayoutText`: poppler versions differ in how many
 * blank lines they emit around a page break, and the committed corpus cannot be
 * regenerated to match any one of them — manifest.json embeds this text inline
 * and it feeds the request fingerprints the cassettes are keyed by. Column
 * geometry (leading whitespace) is still compared exactly, which is the part
 * this corpus exists to exercise.
 *
 * Skips (with a visible reason) where poppler isn't installed; CI installs it.
 */
describe("pdf ingestion", () => {
  const cases = [
    ["au-acsc.pdf", "au-acsc-courses.txt"],
    ["nps-ae.pdf", "nps-ae-courses.txt"],
    ["haskell.pdf", "haskell-courses.txt"],
  ] as const;

  it.skipIf(!hasPdftotext())(
    "corpus text files match pdftotext -layout output of the corpus PDFs",
    () => {
      for (const [pdf, txt] of cases) {
        const out = join(tmpdir(), `ingest-check-${txt}`);
        pdfToText(join(demo, "corpus-pdfs", pdf), out);
        const regenerated = readFileSync(out, "utf8");
        const committed = readFileSync(join(demo, "corpus", txt), "utf8");
        expect(normalizeLayoutText(regenerated), `${pdf} -> ${txt}`).toBe(
          normalizeLayoutText(committed),
        );
        rmSync(out);
      }
    },
  );
});
