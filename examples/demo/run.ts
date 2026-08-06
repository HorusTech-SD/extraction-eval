/**
 * Demo: two-model extraction comparison, entirely from recorded cassettes.
 *
 *   npm run demo            # human-readable scorecards + comparison
 *   npm run demo -- --json  # machine-readable output
 *
 * Zero live API calls: every "model response" is served from
 * examples/demo/cassettes/ in replay mode, where a cache miss is a hard
 * error. See generate-cassettes.ts for how the fixtures are authored.
 */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import type {
  EntityOutcome,
  EntitySpec,
  PredictionRun,
  Scorecard,
} from "../../src/types.js";
import { loadManifest, selectSplit } from "../../src/goldset/manifest.js";
import { ReplaySession } from "../../src/replay/player.js";
import { priceUsage, type PriceTable } from "../../src/cost/accounting.js";
import { explainRun, scoreRun } from "../../src/scoring/score.js";
import { openAiJudge } from "../../src/judge/openai.js";
import { providerFor } from "../../src/judge/anthropic.js";
import type { JudgeVerdict } from "../../src/judge/judge.js";
import {
  comparisonPairs,
  renderComparison,
  renderScorecard,
  toJson,
} from "../../src/scoring/report.js";

const here = dirname(fileURLToPath(import.meta.url));

/** Which cassettes the demo replays — rewritten by record.ts after a live
 * recording run, so the demo and report always say what they actually show. */
export interface ModelsConfig {
  provider: string;
  models: string[];
  judge: { provider: string; model: string };
  responseSource: string;
}

export const MODELS_CONFIG = JSON.parse(
  readFileSync(join(here, "models.json"), "utf8"),
) as ModelsConfig;

// Field categories mirror what production course-catalog extraction needs:
// a code identity, human-text fields, a credit value with its unit type, and
// a date. Credit values use "numeric" matching so "1" and "1.0" agree; the
// unit is a separate field because a right number with a wrong unit is a
// different (worse) error than a missing unit.
const COURSE_SPEC: EntitySpec = {
  entityType: "course",
  identityFields: ["code"],
  fields: [
    { name: "code", required: true, match: "normalized" },
    { name: "title", required: true, match: "fuzzy", fuzzyThreshold: 0.9 },
    { name: "releaseDate", required: true, match: "exact" },
    { name: "creditsValue", required: false, match: "numeric" },
    { name: "creditUnit", required: false, match: "normalized" },
  ],
};

// Academic-catalog schema: subject code + course number as a compound
// identity, long-text description and prerequisites (fuzzy — extraction
// rewraps whitespace across columns), numeric credits + unit type.
// Credits are a min/max pair (a single stated value sets both) — the same
// range convention production course-catalog systems use — plus a CTDL
// credit-type term, a noncredit flag, and CEU credits as their own field.
const CATALOG_SPEC: EntitySpec = {
  entityType: "catalogCourse",
  identityFields: ["subject_code", "course_number"],
  fields: [
    { name: "subject_code", required: true, match: "normalized" },
    { name: "course_number", required: true, match: "normalized" },
    { name: "course_code", required: false, match: "normalized" },
    { name: "title", required: true, match: "fuzzy", fuzzyThreshold: 0.9 },
    {
      name: "description",
      required: false,
      match: "fuzzy",
      fuzzyThreshold: 0.85,
    },
    { name: "credits_min", required: false, match: "numeric" },
    { name: "credits_max", required: false, match: "numeric" },
    { name: "credit_type", required: false, match: "normalized" },
    { name: "non_credit", required: false, match: "exact" },
    { name: "ceu_credits", required: false, match: "numeric" },
    { name: "unit_of_measurement", required: false, match: "normalized" },
    {
      name: "prerequisites",
      required: false,
      match: "fuzzy",
      fuzzyThreshold: 0.85,
    },
  ],
};

