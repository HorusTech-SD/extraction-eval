import type { Cassette, CassetteEntry } from "./cassette.js";
import { fingerprint, loadCassette, saveCassette } from "./cassette.js";

/**
 * Record/replay wrapper around any provider call.
 *
 * - "record": call the live provider, persist every response to the cassette.
 * - "replay": serve exclusively from the cassette; a miss is a hard error.
 *   CI runs in replay mode and can therefore never silently hit a live API.
 */

export type Mode = "record" | "replay";

export interface LiveCall {
  (request: unknown): Promise<Omit<CassetteEntry, "provider" | "model">>;
}

export class ReplaySession {
  private cassette: Cassette;
  private dirty = false;

  constructor(
    private readonly path: string,
    private readonly mode: Mode,
    private readonly provider: string,
    private readonly model: string,
    private readonly live?: LiveCall,
  ) {
    if (mode === "record" && !live) {
      throw new Error("record mode requires a live provider call");
    }
    this.cassette = loadCassette(path);
  }

  async call(request: unknown): Promise<CassetteEntry> {
    const key = fingerprint(this.provider, this.model, request);
    const existing = this.cassette[key];
    if (existing) return existing;

    if (this.mode === "replay") {
      throw new Error(
        `cassette miss in replay mode (${this.path}): ` +
          `no recorded response for ${this.provider}/${this.model} request ${key.slice(0, 12)}…. ` +
          `Re-run in record mode to capture it.`,
      );
    }

    const result = await this.live!(request);
    const entry: CassetteEntry = {
      provider: this.provider,
      model: this.model,
      ...result,
    };
    this.cassette[key] = entry;
    this.dirty = true;
    return entry;
  }

  /** Persist newly recorded entries. No-op in replay mode or when clean. */
  flush(): void {
    if (this.dirty) {
      saveCassette(this.path, this.cassette);
      this.dirty = false;
    }
  }
}
