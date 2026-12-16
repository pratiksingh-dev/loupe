import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { BarChart3, Eye, Lock, TriangleAlert } from "lucide-react";
import { api, ApiError, type WorkspaceRef } from "@/lib/api";
import { Button, Card } from "@/components/ui";
import { decideConnectionAction } from "./actions";

export const metadata: Metadata = { title: "Connect an app" };
export const dynamic = "force-dynamic";

const FIELDS = ["client_id", "redirect_uri", "response_type", "code_challenge", "code_challenge_method", "state", "scope", "resource"] as const;

interface ConsentRequest {
  app: string;
  redirectHost: string;
  errorRedirect: string | null;
  workspaces: WorkspaceRef[];
  current: string;
}

export default async function AuthorizePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const params: Record<string, string> = {};
  for (const k of FIELDS) if (sp[k]) params[k] = sp[k]!;
  const here = `/oauth/authorize?${new URLSearchParams(params)}`;

  let req: ConsentRequest;
  try {
    req = await api<ConsentRequest>(`/v1/oauth-server/request?${new URLSearchParams(params)}`, { allowAnonymous: true });
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) redirect(`/login?next=${encodeURIComponent(here)}`);
    return (
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Can&apos;t connect this app</h1>
        <p className="mt-3 flex gap-2 text-sm text-muted">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-danger" />
          {e instanceof ApiError ? e.message : "Something went wrong. Please try again."}
        </p>
      </div>
    );
  }
  if (req.errorRedirect) redirect(req.errorRedirect);

  return (
    <div>
      <h1 className="text-2xl font-semibold tracking-tight">Connect {req.app} to Loupe</h1>
      <p className="mt-2 text-sm text-muted">
        <span className="font-medium text-fg">{req.app}</span> ({req.redirectHost}) wants to read a Loupe workspace so you can ask it about your flows.
      </p>
      {sp.problem && (
        <p className="mt-4 rounded-xl border border-danger/30 bg-danger/5 px-3 py-2 text-sm text-danger" role="alert">
          {sp.problem}
        </p>
      )}
      <Card className="mt-6 space-y-3 p-4 text-sm">
        <p className="flex gap-2.5">
          <Eye className="mt-0.5 size-4 shrink-0 text-accent" /> See flows, steps, states and saved paths
        </p>
        <p className="flex gap-2.5">
          <BarChart3 className="mt-0.5 size-4 shrink-0 text-accent" /> See funnel numbers, A/B tests, ideas, research notes and activity
        </p>
        <p className="flex gap-2.5 text-muted">
          <Lock className="mt-0.5 size-4 shrink-0" /> Read-only: it can&apos;t change anything. Disconnect any time in Integrations.
        </p>
      </Card>
      <form action={decideConnectionAction} className="mt-6 space-y-4">
        {Object.entries(params).map(([k, v]) => (
          <input key={k} type="hidden" name={k} value={v} />
        ))}
        {req.workspaces.length > 1 ? (
          <label className="block text-sm">
            <span className="font-medium">Workspace</span>
            <select name="orgId" defaultValue={req.current} className="mt-1.5 h-10 w-full rounded-xl border border-border bg-surface px-3 text-sm">
              {req.workspaces.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <input type="hidden" name="orgId" value={req.current} />
        )}
        <div className="flex gap-2">
          <Button type="submit" name="decision" value="allow" className="flex-1">
            Allow
          </Button>
          <Button type="submit" name="decision" value="deny" variant="secondary" className="flex-1">
            Deny
          </Button>
        </div>
      </form>
    </div>
  );
}
