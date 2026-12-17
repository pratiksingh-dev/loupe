import { describe, expect, it } from "vitest";
import { chatJson, DEFAULT_MODEL, aiConfigFromEnv } from "./ai.js";

type Call = { url: string; body: Record<string, unknown> | null };

/** A fake OpenAI-compatible server: `reply` decides each chat answer from the request body. */
function fakeAi(reply: (body: Record<string, unknown>) => Response, models: string[] = []) {
  const calls: Call[] = [];
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
    calls.push({ url: u, body });
    if (u.endsWith("/models")) return Response.json({ data: models.map((id) => ({ id })) });
    return reply(body!);
  }) as typeof fetch;
  return { calls, fetchImpl };
}
const ok = (content: string) => Response.json({ choices: [{ message: { content } }] });
const err = (status: number, message: string) => Response.json({ error: { message } }, { status });

describe("chatJson", () => {
  it("defaults to a model Groq still serves, with low reasoning effort and JSON mode", async () => {
    expect(aiConfigFromEnv({ AI_API_KEY: "k" } as NodeJS.ProcessEnv)).toMatchObject({ model: DEFAULT_MODEL, baseUrl: "https://api.groq.com/openai/v1" });
    expect(aiConfigFromEnv({ AI_API_KEY: "k", AI_MODEL: "" } as NodeJS.ProcessEnv).model).toBe(DEFAULT_MODEL);
    const { calls, fetchImpl } = fakeAi(() => ok('{"answer":"hi"}'));
    const cfg = { apiKey: "k", baseUrl: "https://ai.test/v1", model: DEFAULT_MODEL };
    expect(await chatJson(cfg, "s", "u", fetchImpl, { maxTokens: 900 })).toEqual({ answer: "hi" });
    expect(calls[0]!.body).toMatchObject({ model: DEFAULT_MODEL, reasoning_effort: "low", response_format: { type: "json_object" }, max_completion_tokens: 900 });
  });

  it("switches from a retired model to one the service lists, and remembers it", async () => {
    const cfg = { apiKey: "k", baseUrl: "https://retired.test/v1", model: "llama-3.3-70b-versatile" };
    const { calls, fetchImpl } = fakeAi(
      (b) => (b.model === "llama-3.3-70b-versatile" ? err(400, "The model `llama-3.3-70b-versatile` has been decommissioned and is no longer supported.") : ok('{"ok":true}')),
      ["openai/gpt-oss-20b", "whisper-large-v3"],
    );
    expect(await chatJson(cfg, "s", "u", fetchImpl)).toEqual({ ok: true });
    expect(calls.map((c) => c.body?.model ?? "list")).toEqual(["llama-3.3-70b-versatile", "list", "openai/gpt-oss-20b"]);
    calls.length = 0;
    await chatJson(cfg, "s", "u", fetchImpl);
    expect(calls.map((c) => c.body?.model)).toEqual(["openai/gpt-oss-20b"]);
  });

  it("drops options a model rejects, and parses JSON wrapped in other text", async () => {
    const cfg = { apiKey: "k", baseUrl: "https://picky.test/v1", model: "openai/gpt-oss-120b" };
    const { calls, fetchImpl } = fakeAi((b) => {
      if (b.reasoning_effort) return err(400, "property 'reasoning_effort' is unsupported");
      if (b.response_format) return err(400, "response_format json_object is not supported for this model");
      return ok('<think>hmm</think>Sure! {"answer":"done"} Hope it helps.');
    });
    expect(await chatJson(cfg, "s", "u", fetchImpl)).toEqual({ answer: "done" });
    expect(calls).toHaveLength(3);
    expect(calls[2]!.body).not.toHaveProperty("response_format");
  });

  it("says what the service said, without leaking a key", async () => {
    const cfg = { apiKey: "k", baseUrl: "https://broken.test/v1", model: "m" };
    const { fetchImpl } = fakeAi(() => err(400, "Invalid request for key gsk_abcdefghijklmnop: bad thing"));
    const e = await chatJson(cfg, "s", "u", fetchImpl).catch((x: Error) => x);
    expect(String(e)).toContain("the AI service said: Invalid request");
    expect(String(e)).not.toContain("gsk_abcdefghijklmnop");
    await expect(chatJson(cfg, "s", "u", fakeAi(() => err(429, "rate limit")).fetchImpl)).rejects.toThrow("free AI limit is busy");
    await expect(chatJson(cfg, "s", "u", fakeAi(() => err(401, "nope")).fetchImpl)).rejects.toThrow("rejected Loupe's key");
  });
});
