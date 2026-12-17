"use server";

import { api, ApiError, type AskAnswer } from "@/lib/api";

export async function askAction(question: string): Promise<{ ok: true; result: AskAnswer } | { ok: false; error: string }> {
  try {
    return { ok: true, result: await api<AskAnswer>("/v1/ask", { method: "POST", body: JSON.stringify({ question }) }) };
  } catch (e) {
    return { ok: false, error: e instanceof ApiError ? e.message : "Something went wrong. Try again." };
  }
}
