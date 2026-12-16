import type { Metadata } from "next";
import Link from "next/link";
import { AlertCircle, CheckCircle2, Download, ExternalLink, FileText, Layers, Link2, Loader2, RefreshCw, Trash2 } from "lucide-react";
import { api, getMe, type DesignSource } from "@/lib/api";
import { Badge, Card, EmptyState, Input, PageHeader, buttonClass } from "@/components/ui";
import { ConfirmSubmit, SubmitButton } from "@/components/client";
import { deleteFile, importFile, resyncFile } from "../actions";
import { timeAgo } from "@/lib/utils";

export const metadata: Metadata = { title: "Files" };

export default async function FilesPage() {
  const [me, { sources }] = await Promise.all([getMe(), api<{ sources: DesignSource[] }>("/v1/design-sources")]);
  const connected = me.overview.figmaConnected;

  return (
    <>
      <PageHeader title="Files" description="Bring in your Figma screens: with a file link, or straight from Figma with the Loupe plugin." />

      <div className="mb-8 grid gap-3 lg:grid-cols-2">
      <Card className="p-5">
        <h2 className="flex items-center gap-2 font-semibold">
          <Link2 className="size-4 text-accent" /> Import with a file link
        </h2>
        <p className="mb-3 mt-1 text-sm text-muted">Loupe reads the whole file through your Figma connection, and re-reads it when you click Re-sync.</p>
        <form action={importFile} className="flex flex-col gap-3 sm:flex-row">
          <input type="hidden" name="back" value="/files" />
          <div className="relative flex-1">
            <Link2 className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
            <Input
              name="file"
              type="url"
              required
              disabled={!connected}
              placeholder="Paste a Figma file link — https://www.figma.com/design/…"
              className="h-11 pl-9"
              aria-label="Figma file link"
            />
          </div>
          <SubmitButton disabled={!connected} pendingText="Importing…" className="h-11">
            Import file
          </SubmitButton>
        </form>
        <p className="mt-2.5 text-xs text-muted">
          {connected ? (
            <>In Figma: <b>Share → Copy link</b>. Flows come from the file&apos;s prototype starting points. Large files can take up to a minute.</>
          ) : (
            <>
              <Link href="/integrations" className="font-medium text-accent hover:underline">
                Connect Figma
              </Link>{" "}
              first so Loupe can read your files.
            </>
          )}
        </p>
      </Card>
      <Card className="p-5" id="plugin">
        <h2 className="flex items-center gap-2 font-semibold">
          <Layers className="size-4 text-accent" /> Send from Figma with the Loupe plugin
        </h2>
        <p className="mt-1 text-sm text-muted">
          Pick a section in Figma and send it; Loupe makes the flow, left to right, and opens it. No Figma connection or file limits.
        </p>
        <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-sm">
          <li>
            <a href="/loupe-figma-plugin.zip" className="font-medium text-accent hover:underline">
              Download the plugin
            </a>{" "}
            and unzip it.
          </li>
          <li>
            In the Figma desktop app: <b>Plugins → Development → Import plugin from manifest…</b> and choose <b>manifest.json</b> from the folder.
          </li>
          <li>
            Open it from <b>Plugins → Development → Loupe</b>, click <b>Connect to Loupe</b>, then select a section and <b>Send to Loupe</b>.
          </li>
        </ol>
        <a href="/loupe-figma-plugin.zip" className={buttonClass("secondary", "sm", "mt-4")}>
          <Download className="size-3.5" /> Download plugin
        </a>
      </Card>
      </div>

      {sources.length === 0 ? (
        <EmptyState
          icon={<FileText className="size-6" />}
          title="No files yet"
          description="Figma files you import or send from the plugin appear here."
        />
      ) : (
        <Card className="divide-y divide-border">
          {sources.map((s) => (
            <div key={s.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-surface-2">
                  <FileText className="size-5 text-muted" />
                </span>
                <div className="min-w-0">
                  <div className="truncate font-medium">{s.name}</div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted">
                    <Status source={s} />
                    {s.version === "plugin" ? <span>Sent from the Figma plugin {timeAgo(s.lastSyncedAt)}</span> : <span>Synced {timeAgo(s.lastSyncedAt)}</span>}
                  </div>
                  {s.syncStatus === "error" && s.syncError && <p className="mt-1 text-xs text-danger">{s.syncError}</p>}
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                {!s.externalKey.startsWith("plugin:") && (
                <a
                  href={`https://www.figma.com/design/${s.externalKey}`}
                  target="_blank"
                  rel="noreferrer"
                  className={buttonClass("ghost", "sm")}
                  title="Open in Figma"
                >
                  <ExternalLink className="size-4" />
                  <span className="sr-only">Open in Figma</span>
                </a>
                )}
                {s.version === "plugin" && !connected ? (
                  <span className="px-2 text-xs text-muted">Update it from the plugin</span>
                ) : (
                  <form action={resyncFile}>
                    <input type="hidden" name="id" value={s.id} />
                    <SubmitButton variant="secondary" size="sm" pendingText="Syncing…" disabled={!connected}>
                      <RefreshCw className="size-3.5" /> Re-sync
                    </SubmitButton>
                  </form>
                )}
                <form action={deleteFile}>
                  <input type="hidden" name="id" value={s.id} />
                  <ConfirmSubmit
                    message={`Remove “${s.name}” from Loupe? Your Figma file isn't touched.`}
                    variant="ghost"
                    size="sm"
                    label={<><Trash2 className="size-4" /><span className="sr-only">Remove</span></>}
                  />
                </form>
              </div>
            </div>
          ))}
        </Card>
      )}
    </>
  );
}

function Status({ source }: { source: DesignSource }) {
  switch (source.syncStatus) {
    case "ok":
      return (
        <Badge tone="success">
          <CheckCircle2 className="size-3" /> Synced
        </Badge>
      );
    case "error":
      return (
        <Badge tone="danger">
          <AlertCircle className="size-3" /> Sync failed
        </Badge>
      );
    case "syncing":
      return (
        <Badge tone="accent">
          <Loader2 className="size-3 animate-spin" /> Syncing
        </Badge>
      );
    default:
      return <Badge>Not synced</Badge>;
  }
}
