import Link from "next/link";
import { api, API_URL, type AdapterMeta } from "@/lib/api";

// Always render on request so the status reflects the live API.
export const dynamic = "force-dynamic";

async function getStatus() {
  try {
    const [health, { adapters }] = await Promise.all([
      api<{ status: string; db: string; version: string }>("/health"),
      api<{ adapters: AdapterMeta[] }>("/v1/adapters"),
    ]);
    return { ok: true as const, health, adapters };
  } catch {
    return { ok: false as const };
  }
}

export default async function Home() {
  const status = await getStatus();

  return (
    <main className="mx-auto max-w-3xl px-6 py-16">
      <h1 className="text-3xl font-semibold tracking-tight">Loupe</h1>
      <p className="mt-2 text-neutral-500">Live product numbers on your design flows.</p>

      <Link
        href="/figma"
        className="mt-8 flex items-center justify-between rounded-xl border border-neutral-200 p-5 hover:bg-neutral-50 dark:border-neutral-800 dark:hover:bg-neutral-900"
      >
        <div>
          <div className="font-medium">Design flows</div>
          <div className="mt-1 text-sm text-neutral-500">Connect Figma and import your prototype flows.</div>
        </div>
        <span aria-hidden>→</span>
      </Link>

      <section className="mt-6 rounded-xl border border-neutral-200 p-5 dark:border-neutral-800">
        <h2 className="text-sm font-medium uppercase tracking-wide text-neutral-500">System status</h2>
        {status.ok ? (
          <dl className="mt-3 grid grid-cols-3 gap-4 text-sm">
            <div>
              <dt className="text-neutral-500">API</dt>
              <dd className="font-medium text-emerald-600">{status.health.status}</dd>
            </div>
            <div>
              <dt className="text-neutral-500">Database</dt>
              <dd className="font-medium">{status.health.db}</dd>
            </div>
            <div>
              <dt className="text-neutral-500">Version</dt>
              <dd className="font-mono">{status.health.version}</dd>
            </div>
          </dl>
        ) : (
          <p className="mt-3 text-sm text-red-600">API unreachable at {API_URL}. If it was idle, it may be waking up — refresh in ~30s.</p>
        )}
      </section>

      {status.ok && (
        <section className="mt-6">
          <h2 className="text-sm font-medium uppercase tracking-wide text-neutral-500">Integrations</h2>
          <ul className="mt-3 grid gap-3 sm:grid-cols-2">
            {status.adapters.map((a) => (
              <li key={a.id} className="rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
                <div className="font-medium">{a.name}</div>
                <div className="mt-1 text-xs text-neutral-500">
                  {a.kind} · {a.capabilities.join(", ")}
                  {!a.configured && " · not configured"}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}
