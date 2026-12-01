import type { AnalyticsAdapter, Credentials } from "../types.js";

/**
 * Amplitude adapter (skeleton). Uses the Dashboard REST API with API key + secret.
 * queryMetric is implemented in the metrics-layer milestone.
 */
const BASE = "https://amplitude.com/api/2";

function authHeader(creds: Credentials) {
  const { apiKey, secretKey } = creds;
  if (!apiKey || !secretKey) throw new Error("Amplitude apiKey/secretKey missing");
  return { Authorization: `Basic ${Buffer.from(`${apiKey}:${secretKey}`).toString("base64")}` };
}

export const amplitudeAdapter: AnalyticsAdapter = {
  meta: {
    id: "amplitude",
    name: "Amplitude",
    kind: "analytics",
    capabilities: ["events", "funnels"],
    auth: "apiKey",
    credentialFields: [
      { key: "apiKey", label: "API key", secret: false },
      { key: "secretKey", label: "Secret key", secret: true },
    ],
  },
  async testConnection(creds) {
    try {
      const res = await fetch(`${BASE}/events/list`, { headers: authHeader(creds) });
      return { ok: res.ok, message: res.ok ? undefined : `Amplitude responded ${res.status}` };
    } catch (e) {
      return { ok: false, message: (e as Error).message };
    }
  },
  async discoverEvents(creds) {
    const res = await fetch(`${BASE}/events/list`, { headers: authHeader(creds) });
    if (!res.ok) throw new Error(`Amplitude ${res.status}`);
    const body = (await res.json()) as { data: { name: string }[] };
    return body.data.map((e) => ({ name: e.name }));
  },
  async queryMetric() {
    throw new Error("amplitude.queryMetric: not implemented yet (metrics layer milestone)");
  },
};
