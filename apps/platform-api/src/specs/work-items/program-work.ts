/**
 * Taking back what a program changed without a person's press (#1865, "an agent changed forty things, and the team wants yesterday back"):
 * a coding agent over MCP, an automation, a script with an API token, or an agent. The contract is
 * `packages/platform-client/src/schemas/specs-program-work.ts`.
 *
 * One line of the project's history names the piece of work: all that the same program changed for the same person without a pause of more
 * than half an hour. `planOf` works out what of it goes back, `takeProgramWorkBack` does it as the person:
 *
 * - A field has again what it had before the program, when the program was the last to change it. The value is the one of the history row;
 *   of Purpose, Acceptance and Out of scope it is `old_words` (migration 0559).
 * - An item that the program made goes, when nobody works with it (`itemsInUse` of the chat's cards, whose list of places a test holds
 *   against the database): deleted by who may delete items or for whom it was made, canceled otherwise, and canceled when it is of a spec.
 * - Everything else stays and is said with its reason. Comments, links and what the program attached stay as they are.
 */
import { forNobody, type OrgTx } from '@nexgile/db'
import { PROGRAM_WORK_LIMITS, PROGRAM_WORK_SOURCES, type ProgramWork, type ProgramWorkItem, type ProgramWorkReason, type ProgramWorkSource, type WorkItemField } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { tellTogether } from '../../notifications/together.ts'
import { eventActor, recordSpecsEvent } from '../activity.ts'
import { itemsInUse, type OwnChanges } from '../agent-chat/take-back.ts'
import { keyOf, readItem, type WorkItemRow } from './records.ts'
import { sameValue, uuidArray } from './rules.ts'
import { addDependency, cancelWorkItem, deleteWorkItem, removeDependency, setByTicket, taskLineSets, updateWorkItem, type ItemPatch, type WorkItemActor, type WorkItemsContext } from './service.ts'

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS

interface Piece {
  source: ProgramWorkSource
  ref: string | null
  userId: string | null
  userName: string | null
  from: Date
  until: Date
}

interface Event {
  id: string
  itemId: string
  field: string
  old: unknown
  new: unknown
  oldWords: unknown
  isOwn: boolean
}

/** What is to be done with one item. */
interface Plan {
  row: WorkItemRow
  view: ProgramWorkItem
  patch: ItemPatch
  /** The items that it waited for and shall wait for again, and those that it shall not wait for any more, by key. */
  waits: string[]
  free: string[]
}

/** The piece of work that the line of the history is about; 404 when it is about none, or about something that is gone. */
async function pieceOf(tx: OrgTx, projectId: string, entryId: string, now: number): Promise<Piece> {
  const [entry] = await tx.named('specs.program_work.entry')<{ itemId: string; source: string; userId: string | null; at: Date }>`
    select a.object_id as "itemId", a.source, a.actor_user_id as "userId", a.at from spec_activity a
    where a.org_id = ${tx.orgId} and a.project_id = ${projectId} and a.id = ${entryId}::bigint and a.object_type = 'work_item'`
  const source = PROGRAM_WORK_SOURCES.find((s) => s === entry?.source)
  if (!entry || !source) throw new ApiError('not_found')
  // the moment of the change is its history row's: the line of the feed has the database's
  const [first] = await tx.named('specs.program_work.anchor')<{ ref: string | null; at: Date }>`
    select e.source_ref as ref, e.at from work_item_events e
    where e.org_id = ${tx.orgId} and e.project_id = ${projectId} and e.item_id = ${entry.itemId}::uuid and e.source = ${source}
      and e.actor_user_id is not distinct from ${entry.userId}::uuid
    order by abs(extract(epoch from e.at - ${entry.at}::timestamptz)), e.id limit 1`
  if (!first) throw new ApiError('not_found')
  if (first.at.getTime() < now - PROGRAM_WORK_LIMITS.days * 24 * HOUR_MS) throw new ApiError('conflict', `Only what a program did in the last ${PROGRAM_WORK_LIMITS.days} days can be taken back.`, { details: { reason: 'too_old' } })
  const around = PROGRAM_WORK_LIMITS.hours * HOUR_MS
  const [span] = await tx.named('specs.program_work.span')<{ from: Date; until: Date; name: string | null }>`
    with own as (
      select e.at, e.at - lag(e.at) over (order by e.at) > make_interval(mins => ${PROGRAM_WORK_LIMITS.pauseMinutes}) as is_new
      from work_item_events e
      where e.org_id = ${tx.orgId} and e.project_id = ${projectId} and e.source = ${source} and e.source_ref is not distinct from ${first.ref}
        and e.actor_user_id is not distinct from ${entry.userId}::uuid
        and e.at between ${new Date(first.at.getTime() - around)} and ${new Date(first.at.getTime() + around)}),
    pieces as (select at, count(*) filter (where is_new) over (order by at range between unbounded preceding and current row) as piece from own)
    select min(p.at) as "from", max(p.at) as until, (select u.display_name from users u where u.id = ${entry.userId}::uuid) as name
    from pieces p where p.piece = (select q.piece from pieces q where q.at = ${first.at} limit 1)`
  if (!span) throw new ApiError('not_found')
  return { source, ref: first.ref, userId: entry.userId, userName: span.name, from: span.from, until: span.until }
}

