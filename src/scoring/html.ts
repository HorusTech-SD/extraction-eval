import type { EntityOutcome, Scorecard } from "../types.js";
import { comparisonPairs } from "./report.js";

/**
 * Self-contained HTML report: the same Scorecard data as the console and
 * JSON renderers, plus entity-level outcomes, in a single file with inlined
 * CSS and no JavaScript beyond native <details>. Built to be committed to
 * docs/ and served by GitHub Pages.
 */

export interface ReportInput {
  /** Dataset id, e.g. "extraction-eval-demo@2.0.0". */
  datasetVersion: string;
  /** Honest label for where model responses came from. */
  responseSource: string;
  generatedAt: string;
  scorecards: Scorecard[];
  /** model -> entityType -> outcomes */
  outcomes: Record<string, Record<string, EntityOutcome[]>>;
  /** Curated transformation examples: raw text next to extraction outcomes. */
  examples: TransformExample[];
  /** LLM-judge verdicts for long-text fields (illustration, train split). */
  judged?: JudgedFieldView[];
  /** What the corpus is — named sources, shown in the header. */
  corpus?: string;
}

export interface JudgedFieldView {
  model: string;
  identity: string;
  field: string;
  predicted: string;
  gold: string;
  match: boolean;
}

export interface TransformExample {
  title: string;
  /** The raw source excerpt the models saw. */
  raw: string;
  /** Qualifier for the source panel header, e.g. why the text looks broken. */
  rawLabel?: string;
  /** Which entity (identity key) and model each panel shows. */
  panels: { model: string; entityType: string; identity: string }[];
  note?: string;
}

const esc = (s: unknown): string =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const pct = (v: number) => `${(v * 100).toFixed(1)}%`;
const usd = (v: number) => {
  if (!Number.isFinite(v)) return "n/a";
  return `$${v > 0 && v < 0.001 ? v.toFixed(6) : v.toFixed(4)}`;
};

const OUTCOME_LABEL: Record<string, string> = {
  match: "match",
  wrong: "wrong value",
  missing: "missing",
  spurious: "not in source",
  empty: "",
};

/** All models side by side for one entity type: per-field F1 in columns,
 * then the aggregate and cost rows. The pairwise tables below carry the
 * deltas; this is the one-glance overview. Fields with zero activity
 * across every model (no TP/FP/FN anywhere — the corpus never exercises
 * them) are listed under the table instead of shown as misleading 0% rows. */
function overviewTable(cards: Scorecard[]): string {
  if (cards.length === 0) return "";
  const allFields = cards[0]!.perField.map((f) => f.field);
  const byModel = cards.map(
    (c) => new Map(c.perField.map((f) => [f.field, f])),
  );
  const exercised = (field: string): boolean =>
    byModel.some((m) => {
      const f = m.get(field);
      return !!f && f.truePositives + f.falsePositives + f.falseNegatives > 0;
    });
  const fields = allFields.filter(exercised);
  const dormant = allFields.filter((f) => !exercised(f));
  const best = (values: number[]): number => Math.max(...values);
  const rows = fields
    .map((field) => {
      const f1s = byModel.map((m) => m.get(field)?.f1 ?? 0);
      const top = best(f1s);
      const cells = f1s
        .map(
          (v) =>
            `<td class="${v === top && top > 0 ? "best" : ""}">${pct(v)}</td>`,
        )
        .join("");
      return `<tr><td>${esc(field)}</td>${cells}</tr>`;
    })
    .join("\n");
  const aggs = cards.map((c) => c.aggregate.f1);
  const topAgg = best(aggs);
  const aggCells = cards
    .map(
      (c) =>
        `<td class="${c.aggregate.f1 === topAgg ? "best" : ""}">${pct(c.aggregate.f1)}</td>`,
    )
    .join("");
  const cpafs = cards.map((c) => c.costPerAccurateField);
  const bestCpaf = Math.min(...cpafs.filter(Number.isFinite));
  const cpafCells = cards
    .map(
      (c) =>
        `<td class="${c.costPerAccurateField === bestCpaf ? "best" : ""}">${usd(c.costPerAccurateField)}</td>`,
    )
    .join("");
  const costCells = cards.map((c) => `<td>${usd(c.totalCost)}</td>`).join("");
  return `<table class="overview">
<thead><tr><th>field — F1</th>${cards.map((c) => `<th>${esc(c.model)}</th>`).join("")}</tr></thead>
<tbody>
${rows}
<tr class="total"><td>TOTAL F1</td>${aggCells}</tr>
<tr><td>cost / accurate field</td>${cpafCells}</tr>
<tr><td>total cost</td>${costCells}</tr>
</tbody></table>${
    dormant.length
      ? `\n<p class="note">Declared but not exercised by this corpus (no occurrences in the documents or any model output): ${dormant.map(esc).join(", ")}.</p>`
      : ""
  }`;
}

