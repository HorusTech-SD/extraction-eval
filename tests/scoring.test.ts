import { describe, expect, it } from "vitest";
import {
  fieldMatches,
  normalizeValue,
  similarity,
} from "../src/scoring/match.js";
import { alignEntities } from "../src/scoring/align.js";
import { scoreRun } from "../src/scoring/score.js";
import { contentHash } from "../src/goldset/hash.js";
import type {
  DatasetManifest,
  EntitySpec,
  PredictionRun,
} from "../src/types.js";

describe("match modes", () => {
  it("normalized folds case, punctuation, and unicode width", () => {
    expect(normalizeValue("BIOL-101: Intro!")).toBe("biol 101 intro");
    expect(
      fieldMatches(
        { name: "title", required: true, match: "normalized" },
        "Intro to Biology",
        "INTRO TO BIOLOGY.",
      ),
    ).toBe(true);
  });

  it("exact does not fold anything", () => {
    expect(
      fieldMatches(
        { name: "code", required: true, match: "exact" },
        "BIOL-101",
        "biol-101",
      ),
    ).toBe(false);
  });

  it("fuzzy tolerates small edits within threshold", () => {
    expect(
      similarity("Introduction to Biology", "Intro to Biology"),
    ).toBeGreaterThan(0.6);
    expect(
      fieldMatches(
        { name: "title", required: true, match: "fuzzy", fuzzyThreshold: 0.85 },
        "Organic Chemistry I",
        "Organic Chemistry 1",
      ),
    ).toBe(true);
  });

  it("numeric treats equal numbers with different formatting as a match", () => {
    const spec = {
      name: "creditsValue",
      required: false,
      match: "numeric" as const,
    };
    expect(fieldMatches(spec, "1.0", "1")).toBe(true);
    expect(fieldMatches(spec, " 3.00 ", "3")).toBe(true);
    expect(fieldMatches(spec, "3", "4")).toBe(false);
  });

  it("numeric falls back to normalized comparison for non-numeric values", () => {
    const spec = {
      name: "creditsValue",
      required: false,
      match: "numeric" as const,
    };
    expect(fieldMatches(spec, "Varies", "varies")).toBe(true);
    expect(fieldMatches(spec, "varies", "3")).toBe(false);
    // "" coerces to 0 via Number(); it must NOT match a real zero-string pair
    // through the numeric path unless both normalize equal.
    expect(fieldMatches(spec, "", "0")).toBe(false);
  });

  it("judge mode refuses deterministic matching", () => {
    expect(() =>
      fieldMatches(
        { name: "description", required: false, match: "judge" },
        "a",
        "b",
      ),
    ).toThrow(/judge adapter/);
  });
});

const courseSpec: EntitySpec = {
  entityType: "course",
  identityFields: ["code"],
  fields: [
    { name: "code", required: true, match: "normalized" },
    { name: "title", required: true, match: "normalized" },
    { name: "credits", required: true, match: "exact" },
  ],
};

describe("alignEntities", () => {
  it("pairs by identity fields regardless of order", () => {
    const pairs = alignEntities(
      courseSpec,
      [{ code: "CHEM-101" }, { code: "BIOL-101" }],
      [{ code: "biol 101" }, { code: "chem 101" }],
    );
    const matched = pairs.filter((p) => p.predicted && p.gold);
    expect(matched).toHaveLength(2);
  });

  it("marks unmatched gold and unmatched predictions", () => {
    const pairs = alignEntities(
      courseSpec,
      [{ code: "MATH-200" }],
      [{ code: "BIOL-101" }],
    );
    expect(pairs.find((p) => p.predicted === null)?.gold).toEqual({
      code: "BIOL-101",
    });
    expect(pairs.find((p) => p.gold === null)?.predicted).toEqual({
      code: "MATH-200",
    });
  });
});

describe("scoreRun", () => {
  const content =
    "BIOL-101 Intro to Biology 3 credits\nCHEM-101 General Chemistry 4 credits";
  const hash = contentHash(content);

  const manifest: DatasetManifest = {
    name: "demo",
    version: "1.0.0",
    createdAt: "2026-07-30T00:00:00Z",
    splits: { [hash]: "eval" },
    documents: [{ contentHash: hash, source: "test://catalog", content }],
    gold: [
      {
        contentHash: hash,
        entityType: "course",
        entities: [
          { code: "BIOL-101", title: "Intro to Biology", credits: "3" },
          { code: "CHEM-101", title: "General Chemistry", credits: "4" },
        ],
      },
    ],
  };

  function runWith(entities: Record<string, unknown>[]): PredictionRun {
    return {
      runId: "test-run",
      datasetVersion: "demo@1.0.0",
      model: "test-model",
      provider: "test",
      predictions: [{ contentHash: hash, entities }],
      usage: [
        { contentHash: hash, inputTokens: 100, outputTokens: 50, cost: 0.01 },
      ],
    };
  }

  it("perfect predictions score 1.0 across the board", () => {
    const card = scoreRun(
      manifest,
      courseSpec,
      runWith(manifest.gold[0]!.entities),
    );
    expect(card.aggregate.precision).toBe(1);
    expect(card.aggregate.recall).toBe(1);
    expect(card.aggregate.f1).toBe(1);
    expect(card.costPerAccurateField).toBeCloseTo(0.01 / 6);
  });

  it("a wrong value counts as both FP and FN on that field", () => {
    const card = scoreRun(
      manifest,
      courseSpec,
      runWith([
        { code: "BIOL-101", title: "Intro to Biology", credits: "5" }, // wrong credits
        { code: "CHEM-101", title: "General Chemistry", credits: "4" },
      ]),
    );
    const credits = card.perField.find((f) => f.field === "credits")!;
    expect(credits.falsePositives).toBe(1);
    expect(credits.falseNegatives).toBe(1);
    expect(credits.truePositives).toBe(1);
  });

  it("a missed entity is a false negative on every gold-populated field", () => {
    const card = scoreRun(
      manifest,
      courseSpec,
      runWith([{ code: "BIOL-101", title: "Intro to Biology", credits: "3" }]),
    );
    expect(card.aggregate.falseNegatives).toBe(3); // code, title, credits of CHEM-101
    expect(card.aggregate.recall).toBeCloseTo(0.5);
  });

  it("a hallucinated entity is a false positive on every predicted field", () => {
    const card = scoreRun(
      manifest,
      courseSpec,
      runWith([
        ...manifest.gold[0]!.entities,
        { code: "PHYS-999", title: "Imaginary Physics", credits: "3" },
      ]),
    );
    expect(card.aggregate.falsePositives).toBe(3);
    expect(card.aggregate.precision).toBeLessThan(1);
    expect(card.aggregate.recall).toBe(1);
  });

  it("refuses to score a run made against a different dataset version", () => {
    const run = runWith([]);
    run.datasetVersion = "demo@0.9.0";
    expect(() => scoreRun(manifest, courseSpec, run)).toThrow(/demo@0.9.0/);
  });
});