const ownOf = (piece: Piece): OwnChanges => ({ source: piece.source, ref: piece.ref, userId: piece.userId, from: piece.from, until: piece.until })

/** Every change of these items since the piece of work began, the oldest first; `isOwn`: of the piece. */
async function eventsSince(tx: OrgTx, ids: readonly string[], piece: Piece): Promise<Map<string, Event[]>> {
  const rows = await forNobody(
    tx,
    () => tx.named('specs.program_work.events')<Event>`
      select e.id, e.item_id as "itemId", e.field, e.old, e.new, e.old_words as "oldWords",
             (e.source = ${piece.source} and e.source_ref is not distinct from ${piece.ref} and e.actor_user_id is not distinct from ${piece.userId}::uuid and e.at <= ${piece.until}) as "isOwn"
      from work_item_events e
      where e.org_id = ${tx.orgId} and e.item_id = any(array(select unnest(${uuidArray(ids)}::uuid[]))) and e.at >= ${piece.from}
      order by e.at, e.id`,
  )
  const out = new Map<string, Event[]>()
  for (const e of rows) out.set(e.itemId, [...(out.get(e.itemId) ?? []), e])
  return out
}

interface Run {
  /** The first of the program's changes that follow each other: what the item had before the program is its `old`. */
  first: Event
  /** Somebody or something else changed it after them. */
  isChanged: boolean
}

/** The last changes that the program made to one field, without another's between them. Null: it changed none. */
function lastRun(events: readonly Event[]): Run | null {
  const end = events.findLastIndex((e) => e.isOwn)
  if (end < 0) return null
  let start = end
  while (events[start - 1]?.isOwn) start--
  return { first: events[start]!, isChanged: end < events.length - 1 }
}

const idOf = (value: unknown): string | null => (typeof value === 'string' ? value : ((value as { id?: string } | null)?.id ?? null))

/** What the plans of many items need to know of the project: which phases, statuses, people and items are still there. */
interface There {
  phases: ReadonlySet<string>
  statuses: ReadonlyMap<string, string>
  items: ReadonlySet<string>
}

