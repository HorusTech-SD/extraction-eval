import { readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { hasPdftotext, pdfToText } from "../examples/demo/ingest.js";

const demo = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "examples",
  "demo",
);

/**
 * The committed corpus text must be exactly what `pdftotext -layout`
 * produces from the committed source PDFs — the PDF -> text -> extraction
 * -> score chain is only demonstrable if the first link is reproducible.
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
        expect(regenerated, `${pdf} -> ${txt}`).toBe(committed);
        rmSync(out);
      }
    },
  );
});
