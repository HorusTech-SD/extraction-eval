import { readFileSync, writeFileSync } from "node:fs";
import type { DatasetManifest } from "../types.js";
import { contentHash } from "./hash.js";

/**
 * Manifest validation: every scorecard cites `name@version`, so a manifest
 * that passes validation must be internally consistent — no dangling gold
 * records, no unsplit documents, no hash drift.
 */
export function validateManifest(manifest: DatasetManifest): string[] {
  const errors: string[] = [];
  const docHashes = new Set<string>();

  for (const doc of manifest.documents) {
    if (docHashes.has(doc.contentHash)) {
      errors.push(`duplicate document hash: ${doc.contentHash}`);
    }
    docHashes.add(doc.contentHash);

    const actual = contentHash(doc.content);
    if (actual !== doc.contentHash) {
      errors.push(
        `hash drift for ${doc.source}: manifest says ${doc.contentHash.slice(0, 12)}…, content hashes to ${actual.slice(0, 12)}…`,
      );
    }
    if (!(doc.contentHash in manifest.splits)) {
      errors.push(`document has no split assignment: ${doc.source}`);
    }
  }

  for (const gold of manifest.gold) {
    if (!docHashes.has(gold.contentHash)) {
      errors.push(
        `gold record references unknown document: ${gold.contentHash.slice(0, 12)}…`,
      );
    }
  }

  for (const hash of Object.keys(manifest.splits)) {
    if (!docHashes.has(hash)) {
      errors.push(
        `split assignment for unknown document: ${hash.slice(0, 12)}…`,
      );
    }
  }

  if (!/^\d+\.\d+\.\d+$/.test(manifest.version)) {
    errors.push(`version must be semver (got "${manifest.version}")`);
  }

  return errors;
}

export function loadManifest(path: string): DatasetManifest {
  const manifest = JSON.parse(readFileSync(path, "utf8")) as DatasetManifest;
  const errors = validateManifest(manifest);
  if (errors.length > 0) {
    throw new Error(`invalid manifest ${path}:\n  - ${errors.join("\n  - ")}`);
  }
  return manifest;
}

export function saveManifest(path: string, manifest: DatasetManifest): void {
  const errors = validateManifest(manifest);
  if (errors.length > 0) {
    throw new Error(
      `refusing to save invalid manifest:\n  - ${errors.join("\n  - ")}`,
    );
  }
  writeFileSync(path, JSON.stringify(manifest, null, 2) + "\n", "utf8");
}

/** Documents (with their gold) belonging to one split of a manifest. */
export function selectSplit(
  manifest: DatasetManifest,
  split: "train" | "eval",
): { documents: DatasetManifest["documents"]; gold: DatasetManifest["gold"] } {
  const hashes = new Set(
    Object.entries(manifest.splits)
      .filter(([, s]) => s === split)
      .map(([hash]) => hash),
  );
  return {
    documents: manifest.documents.filter((d) => hashes.has(d.contentHash)),
    gold: manifest.gold.filter((g) => hashes.has(g.contentHash)),
  };
}
