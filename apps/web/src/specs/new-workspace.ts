/**
 * A start that has to wait for a workspace. An agent works in a workspace that holds the repository; whoever has none gets one with the
 * press that starts the work. While it gets ready its owner confirms what the repository brings along (RUN-05), and comes back.
 * What they pressed is kept in this tab only: an address alone starts nothing that costs money.
 */
import { createIdempotencyKey, type PlatformClient } from '@nexgile/platform-client'
import { withReturnTo, workspacePath } from '../cloud/agents/agents-model'
import { defaultNameFor, presetTimeZone } from '../cloud/agents/new-workspace'

/** A workspace is ready in a minute or two; somebody who comes back an hour later chooses again. */
export const KEPT_FOR_MS = 60 * 60_000

/** Where a start is kept; null in a browser that keeps nothing. */
export function tabStorage(): Storage | null {
  try {
    return window.sessionStorage
  } catch {
    return null
  }
}

/** In a browser that keeps nothing, or whose room is full, the address still brings the person back to the choice, and they press once more. */
export function keepStart(storage: Pick<Storage, 'setItem'> | null, name: string, start: object, now: number): void {
  try {
    storage?.setItem(name, JSON.stringify({ ...start, at: now }))
  } catch { /* the workspace is made already: nothing of it is a reason to stop here */ }
}

/** What was kept under `name`, and nothing that is old or no longer readable. The caller checks that it is about what the page shows. */
export function keptStart(storage: Pick<Storage, 'getItem'> | null, name: string, now: number): Record<string, unknown> | null {
  let kept: unknown
  try {
    kept = JSON.parse(storage?.getItem(name) ?? 'null')
  } catch {
    return null
  }
  if (!kept || typeof kept !== 'object') return null
  const { at, ...start } = kept as Record<string, unknown>
  return typeof at === 'number' && now - at <= KEPT_FOR_MS ? start : null
}

/** One workspace for the repository, however often a lost answer has it asked for again. */
export function workspaceMaker(client: Pick<PlatformClient, 'call'>, orgId: string): (repository: { id: string; fullName: string }) => Promise<string> {
  const keys = new Map<string, string>()
  return async ({ id, fullName }) => {
    const idempotencyKey = keys.get(id) ?? createIdempotencyKey()
    keys.set(id, idempotencyKey)
    const { workspace } = await client.call('workspaces.create', {
      params: { orgId },
      body: { name: defaultNameFor(fullName), repositoryIds: [id], timeZone: presetTimeZone(), resourceClass: 'small' },
    }, { idempotencyKey })
    return workspace.id
  }
}

/** The page of the workspace, which goes on to `back` once every repository in it is trusted. */
export const confirmIn = (orgSlug: string, workspaceId: string, back: string): string => withReturnTo(workspacePath(orgSlug, workspaceId), back)
