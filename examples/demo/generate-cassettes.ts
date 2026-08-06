/**
 * Authors the demo cassettes: recorded "model responses" for two fictional
 * extraction models over the eval split.
 *
 * Run with: npx tsx examples/demo/generate-cassettes.ts
 *
 * These are hand-authored fixtures, not captures of real API traffic — the
 * demo must run offline and this repo ships no real model output. Each
 * fixture model starts from the gold data and applies a documented set of
 * mutations, giving the two models the characteristic trade-off the demo
 * illustrates: a cheap model with visible per-field weaknesses vs. an
 * expensive model that is nearly (not entirely) clean.
 *
 * To evaluate real models instead, replace these cassettes by running your
 * extraction calls through a ReplaySession in "record" mode.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { DatasetManifest } from "../../src/types.js";
import type { Cassette } from "../../src/replay/cassette.js";
import { fingerprint } from "../../src/replay/cassette.js";
import { selectSplit } from "../../src/goldset/manifest.js";
import { renderJudgePrompt } from "../../src/judge/judge.js";

const here = dirname(fileURLToPath(import.meta.url));
const manifest = JSON.parse(
  readFileSync(join(here, "manifest.json"), "utf8"),
) as DatasetManifest;
const evalSplit = selectSplit(manifest, "eval");
const trainSplit = selectSplit(manifest, "train");
// Fixtures cover the entity types the offline demo scores on the eval split,
// plus the courseDetail documents (train) used by the judge illustration.
const FIXTURE_TYPES = new Set(["course", "catalogCourse"]);
const gold = [
  ...evalSplit.gold.filter((g) => FIXTURE_TYPES.has(g.entityType)),
  ...trainSplit.gold.filter((g) => g.entityType === "courseDetail"),
];
const allDocuments = [...evalSplit.documents, ...trainSplit.documents];

type Entity = Record<string, unknown>;
type Mutate = (entities: Entity[], doc: string) => Entity[];

const clone = (entities: Entity[]): Entity[] => entities.map((e) => ({ ...e }));

const edit = (
  entities: Entity[],
  idField: string,
  id: string,
  patch: Entity,
): void => {
  const target = entities.find((e) => e[idField] === id);
  if (!target) throw new Error(`fixture edit targets missing entity ${id}`);
  Object.assign(target, patch);
};

/**
 * "scout-mini": cheap and sloppy. Drops an entity, hallucinates one, garbles
 * dates and codes, mistypes credit values and units — the classic cheap-model
 * failure profile, spread across both entity types.
 */
const scoutMini: Mutate = (entities, doc) => {
  const out = clone(entities);
  if (doc.includes("page1")) {
    edit(out, "code", "IS-5.a", { releaseDate: "10/31/2018" });
    edit(out, "code", "IS-30.b", { creditsValue: "3" });
    edit(out, "code", "IS-45", {
      title: "Continuous Improvement Program Basics",
    });
    edit(out, "code", "IS-42.a", { creditUnit: "semester hours" }); // wrong unit type
    return out.filter((e) => e.code !== "IS-75"); // missed entirely
  }
  if (doc.includes("page3")) {
    edit(out, "code", "IS-247.c", { releaseDate: "6/3/2004" });
    edit(out, "code", "IS-273", { creditsValue: null, creditUnit: null });
    edit(out, "code", "IS-289", { code: "IS-298" }); // misread code: breaks alignment
    out.push({
      code: "IS-999",
      title: "Advanced Disaster Fundamentals",
      releaseDate: "1/1/2020",
      creditsValue: "0.5",
      creditUnit: "CEU",
    }); // hallucinated
    return out;
  }
  if (doc.includes("haskell")) {
    // haskell catalog page: column-straddling text produces truncated
    // descriptions, a dropped prerequisite, and a misread course number.
    edit(out, "course_code", "ACCT 204", {
      description:
        "A study of partnership and corporate capital structures and related reporting requirements.",
    }); // truncated at the column break
    edit(out, "course_code", "AIS 240", { prerequisites: null }); // dropped
    edit(out, "course_code", "AIS 301", { course_number: "310" }); // misread: breaks alignment
    edit(out, "course_code", "AIS 321", {
      prerequisites: "SW 101 and SW 110.",
    }); // lost the "or SW 201" alternative
    return out.filter((e) => e.course_code !== "AIS 313"); // missed entirely
  }
  // courseDetail pages (judge illustration): the cheap model paraphrases
  // AND drops a fact from IS-100.C's description (NIMS relationship) — a
  // judge MISMATCH — and paraphrases IS-700.B faithfully — a judge MATCH.
  if (doc.includes("is-100c")) {
    edit(out, "code", "IS-100.C", {
      description:
        "ICS 100 introduces the Incident Command System and provides the foundation for higher level ICS training, describing the history, features and principles, and organizational structure of the system.",
    });
  }
  if (doc.includes("is-700b")) {
    edit(out, "code", "IS-700.B", {
      description:
        "An overview of the National Incident Management System (NIMS), which defines the comprehensive approach guiding all levels of government, NGOs, and the private sector to work together to prevent, protect against, mitigate, respond to, and recover from incidents. Learners gain a basic understanding of NIMS concepts, principles, and components.",
      prerequisites: "None",
    });
  }
  return out;
};

