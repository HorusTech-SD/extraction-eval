import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * The committed docs/report.html must match what `npm run report` generates
 * from the current manifest + cassettes — a stale report silently misstates
 * the results it claims to show. Same freshness rule as the manifest.
 */
describe("html report", () => {
  it("committed docs/report.html is freshly generated from current data", () => {
    const committed = readFileSync(join(root, "docs", "report.html"), "utf8");
    execFileSync("npx", ["tsx", "examples/demo/report.ts"], {
      cwd: root,
      stdio: "pipe",
    });
    const regenerated = readFileSync(join(root, "docs", "report.html"), "utf8");
    expect(regenerated).toBe(committed);
  });

  it("report is self-contained and honest about its data source", () => {
    const html = readFileSync(join(root, "docs", "report.html"), "utf8");
    const config = JSON.parse(
      readFileSync(join(root, "examples", "demo", "models.json"), "utf8"),
    ) as { models: string[]; responseSource: string };
    // header must carry the models.json source label verbatim
    expect(html).toContain(config.responseSource);
    expect(html).toContain("zero live API calls");
    // no external scripts, stylesheets, or images — must open offline
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/<link[^>]+href=/i);
    expect(html).not.toMatch(/src="https?:/i);
    // both entity types, both models, and the judge section made it in
    expect(html).toContain("catalogCourse");
    for (const model of config.models) expect(html).toContain(model);
    expect(html).toContain("LLM-as-judge on long-text fields");
  });
});
