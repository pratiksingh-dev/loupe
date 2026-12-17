/**
 * Language model access through any OpenAI-compatible API. Defaults to Groq's free tier
 * (open models such as OpenAI's gpt-oss); OpenRouter, Gemini or a self-hosted server work by changing
 * AI_BASE_URL / AI_MODEL. Without AI_API_KEY the AI features are simply off.
 */
import { z } from "zod";
import { UserFacingError } from "./errors.js";

export interface AiConfig {
  apiKey?: string;
  baseUrl: string;
  model: string;
}

export function aiConfigFromEnv(env: NodeJS.ProcessEnv = process.env): AiConfig {
  return {
    apiKey: env.AI_API_KEY || env.GROQ_API_KEY || undefined,
    baseUrl: (env.AI_BASE_URL || "https://api.groq.com/openai/v1").replace(/\/$/, ""),
    model: env.AI_MODEL || DEFAULT_MODEL,
  };
}

/** Groq retired its free Llama models in Aug 2026; gpt-oss-120b is its recommended replacement. */
export const DEFAULT_MODEL = "openai/gpt-oss-120b";
/** Tried in order if the configured model has been retired. */
const FALLBACK_MODELS = ["openai/gpt-oss-120b", "openai/gpt-oss-20b", "qwen/qwen3.8-27b"];

export const aiEnabled = (cfg: AiConfig) => !!cfg.apiKey;

/** About 20 minutes of transcript; keeps one request inside Groq's free 8k-tokens-a-minute limit. */
export const MAX_DRAFT_CHARS = 16_000;

/** The model that actually works for each base URL + configured model, once a retired one was replaced. */
const workingModel = new Map<string, string>();

interface Attempt {
  model: string;
  json: boolean;
  reasoning: boolean;
}

/** The provider's own error message, short and without anything that looks like a key. */
async function providerReason(res: Response) {
  const raw = await res.text().catch(() => "");
  let msg = raw;
  try {
    const j = JSON.parse(raw) as { error?: { message?: string } | string; message?: string };
    msg = (typeof j.error === "string" ? j.error : j.error?.message) ?? j.message ?? raw;
  } catch {
    /* not JSON */
  }
  return msg.replace(/\b(gsk|sk)[_-][A-Za-z0-9_-]{8,}/g, "[key]").replace(/\s+/g, " ").trim().slice(0, 240);
}

const modelGone = (status: number, reason: string) =>
  status === 404 || /model[^.]*(decommission|deprecat|not found|does not exist|no longer|not supported|unavailable)|decommissioned|model_not_found/i.test(reason);

async function availableModel(cfg: AiConfig, fetchImpl: typeof fetch, tried: string[]): Promise<string | null> {
  try {
    const res = await fetchImpl(`${cfg.baseUrl}/models`, { headers: { authorization: `Bearer ${cfg.apiKey}` } });
    if (!res.ok) return null;
    const ids = new Set(((await res.json()) as { data?: { id: string }[] }).data?.map((m) => m.id) ?? []);
    return FALLBACK_MODELS.find((m) => ids.has(m) && !tried.includes(m)) ?? null;
  } catch {
    return null;
  }
}

/**
 * One JSON-answer chat call. Survives the free tier's churn: a retired model is swapped for an
 * available one, and options a model rejects (JSON mode, reasoning effort) are dropped and retried.
 */
