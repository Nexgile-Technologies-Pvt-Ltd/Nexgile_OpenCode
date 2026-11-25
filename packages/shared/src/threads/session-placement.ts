/**
 * Where a workstream's sessions are listed (browser-safe).
 *
 * As in Claude's projects: while Threads is on, a session bound to a workstream lives in that
 * workstream (its threads, its Chats, the thread panes). The sidebar's Recents and Search's Recents
 * hold only sessions bound to none. That stays true while the workstream is archived: its sessions
 * are reached through the archived workstream (Workstreams > Archived) and Search, never Recents.
 * With Threads off a workstream is a plain project, and its sessions are grouped under it.
 */

/** Just what the rules read of a session. */
export interface PlacedSession {
  id: string
  projectId?: string | null
  parentSessionId?: string | null
}

/**
 * Whether a session belongs in a workstream instead of the Recents lists: Threads is on and it is
 * bound to a workstream that exists (`workstreamIds`: every workstream, archived ones included).
 * A session bound to a workstream that no longer exists falls back to Recents.
 */
export function listedInWorkstream(
  session: Pick<PlacedSession, 'projectId'>,
  workstreamIds: ReadonlySet<string>,
  threadsEnabled: boolean,
): boolean {
  return threadsEnabled && !!session.projectId && workstreamIds.has(session.projectId)
}

/**
 * The sessions deleted with a workstream: its threads' chats and its coordinator's (`roots`), and
 * every session started under one of them (a thread's helper chats, theirs in turn), children
 * before their parents. Roots that are no session are left out; the workstream's other chats are
 * not in the list (they are unlinked and kept).
 */
export function sessionsDeletedWithWorkstream(sessions: ReadonlyArray<PlacedSession>, roots: Iterable<string>): string[] {
  const known = new Set(sessions.map(s => s.id))
  const children = new Map<string, string[]>()
  for (const s of sessions) {
    if (!s.parentSessionId) continue
    const list = children.get(s.parentSessionId) ?? []
    list.push(s.id)
    children.set(s.parentSessionId, list)
  }
  const out: string[] = []
  const seen = new Set<string>()
  // Depth first, a session after everything under it (a cycle in bad data visits each once)
  const visit = (id: string) => {
    if (seen.has(id) || !known.has(id)) return
    seen.add(id)
    for (const child of children.get(id) ?? []) visit(child)
    out.push(id)
  }
  for (const root of roots) visit(root)
  return out
}
