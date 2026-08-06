import { describe, expect, it } from "vitest";
import { contentHash, normalizeContent } from "../src/goldset/hash.js";
import { assignSplit, freezeSplits } from "../src/goldset/split.js";
import { validateManifest, selectSplit } from "../src/goldset/manifest.js";
import type { DatasetManifest } from "../src/types.js";

describe("contentHash", () => {
  it("is stable across line-ending and trailing-whitespace differences", () => {
    const unix = "Course: Intro to Biology\nCredits: 3\n";
    const windows = "Course: Intro to Biology\r\nCredits: 3\r\n";
    const trailing = "Course: Intro to Biology   \nCredits: 3";
    expect(contentHash(unix)).toBe(contentHash(windows));
    expect(contentHash(unix)).toBe(contentHash(trailing));
  });

  it("changes when real content changes", () => {
    expect(contentHash("Credits: 3")).not.toBe(contentHash("Credits: 4"));
  });

  it("does not collapse internal whitespace into content changes", () => {
    // internal spacing is content; only trailing/EOL noise is normalized
    expect(normalizeContent("a  b")).toBe("a  b");
  });
});

describe("assignSplit", () => {
  const someHash = contentHash("document one");

  it("is deterministic", () => {
    expect(assignSplit(someHash, 0.3)).toBe(assignSplit(someHash, 0.3));
  });

  it("rejects non-sha256 input", () => {
    expect(() => assignSplit("nope", 0.3)).toThrow(/not a sha256/);
  });

  it("respects fraction extremes", () => {
    expect(assignSplit(someHash, 0)).toBe("train");
    expect(assignSplit(someHash, 1)).toBe("eval");
  });

  it("approximates the requested eval fraction over many documents", () => {
    const hashes = Array.from({ length: 2000 }, (_, i) =>
      contentHash(`doc ${i}`),
    );
    const splits = freezeSplits(hashes, 0.25);
    const evalCount = Object.values(splits).filter((s) => s === "eval").length;
    expect(evalCount / hashes.length).toBeGreaterThan(0.2);
    expect(evalCount / hashes.length).toBeLessThan(0.3);
  });
});

describe("validateManifest", () => {
  function minimalManifest(): DatasetManifest {
    const content = "Course: Chemistry 101\nCredits: 4";
    const hash = contentHash(content);
    return {
      name: "demo",
      version: "1.0.0",
      createdAt: "2026-07-30T00:00:00Z",
      splits: { [hash]: "eval" },
      documents: [{ contentHash: hash, source: "test://doc", content }],
      gold: [
        {
          contentHash: hash,
          entityType: "course",
          entities: [{ title: "Chemistry 101", credits: "4" }],
        },
      ],
    };
  }

  it("accepts a consistent manifest", () => {
    expect(validateManifest(minimalManifest())).toEqual([]);
  });

  it("detects hash drift", () => {
    const m = minimalManifest();
    m.documents[0]!.content = "Course: Chemistry 101\nCredits: 5";
    expect(validateManifest(m).join("\n")).toMatch(/hash drift/);
  });

  it("detects gold records pointing at unknown documents", () => {
    const m = minimalManifest();
    m.gold[0]!.contentHash = contentHash("something else");
    expect(validateManifest(m).join("\n")).toMatch(/unknown document/);
  });

  it("detects documents without split assignment", () => {
    const m = minimalManifest();
    m.splits = {};
    expect(validateManifest(m).join("\n")).toMatch(/no split assignment/);
  });

  it("selectSplit returns only the requested split", () => {
    const m = minimalManifest();
    expect(selectSplit(m, "eval").documents).toHaveLength(1);
    expect(selectSplit(m, "train").documents).toHaveLength(0);
  });
});
