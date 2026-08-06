/**
 * LLM-as-judge for fields where string matching is too blunt (long
 * descriptions, paraphrased values).
 *
 * The judge prompt is part of the package and versioned: scores produced by
 * a prompt you cannot read are scores you cannot reproduce or contest.
 * Bump JUDGE_PROMPT_VERSION on any wording change — scorecards produced by
 * different prompt versions are not comparable.
 */

export const JUDGE_PROMPT_VERSION = "1.0.0";

export const JUDGE_PROMPT = `You are grading a field extracted from a document against a human-validated gold value.

Field name: {{field}}
Gold value: {{gold}}
Extracted value: {{predicted}}

Question: does the extracted value convey the same information as the gold value?
- Paraphrase, reordering, and formatting differences are acceptable.
- Missing facts, added facts, or contradictions are not.

Answer with exactly one word: MATCH or MISMATCH.`;

export interface JudgeVerdict {
  match: boolean;
  /** Raw model output, kept for audit. */
  raw: string;
}

export interface Judge {
  readonly provider: string;
  readonly model: string;
  judgeField(
    field: string,
    predicted: string,
    gold: string,
  ): Promise<JudgeVerdict>;
}

export function renderJudgePrompt(
  field: string,
  predicted: string,
  gold: string,
): string {
  return JUDGE_PROMPT.replace("{{field}}", field)
    .replace("{{gold}}", gold)
    .replace("{{predicted}}", predicted);
}

export function parseVerdict(raw: string): JudgeVerdict {
  const token = raw.trim().toUpperCase();
  if (token.startsWith("MATCH")) return { match: true, raw };
  if (token.startsWith("MISMATCH")) return { match: false, raw };
  throw new Error(
    `judge returned neither MATCH nor MISMATCH: "${raw.slice(0, 80)}"`,
  );
}
