import type { Scorecard } from "../types.js";

/**
 * Scorecard renderers: a human-readable console table and machine-readable
 * JSON. Both render the same data — the comparison view exists because the
 * honest way to pick a model is per-field deltas next to cost, not a single
 * headline number.
 */

const pct = (v: number) => `${(v * 100).toFixed(1)}%`;
// Sub-cent amounts get extra digits: cost-per-accurate-field is often
// fractions of a cent, and "$0.0000" hides exactly the number that matters.
const usd = (v: number) => {
  if (!Number.isFinite(v)) return "n/a";
  return `$${v > 0 && v < 0.001 ? v.toFixed(6) : v.toFixed(4)}`;
};

export function renderScorecard(card: Scorecard): string {
  const lines: string[] = [];
  lines.push(
    `Run ${card.runId} — ${card.model} on ${card.datasetVersion} (${card.entityType})`,
  );
  lines.push("");
  lines.push(pad(["field", "P", "R", "F1", "TP", "FP", "FN"]));
  for (const f of card.perField) {
    lines.push(
      pad([
        f.field,
        pct(f.precision),
        pct(f.recall),
        pct(f.f1),
        String(f.truePositives),
        String(f.falsePositives),
        String(f.falseNegatives),
      ]),
    );
  }
  const a = card.aggregate;
  lines.push(
    pad([
      "TOTAL",
      pct(a.precision),
      pct(a.recall),
      pct(a.f1),
      String(a.truePositives),
      String(a.falsePositives),
      String(a.falseNegatives),
    ]),
  );
  lines.push("");
  lines.push(
    `cost: ${usd(card.totalCost)} total, ${usd(card.costPerAccurateField)} per accurate field`,
  );
  return lines.join("\n");
}

export function renderComparison(a: Scorecard, b: Scorecard): string {
  if (a.datasetVersion !== b.datasetVersion) {
    throw new Error(
      `cannot compare runs across datasets: ${a.datasetVersion} vs ${b.datasetVersion}`,
    );
  }
  const lines: string[] = [];
  lines.push(`Model comparison on ${a.datasetVersion} (${a.entityType})`);
  lines.push(`  A: ${a.model} (${a.runId})`);
  lines.push(`  B: ${b.model} (${b.runId})`);
  lines.push("");
  lines.push(pad(["field", "F1 A", "F1 B", "Δ F1"]));

  const bByField = new Map(b.perField.map((f) => [f.field, f]));
  for (const fa of a.perField) {
    const fb = bByField.get(fa.field);
    if (!fb) continue;
    const delta = fb.f1 - fa.f1;
    const sign = delta > 0 ? "+" : "";
    lines.push(
      pad([
        fa.field,
        pct(fa.f1),
        pct(fb.f1),
        `${sign}${(delta * 100).toFixed(1)}pp`,
      ]),
    );
  }
  const deltaAgg = b.aggregate.f1 - a.aggregate.f1;
  lines.push(
    pad([
      "TOTAL",
      pct(a.aggregate.f1),
      pct(b.aggregate.f1),
      `${deltaAgg > 0 ? "+" : ""}${(deltaAgg * 100).toFixed(1)}pp`,
    ]),
  );
  lines.push("");
  lines.push(
    pad([
      "cost/accurate field",
      usd(a.costPerAccurateField),
      usd(b.costPerAccurateField),
      "",
    ]),
  );
  lines.push(pad(["total cost", usd(a.totalCost), usd(b.totalCost), ""]));
  return lines.join("\n");
}

/**
 * Which model pairs to place side by side in a comparison view. Models are
 * listed grouped by provider and ordered cheap→strong within each provider,
 * so for an even-length list we split it into two halves and pair same-index
 * models across the halves — cross-half pairs compare the same price class
 * across providers. A 2-model list degenerates to the single pair
 * [models[0], models[1]]. An odd-length list has no clean split, so we fall
 * back to consecutive pairs. Empty or 1-model lists have nothing to compare.
 */
export function comparisonPairs(models: string[]): [string, string][] {
  if (models.length < 2) return [];
  if (models.length % 2 === 0) {
    const half = models.length / 2;
    const pairs: [string, string][] = [];
    for (let i = 0; i < half; i++) {
      pairs.push([models[i]!, models[i + half]!]);
    }
    return pairs;
  }
  const pairs: [string, string][] = [];
  for (let i = 0; i + 1 < models.length; i++) {
    pairs.push([models[i]!, models[i + 1]!]);
  }
  return pairs;
}

export function toJson(cards: Scorecard[]): string {
  return JSON.stringify({ scorecards: cards }, null, 2);
}

function pad(cells: string[]): string {
  const widths = [24, 9, 9, 9, 6, 6, 6];
  return cells.map((c, i) => c.padEnd(widths[i] ?? 8)).join(" ");
}