// Course detail pages: long-text fields scored by the LLM judge from
// recorded verdicts. Judge fields don't enter the deterministic scorecard;
// they produce their own judge summary.
const DETAIL_SPEC: EntitySpec = {
  entityType: "courseDetail",
  identityFields: ["code"],
  fields: [
    { name: "code", required: true, match: "normalized" },
    { name: "title", required: true, match: "fuzzy", fuzzyThreshold: 0.9 },
    { name: "description", required: true, match: "judge" },
    { name: "prerequisites", required: false, match: "judge" },
    { name: "creditsValue", required: false, match: "numeric" },
    { name: "creditUnit", required: false, match: "normalized" },
    { name: "courseLength", required: false, match: "normalized" },
  ],
};

const SPECS = [COURSE_SPEC, CATALOG_SPEC];

/** USD per 1M tokens; covers fixture and real model names. */
const PRICES = JSON.parse(
  readFileSync(join(here, "prices.json"), "utf8"),
) as PriceTable;

/** One judged field: what the model wrote, what gold says, the verdict. */
export interface JudgedField {
  model: string;
  identity: string;
  field: string;
  predicted: string;
  gold: string;
  match: boolean;
}

export interface DemoResult {
  cards: Scorecard[];
  /** model -> entityType -> entity-level outcomes */
  outcomes: Record<string, Record<string, EntityOutcome[]>>;
  /** Judge illustration over the courseDetail documents (train split). */
  judged: JudgedField[];
  datasetVersion: string;
}

export async function runDemoFull(): Promise<DemoResult> {
  const manifest = loadManifest(join(here, "manifest.json"));
  const evalSplit = selectSplit(manifest, "eval");
  const cards: Scorecard[] = [];
  const outcomes: DemoResult["outcomes"] = {};

  for (const model of MODELS_CONFIG.models) {
    const session = new ReplaySession(
      join(here, "cassettes", `${model}.json`),
      "replay",
      providerFor(model, MODELS_CONFIG.provider),
      model,
    );

    // One scorecard per entity type present in the eval split; each entity
    // type is scored against its own spec over its own documents.
    for (const spec of SPECS) {
      const documents = evalSplit.documents.filter((d) =>
        evalSplit.gold.some(
          (g) =>
            g.contentHash === d.contentHash && g.entityType === spec.entityType,
        ),
      );
      if (documents.length === 0) continue;

      const run: PredictionRun = {
        runId: `demo-${model}-${spec.entityType}`,
        datasetVersion: `${manifest.name}@${manifest.version}`,
        model,
        provider: providerFor(model, MODELS_CONFIG.provider),
        predictions: [],
        usage: [],
      };

      for (const doc of documents) {
        const entry = await session.call({
          kind: "extract",
          entityType: spec.entityType,
          contentHash: doc.contentHash,
          content: doc.content,
        });
        const { entities } = JSON.parse(String(entry.response)) as {
          entities: Record<string, unknown>[];
        };
        run.predictions.push({ contentHash: doc.contentHash, entities });
        run.usage.push(
          priceUsage(model, PRICES, {
            contentHash: doc.contentHash,
            inputTokens: entry.inputTokens,
            outputTokens: entry.outputTokens,
          }),
        );
      }

      cards.push(scoreRun(manifest, spec, run));
      (outcomes[model] ??= {})[spec.entityType] = explainRun(
        manifest,
        spec,
        run,
      );
    }
  }

  const judged = await judgeIllustration(manifest);

  return {
    cards,
    outcomes,
    judged,
    datasetVersion: `${manifest.name}@${manifest.version}`,
  };
}

/**
 * Judge illustration: LLM-judge verdicts for the long-text fields
 * (description, prerequisites) of the TRAIN-split documents — the
 * courseDetail pages and the catalog pages held out of the benchmark.
 * This section demonstrates the judge mechanics, it is not part of the
 * eval benchmark. Verdicts replay from cassettes/judge.json like every
 * other model call.
 */
const JUDGE_ILLUSTRATION_TYPES = [
  DETAIL_SPEC.entityType,
  CATALOG_SPEC.entityType,
];
const JUDGE_ILLUSTRATION_FIELDS = ["description", "prerequisites"];