async function whatIsThere(tx: OrgTx, projectId: string, events: Iterable<readonly Event[]>): Promise<There> {
  const parents = [...events].flatMap((list) => list.flatMap((e) => (e.field === 'parent' ? (idOf(e.old) ?? []) : [])))
  const [row] = await forNobody(
    tx,
    () => tx.named('specs.program_work.there')<{ phases: string[]; statuses: Array<{ id: string; category: string }>; items: string[] }>`
      select coalesce((select array_agg(p.id::text) from spec_project_phases p where p.org_id = ${tx.orgId} and p.project_id = ${projectId}), '{}') as phases,
             coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'category', s.category)) from spec_work_item_statuses s where s.org_id = ${tx.orgId} and s.project_id = ${projectId}), '[]'::jsonb) as statuses,
             coalesce((select array_agg(w.id::text) from work_items w where w.org_id = ${tx.orgId} and w.id = any(array(select unnest(${uuidArray(parents)}::uuid[])))), '{}') as items`,
  )
  return { phases: new Set(row?.phases), statuses: new Map(row?.statuses.map((s) => [s.id, s.category])), items: new Set(row?.items) }
}

/** The fields that a plan gives back with one value of the history; the status, the sections and what an item waits for have their own rules. */
const PLAIN = ['title', 'priority', 'type', 'assignee', 'parent', 'phase', 'startDate', 'dueDate', 'labels', 'requirementIds', 'model'] as const
const SECTIONS = ['purpose', 'acceptance', 'outOfScope'] as const

function nowOf(row: WorkItemRow, field: (typeof PLAIN)[number]): unknown {
  switch (field) {
    case 'assignee':
      return row.assigneeId
    case 'parent':
      return row.parentId
    case 'phase':
      return row.phaseId
    case 'labels':
      return row.labels.map((l) => l.name.toLowerCase()).sort()
    case 'model':
      return row.model ?? null
    default:
      return row[field]
  }
}

function planOfChanges(row: WorkItemRow, events: readonly Event[], there: There): Plan | null {
  const patch: ItemPatch = {}
  const back: WorkItemField[] = []
  const stays = new Map<WorkItemField, ProgramWorkReason>()
  const of = (field: string) => events.filter((e) => e.field === field)
  const ticket = setByTicket(row)
  const line = taskLineSets(row)
  const isElsewhere = (field: WorkItemField) => ticket.has(field) || line.has(field)
  const give = (field: WorkItemField, part: ItemPatch) => {
    if (isElsewhere(field)) {
      stays.set(field, 'elsewhere')
      return
    }
    // who had it before the program goes before who has it now (the status of an item in progress names both)
    Object.assign(patch, part, 'assigneeId' in patch ? { assigneeId: patch.assigneeId } : {})
    back.push(field)
  }

  for (const field of PLAIN) {
    const run = lastRun(of(field))
    if (!run) continue
    const was = field === 'assignee' || field === 'parent' || field === 'phase' ? idOf(run.first.old) : (run.first.old ?? null)
    // it has that already: taken back before, or changed there and back
    if (sameValue(field === 'labels' ? ((was as string[] | null) ?? []).map((l) => l.toLowerCase()).sort() : was, nowOf(row, field))) continue
    if (run.isChanged) {
      stays.set(field, 'used')
      continue
    }
    if ((field === 'phase' && was && !there.phases.has(was as string)) || (field === 'parent' && was && !there.items.has(was as string))) {
      stays.set(field, 'gone')
      continue
    }
    const key = field === 'assignee' ? 'assigneeId' : field === 'phase' ? 'phaseId' : field
    give(field, { [key]: field === 'labels' ? (was ?? []) : field === 'model' ? (was ?? 'recommended') : was } as ItemPatch)
  }

  const description: Record<string, unknown> = {}
  for (const field of SECTIONS) {
    const run = lastRun(of(field))
    if (!run) continue
    const was = run.first.oldWords
    if (was !== null && sameValue(was, row[field])) continue
    if (run.isChanged) stays.set(field, 'used')
    else if (was === null) stays.set(field, 'gone')
    else {
      description[field] = was
      give(field, { description: description as NonNullable<ItemPatch['description']> })
    }
  }

  planOfStatus(row, events, there, { give, stays: (reason) => stays.set('status', reason) })

  const waits: string[] = []
  const free: string[] = []
  const other = (e: Event) => ((e.new ?? e.old) as { waitsFor?: string } | null)?.waitsFor
  for (const key of new Set(of('dependencies').flatMap((e) => (e.isOwn ? (other(e) ?? []) : [])))) {
    const about = of('dependencies').filter((e) => other(e) === key)
    const run = lastRun(about)!
    const didWait = run.first.old !== null
    // added and taken off again, by whomever
    if (didWait === (about.at(-1)!.new !== null)) continue
    if (run.isChanged) stays.set('dependencies', 'used')
    else (didWait ? waits : free).push(key)
  }
  if (waits.length + free.length > 0) back.push('dependencies')

  if (back.length === 0 && stays.size === 0) return null
  return {
    row,
    view: { id: row.id, key: keyOf(row), title: row.title, back, stays: [...stays.keys()], ...(stays.size > 0 ? { reason: [...stays.values()][0]! } : {}) },
    patch,
    waits,
    free,
  }
}