export async function chatJson(
  cfg: AiConfig,
  system: string,
  user: string,
  fetchImpl: typeof fetch = fetch,
  opts: { maxTokens?: number } = {},
): Promise<unknown> {
  if (!cfg.apiKey) throw new UserFacingError("AI isn't set up on this server yet.");
  const key = `${cfg.baseUrl}|${cfg.model}`;
  let at: Attempt = { model: workingModel.get(key) ?? cfg.model, json: true, reasoning: true };
  const tried: string[] = [];
  let lastReason = "";

  for (let round = 0; round < 5; round++) {
    const body: Record<string, unknown> = {
      model: at.model,
      temperature: 0.2,
      max_completion_tokens: opts.maxTokens ?? 2000,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
    };
    if (at.json) body.response_format = { type: "json_object" };
    if (at.reasoning && /gpt-oss/.test(at.model)) body.reasoning_effort = "low";

    let res: Response;
    try {
      res = await fetchImpl(`${cfg.baseUrl}/chat/completions`, {
        method: "POST",
        headers: { authorization: `Bearer ${cfg.apiKey}`, "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    } catch {
      throw new UserFacingError("Couldn't reach the AI service. Try again in a minute.");
    }

    if (res.ok) {
      if (at.model !== cfg.model) workingModel.set(key, at.model);
      const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
      return parseJson(data.choices?.[0]?.message?.content ?? "");
    }

    const reason = await providerReason(res);
    lastReason = reason;
    if (res.status === 401 || res.status === 403) throw new UserFacingError("The AI service rejected Loupe's key. Check AI_API_KEY on the server.");
    if (res.status === 429) throw new UserFacingError("The free AI limit is busy right now (a few requests a minute). Try again in a minute.");
    if (res.status === 413 || /context|too (long|large)|maximum.*tokens/i.test(reason)) {
      throw new UserFacingError("That's too much text for the free AI in one go. Try a shorter part.");
    }
    console.warn(`[ai] ${res.status} from ${at.model}: ${reason}`);

    if (modelGone(res.status, reason)) {
      tried.push(at.model);
      const next = await availableModel(cfg, fetchImpl, tried);
      if (!next) break;
      at = { model: next, json: true, reasoning: true };
      continue;
    }
    if (res.status === 400 && at.reasoning && /gpt-oss/.test(at.model) && /reasoning/i.test(reason)) {
      at = { ...at, reasoning: false };
      continue;
    }
    if (res.status === 400 && at.json && /json|response_format/i.test(reason)) {
      at = { ...at, json: false };
      continue;
    }
    break;
  }
  throw new UserFacingError(`The AI couldn't do that right now${lastReason ? ` (the AI service said: ${lastReason})` : ""}. Try again in a minute.`);
}

function parseJson(content: string): unknown {
  const text = content.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
  try {
    return JSON.parse(text);
  } catch {
    const m = text.match(/\{[\s\S]*\}/);
    if (m) {
      try {
        return JSON.parse(m[0]);
      } catch {
        /* fall through */
      }
    }
    throw new UserFacingError("The AI answered in an unexpected way. Try again.");
  }
}

const Draft = z.object({
  findings: z
    .array(
      z.object({
        statement: z.string().min(3).max(1000),
        detail: z.string().max(3000).nullish(),
        step: z.string().max(200).nullish(),
        quotes: z
          .array(z.object({ quote: z.string().min(2).max(1500), speaker: z.string().max(60).nullish(), at: z.string().max(20).nullish() }))
          .max(5)
          .default([]),
      }),
    )
    .max(20)
    .default([]),
  suggestions: z.array(z.object({ text: z.string().min(3).max(1000), finding: z.number().int().nullish() })).max(20).default([]),
});
export type FindingsDraft = z.infer<typeof Draft>;

const SYSTEM = `You help a UX researcher write up a study. From the research material you are given (interview or usability transcripts, notes, survey answers, FigJam sticky text, benchmarking notes), draft the study's findings and suggestions.

Rules:
- Only use what is in the material. Never invent facts, numbers, quotes or timestamps.
- A finding is one clear, specific statement of what was learned (e.g. "Most participants didn't understand why their PAN upload failed"). Prefer patterns seen across several people; say how many when the material shows it.
- For each finding give up to 3 supporting quotes copied word for word from the material, with the speaker label (like P4) and timestamp (like 14:32) only if they appear in the material.
- If the finding is clearly about one of the given steps, set "step" to that step's exact name; otherwise null.
- Suggestions are concrete design or product changes that follow from the findings; "finding" is the 0-based index of the finding it addresses.
- At most 8 findings and 8 suggestions. Plain, short sentences.

Answer with JSON only: {"findings":[{"statement":"","detail":"","step":null,"quotes":[{"quote":"","speaker":null,"at":null}]}],"suggestions":[{"text":"","finding":0}]}`;

/** Draft findings and suggestions from pasted material. Nothing is saved: the researcher reviews first. */
export async function draftFindings(cfg: AiConfig, input: { text: string; steps: string[] }, fetchImpl: typeof fetch = fetch): Promise<FindingsDraft> {
  const text = input.text.trim();
  if (text.length < 40) throw new UserFacingError("Paste a bit more material — a few lines of notes or transcript at least.");
  if (text.length > MAX_DRAFT_CHARS) {
    throw new UserFacingError(`That's ${Math.round(text.length / 1000)}k characters. Paste up to ${MAX_DRAFT_CHARS / 1000}k at a time (about 20 minutes of transcript), then run it again on the next part.`);
  }
  const steps = input.steps.length ? `Steps in the flows this study is about:\n${input.steps.map((s) => `- ${s}`).join("\n")}` : "No flow steps are linked yet; set step to null.";
  const raw = await chatJson(cfg, SYSTEM, `${steps}\n\nResearch material:\n"""\n${text}\n"""`, fetchImpl, { maxTokens: 2500 });
  const parsed = Draft.safeParse(raw);
  if (!parsed.success) throw new UserFacingError("The AI answered in an unexpected way. Try again.");
  // Keep only quotes that really appear in the material (guards against made-up quotes).
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const hay = norm(text);
  const stepSet = new Set(input.steps.map((s) => s.toLowerCase()));
  return {
    findings: parsed.data.findings.map((f) => ({
      ...f,
      step: f.step && stepSet.has(f.step.toLowerCase()) ? f.step : null,
      quotes: f.quotes.filter((q) => hay.includes(norm(q.quote).slice(0, 80))),
    })),
    suggestions: parsed.data.suggestions.map((s) => ({ ...s, finding: s.finding != null && s.finding >= 0 && s.finding < parsed.data.findings.length ? s.finding : null })),
  };
}
