import type { LiveCall } from "../replay/player.js";
import { openAiLiveCall } from "./openai.js";

/**
 * Live call for record mode against the Anthropic Messages protocol.
 * Default endpoint is Amazon Bedrock's Mantle Anthropic surface
 * (https://bedrock-mantle.us-east-1.api.aws/anthropic/v1); the same
 * protocol is served by api.anthropic.com, so ANTHROPIC_BASE_URL can
 * point either way. Exactly one auth header is sent — Mantle rejects
 * requests carrying both: x-api-key for native Anthropic keys
 * (sk-ant-…), authorization: Bearer for everything else (Bedrock).
 * Deliberately minimal: one message, temperature 0, no streaming —
 * the mirror of openAiLiveCall.
 */

const DEFAULT_BASE_URL =
  "https://bedrock-mantle.us-east-1.api.aws/anthropic/v1";

export function anthropicLiveCall(model: string): LiveCall {
  return async (request: unknown) => {
    const apiKey = process.env.ANTHROPIC_API_KEY ?? process.env.OPENAI_API_KEY;
    if (!apiKey)
      throw new Error("record mode needs ANTHROPIC_API_KEY or OPENAI_API_KEY");
    const baseUrl = (
      process.env.ANTHROPIC_BASE_URL ?? DEFAULT_BASE_URL
    ).replace(/\/$/, "");
    const { prompt, maxOutputTokens } = request as {
      prompt: string;
      maxOutputTokens?: number;
    };

    const headers = {
      "content-type": "application/json",
      ...(apiKey.startsWith("sk-ant-")
        ? { "x-api-key": apiKey }
        : { authorization: `Bearer ${apiKey}` }),
      "anthropic-version": "2023-06-01",
    };
    const payload = (opts: { temperature: boolean; noThinking: boolean }) =>
      JSON.stringify({
        model,
        ...(opts.temperature ? { temperature: 0 } : {}),
        // Reasoning models otherwise spend the whole output budget on
        // hidden thinking (empty text at max_tokens) and drift off the
        // source document; extraction wants verbatim copying, not thought.
        ...(opts.noThinking ? { thinking: { type: "disabled" } } : {}),
        // Mandatory in the Anthropic protocol, unlike Chat Completions.
        max_tokens: maxOutputTokens ?? 4096,
        messages: [{ role: "user", content: prompt }],
      });
    const post = (body: string) =>
      fetch(`${baseUrl}/messages`, { method: "POST", headers, body });

    // Ladder: temperature 0 first (deterministic on models that take it);
    // models that reject it as deprecated are reasoning models — retry
    // with thinking disabled instead; if a model rejects that too, bare.
    let res = await post(payload({ temperature: true, noThinking: false }));
    if (!res.ok) {
      const errText = await res.text();
      if (res.status === 400 && /temperature.*deprecated/i.test(errText)) {
        res = await post(payload({ temperature: false, noThinking: true }));
        if (!res.ok) {
          const retryText = await res.text();
          if (res.status === 400 && /thinking/i.test(retryText)) {
            res = await post(
              payload({ temperature: false, noThinking: false }),
            );
            if (!res.ok)
              throw new Error(
                `Anthropic API error ${res.status}: ${await res.text()}`,
              );
          } else {
            throw new Error(`Anthropic API error ${res.status}: ${retryText}`);
          }
        }
      } else {
        throw new Error(`Anthropic API error ${res.status}: ${errText}`);
      }
    }
    const body = (await res.json()) as {
      content: { type: string; text?: string }[];
      stop_reason: string;
      usage: { input_tokens: number; output_tokens: number };
    };
    if (body.stop_reason === "max_tokens") {
      // A silently truncated JSON answer would corrupt scoring quietly.
      console.warn(
        `WARN ${model}: response stopped at max_tokens — output may be truncated`,
      );
    }
    return {
      response: body.content
        .filter((c) => c.type === "text")
        .map((c) => c.text ?? "")
        .join(""),
      inputTokens: body.usage.input_tokens,
      outputTokens: body.usage.output_tokens,
    };
  };
}

/** Model-prefix routing: which protocol a model id speaks. */
export function isAnthropicModel(model: string): boolean {
  return model.startsWith("anthropic.") || model.includes("claude");
}

/** Cassette/report provider label for a model. */
export function providerFor(
  model: string,
  fallback = "openai-compatible",
): string {
  return isAnthropicModel(model) ? "anthropic" : fallback;
}

/** The one router record-time code needs: protocol by model id. */
export function liveCallFor(model: string): LiveCall {
  return isAnthropicModel(model)
    ? anthropicLiveCall(model)
    : openAiLiveCall(model);
}