/** The status with the project's own status and the reason of Blocked, which are one thing to who looks at the item. */
function planOfStatus(row: WorkItemRow, events: readonly Event[], there: There, say: { give(field: WorkItemField, part: ItemPatch): void; stays(reason: ProgramWorkReason): void }): void {
  const list = events.filter((e) => e.field === 'status' || e.field === 'customStatus' || e.field === 'blockedReason')
  if (!list.some((e) => e.isOwn)) return
  const runOf = (field: string) => lastRun(list.filter((e) => e.field === field))?.first
  const status = runOf('status')
  const own = runOf('customStatus')
  const reason = runOf('blockedReason')
  const was = (status ? status.old : row.status) as WorkItemRow['status']
  const wasOwn = own ? idOf(own.old) : (row.statusId ?? null)
  const why = was === 'blocked' ? (((reason ? reason.old : row.blockedReason) as string | null) ?? null) : null
  if (was === row.status && why === row.blockedReason && (!own || wasOwn === (row.statusId ?? null))) return
  if (lastRun(list)!.isChanged) return say.stays('used')
  // the reason of a blocked item goes with it: without one it cannot be blocked again
  if (was === 'blocked' && !why) return say.stays('gone')
  const statusId = wasOwn && there.statuses.get(wasOwn) === was ? wasOwn : undefined
  say.give('status', {
    status: was,
    ...(statusId ? { statusId } : {}),
    ...(why ? { blockedReason: why } : {}),
    // nobody becomes the one who works on it by taking something back
    ...(was === 'in_progress' ? { assigneeId: row.assigneeId } : {}),
  })
}

interface Planned {
  piece: Piece
  /** Items that were there before the program. */
  changed: Plan[]
  /** Items that it made. */
  made: Array<{ row: WorkItemRow; view: ProgramWorkItem }>
  more: boolean
}

export interface TakesBack {
  /** They may delete work items (`specs.workItem.delete`). */
  mayDelete: boolean
  userId: string
}

