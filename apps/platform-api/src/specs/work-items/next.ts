/**
 * CWK-8 (#1922): the next work item to build, out of the database. `next-rule.ts` has the rule; here its items are read in one
 * query, what it wants to know of single ones is looked up, and `takeNext` gives an agent the next one, so that two that ask at the
 * same moment get two different ones.
 *
 * Everybody who asks goes through here: the REST route (the button in the list, the run's page) and the tools
 * `get_next_work_item` and `start_next_work_item`. A project's items are read as whoever asks sees them, so somebody with only a part
 * of the project is told of that part.
 */
import type { OrgTx } from '@nexgile/db'
import { WORK_ITEM_NEXT_PHASES_MAX, WORK_ITEM_STATUS_NAMES, workItemKey, type WorkItemNext, type WorkItemNextAnswer, type WorkItemStatus } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { openRequestsOf } from '../project-requests/links.ts'
import { keyOfRequest } from '../project-requests/store.ts'
import { nextOf, phasesOfNow, type NextPhase, type NextRow, type NextVerdict } from './next-rule.ts'
import { keyOf, readItem, type WorkItemRow } from './records.ts'
import { updateWorkItem, type WorkItemActor, type WorkItemsContext } from './service.ts'
import { saysWhenDone } from './when-done.ts'

/** Items of one question that are looked into one by one; more than so many that say nothing of when they are done count as such. */
const LOOKS_MAX = 100
/** How often an item that changed while it was being taken is looked for again. */
const TRIES = 5

interface StoredRow extends Omit<NextRow, 'key' | 'before' | 'elsewhere'> {
  projectKey: string
  number: number
  hasLines: boolean
  isBlockedElsewhere: boolean
}

/** The project's items that are not done, in the order of its list, with what each waits for, and its phases. */
async function readRows(tx: OrgTx, projectId: string): Promise<{ rows: NextRow[]; phases: Array<NextPhase & { name: string }>; withLines: Map<string, boolean> }> {
  const stored = await tx.named('specs.work_items.next')<StoredRow>`
    with runs as (
      select r.id, r.work_item_id as item_id from work_item_runs r
      where r.org_id = ${tx.orgId} and r.project_id = ${projectId} and r.status in ('queued', 'starting', 'running', 'needs_you')
    ), busy as (
      select item_id from runs where item_id is not null union select m.item_id from work_item_run_items m join runs on runs.id = m.run_id where m.org_id = ${tx.orgId}
    )
    select w.id, p.key as "projectKey", w.number, w.title, w.status, w.priority, coalesce(w.phase_id, up.phase_id) as "phaseId", w.assignee_user_id as "assigneeId",
      jsonb_array_length(w.acceptance) > 0 as "hasLines",
      (w.id in (select item_id from busy) or coalesce(w.parent_id in (select item_id from busy), false)) as "isRunning",
      exists (select 1 from project_requests pr where pr.org_id = w.org_id and pr.item_id = w.id and pr.state in ('sent', 'accepted')) as "isBlockedElsewhere"
    from work_items w join spec_projects p on p.id = w.project_id and p.org_id = w.org_id
    left join work_items up on up.id = w.parent_id and up.org_id = w.org_id
    where w.org_id = ${tx.orgId} and w.project_id = ${projectId} and w.status not in ('done', 'canceled')
      and (w.spec_id is null or not exists (select 1 from specs ds where ds.id = w.spec_id and ds.org_id = w.org_id and ds.deleted_at is not null))
    order by (w.order_key collate "C") nulls last, w.number`
  const edges = await tx.named('specs.work_items.next_before')<{ id: string; before: string }>`
    select d.item_id as id, d.waits_for_id as before from work_item_dependencies d
      join work_items w on w.id = d.item_id and w.org_id = d.org_id join work_items o on o.id = d.waits_for_id and o.org_id = d.org_id
    where d.org_id = ${tx.orgId} and w.project_id = ${projectId} and w.status not in ('done', 'canceled') and o.status not in ('done', 'canceled')
    union
    select w.parent_id, w.id from work_items w where w.org_id = ${tx.orgId} and w.project_id = ${projectId} and w.parent_id is not null and w.status not in ('done', 'canceled')`
  const before = new Map<string, string[]>()
  for (const edge of edges) before.set(edge.id, [...(before.get(edge.id) ?? []), edge.before])
  const phases = await tx.named('specs.work_items.next_phases')<NextPhase & { name: string }>`
    select id, name, start_date::text as "startDate", target_date::text as "targetDate" from spec_project_phases
    where org_id = ${tx.orgId} and project_id = ${projectId} order by position, created_at, id`
  const rows: NextRow[] = []
  for (const { projectKey, number, hasLines: _lines, isBlockedElsewhere, ...row } of stored) {
    const elsewhere = isBlockedElsewhere ? (await openRequestsOf(tx, row.id)).map(keyOfRequest) : []
    rows.push({ ...row, key: workItemKey(projectKey, number), before: before.get(row.id) ?? [], elsewhere })
  }
  return { rows, phases, withLines: new Map(stored.map((row) => [row.id, row.hasLines])) }
}

