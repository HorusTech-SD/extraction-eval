/**
 * Core types for the extraction evaluation harness.
 *
 * The harness is schema-agnostic: an "entity" is any named record type
 * (a course, a job posting, an invoice line) and fields are declared per
 * entity type in the eval config, not hardcoded.
 */

/** A single source document under evaluation. */
export interface SourceDocument {
  /** Stable identity: SHA-256 of the raw content. Split assignment keys off this. */
  contentHash: string;
  /** Where the content came from (URL, file path) — informational only. */
  source: string;
  /** Extracted-to-text content the model sees (markdown or plain text). */
  content: string;
}

/** Gold (human-validated) data for one document. */
export interface GoldRecord {
  contentHash: string;
  entityType: string;
  /** The correct extractions: one object per entity found in the document. */
  entities: Record<string, unknown>[];
}

/** A dataset manifest pins gold records + split assignment to a version. */
export interface DatasetManifest {
  name: string;
  version: string;
  createdAt: string;
  /** contentHash -> split. Assignment is immutable once written. */
  splits: Record<string, "train" | "eval">;
  documents: SourceDocument[];
  gold: GoldRecord[];
}

/** How a field's predicted value is compared to gold. */
export type MatchMode = "exact" | "normalized" | "numeric" | "fuzzy" | "judge";

export interface FieldSpec {
  name: string;
  required: boolean;
  match: MatchMode;
  /** Similarity threshold for fuzzy matching (0-1, default 0.9). */
  fuzzyThreshold?: number;
}

export interface EntitySpec {
  entityType: string;
  /** Field(s) used to align predicted entities with gold entities before scoring. */
  identityFields: string[];
  fields: FieldSpec[];
}

/** One model run over the eval split, ready for scoring. */
export interface PredictionRun {
  runId: string;
  datasetVersion: string;
  model: string;
  provider: string;
  predictions: {
    contentHash: string;
    entities: Record<string, unknown>[];
  }[];
  usage: TokenUsage[];
}

export interface TokenUsage {
  contentHash: string;
  inputTokens: number;
  outputTokens: number;
  /** USD, computed from a caller-supplied price table. */
  cost: number;
}

/** Scoring output: per-field and aggregate metrics. */
export interface FieldScore {
  field: string;
  truePositives: number;
  falsePositives: number;
  falseNegatives: number;
  precision: number;
  recall: number;
  f1: number;
}

export interface Scorecard {
  runId: string;
  datasetVersion: string;
  model: string;
  entityType: string;
  perField: FieldScore[];
  /** Micro-averaged across all fields. */
  aggregate: Omit<FieldScore, "field">;
  totalCost: number;
  /** Cost divided by true-positive field extractions. */
  costPerAccurateField: number;
}

/** Per-field outcome for one aligned entity pair — the entity-level view
 * behind the aggregate Scorecard numbers. */
export interface FieldOutcome {
  field: string;
  gold: unknown;
  predicted: unknown;
  outcome: "match" | "wrong" | "missing" | "spurious" | "empty";
}

export interface EntityOutcome {
  contentHash: string;
  /** Where the document came from (SourceDocument.source). */
  source: string;
  /** Normalized identity key of the pair (gold's if present). */
  identity: string;
  status: "matched" | "missed" | "hallucinated";
  fields: FieldOutcome[];
}
