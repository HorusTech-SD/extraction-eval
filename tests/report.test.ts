import { describe, expect, it } from "vitest";
import {
  comparisonPairs,
  renderComparison,
  renderScorecard,
  toJson,
} from "../src/scoring/report.js";
import type { Scorecard } from "../src/types.js";

function card(model: string, f1: number, cost: number): Scorecard {
  return {
    runId: `run-${model}`,
    datasetVersion: "demo@1.0.0",
    model,
    entityType: "course",
    perField: [
      {
        field: "title",
        truePositives: 8,
        falsePositives: 1,
        falseNegatives: 1,
        precision: f1,
        recall: f1,
        f1,
      },
    ],
    aggregate: {
      truePositives: 8,
      falsePositives: 1,
      falseNegatives: 1,
      precision: f1,
      recall: f1,
      f1,
    },
    totalCost: cost,
    costPerAccurateField: cost / 8,
  };
}

describe("renderScorecard", () => {
  it("shows per-field rows, totals, and cost", () => {
    const out = renderScorecard(card("model-a", 0.9, 0.04));
    expect(out).toContain("title");
    expect(out).toContain("90.0%");
    expect(out).toContain("TOTAL");
    expect(out).toContain("per accurate field");
  });
});

describe("renderComparison", () => {
  it("shows signed per-field deltas", () => {
    const out = renderComparison(
      card("model-a", 0.8, 0.1),
      card("model-b", 0.9, 0.02),
    );
    expect(out).toContain("+10.0pp");
    expect(out).toContain("cost/accurate field");
  });

  it("refuses cross-dataset comparison", () => {
    const b = card("model-b", 0.9, 0.02);
    b.datasetVersion = "other@2.0.0";
    expect(() => renderComparison(card("model-a", 0.8, 0.1), b)).toThrow(
      /across datasets/,
    );
  });
});

describe("comparisonPairs", () => {
  it("pairs same-index models across halves for an even list", () => {
    expect(
      comparisonPairs([
        "openai.gpt-oss-20b",
        "openai.gpt-oss-120b",
        "anthropic.claude-haiku-4-5",
        "anthropic.claude-sonnet-5",
      ]),
    ).toEqual([
      ["openai.gpt-oss-20b", "anthropic.claude-haiku-4-5"],
      ["openai.gpt-oss-120b", "anthropic.claude-sonnet-5"],
    ]);
  });

  it("degenerates to a single pair for two models", () => {
    expect(comparisonPairs(["a", "b"])).toEqual([["a", "b"]]);
  });

  it("falls back to consecutive pairs for an odd list", () => {
    expect(comparisonPairs(["a", "b", "c"])).toEqual([
      ["a", "b"],
      ["b", "c"],
    ]);
  });

  it("returns nothing for empty or single-model lists", () => {
    expect(comparisonPairs([])).toEqual([]);
    expect(comparisonPairs(["a"])).toEqual([]);
  });
});

describe("toJson", () => {
  it("round-trips scorecards", () => {
    const parsed = JSON.parse(toJson([card("model-a", 0.9, 0.04)]));
    expect(parsed.scorecards[0].model).toBe("model-a");
  });
});
