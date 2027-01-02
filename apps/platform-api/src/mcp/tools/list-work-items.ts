/**
 * `list_work_items` (HND-01 step 4): work items of one project or of every project the person can view, in the named
 * organisation or in all of theirs, newest change first. By default the person's own (`assignee: 'me'`) that are not
 * Done or Canceled; `unassigned` and `anyone` widen it. Pages of 1 to 100 (default 50) with a cursor. WI-1:
 * `document` keeps the items whose Context links that document (the items Extract work items made from it before).
 * Each task of a story names it (the stories of at most `storySpecs` specs a page).
 * WI-2: each item names its phase and the keys of the items it waits for (when it has them; those that are finished stand apart), and with `project` the
 * answer lists the project's phases in their order, the current one marked (today in UTC), for the planning skills.
 * #1723: with `release`, the items a frozen release recorded, as they were then (`release-items.ts`).
 */
import { workItemKey, type WorkItemStatus } from '@nexgile/platform-client'
import { SPECS_MCP_LIMITS } from '@nexgile/platform-client/mcp-tools'
import { OPEN_STATUSES } from '../../specs/work-items/rules.ts'
import { relativePhaseIds } from '../../specs/work-items/phase-filters.ts'
import { projectPhases } from '../../specs/work-items/planning.ts'
import { storiesOfItems, type StoryOfItem } from '../../specs/work-items/plan.ts'
import { listItemsForPerson, mergePages, type McpItemRow } from '../reads.ts'
import type { McpOrganisation } from '../store.ts'
import { defineSpecsTool } from './define.ts'
import { findOne, findVisibleProject, inOrg, itemUrl, leftOutOf, noteScope, OrgRefused, ofWhom, organisationsOf, requireScope } from './lookup.ts'
import { itemsOfRelease } from './release-items.ts'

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
  if (input.release !== undefined) return itemsOfRelease(deps, { ...input, release: input.release }, ctx, orgs, projectId ?? null, statusText, statusWord)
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
  const pages: Array<Array<McpItemRow & { org: McpOrganisation; story?: StoryOfItem }>> = []
  let phases: Awaited<ReturnType<typeof projectPhases>> = []
  const refused: string[] = []
  for (const org of orgs) {
    try {
      const rows = await inOrg(deps, ctx, org, 'list_work_items', async (tx) => {
        if (projectId) phases = await projectPhases(tx, projectId)
        const found = await listItemsForPerson(tx, ctx.principal.userId, org.standing, filter)
        const specs = [...new Set(found.flatMap((r) => r.specId ?? []))].slice(0, SPECS_MCP_LIMITS.storySpecs)
        const stories = await storiesOfItems(tx, specs)
        return found.map((r) => ({ ...r, story: stories.get(r.id) }))
      })
      pages.push(rows.map((r) => ({ ...r, org })))
    } catch (err) {
      if (!(err instanceof OrgRefused) || orgs.length === 1) throw err
      refused.push(err.message)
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
      ...(r.story ? { story: { id: r.story.id, title: r.story.title } } : {}),
      url: itemUrl(deps, r.org.slug, r.projectKey, key),
      updatedAt: r.updatedAt.toISOString(),
      ...(r.phaseId && r.phaseName !== null ? { phase: { id: r.phaseId, name: r.phaseName } } : {}),
      ...(r.waitsFor.length > 0 ? { waitsFor: r.waitsFor } : {}),
      ...(r.doneBefore.length > 0 ? { doneBefore: r.doneBefore } : {}),
      ...(r.startDate ? { startDate: r.startDate } : {}),
      ...(r.dueDate ? { dueDate: r.dueDate } : {}),
      ...(r.fromPast ? { fromPast: true as const } : {}),
    }
  })
  // #1118: the dates stand in the text too, because an agent that reads only the text would say that an item has none
  const dates = (i: (typeof items)[number]) => i.fromPast ? `${i.dueDate ? `, done ${i.dueDate}` : ''}, before this project was planned here` : `${i.startDate ? `, starts ${i.startDate}` : ''}${i.dueDate ? `, due ${i.dueDate}` : ''}`
  const plan = (i: (typeof items)[number]) => `${i.phase ? `, phase ${i.phase.name}` : ''}${dates(i)}${i.waitsFor ? `, waits for ${i.waitsFor.join(', ')}` : ''}${i.doneBefore ? `, after ${i.doneBefore.join(', ')} (finished)` : ''}`
  const lines = items.map((i) => `- **${i.key}**${ofWhom(orgs, i.organisation)} ${i.title} (${statusText(i)}${i.assignee ? `, ${i.assignee.name ?? 'assigned'}` : ', unassigned'}${plan(i)})`)
  // without a status the finished ones are left out, and without an assignee everybody else's: an agent that is not told so says that there is no work
  const open = input.status === undefined ? 'open ' : ''
  const none = input.assignee === undefined ? `No ${open}work item is assigned to the person you work for. With assignee anyone or unassigned you see the others.` : `No ${open}work items match.`
  const head = items.length === 0 ? none : `${items.length} ${open}work item${items.length === 1 ? '' : 's'}${input.assignee === undefined ? ' of the person you work for' : ''}, newest change first:`
  const more = page.nextCursor ? `\n\nMore items follow: call again with cursor ${page.nextCursor}.` : ''
  // WI-2: the project's phases, the current ones by today's date in UTC (as the views' "Current phase" without a time zone)
  const current = new Set(relativePhaseIds(phases.filter((p) => !p.fromPast).map((p) => ({ ...p, projectId: projectId ?? '' })), new Date(deps.app.now()).toISOString().slice(0, 10), ['current']))
  // PAS-3: a phase from before the project was planned here stands only with an item of it
  const shown = phases.filter((p) => !p.fromPast || page.items.some((i) => i.phaseId === p.id))
  const listedPhases = shown.map((p) => ({ id: p.id, name: p.name, startDate: p.startDate, targetDate: p.targetDate, current: current.has(p.id), ...(p.fromPast ? { fromPast: true as const } : {}) }))
  const phaseDates = (p: (typeof listedPhases)[number]) => (p.startDate || p.targetDate ? ` (${p.startDate ?? '…'} to ${p.targetDate ?? '…'})` : '')
  const phaseLines = listedPhases.length > 0 ? `\n\nPhases, in order: ${listedPhases.map((p) => `${p.name}${phaseDates(p)}${p.current ? ', current' : ''}${p.fromPast ? ', from before this project was planned here' : ''}`).join('; ')}.` : ''
  return {
    result: { items, nextCursor: page.nextCursor, ...(listedPhases.length > 0 ? { phases: listedPhases } : {}) },
    text: [`${[head, ...lines].join('\n')}${more}${phaseLines}`, ...leftOutOf(orgs, refused)].join('\n\n'),
  }
})
