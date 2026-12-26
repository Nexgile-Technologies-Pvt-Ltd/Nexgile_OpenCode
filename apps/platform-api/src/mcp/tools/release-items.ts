/**
 * #1723: `list_work_items` with `release`: the work items a frozen release or baseline recorded, each with the status it
 * had in that moment, also one that moved on or was deleted since. Asked what a release held, a model took today's list
 * and gave today's status as the release's. A release keeps neither who an item was assigned to nor what its Context
 * links, so those two filters are refused instead of being left out in silence. Its pages go by position: a frozen
 * record never changes.
 */
import type { OrgTx } from '@nexgile/db'
import type { ReleaseSpec, ReleaseWorkItem, WorkItemStatus } from '@nexgile/platform-client'
import { SPECS_MCP_LIMITS, type SPECS_MCP_TOOLS } from '@nexgile/platform-client/mcp-tools'
import type { z } from 'zod'
import { releasesActionsOn } from '../../specs/releases/authz.ts'
import { recordedAll } from '../../specs/releases/contents.ts'
import { McpToolFailure } from '../errors.ts'
import type { McpOrganisation } from '../store.ts'
import type { McpToolContext, McpToolDeps } from './define.ts'
import { findInRelease } from './held-releases.ts'
import { inOrg } from './lookup.ts'

type Input = z.output<(typeof SPECS_MCP_TOOLS)['list_work_items']['input']>
type Output = z.input<(typeof SPECS_MCP_TOOLS)['list_work_items']['output']>

interface FrozenHit {
  id: string
  projectId: string
  projectKey: string
  name: string
  frozenAt: Date
}

/** The frozen release of this name the person may read; `ambiguous_item` when several projects have one. */
async function findFrozen(tx: OrgTx, userId: string, projectId: string | null, release: string): Promise<FrozenHit | null> {
  const rows = await tx.named('mcp.release_by_name')<FrozenHit>`
    select r.id, r.project_id as "projectId", p.key as "projectKey", r.name, r.frozen_at as "frozenAt"
    from spec_releases r join spec_projects p on p.org_id = r.org_id and p.id = r.project_id and p.archived_at is null
    where r.org_id = ${tx.orgId} and r.state = 'frozen' and r.deleted_at is null and lower(r.name) = lower(${release})
      and (${projectId}::uuid is null or r.project_id = ${projectId}::uuid)
    order by p.key limit 20`
  const visible: FrozenHit[] = []
  for (const r of rows) if (await releasesActionsOn(tx, userId, r.projectId)) visible.push(r)
  if (visible.length > 1) {
    const keys = visible.map((r) => r.projectKey)
    throw new McpToolFailure('ambiguous_item', `More than one project (${keys.join(', ')}) has a release ${release}: pass project.`, { projects: keys })
  }
  return visible[0] ?? null
}

/** The ids a spec's slug or id can mean: by the name it had then, or has now. */
async function specIds(tx: OrgTx, hit: FrozenHit, specs: readonly ReleaseSpec[], ref: string): Promise<Set<string>> {
  const now = await tx.named('mcp.release_spec_now')<{ id: string }>`
    select id from specs where org_id = ${tx.orgId} and project_id = ${hit.projectId} and deleted_at is null and slug = ${ref}`
  const then = specs.filter((s) => s.slug === ref || s.id === ref.toLowerCase()).map((s) => s.id)
  return new Set(then.length > 0 ? then : now.map((s) => s.id))
}

export async function itemsOfRelease(deps: McpToolDeps, input: Input & { release: string }, ctx: McpToolContext, orgs: McpOrganisation[], projectId: string | null, statusText: (item: { status: WorkItemStatus; statusName: string }) => string, statusWord: (status: WorkItemStatus) => string): Promise<{ result: Output; text: string }> {
  if (input.assignee === 'me' || input.assignee === 'unassigned') throw new McpToolFailure('invalid_input', 'A release does not keep who its work items were assigned to: leave assignee out with release.')
  if (input.document !== undefined) throw new McpToolFailure('invalid_input', 'A release does not keep which documents its work items linked: leave document out with release.')
  const from = input.cursor === undefined ? 0 : /^\d{1,7}$/.test(input.cursor) ? Number(input.cursor) : null
  if (from === null) throw new McpToolFailure('invalid_input', 'The cursor is not one this tool gave.')
  const { hit, org } = await findInRelease(deps, ctx, orgs, 'list_work_items', `The release ${input.release}`, projectId, {}, (tx) => findFrozen(tx, ctx.principal.userId, projectId, input.release))
  const { specs, recorded, only } = await inOrg(deps, ctx, org, 'list_work_items', async (tx) => {
    const specs = await recordedAll<ReleaseSpec>(tx, hit.id, 'specs')
    return { specs, recorded: await recordedAll<ReleaseWorkItem>(tx, hit.id, 'workItems'), only: input.spec === undefined ? null : await specIds(tx, hit, specs, input.spec) }
  })
  const wanted = input.status === undefined ? null : new Set<string>(input.status)
  const matching = recorded.filter((i) => (wanted === null || wanted.has(i.status)) && (only === null || (i.specId !== undefined && only.has(i.specId))))
  const limit = input.limit ?? SPECS_MCP_LIMITS.itemsPageDefault
  const specOf = new Map(specs.map((s) => [s.id, { slug: s.slug, title: s.title.slice(0, 200) }]))
  const items = matching.slice(from, from + limit).map((i) => {
    const status = i.status as WorkItemStatus
    return { key: i.key, title: i.title, type: i.type, status, statusName: i.statusName ?? statusWord(status), spec: (i.specId && specOf.get(i.specId)) || null }
  })
  const nextCursor = from + limit < matching.length ? String(from + limit) : null
  const count = (n: number) => `${n} work item${n === 1 ? '' : 's'}`
  const frozenAt = hit.frozenAt.toISOString()
  const head = `The release ${JSON.stringify(hit.name)} of ${hit.projectKey}, frozen at ${frozenAt}, holds ${count(recorded.length)}${matching.length < recorded.length ? `, ${matching.length} of them match` : ''}. Each is given as it was in that moment, not as it is today${items.length > 0 ? ':' : '.'}`
  const lines = items.map((i) => `- **${i.key}** ${i.title} (${statusText(i)}, ${i.type}${i.spec ? `, spec ${i.spec.slug}` : ''})`)
  return {
    result: { items: [], nextCursor, release: { name: hit.name, frozenAt, total: recorded.length, matching: matching.length, items } },
    text: `${[head, ...lines].join('\n')}${nextCursor ? `\n\nMore items follow: call again with cursor ${nextCursor}.` : ''}`,
  }
}
