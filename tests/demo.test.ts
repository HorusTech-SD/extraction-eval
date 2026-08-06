import { describe, expect, it } from "vitest";
import { MODELS_CONFIG, runDemo, runDemoFull } from "../examples/demo/run.js";

// Model names track models.json: authored fixtures before the recording run,
// real model IDs after. [0] is the cheap model, [1] the expensive one.
// [0] is the cheapest model, [1] the next one up in the same family —
// the pair the ordering assertions compare. Further models (e.g. the
// Claude pair after the 4-model recording) are covered by the generic
// scorecard-count assertion, not by ordering assumptions.
const [CHEAP, EXPENSIVE] = MODELS_CONFIG.models as [string, string];
const isFixture = MODELS_CONFIG.provider === "demo-fixture";

/**
 * End-to-end smoke test over the shipped demo artifacts. Runs fully offline:
 * replay mode makes a live API call structurally impossible (any cassette
 * miss throws).
 */
describe("demo", () => {
  it("scores both fixture models from cassettes with expected quality ordering", async () => {
    const cards = await runDemo();
    // one scorecard per model per entity type (course lists + catalog pages)
    expect(cards).toHaveLength(MODELS_CONFIG.models.length * 2);

    for (const entityType of ["course", "catalogCourse"]) {
      const cheap = cards.find(
        (c) => c.model === CHEAP && c.entityType === entityType,
      )!;
      const expensive = cards.find(
        (c) => c.model === EXPENSIVE && c.entityType === entityType,
      )!;

      // Real traffic does NOT guarantee the pricier model costs more per
      // run: a small reasoning model can burn enough output tokens to out-
      // spend a larger one (observed: gpt-oss-20b vs 120b on the two-column
      // catalog). Cost ordering is only asserted for authored fixtures,
      // where it holds by construction.
      expect(cheap.totalCost).toBeGreaterThan(0);
      expect(expensive.totalCost).toBeGreaterThan(0);
      if (isFixture) {
        expect(expensive.totalCost).toBeGreaterThan(cheap.totalCost);
        expect(expensive.aggregate.f1).toBeGreaterThan(cheap.aggregate.f1);
        expect(expensive.costPerAccurateField).toBeGreaterThan(
          cheap.costPerAccurateField,
        );
      }
    }

    const course = cards.find((c) => c.entityType === "course")!;
    expect(course.perField.map((f) => f.field)).toEqual([
      "code",
      "title",
      "releaseDate",
      "creditsValue",
      "creditUnit",
    ]);

    // The catalog schema mirrors production course-catalog extraction.
    const catalog = cards.find((c) => c.entityType === "catalogCourse")!;
    expect(catalog.perField.map((f) => f.field)).toEqual([
      "subject_code",
      "course_number",
      "course_code",
      "title",
      "description",
      "credits_min",
      "credits_max",
      "credit_type",
      "non_credit",
      "ceu_credits",
      "unit_of_measurement",
      "prerequisites",
    ]);

    for (const card of cards) {
      expect(card.datasetVersion).toBe("extraction-eval-demo@2.0.0");
      expect(card.aggregate.f1).toBeGreaterThan(0.5);
      expect(card.totalCost).toBeGreaterThan(0);
    }
  });

  it("judge illustration replays verdicts for courseDetail long-text fields", async () => {
    const { judged } = await runDemoFull();

    // 2 models x 2 documents x (description + prerequisites where present).
    expect(judged.length).toBeGreaterThanOrEqual(6);
    for (const j of judged) {
      expect(MODELS_CONFIG.models).toContain(j.model);
      expect(["description", "prerequisites"]).toContain(j.field);
    }

    // The fixture cassettes are authored with exactly one dropped fact
    // (IS-100.C's NIMS sentence, cheap model) — the judge must flag exactly
    // that. Real recorded verdicts are the judge model's to make.
    if (isFixture) {
      const mismatches = judged.filter((j) => !j.match);
      expect(mismatches).toHaveLength(1);
      expect(mismatches[0]).toMatchObject({
        model: CHEAP,
        identity: "IS-100.C",
        field: "description",
      });
    }
  });
});
