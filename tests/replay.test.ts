import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fingerprint } from "../src/replay/cassette.js";
import { ReplaySession } from "../src/replay/player.js";
import { priceUsage } from "../src/cost/accounting.js";

describe("fingerprint", () => {
  it("is insensitive to object key order", () => {
    expect(fingerprint("openai", "m", { a: 1, b: 2 })).toBe(
      fingerprint("openai", "m", { b: 2, a: 1 }),
    );
  });

  it("distinguishes provider, model, and payload", () => {
    const base = fingerprint("openai", "m", { a: 1 });
    expect(fingerprint("anthropic", "m", { a: 1 })).not.toBe(base);
    expect(fingerprint("openai", "m2", { a: 1 })).not.toBe(base);
    expect(fingerprint("openai", "m", { a: 2 })).not.toBe(base);
  });
});

describe("ReplaySession", () => {
  let dir: string;
  let cassettePath: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "extraction-eval-"));
    cassettePath = join(dir, "test.cassette.json");
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("records live responses, then replays them without the live call", async () => {
    let liveCalls = 0;
    const recorder = new ReplaySession(
      cassettePath,
      "record",
      "test",
      "model-x",
      async () => {
        liveCalls++;
        return {
          response: { text: "recorded" },
          inputTokens: 10,
          outputTokens: 5,
        };
      },
    );
    const first = await recorder.call({ prompt: "hello" });
    recorder.flush();
    expect(liveCalls).toBe(1);
    expect(first.response).toEqual({ text: "recorded" });

    const player = new ReplaySession(cassettePath, "replay", "test", "model-x");
    const replayed = await player.call({ prompt: "hello" });
    expect(replayed.response).toEqual({ text: "recorded" });
  });

  it("record mode serves repeat requests from the cassette", async () => {
    let liveCalls = 0;
    const session = new ReplaySession(
      cassettePath,
      "record",
      "test",
      "model-x",
      async () => {
        liveCalls++;
        return { response: liveCalls, inputTokens: 1, outputTokens: 1 };
      },
    );
    await session.call({ prompt: "same" });
    await session.call({ prompt: "same" });
    expect(liveCalls).toBe(1);
  });

  it("replay mode hard-fails on a cassette miss", async () => {
    const player = new ReplaySession(cassettePath, "replay", "test", "model-x");
    await expect(player.call({ prompt: "never recorded" })).rejects.toThrow(
      /cassette miss in replay mode/,
    );
  });

  it("record mode without a live call is a construction error", () => {
    expect(
      () => new ReplaySession(cassettePath, "record", "test", "model-x"),
    ).toThrow(/requires a live provider call/);
  });
});

describe("priceUsage", () => {
  const prices = { "model-x": { inputPer1M: 2, outputPer1M: 8 } };

  it("prices tokens from the table", () => {
    const usage = priceUsage("model-x", prices, {
      contentHash: "h",
      inputTokens: 500_000,
      outputTokens: 250_000,
    });
    expect(usage.cost).toBeCloseTo(1 + 2);
  });

  it("refuses unknown models instead of guessing", () => {
    expect(() =>
      priceUsage("mystery", prices, {
        contentHash: "h",
        inputTokens: 1,
        outputTokens: 1,
      }),
    ).toThrow(/no price entry/);
  });
});
