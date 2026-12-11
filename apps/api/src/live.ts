/**
 * Live collaboration state, kept in memory: a change counter per workspace (pages poll it and
 * refresh when someone else changed something) and who is looking at which page.
 * One API instance (Render free) is enough for this; with several instances it would move to Redis.
 */
const PRESENCE_TTL_MS = 45_000;

interface Viewer {
  id: string;
  name: string;
  image: string | null;
  where: string;
  at: number;
}

interface OrgState {
  version: number;
  by: string | null;
  viewers: Map<string, Viewer>;
}

const orgs = new Map<string, OrgState>();

function state(orgId: string) {
  let s = orgs.get(orgId);
  if (!s) {
    s = { version: Date.now(), by: null, viewers: new Map() };
    orgs.set(orgId, s);
  }
  return s;
}

/** Something in the workspace changed (any successful write). */
export function changed(orgId: string, byUserId: string) {
  const s = state(orgId);
  s.version = Math.max(s.version + 1, Date.now());
  s.by = byUserId;
}

/** Record that a user is on a page; returns the workspace version and the others on that page. */
export function heartbeat(orgId: string, user: { id: string; name: string; image?: string | null }, where: string) {
  const s = state(orgId);
  const now = Date.now();
  s.viewers.set(user.id, { id: user.id, name: user.name, image: user.image ?? null, where, at: now });
  for (const [id, v] of s.viewers) if (now - v.at > PRESENCE_TTL_MS) s.viewers.delete(id);
  return {
    version: s.version,
    by: s.by,
    here: [...s.viewers.values()].filter((v) => v.id !== user.id && v.where === where).map(({ id, name, image }) => ({ id, name, image })),
  };
}

/** For tests. */
export function resetLive() {
  orgs.clear();
}
