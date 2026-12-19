/**
 * `list_work_items` (HND-01 step 4): work items of one project or of every project the person can view, in the named
 * organisation or in all of theirs, newest change first. By default the person's own (`assignee: 'me'`) that are not
 * Done or Canceled; `unassigned` and `anyone` widen it. Pages of 1 to 100 (default 50) with a cursor. WI-1:
 * `document` keeps the items whose Context links that document (the items Extract work items made from it before).
 */
import { workItemKey, type WorkItemStatus } from '@nexgile/platform-client'
import { SPECS_MCP_LIMITS } from '@nexgile/platform-client/mcp-tools'
import { OPEN_STATUSES } from '../../specs/work-items/rules.ts'
import { listItemsForPerson, mergePages, type McpItemRow } from '../reads.ts'
import type { McpOrganisation } from '../store.ts'
import { defineSpecsTool } from './define.ts'
import { findOne, findVisibleProject, inOrg, itemUrl, noteScope, OrgRefused, organisationsOf, requireScope } from './lookup.ts'

/** The statuses listed when the call names none: every one but Done and Canceled. */
export const DEFAULT_STATUSES: readonly WorkItemStatus[] = OPEN_STATUSES

const STATUS_WORDS: Readonly<Record<WorkItemStatus, string>> = {
  backlog: 'Backlog',
  ready: 'Ready',
  blocked: 'Blocked',
  in_progress: 'In progress',
  in_review: 'In review',
  done: 'Done',
  canceled: 'Canceled',
}

export const statusWord = (s: WorkItemStatus): string => STATUS_WORDS[s]

/** WI-4: an item's status in an answer's text: its own name, with the category when the name is another one. */
export function statusText(item: { status: WorkItemStatus; statusName: string }): string {
  const word = statusWord(item.status)
  return item.statusName === word ? word : `${item.statusName} (${word.toLowerCase()})`
}

export const listWorkItemsTool = defineSpecsTool('list_work_items', async (deps, input, ctx) => {
  requireScope(ctx, 'project.view')
  let orgs = await organisationsOf(deps, ctx, input.organisation)
  let projectId: string | undefined
  if (input.project !== undefined) {
    const ref = input.project
    const found = await findOne(deps, ctx, orgs, 'list_work_items', `The project ${ref}`, (tx) => findVisibleProject(deps, tx, ctx.actor, ref))
    orgs = [found.org]
    projectId = found.hit.id
  }
  if (orgs.length === 1) noteScope(ctx, orgs[0]!, projectId ?? null)
  const assignee = input.assignee ?? 'me'
  const limit = input.limit ?? SPECS_MCP_LIMITS.itemsPageDefault
  const filter = {
    ...(projectId ? { projectId } : {}),
    statuses: input.status ?? DEFAULT_STATUSES,
    ...(assignee === 'me' ? { assignee: ctx.principal.userId } : assignee === 'unassigned' ? { assignee: 'none' } : {}),
    ...(input.spec !== undefined ? { spec: input.spec } : {}),
    ...(input.document !== undefined ? { document: input.document.toLowerCase() } : {}),
    limit,
    ...(input.cursor !== undefined ? { cursor: input.cursor } : {}),
  }
  const pages: Array<Array<McpItemRow & { org: McpOrganisation }>> = []
  for (const org of orgs) {
    try {
      const rows = await inOrg(deps, ctx, org, 'list_work_items', (tx) => listItemsForPerson(tx, ctx.principal.userId, org.role, filter))
      pages.push(rows.map((r) => ({ ...r, org })))
    } catch (err) {
      if (err instanceof OrgRefused && orgs.length > 1) continue
      throw err
    }
  }
  const page = mergePages(pages, limit)
  const items = page.items.map((r) => {
    const key = workItemKey(r.projectKey, r.number)
    return {
      organisation: r.org.slug,
      key,
      title: r.title,
      status: r.status,
      statusName: r.statusName ?? statusWord(r.status),
      priority: r.priority,
      type: r.type,
      assignee: r.assigneeId ? { id: r.assigneeId, name: r.assigneeName ? r.assigneeName.slice(0, 200) : null } : null,
      spec: r.specSlug && r.specTitle !== null ? { slug: r.specSlug, title: r.specTitle } : null,
      url: itemUrl(deps, r.org.slug, r.projectKey, key),
      updatedAt: r.updatedAt.toISOString(),
    }
  })
  const lines = items.map((i) => `- **${i.key}** ${i.title} (${statusText(i)}${i.assignee ? `, ${i.assignee.name ?? 'assigned'}` : ', unassigned'})`)
  const head = items.length === 0 ? 'No work items match.' : `${items.length} work item${items.length === 1 ? '' : 's'}, newest change first:`
  const more = page.nextCursor ? '\n\nMore items follow: call again with `cursor`.' : ''
  return { result: { items, nextCursor: page.nextCursor }, text: `${[head, ...lines].join('\n')}${more}` }
})
