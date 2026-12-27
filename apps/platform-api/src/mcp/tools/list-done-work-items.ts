/**
 * `list_done_work_items` (KB-4): the work items of one project that moved to Done in a range of dates, oldest first,
 * each with when it was done and its linked pull requests (SPC-12 keeps their state and merge time), for the built-in
 * skill **Release notes**. A day is a UTC day; a `to` that is a day takes the whole day; no `to` is now. The person
 * must be able to view the project (`project.view`, as `list_work_items`), and the token needs `specs:read`. Pages of 1
 * to 100 items (default 50) with a cursor. While the kill switch `specs.done_work_items` is off the tool is not listed
 * and a call answers `feature_disabled` (tools/index.ts, and each call here).
 */
import { workItemKey, type WorkItemType } from '@nexgile/platform-client'
import { doneWorkItemsRange, SPECS_MCP_LIMITS } from '@nexgile/platform-client/mcp-tools'
import { requestNumber } from '@nexgile/shared/threads/pull-requests'
import { McpToolFailure } from '../errors.ts'
import { doneItemsOf, pullRequestsOf, type McpPullRequestRow } from '../reads.ts'
import { encodeCursor } from '../../modules/orgs/store.ts'
import { defineSpecsTool, type McpToolContext, type McpToolDeps } from './define.ts'
import { findOne, findVisibleProject, inOrg, itemUrl, organisationsOf, requireScope } from './lookup.ts'

/** The kill switch of the tool. */
export const DONE_WORK_ITEMS_FLAG = 'specs.done_work_items'

/** What a call answers while the kill switch is off. */
export const DONE_WORK_ITEMS_OFF = 'Listing the work items done in a range of dates is turned off here: list the Done items with list_work_items instead (status done), and say that their dates are not known.'

/** Whether the tool is on (for the turn's organisation when there is a turn). */
export function doneWorkItemsOn(deps: McpToolDeps, ctx: McpToolContext, orgId?: string): boolean {
  return deps.app.flags.isEnabled(DONE_WORK_ITEMS_FLAG, { ...(orgId ? { orgId } : {}), userId: ctx.principal.userId })
}

const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null)
const PR_STATES = new Set(['open', 'draft', 'merged', 'closed'])

/** A linked pull request as the tool answers it; null for a link whose reference lacks its repository, number or address. */
function pullRequestOf(r: McpPullRequestRow) {
  const repository = str(r.ref.repo)
  const number = typeof r.ref.number === 'number' && Number.isInteger(r.ref.number) && r.ref.number >= 1 ? r.ref.number : null
  const url = str(r.ref.url)
  if (!repository || number === null || !url) return null
  const merged = str(r.ref.mergedAt)
  const mergedAt = merged && !Number.isNaN(Date.parse(merged)) ? new Date(merged).toISOString() : null
  const state = str(r.ref.state)
  return {
    repository: repository.slice(0, 512),
    number,
    url: url.slice(0, 2048),
    title: str(r.ref.title)?.slice(0, 1024) ?? null,
    state: state && PR_STATES.has(state) ? (state as 'open' | 'draft' | 'merged' | 'closed') : null,
    mergedAt,
  }
}

const day = (d: Date) => d.toISOString().slice(0, 10)

export const listDoneWorkItemsTool = defineSpecsTool('list_done_work_items', async (deps, input, ctx) => {
  requireScope(ctx, 'project.view')
  const orgs = (await organisationsOf(deps, ctx, input.organisation)).filter((o) => doneWorkItemsOn(deps, ctx, o.id))
  if (orgs.length === 0) throw new McpToolFailure('feature_disabled', DONE_WORK_ITEMS_OFF)
  const range = doneWorkItemsRange(input, new Date(deps.app.now()))
  if ('problem' in range) throw new McpToolFailure('invalid_input', range.problem)
  const found = await findOne(deps, ctx, orgs, 'list_done_work_items', `The project ${input.project}`, (tx) => findVisibleProject(deps, tx, ctx.actor, input.project))
  const limit = input.limit ?? SPECS_MCP_LIMITS.itemsPageDefault
  const page = await inOrg(deps, ctx, found.org, 'list_done_work_items', async (tx) => {
    const rows = await doneItemsOf(tx, {
      projectId: found.hit.id,
      from: range.from,
      to: range.to,
      ...(input.spec !== undefined ? { spec: input.spec } : {}),
      limit,
      ...(input.cursor !== undefined ? { cursor: input.cursor } : {}),
    })
    const shown = rows.slice(0, limit)
    return { shown, more: rows.length > limit, links: await pullRequestsOf(tx, shown.map((r) => r.id)) }
  })
  const items = page.shown.map((r) => {
    const key = workItemKey(r.projectKey, r.number)
    const pullRequests = page.links.filter((l) => l.itemId === r.id).flatMap((l) => pullRequestOf(l) ?? [])
    return {
      key,
      title: r.title,
      type: r.type as WorkItemType,
      statusName: r.statusName ?? 'Done',
      doneAt: r.doneAt.toISOString(),
      assignee: r.assigneeId ? { id: r.assigneeId, name: r.assigneeName ? r.assigneeName.slice(0, 200) : null } : null,
      spec: r.specSlug && r.specTitle !== null ? { slug: r.specSlug, title: r.specTitle } : null,
      url: itemUrl(deps, found.org.slug, r.projectKey, key),
      pullRequests,
    }
  })
  const last = page.shown.at(-1)
  const nextCursor = page.more && last ? encodeCursor(last.us, last.id) : null
  const prWords = (p: (typeof items)[number]['pullRequests'][number]) => `${p.repository}${requestNumber(p.url, p.number)}${p.state ? ` ${p.state}` : ''}${p.mergedAt ? ` ${day(new Date(p.mergedAt))}` : ''}`
  const lines = items.map((i) => `- **${i.key}** ${i.title} (done ${day(new Date(i.doneAt))}; ${i.pullRequests.length === 0 ? 'no pull request' : i.pullRequests.map(prWords).join(', ')})`)
  const span = `${range.from.toISOString()} to ${range.to.toISOString()}`
  const head = items.length === 0 ? `No work item of ${found.hit.key} moved to Done from ${span}.` : `${items.length} work item${items.length === 1 ? '' : 's'} of ${found.hit.key} done from ${span}, oldest first:`
  const more = nextCursor ? `\n\nMore items follow: call again with cursor ${nextCursor}.` : ''
  return {
    result: { project: { id: found.hit.id, key: found.hit.key, name: found.hit.name.slice(0, 200) }, from: range.from.toISOString(), to: range.to.toISOString(), items, nextCursor },
    text: `${[head, ...lines].join('\n')}${more}`,
  }
})
