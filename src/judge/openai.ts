import type { ReplaySession } from "../replay/player.js";
import type { Judge, JudgeVerdict } from "./judge.js";
import { parseVerdict, renderJudgePrompt } from "./judge.js";

/**
 * OpenAI judge implementation, routed through a ReplaySession so judge
 * calls are recorded and replayed like any other model call. The session
 * owns provider/model identity and cassette persistence.
 *
 * The live call itself is injected (a thin fetch to the Chat Completions
 * API) to keep this module dependency-free and fully testable offline.
 */

export function openAiJudge(session: ReplaySession, model: string): Judge {
  return {
    provider: "openai",
    model,
    async judgeField(
      field: string,
      predicted: string,
      gold: string,
    ): Promise<JudgeVerdict> {
      const entry = await session.call({
        kind: "judge",
        prompt: renderJudgePrompt(field, predicted, gold),
        temperature: 0,
      });
      return parseVerdict(String(entry.response));
    },
  };
}

/**
 * Live call for record mode against any OpenAI-compatible endpoint.
 * Requires OPENAI_API_KEY; OPENAI_BASE_URL overrides the default OpenAI
 * endpoint (e.g. Amazon Bedrock's compatibility endpoint,
 * https://bedrock-mantle.<region>.api.aws/v1 — model IDs differ, list them
 * via GET <base>/models first). Tries Chat Completions first and falls back
 * to the Responses API for models that only support the newer surface.
 * Deliberately minimal: one message, temperature 0, no streaming.
 */
export function openAiLiveCall(model: string) {
  return async (request: unknown) => {
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) throw new Error("record mode needs OPENAI_API_KEY");
    const baseUrl = (
      process.env.OPENAI_BASE_URL ?? "https://api.openai.com/v1"
    ).replace(/\/$/, "");
    const { prompt, maxOutputTokens } = request as {
      prompt: string;
      maxOutputTokens?: number;
    };
    const headers = {
      "content-type": "application/json",
      authorization: `Bearer ${apiKey}`,
    };

    const chatRes = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model,
        temperature: 0,
        ...(maxOutputTokens ? { max_completion_tokens: maxOutputTokens } : {}),
        messages: [{ role: "user", content: prompt }],
      }),
    });
    if (chatRes.ok) {
      const body = (await chatRes.json()) as {
        choices: { message: { content: string } }[];
        usage: { prompt_tokens: number; completion_tokens: number };
      };
      return {
        response: body.choices[0]?.message.content ?? "",
        inputTokens: body.usage.prompt_tokens,
        outputTokens: body.usage.completion_tokens,
      };
    }

    const chatErr = await chatRes.text();
    const chatUnsupported =
      chatRes.status === 400 && /does not support/.test(chatErr);
    if (!chatUnsupported)
      throw new Error(`OpenAI API error ${chatRes.status}: ${chatErr}`);

    // Responses API fallback (e.g. Bedrock's gpt-5.4 surface).
    const res = await fetch(`${baseUrl}/responses`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model,
        ...(maxOutputTokens ? { max_output_tokens: maxOutputTokens } : {}),
        input: prompt,
      }),
    });
    if (!res.ok)
      throw new Error(`OpenAI API error ${res.status}: ${await res.text()}`);
    const body = (await res.json()) as {
      output_text?: string;
      output?: { content?: { type: string; text?: string }[] }[];
      usage: { input_tokens: number; output_tokens: number };
    };
    const text =
      body.output_text ??
      (body.output ?? [])
        .flatMap((o) => o.content ?? [])
        .filter((c) => c.type === "output_text")
        .map((c) => c.text ?? "")
        .join("");
    return {
      response: text,
      inputTokens: body.usage.input_tokens,
      outputTokens: body.usage.output_tokens,
    };
  };
}