async function planOf(tx: OrgTx, projectId: string, entryId: string, who: TakesBack, opts: { now: number; until?: Date; lock?: boolean }): Promise<Planned> {
  const whole = await pieceOf(tx, projectId, entryId, opts.now)
  const piece = opts.until && opts.until < whole.until ? { ...whole, until: opts.until } : whole
  const touched = await tx.named('specs.program_work.items')<{ id: string; isMade: boolean }>`
    select e.item_id as id, bool_or(e.field = 'created') as "isMade" from work_item_events e
    where e.org_id = ${tx.orgId} and e.project_id = ${projectId} and e.source = ${piece.source} and e.source_ref is not distinct from ${piece.ref}
      and e.actor_user_id is not distinct from ${piece.userId}::uuid and e.at between ${piece.from} and ${piece.until}
    group by e.item_id order by max(e.at) desc, e.item_id desc limit ${PROGRAM_WORK_LIMITS.items + 1}`
  const some = touched.slice(0, PROGRAM_WORK_LIMITS.items)
  const rows = new Map<string, WorkItemRow>()
  // in one order, so that two people who take things back do not wait for each other
  for (const { id } of [...some].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const row = await readItem(tx, id, opts.lock ? { forUpdate: true } : {})
    if (row) rows.set(id, row)
  }
  const events = await eventsSince(tx, [...rows.keys()], piece)
  const there = await whatIsThere(tx, projectId, events.values())

  const changed: Plan[] = []
  for (const { id, isMade } of some) {
    const row = rows.get(id)
    if (!row || isMade) continue
    const plan = planOfChanges(row, events.get(id) ?? [], there)
    if (plan) changed.push(plan)
  }

  const madeRows = some.flatMap(({ id, isMade }) => {
    const row = isMade ? rows.get(id) : undefined
    // canceled is as gone as an item of a spec can be
    return row && row.status !== 'canceled' ? [row] : []
  })
  const stay = await madeThatStay(tx, madeRows, changed, piece)
  const made = madeRows.map((row) => {
    const goes = row.specId || !(who.mayDelete || piece.userId === who.userId) ? ('canceled' as const) : ('deleted' as const)
    const view: ProgramWorkItem = { id: row.id, key: keyOf(row), title: row.title, made: stay.has(row.id) ? 'stays' : goes, back: [], stays: [], ...(stay.has(row.id) ? { reason: 'used' as const } : {}) }
    return { row, view }
  })
  return { piece, changed, made, more: touched.length > PROGRAM_WORK_LIMITS.items }
}

/** Of the items that the program made, those that somebody works with, and those that one of them needs: its parent, and what it waits for. */
async function madeThatStay(tx: OrgTx, made: readonly WorkItemRow[], changed: readonly Plan[], piece: Piece): Promise<ReadonlySet<string>> {
  if (made.length === 0) return new Set()
  const ids = made.map((r) => r.id)
  const stay = await itemsInUse(tx, ids, piece.until, null, ownOf(piece))
  const freed = new Set(changed.flatMap((p) => p.free.map((key) => `${p.row.id}:${key}`)))
  const keys = new Map(made.map((r) => [r.id, keyOf(r)]))
  const movedAway = new Set(changed.flatMap((p) => ('parent' in p.patch ? [p.row.id] : [])))
  const needs = await forNobody(
    tx,
    () => tx.named('specs.program_work.needs')<{ who: string; what: string; isParent: boolean }>`
      select w.id as who, w.parent_id as what, true as "isParent" from work_items w where w.org_id = ${tx.orgId} and w.parent_id = any(array(select unnest(${uuidArray(ids)}::uuid[])))
      union all
      select d.item_id, d.waits_for_id, false from work_item_dependencies d where d.org_id = ${tx.orgId} and d.waits_for_id = any(array(select unnest(${uuidArray(ids)}::uuid[])))`,
  )
  const isMade = new Set(ids)
  const open = needs.filter((n) => !(n.isParent ? movedAway.has(n.who) : freed.has(`${n.who}:${keys.get(n.what)}`)))
  for (const n of open) if (!isMade.has(n.who)) stay.add(n.what)
  // whoever stays keeps what it needs, and that what it needs
  for (let size = -1; size !== stay.size; ) {
    size = stay.size
    for (const n of open) if (stay.has(n.who)) stay.add(n.what)
  }
  return stay
}

function answerOf({ piece, changed, made, more }: Planned): ProgramWork {
  const items = [...changed.map((p) => p.view), ...made.map((m) => m.view)].sort((a, b) => a.key.localeCompare(b.key, 'en', { numeric: true }))
  return {
    source: piece.source,
    programName: piece.source === 'agent' ? null : piece.ref,
    userId: piece.userId,
    userName: piece.userName?.slice(0, 200) ?? null,
    from: piece.from.toISOString(),
    until: piece.until.toISOString(),
    items,
    more,
  }
}

/** What would go back and what would stay, if the person took the piece of work back now. */
export async function readProgramWork(tx: OrgTx, projectId: string, entryId: string, who: TakesBack, now: number): Promise<ProgramWork> {
  return answerOf(await planOf(tx, projectId, entryId, who, { now }))
}

