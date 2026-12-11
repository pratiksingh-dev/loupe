import type { Metadata } from "next";
import Link from "next/link";
import { Activity, Bell } from "lucide-react";
import { api, type ActivityItem, type Notification } from "@/lib/api";
import { Avatar, Card, EmptyState, PageHeader } from "@/components/ui";
import { SubmitButton } from "@/components/client";
import { markReadAction } from "../product-actions";
import { cn, timeAgo } from "@/lib/utils";

export const metadata: Metadata = { title: "Activity" };

export default async function ActivityPage() {
  const { activity, notifications } = await api<{ activity: ActivityItem[]; notifications: Notification[] }>("/v1/activity");
  const unread = notifications.filter((n) => !n.readAt).length;
  return (
    <>
      <PageHeader title="Activity" description="What your team changed, and where you were mentioned." />
      <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
        <section>
          <h2 className="mb-3 text-sm font-semibold text-muted">Everyone</h2>
          {activity.length ? (
            <Card className="divide-y divide-border">
              {activity.map((a) => {
                const body = (
                  <>
                    <Avatar name={a.actor?.name ?? "?"} image={a.actor?.image} size={28} />
                    <span className="min-w-0 flex-1 text-sm">
                      <b className="font-medium">{a.actor?.name ?? "Someone"}</b> {a.summary}
                    </span>
                    <span className="shrink-0 text-xs text-muted">{timeAgo(a.createdAt)}</span>
                  </>
                );
                return a.link ? (
                  <Link key={a.id} href={a.link} className="flex items-center gap-3 px-4 py-3 hover:bg-surface-2">
                    {body}
                  </Link>
                ) : (
                  <div key={a.id} className="flex items-center gap-3 px-4 py-3">
                    {body}
                  </div>
                );
              })}
            </Card>
          ) : (
            <EmptyState icon={<Activity className="size-6" />} title="Nothing yet" description="Imports, ideas, comments and new teammates show up here." />
          )}
        </section>
        <section>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-muted">For you {unread > 0 && <span className="text-accent">· {unread} new</span>}</h2>
            {unread > 0 && (
              <form action={markReadAction}>
                <SubmitButton size="sm" variant="ghost">
                  Mark all read
                </SubmitButton>
              </form>
            )}
          </div>
          {notifications.length ? (
            <Card className="divide-y divide-border">
              {notifications.map((n) => (
                <Link key={n.id} href={n.link ?? "/activity"} className={cn("block px-4 py-3 text-sm hover:bg-surface-2", !n.readAt && "bg-accent-soft/30")}>
                  <p>{n.text}</p>
                  <p className="mt-0.5 text-xs text-muted">{timeAgo(n.createdAt)}</p>
                </Link>
              ))}
            </Card>
          ) : (
            <EmptyState icon={<Bell className="size-6" />} title="No mentions" description="When someone @mentions you or replies to you, it lands here." />
          )}
        </section>
      </div>
    </>
  );
}
