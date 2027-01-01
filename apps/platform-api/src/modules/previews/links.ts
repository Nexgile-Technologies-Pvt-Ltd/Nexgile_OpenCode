/**
 * The address in the text of a pull request and in the report of a thread (SHW-2). The workspace's runner writes it there, because it is the one that
 * writes both texts and that knows the commit the app shows; here it is only told. It is told at once by whoever changes one address, by a job when an
 * administrator changes many, and by the sweep when it was not there (`link_due` of the row).
 */
import { PreviewLinkResult } from '@nexgile/platform-client/internal'
import type { AppDeps } from '../../http/deps.ts'
import { RunnerCallError } from '../runners/call-runner.ts'
import { previewOrigin, type PreviewsConfig } from './settings.ts'
import { dueLinks, isOnThreadMachine, linkTold, type PreviewRow } from './store.ts'

/** An administrator ended many addresses, or shortened them, or the machine of a thread shared its app: the workspaces hear of it. */
export const PREVIEWS_LINKS_JOB = 'previews.links'

const LINK_MS = 10_000
/** Runners told at the same time. */
const AT_ONCE = 8

export type LinkDeps = Pick<AppDeps, 'config' | 'db' | 'logger' | 'now' | 'runnerCalls'>

/** Tells the runner whether the address stands in the pull request, and for how long. Never fails the request that changed it. False: it is told later. */
export async function tellOfLink(deps: LinkDeps, config: Pick<PreviewsConfig, 'address'>, preview: PreviewRow, actingFor: string | null = preview.createdBy): Promise<boolean> {
  const { orgId, workspaceId } = preview
  // MCH-2: the machine of a thread is kept as long as others may open the app on it
  const isAway = await deps.db.withOrg(orgId, (tx) => isOnThreadMachine(tx, preview.id), { name: 'previews.on_thread_machine' })
  if (preview.sessionId !== null && actingFor !== null) {
    const isIn = preview.inPullRequest && preview.endedAt === null
    const args = { port: preview.port, owner: preview.appOwner, chat: preview.sessionId, url: isIn ? `${previewOrigin(config, preview.name)}/` : null, until: isIn ? preview.expiresAt.getTime() : null, ...(isAway && { sharedUntil: preview.endedAt === null ? preview.expiresAt.getTime() : null }) }
    try {
      const said = PreviewLinkResult.safeParse(await deps.runnerCalls.callRunner({ orgId, workspaceId }, 'previews:link', [args], { service: 'previews', actingFor: { userId: actingFor }, timeoutMs: LINK_MS, wake: false }))
      if (!said.success) return false
    } catch (err) {
      if (!(err instanceof RunnerCallError)) throw err
      deps.logger.info('A runner was not told of the address in a pull request', { event: 'preview_link_later', preview_id: preview.id, org_id: orgId, workspace_id: workspaceId, reason: err.reason, detail: err.detail })
      return false
    }
  }
  await deps.db.withOrg(orgId, (tx) => linkTold(tx, preview), { name: 'previews.link_told' })
  return true
}

/** Those that wait, of one organisation or of all. Returns how many were told. */
export async function tellDueLinks(deps: LinkDeps, orgId: string | null = null): Promise<number> {
  const config = deps.config.previews
  if (!config) return 0
  const due = await deps.db.system('previews.sweep', (tx) => dueLinks(tx, new Date(deps.now()), orgId), { name: 'previews.links_due' })
  let told = 0
  const next = async (): Promise<void> => {
    for (let preview = due.shift(); preview; preview = due.shift()) if (await tellOfLink(deps, config, preview, preview.createdBy ?? preview.ownerUserId)) told += 1
  }
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, due.length) }, next))
  return told
}
