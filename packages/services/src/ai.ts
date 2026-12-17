/**
 * Language model access through any OpenAI-compatible API. Defaults to Groq's free tier
 * (open models such as Llama); OpenRouter, Gemini or a self-hosted server work by changing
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
    baseUrl: (env.AI_BASE_URL ?? "https://api.groq.com/openai/v1").replace(/\/$/, ""),
    model: env.AI_MODEL ?? "llama-3.3-70b-versatile",
  };
}

export const aiEnabled = (cfg: AiConfig) => !!cfg.apiKey;

/** About 30 minutes of transcript; keeps one request inside free-tier token limits. */
export const MAX_DRAFT_CHARS = 20_000;

export async function chatJson(cfg: AiConfig, system: string, user: string, fetchImpl: typeof fetch = fetch): Promise<unknown> {
  if (!cfg.apiKey) throw new UserFacingError("AI isn't set up on this server yet.");
  let res: Response;
  try {
    res = await fetchImpl(`${cfg.baseUrl}/chat/completions`, {
      method: "POST",
      headers: { authorization: `Bearer ${cfg.apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({
        model: cfg.model,
        temperature: 0.2,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
      }),
    });
  } catch {
    throw new UserFacingError("Couldn't reach the AI service. Try again in a minute.");
  }
  if (res.status === 401 || res.status === 403) throw new UserFacingError("The AI service rejected Loupe's key. Check AI_API_KEY on the server.");
  if (res.status === 429) throw new UserFacingError("The free AI limit is busy right now. Try again in a minute, or with a shorter text.");
  if (res.status === 413) throw new UserFacingError("That text is too long for the AI in one go. Try a shorter part.");
  if (!res.ok) throw new UserFacingError("The AI couldn't do that right now. Try again in a minute.");
  const body = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  const content = body.choices?.[0]?.message?.content ?? "";
  try {
    return JSON.parse(content);
  } catch {
    const m = content.match(/\{[\s\S]*\}/);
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
    throw new UserFacingError(`That's ${Math.round(text.length / 1000)}k characters. Paste up to ${MAX_DRAFT_CHARS / 1000}k at a time (about 30 minutes of transcript), then run it again on the next part.`);
  }
  const steps = input.steps.length ? `Steps in the flows this study is about:\n${input.steps.map((s) => `- ${s}`).join("\n")}` : "No flow steps are linked yet; set step to null.";
  const raw = await chatJson(cfg, SYSTEM, `${steps}\n\nResearch material:\n"""\n${text}\n"""`, fetchImpl);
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