/** Takes the piece of work back, up to `until`, and says what went back and what stayed. */
export async function takeProgramWorkBack(tx: OrgTx, c: WorkItemsContext, actor: WorkItemActor, projectId: string, entryId: string, who: TakesBack, until: Date): Promise<ProgramWork> {
  const planned = await planOf(tx, projectId, entryId, who, { now: c.now(), until, lock: true })
  // whoever has forty of the items hears of it once
  const together = c.notifier ? tellTogether(c.notifier, ['itemKey']) : null
  const one = together ? { ...c, notifier: together.notifier } : c
  for (const plan of planned.changed) await giveBack(tx, one, actor, plan)
  for (const m of planned.made) {
    if (m.view.made === 'deleted') await deleteWorkItem(tx, one, actor, m.row.id, { withLinks: true })
    else if (m.view.made === 'canceled') await cancelWorkItem(tx, one, actor, m.row.id)
  }
  await together?.send(tx)
  const answer = answerOf(planned)
  const gone = answer.items.filter((i) => i.made ? i.made !== 'stays' : i.back.length > 0).length
  if (gone > 0) {
    await recordSpecsEvent(tx, c, {
      projectId,
      verb: 'specs.work_items.taken_back',
      objectType: 'spec_project',
      objectId: projectId,
      eventType: 'work_items.bulk_updated',
      ...eventActor(actor),
      data: { count: gone, stayed: answer.items.filter((i) => i.made === 'stays' || i.stays.length > 0).length, from_source: planned.piece.source, ...(planned.piece.userId ? { from_user_id: planned.piece.userId } : {}),
        // which piece of work it was: the page says there that it was taken back
        work_from: answer.from, work_until: answer.until, ...(planned.more ? { more: true as const } : {}) },
      meta: actor.meta,
    })
  }
  return answer
}

/** One item: all of it together, and one by one when something of it is refused, so that the rest goes back all the same. */
async function giveBack(tx: OrgTx, c: WorkItemsContext, actor: WorkItemActor, plan: Plan): Promise<void> {
  const refused = new Set<WorkItemField>()
  const tries = async (run: () => Promise<unknown>): Promise<boolean> => {
    try {
      await run()
      return true
    } catch (err) {
      // refused before anything was written: they left the project, an agent holds the item, a loop
      if (!(err instanceof ApiError)) throw err
      return false
    }
  }
  if (Object.keys(plan.patch).length > 0 && !(await tries(() => updateWorkItem(tx, c, actor, plan.row.id, plan.patch)))) {
    for (const field of plan.view.back) {
      const part = partOf(plan.patch, field)
      if (part && !(await tries(() => updateWorkItem(tx, c, actor, plan.row.id, part)))) refused.add(field)
    }
  }
  for (const key of plan.free) if (!(await tries(() => removeDependency(tx, c, actor, plan.row.id, key)))) refused.add('dependencies')
  for (const key of plan.waits) if (!(await tries(() => addDependency(tx, c, actor, plan.row.id, key)))) refused.add('dependencies')
  if (refused.size === 0) return
  plan.view = { ...plan.view, back: plan.view.back.filter((f) => !refused.has(f)), stays: [...plan.view.stays, ...refused], reason: plan.view.reason ?? 'gone' }
}

/** What of a patch belongs to one field. */
function partOf(patch: ItemPatch, field: WorkItemField): ItemPatch | null {
  if (field === 'dependencies') return null
  if (field === 'purpose' || field === 'acceptance' || field === 'outOfScope') return { description: { [field]: patch.description?.[field] } }
  if (field === 'status') {
    const { status, statusId, blockedReason } = patch
    return { status, ...(statusId ? { statusId } : {}), ...(blockedReason ? { blockedReason } : {}), ...(status === 'in_progress' ? { assigneeId: patch.assigneeId } : {}) } as ItemPatch
  }
  const key = field === 'assignee' ? 'assigneeId' : field === 'phase' ? 'phaseId' : field
  return { [key]: patch[key as keyof ItemPatch] } as ItemPatch
}
