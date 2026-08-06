/**
 * PDF -> layout-preserving text, the first step of the chain the demo shows:
 *
 *   PDF --(ingest)--> text --(model)--> entities --(score)--> P/R/F1 + cost
 *
 *   npm run ingest -- <file.pdf> [out.txt]      # one PDF
 *   npm run ingest                              # rebuild corpus/ from corpus-pdfs/
 *
 * Uses poppler's `pdftotext -layout`, which renders two-column pages the way
 * a naive reader sees them — text from neighboring columns interleaves. That
 * is not a bug in the demo; it is the exact failure surface course-catalog
 * extraction has to survive, preserved on purpose.
 *
 * Requires `pdftotext` on PATH (macOS: brew install poppler;
 * Debian/Ubuntu: apt-get install poppler-utils).
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

/** corpus-pdfs/<name>.pdf -> corpus/<txt name> */
const CORPUS_MAP: Record<string, string> = {
  "au-acsc.pdf": "au-acsc-courses.txt",
  "nps-ae.pdf": "nps-ae-courses.txt",
  "haskell.pdf": "haskell-courses.txt",
};

export function pdfToText(pdfPath: string, outPath: string): void {
  execFileSync("pdftotext", ["-layout", pdfPath, outPath], { stdio: "pipe" });
}

/**
 * Normalizes away the only thing poppler versions disagree on: how many blank
 * lines and form feeds land around a page break. Leading whitespace is
 * preserved — on `-layout` output that whitespace *is* the column geometry,
 * which is the property the corpus exists to exercise.
 */
export function normalizeLayoutText(text: string): string {
  return text
    .replace(/\r\n/g, "\n")
    .replace(/\f/g, "\n")
    .split("\n")
    .map((line) => line.replace(/\s+$/, ""))
    .filter((line) => line.length > 0)
    .join("\n");
}

export function hasPdftotext(): boolean {
  try {
    execFileSync("pdftotext", ["-v"], { stdio: "pipe" });
    return true;
  } catch {
    return false;
  }
}

const isMain =
  process.argv[1] &&
  import.meta.url === new URL(`file://${process.argv[1]}`).href;
if (isMain) {
  if (!hasPdftotext()) {
    console.error(
      "pdftotext not found. Install poppler (brew install poppler / apt-get install poppler-utils).",
    );
    process.exit(1);
  }

  const [pdfArg, outArg] = process.argv.slice(2);
  if (pdfArg) {
    const out = outArg ?? pdfArg.replace(/\.pdf$/i, ".txt");
    pdfToText(pdfArg, out);
    console.log(`wrote ${out}`);
  } else {
    const pdfDir = join(here, "corpus-pdfs");
    for (const pdf of readdirSync(pdfDir).filter((f) => f.endsWith(".pdf"))) {
      const txt = CORPUS_MAP[pdf];
      if (!txt) {
        console.warn(`skipping ${pdf}: no corpus mapping`);
        continue;
      }
      const out = join(here, "corpus", txt);
      if (!existsSync(join(pdfDir, pdf))) continue;
      pdfToText(join(pdfDir, pdf), out);
      console.log(`${pdf} -> corpus/${basename(out)}`);
    }
    console.log(
      "Corpus rebuilt. If anything changed: npx tsx examples/demo/build-manifest.ts",
    );
  }
}