/** courseDetail identifies by code; catalog pages by subject+number. */
function judgeIdentityOf(e: Record<string, unknown>): string {
  return e.code != null
    ? String(e.code)
    : `${String(e.subject_code ?? "")} ${String(e.course_number ?? "")}`.trim();
}

async function judgeIllustration(
  manifest: ReturnType<typeof loadManifest>,
): Promise<JudgedField[]> {
  const train = selectSplit(manifest, "train");
  const goldRecords = train.gold.filter((g) =>
    JUDGE_ILLUSTRATION_TYPES.includes(g.entityType),
  );
  if (goldRecords.length === 0) return [];

  const judgeSession = new ReplaySession(
    join(here, "cassettes", "judge.json"),
    "replay",
    MODELS_CONFIG.judge.provider,
    MODELS_CONFIG.judge.model,
  );
  const judge = openAiJudge(judgeSession, MODELS_CONFIG.judge.model);

  const judged: JudgedField[] = [];
  for (const model of MODELS_CONFIG.models) {
    const session = new ReplaySession(
      join(here, "cassettes", `${model}.json`),
      "replay",
      providerFor(model, MODELS_CONFIG.provider),
      model,
    );
    for (const goldRecord of goldRecords) {
      const doc = train.documents.find(
        (d) => d.contentHash === goldRecord.contentHash,
      )!;
      const entry = await session.call({
        kind: "extract",
        entityType: goldRecord.entityType,
        contentHash: doc.contentHash,
        content: doc.content,
      });
      const { entities } = JSON.parse(String(entry.response)) as {
        entities: Record<string, unknown>[];
      };
      for (const goldEntity of goldRecord.entities) {
        const identity = judgeIdentityOf(goldEntity);
        const predicted = entities.find((e) => judgeIdentityOf(e) === identity);
        if (!predicted) continue;
        for (const fieldName of JUDGE_ILLUSTRATION_FIELDS) {
          const gold = goldEntity[fieldName];
          const pred = predicted[fieldName];
          if (gold == null || pred == null) continue;
          const verdict: JudgeVerdict = await judge.judgeField(
            fieldName,
            String(pred),
            String(gold),
          );
          judged.push({
            model,
            identity,
            field: fieldName,
            predicted: String(pred),
            gold: String(gold),
            match: verdict.match,
          });
        }
      }
    }
  }
  return judged;
}

export async function runDemo(): Promise<Scorecard[]> {
  return (await runDemoFull()).cards;
}

const isMain =
  process.argv[1] &&
  import.meta.url === new URL(`file://${process.argv[1]}`).href;
if (isMain) {
  const result = await runDemoFull();
  const cards = result.cards;
  if (process.argv.includes("--json")) {
    console.log(
      JSON.stringify(
        { ...JSON.parse(toJson(cards)), judged: result.judged },
        null,
        2,
      ),
    );
  } else {
    for (const card of cards) {
      console.log(renderScorecard(card));
      console.log();
    }
    // Compare models pairwise per entity type (see comparisonPairs).
    const models = [...new Set(cards.map((c) => c.model))];
    const types = [...new Set(cards.map((c) => c.entityType))];
    for (const entityType of types) {
      for (const [ma, mb] of comparisonPairs(models)) {
        const a = cards.find(
          (c) => c.model === ma && c.entityType === entityType,
        );
        const b = cards.find(
          (c) => c.model === mb && c.entityType === entityType,
        );
        if (!a || !b) continue;
        console.log(renderComparison(a, b));
        console.log();
      }
    }
    if (result.judged.length > 0) {
      console.log(
        "LLM-judge illustration (courseDetail, train split — shows the mechanics, not a benchmark):",
      );
      for (const j of result.judged) {
        console.log(
          `  ${j.model.padEnd(14)} ${j.identity.padEnd(10)} ${j.field.padEnd(15)} ${j.match ? "MATCH" : "MISMATCH"}`,
        );
      }
    }
  }
}