export interface NextAsked {
  projectId: string
  /** Whoever asks, or whom the agent works for. */
  me: string
  /** `YYYY-MM-DD` where they are. */
  today: string
  /** Only this phase (null: what has none). */
  phaseId?: string | null
}

type Found = { verdict: Exclude<NextVerdict, { kind: 'look' }>; phases: ReadonlyMap<string, string> }

/** Answers the rule for one phase or for where work goes on, looking up what it asks for. */
async function asking(tx: OrgTx, asked: NextAsked): Promise<{ now: Array<string | null>; find(phaseId?: string | null): Promise<Found> }> {
  const { rows, phases, withLines } = await readRows(tx, asked.projectId)
  const said = new Map<string, boolean>()
  let looks = 0
  const names = new Map(phases.map((phase) => [phase.id, phase.name]))
  const input = { rows, phases, today: asked.today, me: asked.me, saysWhenDone: said }
  return {
    now: phasesOfNow(input),
    async find(phaseId) {
      for (;;) {
        const verdict = nextOf({ ...input, ...(phaseId === undefined ? {} : { phaseId }) })
        if (verdict.kind !== 'look') return { verdict, phases: names }
        const item = withLines.get(verdict.id) || looks >= LOOKS_MAX ? null : await readItem(tx, verdict.id)
        if (item) looks += 1
        said.set(verdict.id, item ? (await saysWhenDone(tx, item)).said : withLines.get(verdict.id) === true)
      }
    },
  }
}

async function shown(tx: OrgTx, me: string, { verdict, phases }: Found): Promise<WorkItemNext> {
  const named = (row: NextRow) => ({ id: row.id, key: row.key, title: row.title, phase: row.phaseId === null ? null : { id: row.phaseId, name: phases.get(row.phaseId) ?? '' } })
  if (verdict.kind === 'next') {
    const { row, place } = verdict
    const after = await tx.named('specs.work_items.next_after')<{ projectKey: string; number: number }>`
      select p.key as "projectKey", o.number from work_item_dependencies d join work_items o on o.id = d.waits_for_id and o.org_id = d.org_id
        join spec_projects p on p.id = o.project_id and p.org_id = o.org_id
      where d.org_id = ${tx.orgId} and d.item_id = ${row.id} and o.status = 'done' order by o.updated_at desc, o.number limit 3`
    return { item: { ...named(row), priority: row.priority, isMine: row.assigneeId !== null, place, after: after.map((o) => workItemKey(o.projectKey, o.number)) }, way: null }
  }
  const { way } = verdict
  if (!way) return { item: null, way: null }
  const item = await readItem(tx, way.row.id)
  return {
    item: null,
    way: {
      ...named(way.row),
      heldBy: way.heldBy,
      person: item?.assigneeId ? { name: item.assigneeName ?? null, isMe: item.assigneeId === me } : null,
      reason: way.heldBy === 'blocked' ? (item?.blockedReason ?? null) : null,
      elsewhere: way.row.elsewhere.slice(0, 3),
      holds: way.holds,
      isAll: way.isAll,
    },
  }
}

/** The next one of a project, and of each phase that work goes on in. */
export async function readNext(tx: OrgTx, asked: Omit<NextAsked, 'phaseId'>): Promise<WorkItemNextAnswer> {
  const ask = await asking(tx, asked)
  const next = await shown(tx, asked.me, await ask.find())
  const phases: WorkItemNextAnswer['phases'] = []
  for (const phaseId of ask.now.slice(0, WORK_ITEM_NEXT_PHASES_MAX)) phases.push({ phaseId, next: ask.now.length === 1 ? next : await shown(tx, asked.me, await ask.find(phaseId)) })
  return { next, phases }
}