function comparisonTable(a: Scorecard, b: Scorecard): string {
  const bByField = new Map(b.perField.map((f) => [f.field, f]));
  const rows = a.perField
    .map((fa) => {
      const fb = bByField.get(fa.field);
      if (!fb) return "";
      const delta = fb.f1 - fa.f1;
      const cls = delta > 0 ? "pos" : delta < 0 ? "neg" : "";
      return `<tr><td>${esc(fa.field)}</td><td>${pct(fa.f1)}</td><td>${pct(fb.f1)}</td><td class="${cls}">${delta > 0 ? "+" : ""}${(delta * 100).toFixed(1)}pp</td></tr>`;
    })
    .join("\n");
  const dAgg = b.aggregate.f1 - a.aggregate.f1;
  return `<table>
<thead><tr><th>field</th><th>F1 — ${esc(a.model)}</th><th>F1 — ${esc(b.model)}</th><th>Δ F1</th></tr></thead>
<tbody>
${rows}
<tr class="total"><td>TOTAL</td><td>${pct(a.aggregate.f1)}</td><td>${pct(b.aggregate.f1)}</td><td class="${dAgg > 0 ? "pos" : dAgg < 0 ? "neg" : ""}">${dAgg > 0 ? "+" : ""}${(dAgg * 100).toFixed(1)}pp</td></tr>
<tr><td>cost / accurate field</td><td>${usd(a.costPerAccurateField)}</td><td>${usd(b.costPerAccurateField)}</td><td></td></tr>
<tr><td>total cost</td><td>${usd(a.totalCost)}</td><td>${usd(b.totalCost)}</td><td></td></tr>
</tbody></table>`;
}

function scorecardTable(card: Scorecard): string {
  const rows = card.perField
    .map(
      (f) =>
        `<tr><td>${esc(f.field)}</td><td>${pct(f.precision)}</td><td>${pct(f.recall)}</td><td>${pct(f.f1)}</td><td>${f.truePositives}</td><td>${f.falsePositives}</td><td>${f.falseNegatives}</td></tr>`,
    )
    .join("\n");
  const a = card.aggregate;
  return `<table>
<thead><tr><th>field</th><th>P</th><th>R</th><th>F1</th><th>TP</th><th>FP</th><th>FN</th></tr></thead>
<tbody>
${rows}
<tr class="total"><td>TOTAL</td><td>${pct(a.precision)}</td><td>${pct(a.recall)}</td><td>${pct(a.f1)}</td><td>${a.truePositives}</td><td>${a.falsePositives}</td><td>${a.falseNegatives}</td></tr>
</tbody></table>
<p class="cost">cost: ${usd(card.totalCost)} total, ${usd(card.costPerAccurateField)} per accurate field</p>`;
}

function entityCard(o: EntityOutcome): string {
  const badFields = o.fields.filter(
    (f) => f.outcome !== "match" && f.outcome !== "empty",
  );
  const statusCls =
    o.status === "matched" ? (badFields.length === 0 ? "ok" : "warn") : "bad";
  const rows = o.fields
    .filter((f) => f.outcome !== "empty")
    .map(
      (f) => `<tr class="oc-${f.outcome}">
<td>${esc(f.field)}</td>
<td>${esc(f.predicted)}</td>
<td>${esc(f.gold)}</td>
<td>${OUTCOME_LABEL[f.outcome]}</td></tr>`,
    )
    .join("\n");
  return `<details class="entity ${statusCls}">
<summary><code>${esc(o.identity)}</code> — ${o.status}${badFields.length ? ` (${badFields.length} field issue${badFields.length > 1 ? "s" : ""})` : ""}</summary>
<table>
<thead><tr><th>field</th><th>extracted</th><th>gold</th><th>verdict</th></tr></thead>
<tbody>${rows}</tbody>
</table>
</details>`;
}

