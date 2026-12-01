import Link from "next/link";
import { api, ApiError, type AdapterMeta, type DesignSource, type FlowView, type Integration } from "@/lib/api";
import { importFile, resyncFile } from "./actions";
import { SubmitButton } from "./submit-button";

export const dynamic = "force-dynamic";

type Search = Promise<Record<string, string | undefined>>;

export default async function FigmaPage({ searchParams }: { searchParams: Search }) {
  const params = await searchParams;

  let adapters: AdapterMeta[] = [];
  let integrations: Integration[] = [];
  let sources: DesignSource[] = [];
  let loadError: string | undefined;
  try {
    [{ adapters }, { integrations }, { sources }] = await Promise.all([
      api<{ adapters: AdapterMeta[] }>("/v1/adapters"),
      api<{ integrations: Integration[] }>("/v1/integrations"),
      api<{ sources: DesignSource[] }>("/v1/design-sources"),
    ]);
  } catch (e) {
    loadError = e instanceof ApiError ? e.message : "Could not load.";
  }

  const figma = adapters.find((a) => a.id === "figma");
  const connection = integrations.find((i) => i.adapterId === "figma");
  const selectedId = params.source ?? sources[0]?.id;
  const selected = selectedId
    ? await api<{ source: DesignSource; flows: FlowView[] }>(`/v1/design-sources/${selectedId}`).catch(() => undefined)
    : undefined;

  const notice =
    params.connected ? "Figma connected." : params.imported ? "File imported." : params.synced ? "File re-synced." : undefined;
  const error = params.error ?? loadError;

  return (
    <main className="mx-auto max-w-5xl px-6 py-12">
      <nav className="text-sm text-neutral-500">
        <Link href="/" className="hover:underline">
          Loupe
        </Link>{" "}
        / Figma
      </nav>
      <h1 className="mt-2 text-3xl font-semibold tracking-tight">Design flows</h1>
      <p className="mt-1 text-neutral-500">Connect Figma, import a file, and Loupe maps its prototype flows.</p>

      {notice && <Banner tone="ok">{notice}</Banner>}
      {error && <Banner tone="error">{error}</Banner>}

      {/* Step 1: connection */}
      <section className="mt-8 flex items-center justify-between gap-4 rounded-xl border border-neutral-200 p-5 dark:border-neutral-800">
        <div>
          <h2 className="font-medium">1. Figma account</h2>
          <p className="mt-1 text-sm text-neutral-500">
            {connection
              ? `Connected${connection.displayName ? ` as ${connection.displayName}` : ""}.`
              : figma && !figma.configured
                ? "The server's Figma app isn't configured yet (FIGMA_CLIENT_ID / FIGMA_CLIENT_SECRET)."
                : "Loupe only asks for read access to files and your profile."}
          </p>
        </div>
        <a
          href="/figma/connect"
          aria-disabled={!figma?.configured}
          className={`shrink-0 rounded-lg px-4 py-2 text-sm font-medium ${
            figma?.configured
              ? connection
                ? "border border-neutral-300 hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-900"
                : "bg-neutral-900 text-white hover:bg-neutral-700 dark:bg-white dark:text-neutral-900"
              : "pointer-events-none bg-neutral-200 text-neutral-400 dark:bg-neutral-800"
          }`}
        >
          {connection ? "Reconnect" : "Connect Figma"}
        </a>
      </section>

      {/* Step 2: import */}
      <section className="mt-4 rounded-xl border border-neutral-200 p-5 dark:border-neutral-800">
        <h2 className="font-medium">2. Import a file</h2>
        <form action={importFile} className="mt-3 flex gap-2">
          <input
            name="file"
            type="url"
            required
            disabled={!connection}
            placeholder="https://www.figma.com/design/…"
            className="min-w-0 flex-1 rounded-lg border border-neutral-300 bg-transparent px-3 py-2 text-sm outline-none focus:border-neutral-500 disabled:opacity-50 dark:border-neutral-700"
          />
          <SubmitButton disabled={!connection} pendingLabel="Importing…">
            Import
          </SubmitButton>
        </form>
        <p className="mt-2 text-xs text-neutral-500">
          Flows come from the file&apos;s prototype starting points. Big files can take up to a minute.
        </p>
      </section>

      {/* Files */}
      {sources.length > 0 && (
        <section className="mt-8 grid gap-6 md:grid-cols-[220px_1fr]">
          <ul className="space-y-1">
            {sources.map((s) => (
              <li key={s.id}>
                <Link
                  href={`/figma?source=${s.id}`}
                  className={`block rounded-lg px-3 py-2 text-sm ${
                    s.id === selectedId ? "bg-neutral-100 font-medium dark:bg-neutral-900" : "hover:bg-neutral-50 dark:hover:bg-neutral-900/50"
                  }`}
                >
                  <span className="block truncate">{s.name}</span>
                  <StatusLine source={s} />
                </Link>
              </li>
            ))}
          </ul>

          <div className="min-w-0">
            {selected ? (
              <>
                <div className="flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <h2 className="truncate text-xl font-semibold">{selected.source.name}</h2>
                    <a
                      href={`https://www.figma.com/design/${selected.source.externalKey}`}
                      target="_blank"
                      rel="noreferrer"
                      className="text-sm text-neutral-500 hover:underline"
                    >
                      Open in Figma ↗
                    </a>
                  </div>
                  <form action={resyncFile}>
                    <input type="hidden" name="id" value={selected.source.id} />
                    <SubmitButton variant="secondary" pendingLabel="Syncing…">
                      Re-sync
                    </SubmitButton>
                  </form>
                </div>

                {selected.source.syncStatus === "error" && !error && <Banner tone="error">{selected.source.syncError}</Banner>}

                {selected.flows.length === 0 ? (
                  <p className="mt-6 rounded-lg border border-dashed border-neutral-300 p-6 text-sm text-neutral-500 dark:border-neutral-700">
                    No prototype flows found. In Figma, open <b>Prototype</b> mode and add a flow starting point to a frame, then
                    Re-sync.
                  </p>
                ) : (
                  <div className="mt-6 space-y-8">
                    {selected.flows.map((flow) => (
                      <FlowStrip key={flow.id} flow={flow} />
                    ))}
                  </div>
                )}
              </>
            ) : (
              <p className="text-sm text-neutral-500">Select a file.</p>
            )}
          </div>
        </section>
      )}
    </main>
  );
}

