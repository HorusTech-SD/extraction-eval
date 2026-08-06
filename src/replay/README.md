# replay

Deterministic record/replay of model responses.

- `record` mode: wraps a live provider call, persists request fingerprint +
  response to a cassette file.
- `replay` mode: serves responses from cassettes; any cache miss is a hard
  error, so CI can never silently hit a live API.
- Cassettes are keyed by a stable hash of (provider, model, request payload),
  making eval runs a pure function of code + dataset + cassettes.

Modules: `cassette.ts` (fingerprinting + persistence), `player.ts`
(`ReplaySession` — record and replay modes).
