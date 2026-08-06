import type {
  DatasetManifest,
  EntityOutcome,
  EntitySpec,
  FieldOutcome,
  FieldScore,
  PredictionRun,
  Scorecard,
} from "../types.js";
import { selectSplit } from "../goldset/manifest.js";
import { alignEntities } from "./align.js";
import { fieldMatches, normalizeValue } from "./match.js";

/**
 * Field-level scoring over the eval split.
 *
 * Counting rules per (aligned pair, field):
 * - both present and matching        -> TP
 * - prediction present, wrong/extra  -> FP (plus FN if gold had a value)
 * - gold present, prediction missing -> FN
 * A gold value paired with a wrong prediction counts FP+FN: the harness
 * penalizes wrong answers harder than silence, deliberately.
 */

interface Tally {
  tp: number;
  fp: number;
  fn: number;
}

function rates(t: Tally): Pick<FieldScore, "precision" | "recall" | "f1"> {
  const precision = t.tp + t.fp === 0 ? 0 : t.tp / (t.tp + t.fp);
  const recall = t.tp + t.fn === 0 ? 0 : t.tp / (t.tp + t.fn);
  const f1 =
    precision + recall === 0
      ? 0
      : (2 * precision * recall) / (precision + recall);
  return { precision, recall, f1 };
}

export function scoreRun(
  manifest: DatasetManifest,
  spec: EntitySpec,
  run: PredictionRun,
): Scorecard {
  if (run.datasetVersion !== `${manifest.name}@${manifest.version}`) {
    throw new Error(
      `run was made against ${run.datasetVersion}, manifest is ${manifest.name}@${manifest.version}`,
    );
  }

  const { gold } = selectSplit(manifest, "eval");
  const predictionsByDoc = new Map(
    run.predictions.map((p) => [p.contentHash, p.entities]),
  );

  const tallies = new Map<string, Tally>(
    spec.fields
      .filter((f) => f.match !== "judge")
      .map((f) => [f.name, { tp: 0, fp: 0, fn: 0 }]),
  );

  for (const goldRecord of gold.filter(
    (g) => g.entityType === spec.entityType,
  )) {
    const predicted = predictionsByDoc.get(goldRecord.contentHash) ?? [];
    const pairs = alignEntities(spec, predicted, goldRecord.entities);

    for (const pair of pairs) {
      for (const field of spec.fields) {
        if (field.match === "judge") continue;
        const tally = tallies.get(field.name)!;
        const goldValue = pair.gold?.[field.name];
        const predValue = pair.predicted?.[field.name];
        const goldHas = goldValue != null && goldValue !== "";
        const predHas = predValue != null && predValue !== "";

        if (goldHas && predHas) {
          if (fieldMatches(field, predValue, goldValue)) {
            tally.tp++;
          } else {
            tally.fp++;
            tally.fn++;
          }
        } else if (!goldHas && predHas) {
          tally.fp++;
        } else if (goldHas && !predHas) {
          tally.fn++;
        }
      }
    }
  }

  const perField: FieldScore[] = [...tallies.entries()].map(([field, t]) => ({
    field,
    truePositives: t.tp,
    falsePositives: t.fp,
    falseNegatives: t.fn,
    ...rates(t),
  }));

  const total: Tally = perField.reduce(
    (acc, f) => ({
      tp: acc.tp + f.truePositives,
      fp: acc.fp + f.falsePositives,
      fn: acc.fn + f.falseNegatives,
    }),
    { tp: 0, fp: 0, fn: 0 },
  );

  const totalCost = run.usage.reduce((sum, u) => sum + u.cost, 0);

  return {
    runId: run.runId,
    datasetVersion: run.datasetVersion,
    model: run.model,
    entityType: spec.entityType,
    perField,
    aggregate: {
      truePositives: total.tp,
      falsePositives: total.fp,
      falseNegatives: total.fn,
      ...rates(total),
    },
    totalCost,
    costPerAccurateField: total.tp === 0 ? Infinity : totalCost / total.tp,
  };
}

/**
 * Entity-level outcomes behind the Scorecard aggregates: for every aligned
 * pair, the per-field verdict. Same counting rules as scoreRun — a value on
 * both sides that doesn't match is "wrong" (FP+FN), prediction-only is
 * "spurious" (FP), gold-only is "missing" (FN), both absent is "empty".
 */
export function explainRun(
  manifest: DatasetManifest,
  spec: EntitySpec,
  run: PredictionRun,
): EntityOutcome[] {
  if (run.datasetVersion !== `${manifest.name}@${manifest.version}`) {
    throw new Error(
      `run was made against ${run.datasetVersion}, manifest is ${manifest.name}@${manifest.version}`,
    );
  }

  const { documents, gold } = selectSplit(manifest, "eval");
  const sourceByHash = new Map(documents.map((d) => [d.contentHash, d.source]));
  const predictionsByDoc = new Map(
    run.predictions.map((p) => [p.contentHash, p.entities]),
  );

  const outcomes: EntityOutcome[] = [];

  for (const goldRecord of gold.filter(
    (g) => g.entityType === spec.entityType,
  )) {
    const predicted = predictionsByDoc.get(goldRecord.contentHash) ?? [];
    const pairs = alignEntities(spec, predicted, goldRecord.entities);

    for (const pair of pairs) {
      const identitySource = pair.gold ?? pair.predicted ?? {};
      const fields: FieldOutcome[] = [];

      for (const field of spec.fields) {
        if (field.match === "judge") continue;
        const goldValue = pair.gold?.[field.name];
        const predValue = pair.predicted?.[field.name];
        const goldHas = goldValue != null && goldValue !== "";
        const predHas = predValue != null && predValue !== "";

        let outcome: FieldOutcome["outcome"];
        if (goldHas && predHas) {
          outcome = fieldMatches(field, predValue, goldValue)
            ? "match"
            : "wrong";
        } else if (!goldHas && predHas) {
          outcome = "spurious";
        } else if (goldHas && !predHas) {
          outcome = "missing";
        } else {
          outcome = "empty";
        }
        fields.push({
          field: field.name,
          gold: goldValue ?? null,
          predicted: predValue ?? null,
          outcome,
        });
      }

      outcomes.push({
        contentHash: goldRecord.contentHash,
        source: sourceByHash.get(goldRecord.contentHash) ?? "",
        identity: spec.identityFields
          .map((f) => normalizeValue(identitySource[f]))
          .join(" "),
        status: !pair.predicted
          ? "missed"
          : !pair.gold
            ? "hallucinated"
            : "matched",
        fields,
      });
    }
  }

  return outcomes;
}