function FlowStrip({ flow }: { flow: FlowView }) {
  const branches = flow.edges.length - Math.max(flow.steps.length - 1, 0);
  return (
    <div>
      <div className="flex items-baseline gap-2">
        <h3 className="font-medium">{flow.name}</h3>
        <span className="text-xs text-neutral-500">
          {flow.steps.length} screens{branches > 0 ? ` · ${branches} extra path${branches > 1 ? "s" : ""}` : ""}
        </span>
      </div>
      <ol className="mt-3 flex items-center gap-2 overflow-x-auto pb-2">
        {flow.steps.map((step, i) => (
          <li key={step.id} className="flex shrink-0 items-center gap-2">
            <figure className="w-40">
              <div className="flex h-28 items-center justify-center overflow-hidden rounded-lg border border-neutral-200 bg-neutral-50 dark:border-neutral-800 dark:bg-neutral-900">
                {step.thumbnailUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={step.thumbnailUrl} alt={step.name} className="h-full w-full object-contain" loading="lazy" />
                ) : (
                  <span className="text-xs text-neutral-400">No preview</span>
                )}
              </div>
              <figcaption className="mt-1 truncate text-xs" title={step.name}>
                {step.name}
              </figcaption>
            </figure>
            {i < flow.steps.length - 1 && (
              <span aria-hidden className="text-neutral-400">
                →
              </span>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}

function StatusLine({ source }: { source: DesignSource }) {
  const label =
    source.syncStatus === "ok" && source.lastSyncedAt
      ? `Synced ${new Date(source.lastSyncedAt).toLocaleDateString()}`
      : source.syncStatus === "error"
        ? "Sync failed"
        : source.syncStatus === "syncing"
          ? "Syncing…"
          : "Not synced";
  return <span className={`text-xs ${source.syncStatus === "error" ? "text-red-600" : "text-neutral-500"}`}>{label}</span>;
}

function Banner({ tone, children }: { tone: "ok" | "error"; children: React.ReactNode }) {
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={`mt-6 rounded-lg px-4 py-3 text-sm ${
        tone === "ok"
          ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200"
          : "bg-red-50 text-red-800 dark:bg-red-950 dark:text-red-200"
      }`}
    >
      {children}
    </div>
  );
}
