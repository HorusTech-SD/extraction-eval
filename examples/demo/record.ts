/**
 * Records real model traffic into the demo cassettes, replacing the authored
 * fixtures. One paid run; every later demo/report invocation replays it.
 *
 *   npx tsx examples/demo/record.ts                    # dry run: plan + cost estimate, no API calls
 *   DRY_RUN=false OPENAI_API_KEY=sk-... npx tsx examples/demo/record.ts
 *
 * What it records:
 *  - extraction: each eval document x each model in EXTRACT_MODELS
 *  - courseDetail extraction (train split) x each model — feeds the judge
 *  - judge verdicts: JUDGE_MODEL grades description/prerequisites for both
 *    models' courseDetail extractions
 *
 * Afterwards it rewrites models.json (model list + honest responseSource)
 * and prints the total cost. Then run: npm run demo && npm run report.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { DatasetManifest, GoldRecord } from "../../src/types.js";
import { selectSplit } from "../../src/goldset/manifest.js";
import { ReplaySession } from "../../src/replay/player.js";
import { openAiJudge, openAiLiveCall } from "../../src/judge/openai.js";
import { liveCallFor, providerFor } from "../../src/judge/anthropic.js";
import { priceUsage, type PriceTable } from "../../src/cost/accounting.js";

const here = dirname(fileURLToPath(import.meta.url));

// Two price classes: a cheap model and one step up from it.
// Sanity-check both IDs against the live API before recording —
// on a compatibility endpoint (OPENAI_BASE_URL, e.g. Bedrock) model IDs
// differ: list them via GET <base>/models and override here.
const EXTRACT_MODELS = process.env.EXTRACT_MODELS
  ? process.env.EXTRACT_MODELS.split(",").map((m) => m.trim())
  : ["gpt-5.4-mini", "gpt-5.4"];
const JUDGE_MODEL = process.env.JUDGE_MODEL ?? EXTRACT_MODELS[0]!;
const PROVIDER = process.env.OPENAI_BASE_URL ? "openai-compatible" : "openai";
// Hard cap per extraction call. Generous because reasoning models (e.g.
// gpt-oss) spend part of this budget on hidden reasoning tokens before the
// JSON comes out. Override with MAX_OUTPUT_TOKENS=... if a run hits it.
const MAX_OUTPUT_TOKENS = Number(process.env.MAX_OUTPUT_TOKENS ?? 32768);

const DRY_RUN = process.env.DRY_RUN !== "false";

const manifest = JSON.parse(
  readFileSync(join(here, "manifest.json"), "utf8"),
) as DatasetManifest;
const evalSplit = selectSplit(manifest, "eval");
const trainSplit = selectSplit(manifest, "train");

/** Documents to record: everything the demo scores or judges. */
const targets: { record: GoldRecord; content: string }[] = [];
for (const g of evalSplit.gold.filter((g) =>
  ["course", "catalogCourse"].includes(g.entityType),
)) {
  const doc = evalSplit.documents.find((d) => d.contentHash === g.contentHash)!;
  targets.push({ record: g, content: doc.content });
}
// Train-split documents feed the judge illustration: courseDetail pages
// plus the catalog pages whose long-text fields the judge grades.
for (const g of trainSplit.gold.filter((g) =>
  ["courseDetail", "catalogCourse"].includes(g.entityType),
)) {
  const doc = trainSplit.documents.find(
    (d) => d.contentHash === g.contentHash,
  )!;
  targets.push({ record: g, content: doc.content });
}

/** Field lists per entity type come from the gold data itself — the prompt
 * asks for exactly the fields the gold labels, nothing schema-specific. */
function fieldsFor(record: GoldRecord): string[] {
  const keys = new Set<string>();
  for (const e of record.entities) for (const k of Object.keys(e)) keys.add(k);
  return [...keys];
}

function extractionPrompt(record: GoldRecord, content: string): string {
  return `Extract every ${record.entityType} entity from the document below.

Return ONLY a JSON object of the form {"entities": [...]}, one array item per entity, using exactly these field names (omit a field if the document does not state it): ${fieldsFor(record).join(", ")}.

Copy values from the document verbatim where possible. Do not invent values.
Credit/hour fields (creditsValue and similar) must contain the numeric value only (e.g. "3", not "3 credit hours"); the unit belongs in its own field (unit_of_measurement / creditUnit) when one exists.
credits_min and credits_max (numeric only): for a stated range, the endpoints; for a single stated credit value, set both to that value. credit_type, when present, must be a CTDL credit-unit term (for example SemesterHour, QuarterHour, ClockHour, ContactHour, ContinuingEducationUnit) or UNKNOWN. Set non_credit to true only when the document explicitly says the course is noncredit. CEU values go in ceu_credits.

Document:
---
${content}
---`;
}

const prices = JSON.parse(
  readFileSync(join(here, "prices.json"), "utf8"),
) as PriceTable;

// Fail before the first paid call, not after it.
for (const m of EXTRACT_MODELS) {
  if (!prices[m]) {
    console.error(
      `No price entry for "${m}" in examples/demo/prices.json — add one (USD per 1M tokens) before recording.`,
    );
    process.exit(1);
  }
}