function exampleSection(
  ex: TransformExample,
  outcomes: ReportInput["outcomes"],
): string {
  const panels = ex.panels
    .map((p) => {
      const list = outcomes[p.model]?.[p.entityType] ?? [];
      const o = list.find((e) => e.identity === p.identity);
      if (!o) return `<p>missing outcome for ${esc(p.identity)}</p>`;
      const extracted: Record<string, unknown> = {};
      for (const f of o.fields) {
        if (f.predicted != null) extracted[f.field] = f.predicted;
      }
      const issues = o.fields.filter(
        (f) => f.outcome !== "match" && f.outcome !== "empty",
      );
      return `<div class="panel">
<h4>${esc(p.model)}</h4>
<pre class="json">${esc(JSON.stringify(extracted, null, 2))}</pre>
${
  issues.length
    ? `<ul class="issues">${issues
        .map(
          (f) =>
            `<li><strong>${esc(f.field)}</strong>: ${OUTCOME_LABEL[f.outcome]}${
              f.outcome === "wrong" ? ` — expected <em>${esc(f.gold)}</em>` : ""
            }</li>`,
        )
        .join("")}</ul>`
    : `<p class="clean">every field matches gold</p>`
}
</div>`;
    })
    .join("\n");

  return `<div class="example">
<h3>${esc(ex.title)}</h3>
${ex.note ? `<p class="note">${esc(ex.note)}</p>` : ""}
<div class="cols">
<div class="panel"><h4>source text${ex.rawLabel ? ` <span class="rawlabel">(${esc(ex.rawLabel)})</span>` : ""}</h4><pre class="raw">${esc(ex.raw)}</pre></div>
${panels}
</div>
</div>`;
}

