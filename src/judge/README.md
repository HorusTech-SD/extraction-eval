# judge

Optional LLM-as-judge scoring for fields where string matching is too blunt
(long descriptions, paraphrased values).

- Provider-agnostic `Judge` interface; OpenAI reference implementation,
  routed through `ReplaySession` so judge calls record/replay like any
  other model call.
- The judge prompt ships with the package and is versioned — an invisible
  judge prompt makes scores unreproducible.

Modules: `judge.ts` (interface + versioned prompt, `parseVerdict`),
`openai.ts` (reference implementation, routed through `ReplaySession`).

Next (deliberately not stubbed): Anthropic implementation, judge-parity
utilities for spot-checking verdicts against human-labeled samples.