if (DRY_RUN) {
  console.log("DRY RUN — no API calls. Plan:");
  let estIn = 0;
  for (const model of EXTRACT_MODELS) {
    for (const t of targets) {
      const promptTokens = Math.round(
        extractionPrompt(t.record, t.content).length / 4,
      );
      estIn += promptTokens;
      console.log(
        `  extract ${model} [${providerFor(model, PROVIDER)}] <- ${t.record.entityType} (${t.record.contentHash.slice(0, 8)}…, ~${promptTokens} input tokens)`,
      );
    }
  }
  console.log(
    `  judge ${JUDGE_MODEL}: description/prerequisites verdicts for courseDetail extractions (both models)`,
  );
  console.log(
    `Rough input volume: ~${estIn} tokens x 2 models + judge calls. At current prices expect a low single-digit dollar total.`,
  );
  console.log("Run with DRY_RUN=false OPENAI_API_KEY=... to record.");
  process.exit(0);
}

let totalCost = 0;

/**
 * Live extraction call. The cassette request stays exactly the shape the
 * demo replays ({kind, entityType, contentHash, content}) — the prompt is
 * derived here, not stored in the fingerprint, so record and replay agree.
 */
function extractionLiveCall(model: string) {
  return async (request: unknown) => {
    const { entityType, contentHash, content } = request as {
      entityType: string;
      contentHash: string;
      content: string;
    };
    const record = targets.find(
      (t) =>
        t.record.contentHash === contentHash &&
        t.record.entityType === entityType,
    )!.record;
    const prompt = extractionPrompt(record, content);
    const call = liveCallFor(model);
    const raw = await call({ prompt, maxOutputTokens: MAX_OUTPUT_TOKENS });
    // Normalize to the demo's expected {"entities": [...]} JSON string; strip
    // markdown fences some models wrap JSON in.
    const text = String(raw.response)
      .replace(/^```(json)?\s*/i, "")
      .replace(/```\s*$/, "")
      .trim();
    try {
      JSON.parse(text); // fail loudly at record time, not replay time
    } catch (e) {
      throw new Error(
        `model ${model} returned non-JSON for ${entityType} (${raw.outputTokens} output tokens` +
          ` — empty/truncated output usually means the reasoning budget ate MAX_OUTPUT_TOKENS;` +
          ` try MAX_OUTPUT_TOKENS=65536). First 200 chars: "${text.slice(0, 200)}"`,
      );
    }
    return { ...raw, response: text };
  };
}

for (const model of EXTRACT_MODELS) {
  const session = new ReplaySession(
    join(here, "cassettes", `${model}.json`),
    "record",
    providerFor(model, PROVIDER),
    model,
    extractionLiveCall(model),
  );
  for (const t of targets) {
    process.stdout.write(
      `extract ${model} <- ${t.record.entityType} (${t.record.contentHash.slice(0, 8)}…)… `,
    );
    const entry = await session.call({
      kind: "extract",
      entityType: t.record.entityType,
      contentHash: t.record.contentHash,
      content: t.content,
    });
    const usage = priceUsage(model, prices, {
      contentHash: t.record.contentHash,
      inputTokens: entry.inputTokens,
      outputTokens: entry.outputTokens,
    });
    totalCost += usage.cost;
    console.log(`ok (${entry.inputTokens} in / ${entry.outputTokens} out)`);
    session.flush(); // persist after every call — an interrupt loses nothing
  }
}

// Judge verdicts over the fresh courseDetail extractions.
const judgeSession = new ReplaySession(
  join(here, "cassettes", "judge.json"),
  "record",
  PROVIDER,
  JUDGE_MODEL,
  openAiLiveCall(JUDGE_MODEL),
);
const judge = openAiJudge(judgeSession, JUDGE_MODEL);
// Judge targets = every train-split record in `targets`: courseDetail pages
// (identity: code) and catalog pages (identity: subject_code+course_number).
const judgeRecords = targets.filter((t) =>
  ["courseDetail", "catalogCourse"].includes(t.record.entityType),
);
const identityOf = (e: Record<string, unknown>): string =>
  e.code != null
    ? String(e.code)
    : `${String(e.subject_code ?? "")} ${String(e.course_number ?? "")}`.trim();
for (const model of EXTRACT_MODELS) {
  const session = new ReplaySession(
    join(here, "cassettes", `${model}.json`),
    "replay",
    providerFor(model, PROVIDER),
    model,
  );
  for (const t of judgeRecords) {
    const entry = await session.call({
      kind: "extract",
      entityType: t.record.entityType,
      contentHash: t.record.contentHash,
      content: t.content,
    });
    const { entities } = JSON.parse(String(entry.response)) as {
      entities: Record<string, unknown>[];
    };
    for (const goldEntity of t.record.entities) {
      const identity = identityOf(goldEntity);
      const predicted = entities.find((e) => identityOf(e) === identity);
      if (!predicted) continue;
      for (const field of ["description", "prerequisites"]) {
        const g = goldEntity[field];
        const p = predicted[field];
        if (g == null || p == null) continue;
        const verdict = await judge.judgeField(field, String(p), String(g));
        console.log(
          `judged ${model}/${identity}/${field}: ${verdict.match ? "MATCH" : "MISMATCH"}`,
        );
      }
    }
  }
}
judgeSession.flush();

// The demo and report read models.json — flip it to the recorded reality.
writeFileSync(
  join(here, "models.json"),
  JSON.stringify(
    {
      provider: PROVIDER,
      models: EXTRACT_MODELS,
      judge: { provider: PROVIDER, model: JUDGE_MODEL },
      responseSource: `recorded live traffic via Bedrock Mantle (${new Date().toISOString().slice(0, 10)}; ${EXTRACT_MODELS.join(", ")}; judge: ${JUDGE_MODEL})`,
    },
    null,
    2,
  ) + "\n",
  "utf8",
);

console.log(`\nDone. Extraction cost ~$${totalCost.toFixed(2)} (judge extra).`);
console.log("Next: npm run demo && npm run report, then review the diff.");
