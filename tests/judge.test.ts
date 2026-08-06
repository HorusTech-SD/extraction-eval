import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  parseVerdict,
  renderJudgePrompt,
  JUDGE_PROMPT_VERSION,
} from "../src/judge/judge.js";
import { openAiJudge } from "../src/judge/openai.js";
import { ReplaySession } from "../src/replay/player.js";

describe("judge prompt", () => {
  it("has a version so scorecards can cite it", () => {
    expect(JUDGE_PROMPT_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it("renders all three slots", () => {
    const prompt = renderJudgePrompt("description", "pred text", "gold text");
    expect(prompt).toContain("description");
    expect(prompt).toContain("pred text");
    expect(prompt).toContain("gold text");
    expect(prompt).not.toContain("{{");
  });
});

describe("parseVerdict", () => {
  it("accepts MATCH and MISMATCH with surrounding noise", () => {
    expect(parseVerdict(" MATCH\n").match).toBe(true);
    expect(parseVerdict("mismatch").match).toBe(false);
  });

  it("MISMATCH is not mistaken for MATCH", () => {
    expect(parseVerdict("MISMATCH").match).toBe(false);
  });

  it("rejects anything else", () => {
    expect(() => parseVerdict("It depends…")).toThrow(
      /neither MATCH nor MISMATCH/,
    );
  });
});

describe("openAiJudge over replay", () => {
  let dir: string;

  beforeEach(() => (dir = mkdtempSync(join(tmpdir(), "judge-test-"))));
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("judges from a recorded cassette with zero live calls", async () => {
    const path = join(dir, "judge.cassette.json");
    const recorder = new ReplaySession(
      path,
      "record",
      "openai",
      "test-judge",
      async () => ({
        response: "MATCH",
        inputTokens: 50,
        outputTokens: 1,
      }),
    );
    await openAiJudge(recorder, "test-judge").judgeField(
      "description",
      "a",
      "b",
    );
    recorder.flush();

    const player = new ReplaySession(path, "replay", "openai", "test-judge");
    const verdict = await openAiJudge(player, "test-judge").judgeField(
      "description",
      "a",
      "b",
    );
    expect(verdict.match).toBe(true);
  });
});