/**
 * "atlas-pro": expensive and nearly clean — a paraphrased title, a couple of
 * formatting-only differences (which must NOT count as errors), one wrong
 * credit value.
 */
const atlasPro: Mutate = (entities, doc) => {
  const out = clone(entities);
  if (doc.includes("page1")) {
    edit(out, "code", "IS-11.a", {
      title: "Animals in Disaster: Community Planning",
    });
    // Numeric-equivalent formatting ("1" -> "1.0") — must NOT be an error.
    edit(out, "code", "IS-5.a", { creditsValue: "1.0" });
    return out;
  }
  if (doc.includes("page3")) {
    edit(out, "code", "IS-315.a", { creditsValue: "0.3" });
    return out;
  }
  if (doc.includes("haskell")) {
    // haskell catalog page: unit formatting difference only ("credit hours"
    // vs "Credit Hours") — normalized matching must forgive it; one real miss.
    edit(out, "course_code", "ACCT 203", {
      unit_of_measurement: "Credit Hours",
    });
    edit(out, "course_code", "AIS 291", {
      title: "Vine Deloria Jr: Indigenous Iconoclast",
    }); // punctuation-light title, forgiven by fuzzy
    edit(out, "course_code", "AIS 320", { credits_min: "4" }); // wrong value
    return out;
  }
  // courseDetail: near-verbatim extraction — judge MATCH on both fields.
  return out;
};

const MODELS: {
  model: string;
  mutate: Mutate;
  outputTokensPerEntity: number;
}[] = [
  { model: "scout-mini", mutate: scoutMini, outputTokensPerEntity: 42 },
  { model: "atlas-pro", mutate: atlasPro, outputTokensPerEntity: 48 },
];

/** Extraction results per model, kept to derive the judge fixtures below. */
const extracted: Record<string, Map<string, Entity[]>> = {};

for (const { model, mutate, outputTokensPerEntity } of MODELS) {
  const cassette: Cassette = {};
  extracted[model] = new Map();
  for (const goldRecord of gold) {
    const doc = allDocuments.find(
      (d) => d.contentHash === goldRecord.contentHash,
    )!;
    const entities = mutate(goldRecord.entities as Entity[], doc.source);
    extracted[model].set(goldRecord.contentHash, entities);
    const request = {
      kind: "extract",
      entityType: goldRecord.entityType,
      contentHash: doc.contentHash,
      content: doc.content,
    };
    cassette[fingerprint("demo-fixture", model, request)] = {
      provider: "demo-fixture",
      model,
      response: JSON.stringify({ entities }),
      inputTokens: Math.round(doc.content.length / 4) + 350,
      outputTokens: entities.length * outputTokensPerEntity,
    };
  }
  const path = join(here, "cassettes", `${model}.json`);
  writeFileSync(path, JSON.stringify(cassette, null, 2) + "\n", "utf8");
  console.log(`wrote ${path} (${Object.keys(cassette).length} entries)`);
}

/**
 * Judge fixture cassette: verdicts for the courseDetail judge fields,
 * authored to match the mutations above — the one dropped fact (IS-100.C's
 * NIMS relationship, scout-mini) is a MISMATCH; faithful paraphrase is a
 * MATCH. Requests are fingerprinted exactly as openAiJudge issues them.
 */
const JUDGE = { provider: "demo-fixture", model: "judge-fixture" };
const judgeCassette: Cassette = {};
const detailGold = gold.filter((g) => g.entityType === "courseDetail");
for (const model of Object.keys(extracted)) {
  for (const goldRecord of detailGold) {
    const entities = extracted[model]!.get(goldRecord.contentHash)!;
    for (const goldEntity of goldRecord.entities as Entity[]) {
      const predicted = entities.find((e) => e.code === goldEntity.code);
      if (!predicted) continue;
      for (const field of ["description", "prerequisites"]) {
        const goldValue = goldEntity[field];
        const predValue = predicted[field];
        if (goldValue == null || predValue == null) continue;
        const mismatch =
          model === "scout-mini" &&
          goldEntity.code === "IS-100.C" &&
          field === "description";
        const request = {
          kind: "judge",
          prompt: renderJudgePrompt(
            field,
            String(predValue),
            String(goldValue),
          ),
          temperature: 0,
        };
        judgeCassette[fingerprint(JUDGE.provider, JUDGE.model, request)] = {
          provider: JUDGE.provider,
          model: JUDGE.model,
          response: mismatch ? "MISMATCH" : "MATCH",
          inputTokens: Math.round(String(request.prompt).length / 4),
          outputTokens: 2,
        };
      }
    }
  }
}
const judgePath = join(here, "cassettes", "judge.json");
writeFileSync(judgePath, JSON.stringify(judgeCassette, null, 2) + "\n", "utf8");
console.log(
  `wrote ${judgePath} (${Object.keys(judgeCassette).length} entries)`,
);