/** The next one, of one phase or of where work goes on. */
export async function readNextOf(tx: OrgTx, asked: NextAsked): Promise<WorkItemNext> {
  return shown(tx, asked.me, await (await asking(tx, asked)).find(asked.phaseId))
}

/**
 * Gives the next item to an agent: it is this person's and In progress from now on. One agent of a project after the other, so the
 * second one sees that the first item is taken. Changes nothing when no item can start.
 */
export async function takeNext(tx: OrgTx, c: WorkItemsContext, actor: WorkItemActor, asked: NextAsked): Promise<{ next: WorkItemNext; taken: WorkItemRow | null }> {
  await tx.named('specs.work_items.next_lock')`select pg_advisory_xact_lock(hashtextextended(${`work_items_next:${asked.projectId}`}, 0))`
  for (let turn = 1; ; turn++) {
    const next = await readNextOf(tx, asked)
    if (!next.item) return { next, taken: null }
    // locked, and then looked at once more: a person may have changed it since it was read
    const row = await readItem(tx, next.item.id, { forUpdate: true })
    const isFree = row && (row.status === 'backlog' || row.status === 'ready') && (row.assigneeId === null || row.assigneeId === asked.me)
    if (isFree) return { next, taken: await take(tx, c, actor, asked.me, row) }
    if (turn >= TRIES) throw new ApiError('version_conflict', 'The work items change at this moment. Ask for the next one again.')
  }
}

async function take(tx: OrgTx, c: WorkItemsContext, actor: WorkItemActor, me: string, row: WorkItemRow): Promise<WorkItemRow> {
  try {
    return await updateWorkItem(tx, c, actor, row.id, { status: 'in_progress', version: row.version, ...(row.assigneeId === null ? { assigneeId: me } : {}) })
  } catch (err) {
    // JSY-2: its ticket says who has it and how far it is, so it is taken there. No other item is given instead of it.
    if (err instanceof ApiError && err.code === 'set_in_tracker') throw new ApiError('set_in_tracker', `${keyOf(row)} is the next one, and nothing was changed. ${err.message}`, { details: err.details })
    throw err
  }
}

// ── in words, for an agent ──────────────────────────────────────────────────

const list = (keys: readonly string[]): string => (keys.length < 2 ? keys.join('') : `${keys.slice(0, -1).join(', ')} and ${keys.at(-1)}`)
const statusWord = (status: WorkItemStatus): string => WORK_ITEM_STATUS_NAMES[status]

/** "SHOP-2 is done, and it is the first of Saved baskets" */
export function whyNext(item: NonNullable<WorkItemNext['item']>): string {
  const of = item.phase ? ` of ${item.phase.name}` : ''
  const place = { first: `it is the first${of || ' in the list'}`, priority: `it is the most urgent one${of} that can start`, free: `it is the first one${of} that can start` }[item.place]
  const after = item.after.length > 0 ? `${list(item.after)} ${item.after.length === 1 ? 'is' : 'are'} done, and ` : ''
  return `${after}${place}${item.isMine ? '; it is assigned to them' : ''}`
}

/** "Everything waits for SHOP-2, which waits for a review of its pull request" */
export function whyNone(next: WorkItemNext): string {
  const { way } = next
  if (!way) return 'Nothing is left to do here'
  const who = way.person ? (way.person.isMe ? 'the person you work for' : (way.person.name ?? 'a former member')) : 'nobody'
  const is = {
    free: `can start${way.phase ? ` (it is in the phase ${way.phase.name})` : ''}`,
    review: 'waits for a review of its pull request',
    criteria: 'does not say when it is done: it needs at least one "Done when" line',
    circle: 'waits for items that wait for it: one of these links has to go',
    blocked: `is ${statusWord('blocked').toLowerCase()}${way.reason ? `: ${way.reason.replace(/\s+/g, ' ').slice(0, 300)}` : ''}`,
    person: `is assigned to ${who} and not begun`,
    running: 'is being built by Cowork now',
    started: `is in progress${way.person ? ` (${who})` : ''}`,
    elsewhere: `waits for ${list(way.elsewhere)} of another project`,
  }[way.heldBy]
  if (way.holds === 0) return `${way.key} ${is}`
  return `${way.isAll ? 'Everything else waits' : `${way.holds} ${way.holds === 1 ? 'item waits' : 'items wait'}`} for ${way.key}, which ${is}`
}