export function renderHtml(input: ReportInput): string {
  const models = [...new Set(input.scorecards.map((c) => c.model))];
  const types = [...new Set(input.scorecards.map((c) => c.entityType))];

  const overviews = types
    .map((t) => {
      const cards = models
        .map((m) =>
          input.scorecards.find((c) => c.model === m && c.entityType === t),
        )
        .filter((c): c is Scorecard => Boolean(c));
      if (cards.length < 2) return "";
      return `<h3>${esc(t)}</h3>\n${overviewTable(cards)}`;
    })
    .filter(Boolean)
    .join("\n");

  const pairs = comparisonPairs(models);
  const comparisons = types
    .map((t) => {
      const tables = pairs
        .map(([ma, mb]) => {
          const a = input.scorecards.find(
            (c) => c.model === ma && c.entityType === t,
          );
          const b = input.scorecards.find(
            (c) => c.model === mb && c.entityType === t,
          );
          if (!a || !b) return "";
          // With one pair the entity type alone is enough; with several,
          // name the pair so repeated sections stay distinguishable.
          const heading = pairs.length > 1 ? `${t}: ${ma} vs ${mb}` : t;
          return `<h3>${esc(heading)}</h3>\n${comparisonTable(a, b)}`;
        })
        .filter(Boolean);
      return tables.join("\n");
    })
    .join("\n");

  const scorecards = input.scorecards
    .map(
      (c) =>
        `<h3>${esc(c.model)} — ${esc(c.entityType)}</h3>\n${scorecardTable(c)}\n<details><summary>per-entity results (${(input.outcomes[c.model]?.[c.entityType] ?? []).length} entities)</summary>\n${(
          input.outcomes[c.model]?.[c.entityType] ?? []
        )
          .map(entityCard)
          .join("\n")}\n</details>`,
    )
    .join("\n");

  const examples = input.examples
    .map((ex) => exampleSection(ex, input.outcomes))
    .join("\n");

  // Judge verdicts grouped per model, with a match tally in the group
  // header. Mismatches ship expanded — they are what a reviewer opens
  // this section for; matches stay one collapsed line each.
  const judgeGroups = models
    .map((model) => {
      const verdicts = (input.judged ?? []).filter((j) => j.model === model);
      if (verdicts.length === 0) return "";
      const matches = verdicts.filter((j) => j.match).length;
      const rows = verdicts
        .map(
          (
            j,
          ) => `<details class="entity ${j.match ? "ok" : "bad"}"${j.match ? "" : " open"}>
<summary><code>${esc(j.identity)}</code> · ${esc(j.field)} — ${j.match ? "MATCH" : "MISMATCH"}</summary>
<div class="cols">
<div class="panel"><h4>extracted</h4><pre>${esc(j.predicted)}</pre></div>
<div class="panel"><h4>gold</h4><pre>${esc(j.gold)}</pre></div>
</div>
</details>`,
        )
        .join("\n");
      return `<h3><span class="mono">${esc(model)}</span> — ${matches}/${verdicts.length} match</h3>\n${rows}`;
    })
    .filter(Boolean)
    .join("\n");
  const judgeSection = judgeGroups
    ? `<h2 id="judge"><span class="secnum">S/0${pairs.length > 1 ? 4 : 3}</span>LLM-as-judge on long-text fields</h2>
<p class="note">String matching is too blunt for paraphrased descriptions — a judge model grades whether the extracted text conveys the same information as the gold value. Verdicts below replay from a recorded cassette; the judge prompt ships in the package (src/judge). These documents are from the train split: this section shows the mechanics, it is not part of the benchmark above.</p>
<p class="note">Verdict counts differ per model by design: an entity the model failed to identify, or a field it left empty, has nothing to judge — those show up as misses in the scorecards, not here.</p>
${judgeGroups}`
    : "";

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>extraction-eval — evaluation report</title>
<style>
:root {
  --deep:#39105F; --accent:#9D2FEF; --label:#79178C;
  --ok:#059669; --bad:#b3261e; --warn:#8a6d00;
  --ink:#374151; --muted:#6b7280; --line:#e5e7eb; --wash:#f9fafb;
}
* { box-sizing: border-box; }
body { font: 15px/1.6 Inter, -apple-system, "Segoe UI", Roboto, sans-serif; margin: 0; color: var(--ink); }
.mono, .secnum, .eyebrow, th, td.num { font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace; }
header.hero {
  border-bottom: 1px solid var(--line);
  background-image: linear-gradient(rgba(57,16,95,.05) 1px, transparent 1px), linear-gradient(90deg, rgba(57,16,95,.05) 1px, transparent 1px);
  background-size: 28px 28px;
  padding: 3rem 1rem 2rem;
}
.wrap { max-width: 72rem; margin: 0 auto; padding: 0 1rem; }
.eyebrow { color: var(--label); font-size: 11px; letter-spacing: .12em; text-transform: uppercase; margin: 0 0 .75rem; }
h1 { color: var(--deep); font-size: 1.9rem; font-weight: 800; letter-spacing: -.01em; margin: 0 0 .75rem; }
.lede { max-width: 52rem; margin: 0 0 1rem; font-size: 1.02rem; }
.meta { color: var(--muted); font-size: .85rem; margin: 0; }
nav.toc { display: flex; flex-wrap: wrap; gap: .4rem 1.4rem; padding: .8rem 0 0; }
nav.toc a { color: var(--accent); text-decoration: none; font-size: .85rem; font-weight: 600; }
nav.toc a:hover { text-decoration: underline; }
nav.toc a .secnum { color: var(--muted); font-weight: 400; margin-right: .3rem; }
main { padding: 0 1rem 4rem; }
h2 { color: var(--deep); font-weight: 800; margin-top: 3rem; padding-top: .5rem; }
h2 .secnum { color: var(--accent); font-size: .8em; margin-right: .6rem; font-weight: 600; }
h3 { color: var(--deep); font-weight: 700; font-size: 1rem; }
table { border-collapse: collapse; margin: .75rem 0; width: 100%; max-width: 46rem; }
th, td { text-align: left; padding: .35rem .6rem; border-bottom: 1px solid var(--line); font-variant-numeric: tabular-nums; }
th { font-size: .78rem; color: var(--label); text-transform: uppercase; letter-spacing: .05em; font-weight: 600; }
tr.total td { font-weight: 700; border-top: 2px solid var(--deep); color: var(--deep); }
td.pos { color: var(--ok); } td.neg { color: var(--bad); }
td.best { color: var(--ok); font-weight: 700; }
table.overview { max-width: none; }
.meta strong { color: var(--deep); }
.cost { color: var(--muted); font-size: .9rem; }
.cols { display: flex; gap: 1rem; flex-wrap: wrap; }
.panel { flex: 1 1 20rem; min-width: 18rem; }
pre { background: var(--wash); border: 1px solid var(--line); border-radius: 8px; padding: .75rem; overflow-x: auto; font-size: .8rem; white-space: pre-wrap; }
.issues li { color: var(--bad); }
.clean { color: var(--ok); }
.note { color: var(--muted); font-style: italic; max-width: 52rem; }
.rawlabel { color: var(--muted); font-weight: 400; font-family: inherit; }
details.entity { margin: .35rem 0; border: 1px solid var(--line); border-radius: 8px; padding: .35rem .6rem; }
details.entity.ok summary { color: var(--ok); }
details.entity.warn summary { color: var(--warn); }
details.entity.bad summary { color: var(--bad); }
tr.oc-wrong td, tr.oc-missing td, tr.oc-spurious td { color: var(--bad); }
summary { cursor: pointer; }
footer { border-top: 1px solid var(--line); margin-top: 3rem; padding: 1.2rem 1rem 2rem; color: var(--muted); font-size: .85rem; }
</style>
</head>
<body>
<header class="hero"><div class="wrap">
<p class="eyebrow">extraction-eval · evaluation report</p>
<h1>Can you trust what the model extracted? Measure it.</h1>
<p class="lede">This report is the output of <strong>extraction-eval</strong>, an open-source harness that scores LLM document extraction against hand-validated gold data: per-field precision/recall/F1, cost per accurate field, and an LLM-judge check for long-text fields. Below, ${models.length} models across ${new Set(models.map((m) => m.split(".")[0])).size} providers extract course data from the same public course catalogs, scored the same way. Every number is reproducible: responses were recorded once and replayed offline.</p>
${input.corpus ? `<p class="lede">${esc(input.corpus)}</p>` : ""}<p class="meta">dataset <strong>${esc(input.datasetVersion)}</strong> · built ${esc(input.generatedAt)}<br>
model responses: <strong>${esc(input.responseSource)}</strong> — replayed from cassettes, zero live API calls.</p>
<nav class="toc">
<a href="#overview"><span class="secnum">S/01</span>Model comparison</a>
${pairs.length > 1 ? `<a href="#pairs"><span class="secnum">S/02</span>Head-to-head</a>` : ""}
<a href="#examples"><span class="secnum">S/0${pairs.length > 1 ? 3 : 2}</span>Worked examples</a>
${judgeSection ? `<a href="#judge"><span class="secnum">S/0${pairs.length > 1 ? 4 : 3}</span>LLM-as-judge</a>` : ""}
<a href="#scorecards"><span class="secnum">S/0${(pairs.length > 1 ? 4 : 3) + (judgeSection ? 1 : 0)}</span>Full scorecards</a>
</nav>
</div></header>
<main><div class="wrap">

<h2 id="overview"><span class="secnum">S/01</span>Model comparison</h2>
<p class="note">All models side by side, per field. Best value per row in green. TOTAL F1 is the micro-average over all fields. Cost per accurate field is the metric that decides model choice: quality weighed against spend.</p>
${overviews}
${pairs.length > 1 ? `<h2 id="pairs"><span class="secnum">S/02</span>Head-to-head, same price class</h2>\n<p class="note">Cross-provider pairs: the cheap models against each other, the strong models against each other. Δ F1 is the second model minus the first.</p>` : ""}
${comparisons}

<h2 id="examples"><span class="secnum">S/0${pairs.length > 1 ? 3 : 2}</span>From source text to scored extraction</h2>
${examples}

${judgeSection}

<h2 id="scorecards"><span class="secnum">S/0${(pairs.length > 1 ? 4 : 3) + (judgeSection ? 1 : 0)}</span>Full scorecards</h2>
<p class="note">Per-model, per-entity-type detail. Expand a scorecard's per-entity results to see every extracted value next to its gold value.</p>
${scorecards}
</div></main>
<footer><div class="wrap">Generated by extraction-eval (Apache-2.0). Gold labels are hand-validated; model responses are recorded cassettes. <span class="mono">npm run report</span> rebuilds this page from both — regenerate to verify.</div></footer>
</body>
</html>
`;
}
