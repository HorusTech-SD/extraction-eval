import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  anthropicLiveCall,
  isAnthropicModel,
  liveCallFor,
  providerFor,
} from "../src/judge/anthropic.js";

const OK_BODY = {
  content: [
    { type: "text", text: '{"entities":' },
    { type: "text", text: " []}" },
  ],
  stop_reason: "end_turn",
  usage: { input_tokens: 12, output_tokens: 4 },
};

function mockFetch(body: unknown, ok = true, status = 200) {
  const fn = vi.fn(async () => ({
    ok,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  }));
  vi.stubGlobal("fetch", fn);
  return fn;
}

describe("isAnthropicModel / providerFor", () => {
  it("routes by prefix or claude substring", () => {
    expect(isAnthropicModel("anthropic.claude-haiku-4-5")).toBe(true);
    expect(isAnthropicModel("claude-sonnet-5")).toBe(true);
    expect(isAnthropicModel("openai.gpt-oss-20b")).toBe(false);
  });

  it("providerFor maps anthropic models, falls back otherwise", () => {
    expect(providerFor("anthropic.claude-haiku-4-5")).toBe("anthropic");
    expect(providerFor("openai.gpt-oss-20b", "openai-compatible")).toBe(
      "openai-compatible",
    );
  });
});

describe("anthropicLiveCall", () => {
  beforeEach(() => {
    process.env.ANTHROPIC_API_KEY = "test-key";
    delete process.env.ANTHROPIC_BASE_URL;
  });
  afterEach(() => {
    delete process.env.ANTHROPIC_API_KEY;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("calls the Mantle messages endpoint with bearer auth and version", async () => {
    const fetchMock = mockFetch(OK_BODY);
    await anthropicLiveCall("anthropic.claude-haiku-4-5")({
      prompt: "extract",
      maxOutputTokens: 1234,
    });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      { headers: Record<string, string>; body: string },
    ];
    expect(url).toBe(
      "https://bedrock-mantle.us-east-1.api.aws/anthropic/v1/messages",
    );
    expect(init.headers["anthropic-version"]).toBe("2023-06-01");
    // Exactly one auth header: Mantle rejects requests carrying both.
    expect(init.headers.authorization).toBe("Bearer test-key");
    expect(init.headers["x-api-key"]).toBeUndefined();
    const body = JSON.parse(init.body);
    expect(body.model).toBe("anthropic.claude-haiku-4-5");
    expect(body.temperature).toBe(0);
    expect(body.max_tokens).toBe(1234);
    expect(body.messages).toEqual([{ role: "user", content: "extract" }]);
  });

  it("uses x-api-key (and no bearer) for native Anthropic keys", async () => {
    process.env.ANTHROPIC_API_KEY = "sk-ant-test";
    const fetchMock = mockFetch(OK_BODY);
    await anthropicLiveCall("anthropic.claude-haiku-4-5")({ prompt: "x" });
    const [, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      { headers: Record<string, string> },
    ];
    expect(init.headers["x-api-key"]).toBe("sk-ant-test");
    expect(init.headers.authorization).toBeUndefined();
  });

  it("defaults max_tokens to 4096 when the request has no cap", async () => {
    const fetchMock = mockFetch(OK_BODY);
    await anthropicLiveCall("anthropic.claude-haiku-4-5")({ prompt: "x" });
    const [, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      { body: string },
    ];
    expect(JSON.parse(init.body).max_tokens).toBe(4096);
  });

  it("joins text blocks and maps usage into the cassette shape", async () => {
    mockFetch(OK_BODY);
    const entry = await anthropicLiveCall("anthropic.claude-haiku-4-5")({
      prompt: "x",
    });
    expect(entry).toEqual({
      response: '{"entities": []}',
      inputTokens: 12,
      outputTokens: 4,
    });
  });

  it("warns on stdout when the response hits max_tokens", async () => {
    mockFetch({ ...OK_BODY, stop_reason: "max_tokens" });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await anthropicLiveCall("anthropic.claude-haiku-4-5")({ prompt: "x" });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("max_tokens"));
  });

  it("throws with status and body on a non-ok response", async () => {
    mockFetch({ error: "nope" }, false, 400);
    await expect(
      anthropicLiveCall("anthropic.claude-haiku-4-5")({ prompt: "x" }),
    ).rejects.toThrow(/Anthropic API error 400/);
  });

  it("retries with thinking disabled when the model rejects temperature as deprecated", async () => {
    const deprecated = {
      type: "error",
      error: {
        type: "invalid_request_error",
        message: "`temperature` is deprecated for this model.",
      },
    };
    const fn = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 400,
        json: async () => deprecated,
        text: async () => JSON.stringify(deprecated),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => OK_BODY,
        text: async () => JSON.stringify(OK_BODY),
      });
    vi.stubGlobal("fetch", fn);
    const entry = await anthropicLiveCall("anthropic.claude-sonnet-5")({
      prompt: "x",
    });
    expect(entry.response).toBe('{"entities": []}');
    expect(fn).toHaveBeenCalledTimes(2);
    const first = JSON.parse((fn.mock.calls[0] as any)[1].body);
    const second = JSON.parse((fn.mock.calls[1] as any)[1].body);
    expect(first.temperature).toBe(0);
    expect(first.thinking).toBeUndefined();
    expect(second.temperature).toBeUndefined();
    expect(second.thinking).toEqual({ type: "disabled" });
  });

  it("falls back to a bare payload when thinking-disabled is also rejected", async () => {
    const deprecated = (msg: string) => ({
      type: "error",
      error: { type: "invalid_request_error", message: msg },
    });
    const reject = (msg: string) => ({
      ok: false,
      status: 400,
      json: async () => deprecated(msg),
      text: async () => JSON.stringify(deprecated(msg)),
    });
    const fn = vi
      .fn()
      .mockResolvedValueOnce(
        reject("`temperature` is deprecated for this model."),
      )
      .mockResolvedValueOnce(
        reject("`thinking` is not supported for this model."),
      )
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => OK_BODY,
        text: async () => JSON.stringify(OK_BODY),
      });
    vi.stubGlobal("fetch", fn);
    const entry = await anthropicLiveCall("anthropic.claude-sonnet-5")({
      prompt: "x",
    });
    expect(entry.response).toBe('{"entities": []}');
    expect(fn).toHaveBeenCalledTimes(3);
    const third = JSON.parse((fn.mock.calls[2] as any)[1].body);
    expect(third.temperature).toBeUndefined();
    expect(third.thinking).toBeUndefined();
  });

  it("throws without a key", async () => {
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.OPENAI_API_KEY;
    await expect(
      anthropicLiveCall("anthropic.claude-haiku-4-5")({ prompt: "x" }),
    ).rejects.toThrow(/ANTHROPIC_API_KEY or OPENAI_API_KEY/);
  });
});

describe("liveCallFor", () => {
  it("returns a working anthropic call for claude models", async () => {
    process.env.ANTHROPIC_API_KEY = "test-key";
    const fetchMock = mockFetch(OK_BODY);
    await liveCallFor("anthropic.claude-sonnet-5")({ prompt: "x" });
    expect(String(fetchMock.mock.calls[0]![0])).toContain("/anthropic/v1/");
    vi.unstubAllGlobals();
    delete process.env.ANTHROPIC_API_KEY;
  });

  it("returns the openai call for everything else", () => {
    // openAiLiveCall throws on missing key only when invoked; selecting it is enough here.
    expect(liveCallFor("openai.gpt-oss-20b")).toBeTypeOf("function");
  });
});
