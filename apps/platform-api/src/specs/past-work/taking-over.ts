/**
 * PAS-2: the past work of a project becomes phases and work items with the state Done, in one press, and goes away again in one
 * (docs/specs/work-items.md#the-work-that-is-already-done).
 *
 * - All of it is one transaction with a few statements for a thousand items each, so it happens whole or not at all, and once: what is
 *   a work item already is left alone. The next reading's items are taken over with the next press.
 * - An item has its real days, the mark `fromPast`, and links to its feature, its requirement, its pull requests, commits and tickets.
 * - **Nobody hears of it:** it writes one entry about all of them (`specs.past_work.changed`), and none for each item. Notifications,
 *   automations, webhooks and trackers all follow the entries of single items, so there is nothing for them to follow; the pairing with
 *   tickets leaves items from the past out (trackers/sync/store.ts).
 * - Taking back deletes what nobody touched since. What somebody changed or wrote on stays, until somebody who may delete work items says that it goes
 *   too. What somebody works on again is work of today (the trigger of migration 0598) and always stays.
 */
import type { OrgTx } from '@nexgile/db'
import { normalizeExternalUrl, PULL_REQUEST_HOSTS, VIEW_LIMITS, workItemKey } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { escapeMarkdown } from '../github/comment.ts'
import { commitPage, pullRequestPage } from '../repo-sync/host-pages.ts'
import { getProject, touchProject, type SpecsChangeActor } from '../store.ts'
import { DEFAULT_WORK_ITEM_LIMITS, sectionThatFits, uuidArray } from '../work-items/rules.ts'
import { deleteWorkItem, type WorkItemsContext } from '../work-items/service.ts'
import { isWorking, refused } from './correct.ts'
import { said } from './events.ts'
import { filesOfItems, SEEN_ITEMS } from './reads.ts'
import { requirementFor, requirementsOf } from './requirements.ts'
import { addressesOf, type HostPlace, type PastWorkRow, type SourceKind, type Visible } from './store.ts'

/** Items in one statement. */
const AT_ONCE = 1_000
/** Links of one item: an item takes 50, and somebody may want to add some. */
const REQUESTS = 30
const OTHERS = 15
/** Sources that the text of an item names. */
const NAMED = 30

const inParts = <T>(rows: readonly T[]): T[][] => Array.from({ length: Math.ceil(rows.length / AT_ONCE) }, (_, i) => rows.slice(i * AT_ONCE, (i + 1) * AT_ONCE))
const limitReached = (limit: string, max: number) => new ApiError('limit_reached', `The limit ${limit} (${max}) is reached.`, { details: { limit, max } })

export interface Taken {
  items: number
  phases: number
  kept: number
}

interface ItemToTake {
  id: string
  title: string
  phaseId: string | null
  featureId: string | null
  from: Date
  to: Date
}
interface SourceToLink {
  itemId: string
  kind: SourceKind
  sha: string | null
  number: number | null
  name: string | null
  title: string
  at: Date
  url: string | null
  connectionId: string | null
}

/** `2024-03-31` of a moment, where the person is. */
function daysIn(tz: string): (at: Date) => string {
  const format = new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' })
  return (at) => {
    const part = new Map(format.formatToParts(at).map((p) => [p.type, p.value]))
    return `${part.get('year')!.padStart(4, '0')}-${part.get('month')}-${part.get('day')}`
  }
}

// ---- phases ----

interface PlannedPhase {
  id: string
  name: string
  fromPast: boolean
  startDate: string | null
}
export interface PastPhase {
  /** The phase of the reading. */
  id: string
  name: string
  startDate: string
  targetDate: string
}

/**
 * Where new phases from the past stand among those of the project: in the order of their days, each behind the last one from the past that
 * began before it, and before everything that is planned here. A name that is taken gets its year. The order that people gave the others stays. Pure.
 */
export function arranged(there: readonly PlannedPhase[], news: readonly PastPhase[], newId: () => string = () => Bun.randomUUIDv7()): { order: string[]; made: Array<PastPhase & { phaseId: string }> } {
  const order = [...there]
  const names = new Set(there.map((p) => p.name.toLowerCase()))
  const made: Array<PastPhase & { phaseId: string }> = []
  for (const p of [...news].sort((a, b) => (a.startDate < b.startDate ? -1 : a.startDate > b.startDate ? 1 : 0))) {
    const year = p.startDate.slice(0, 4)
    let name = p.name
    for (let n = 1; names.has(name.toLowerCase()); n++) {
      const end = n === 1 ? ` (${year})` : ` (${year}, ${n})`
      name = `${[...p.name].slice(0, VIEW_LIMITS.phaseNameChars - end.length).join('').trimEnd()}${end}`
    }
    names.add(name.toLowerCase())
    const phaseId = newId()
    const before = order.findLastIndex((o) => o.fromPast && (o.startDate ?? '') <= p.startDate)
    const first = order.findIndex((o) => o.fromPast)
    order.splice(before >= 0 ? before + 1 : Math.max(first, 0), 0, { id: phaseId, name, fromPast: true, startDate: p.startDate })
    made.push({ ...p, name, phaseId })
  }
  return { order: order.map((o) => o.id), made }
}

async function lockPhases(tx: OrgTx, projectId: string): Promise<void> {
  await tx.named('specs.phases.lock')`select pg_advisory_xact_lock(hashtextextended(${`spec_project_phases:${projectId}`}, 0))`
}

/** The project's phase for each phase of the reading that these items are in. */
async function phasesFor(tx: OrgTx, past: PastWorkRow, actor: SpecsChangeActor, items: readonly ItemToTake[], dayOf: (at: Date) => string, at: Date): Promise<{ of: Map<string, string>; made: number }> {
  const inPhase = Map.groupBy(items.filter((i) => i.phaseId !== null), (i) => i.phaseId!)
  if (inPhase.size === 0) return { of: new Map(), made: 0 }
  const rows = await tx.named('specs.past_work.phases_to_take')<{ id: string; name: string; madePhaseId: string | null }>`
    select id, name, made_phase_id as "madePhaseId" from past_work_phases where org_id = ${tx.orgId} and past_work_id = ${past.id} and id = any(${uuidArray([...inPhase.keys()])}::uuid[])`
  const spans = rows.map((r) => {
    const days = inPhase.get(r.id)!.flatMap((i) => [i.from, i.to]).map(dayOf).sort()
    return { ...r, startDate: days[0]!, targetDate: days.at(-1)! }
  })
  const there = await tx.named('specs.past_work.phases_there')<PlannedPhase>`
    select id, name, from_past as "fromPast", start_date::text as "startDate" from spec_project_phases where org_id = ${tx.orgId} and project_id = ${past.projectId} order by position, created_at, id`
  const again = spans.filter((s) => s.madePhaseId !== null)
  const { order, made } = arranged(there, spans.filter((s) => s.madePhaseId === null))
  if (there.filter((p) => p.fromPast).length + made.length > VIEW_LIMITS.phasesPerProject) throw limitReached('phases_per_project', VIEW_LIMITS.phasesPerProject)
  if (made.length > 0) {
    await tx.named('specs.past_work.phases_make')`
      insert into spec_project_phases (id, org_id, project_id, name, position, start_date, target_date, from_past, created_by, created_at, updated_at)
      select w."phaseId", ${tx.orgId}, ${past.projectId}, w.name, 0, w."startDate", w."targetDate", true, ${actor.userId}, ${at}, ${at}
      from jsonb_to_recordset((${{ v: made }}::jsonb) -> 'v') as w("phaseId" uuid, name text, "startDate" date, "targetDate" date)`
    await writeOrder(tx, order)
    await tx.named('specs.past_work.phases_made')`
      update past_work_phases p set made_phase_id = w."phaseId" from jsonb_to_recordset((${{ v: made }}::jsonb) -> 'v') as w(id uuid, "phaseId" uuid) where p.org_id = ${tx.orgId} and p.id = w.id`
  }
  // one that nobody changed since goes as far as its items; `updated_at` stays, because nobody changed it now either
  if (again.length > 0)
    await tx.named('specs.past_work.phases_widen')`
      update spec_project_phases p set start_date = least(p.start_date, w."startDate"), target_date = greatest(p.target_date, w."targetDate")
      from jsonb_to_recordset((${{ v: again }}::jsonb) -> 'v') as w("madePhaseId" uuid, "startDate" date, "targetDate" date) where p.org_id = ${tx.orgId} and p.id = w."madePhaseId" and p.from_past and p.updated_at = p.created_at`
  return { of: new Map([...again.map((s) => [s.id, s.madePhaseId!] as const), ...made.map((m) => [m.id, m.phaseId] as const)]), made: made.length }
}

async function writeOrder(tx: OrgTx, order: readonly string[]): Promise<void> {
  await tx.named('specs.past_work.phases_order')`
    update spec_project_phases p set position = w.nth - 1 from unnest(${uuidArray(order)}::uuid[]) with ordinality as w(id, nth) where p.org_id = ${tx.orgId} and p.id = w.id and p.position <> w.nth - 1`
}

// ---- items ----

/** The links of an item: its pull requests as merged ones of their host, its commits and tickets as addresses. */
export function linksOf(sources: readonly SourceToLink[], addresses: ReadonlyMap<string, HostPlace>): Array<{ kind: 'pull_request' | 'external'; ref: Record<string, unknown> }> {
  const requests: Array<{ kind: 'pull_request'; ref: Record<string, unknown> }> = []
  const others = new Map<string, { kind: 'external'; ref: Record<string, unknown> }>()
  for (const s of sources) {
    const host = s.connectionId === null ? undefined : addresses.get(s.connectionId)
    const provider = host && (PULL_REQUEST_HOSTS as readonly string[]).includes(host.provider ?? '') ? host.provider : null
    const page = s.url ?? (!host ? null : s.kind === 'merge' && s.number !== null ? pullRequestPage(host, s.number) : s.sha !== null ? commitPage(host, s.sha) : null)
    if (s.kind === 'merge' && s.number !== null && provider && page && page.length <= 2_048) {
      const at = s.at.toISOString()
      const known = requests.some((r) => r.ref.repo === host!.fullName && r.ref.number === s.number)
      if (!known && requests.length < REQUESTS)
        requests.push({
          kind: 'pull_request',
          ref: { ...(provider === 'github' ? {} : { provider }), repo: host!.fullName, number: s.number, url: page, title: s.title || null, state: 'merged', checks: null, review: null, headRef: null, author: null, updatedAt: at, mergedAt: at, staleSince: null },
        })
      continue
    }
    const url = page && normalizeExternalUrl(page)
    if (!url || url.length > 2_048 || others.has(url) || others.size >= OTHERS) continue
    others.set(url, { kind: 'external', ref: { url, title: `${s.name ?? s.sha?.slice(0, 7) ?? ''} ${s.title}`.trim().slice(0, 200).toWellFormed() || null } })
  }
  return [...requests, ...others.values()]
}

/** What an item says: the names and titles of its sources, as they were read. */
export const purposeOf = (sources: readonly SourceToLink[]) =>
  sectionThatFits(sources.slice(0, NAMED).map((s) => `- ${escapeMarkdown(`${s.name ?? s.sha?.slice(0, 7) ?? ''}${s.title ? `: ${s.title}` : ''}`)}`).join('\n'))

/** Makes phases and work items of all that the person sees and that is not one yet. */
export async function takeOver(tx: OrgTx, c: WorkItemsContext, actor: SpecsChangeActor, past: PastWorkRow, visible: Visible, tz: string): Promise<Taken> {
  if (isWorking(past)) throw refused('reading_state', 'The history of the code is being read. Stop it first, or wait until it is done.', { state: past.state })
  // whoever makes an item or copies the project at this moment waits, so the count of its items is exact
  const project = await getProject(tx, past.projectId, { forUpdate: true })
  if (!project) throw new ApiError('not_found')
  const at = new Date(c.now())
  const dayOf = daysIn(tz)
  const items = await tx.named('specs.past_work.items_to_take')<ItemToTake>`
    select v.id, v.title, v.phase_id as "phaseId", v.feature_id as "featureId", v.from_at as "from", v.to_at as "to" from ${SEEN_ITEMS(tx, past.id, visible)} v
    where not v.taken_out and v.work_item_id is null order by v.to_at, v.id`
  await lockPhases(tx, past.projectId)
  const { of: phaseOf, made } = await phasesFor(tx, past, actor, items, dayOf, at)
  const moved = await intoPhases(tx, past, at)
  if (items.length === 0) {
    if (moved > 0) await touchProject(tx, past.projectId, at)
    return { items: 0, phases: made, kept: 0 }
  }

  const [taken] = await tx.named('specs.past_work.numbers_take')<{ next: number }>`
    update spec_projects set next_item_number = next_item_number + ${items.length} where org_id = ${tx.orgId} and id = ${past.projectId} returning next_item_number as next`
  // the past has room of its own: it takes none away from the work of today, and today's none from it
  const [there] = await tx.named('specs.past_work.items_there')<{ n: number }>`select count(*)::int as n from work_items where org_id = ${tx.orgId} and project_id = ${past.projectId} and from_past`
  const max = c.workItemLimits?.itemsPerProject ?? DEFAULT_WORK_ITEM_LIMITS.itemsPerProject
  if (there!.n + items.length > max) {
    c.onLimit?.('work_items_per_project')
    throw limitReached('work_items_per_project', max)
  }
  const first = taken!.next - items.length
  const addresses = await addressesOf(tx, past.id)
  const requirements = await requirementsOf(tx, items.flatMap((i) => i.featureId ?? []))
  for (const [nth, part] of inParts(items).entries()) {
    const ids = part.map((i) => i.id)
    const sources = Map.groupBy(await sourcesToLink(tx, ids), (s) => s.itemId)
    const files = requirements.size === 0 ? new Map<string, string[]>() : await filesOfItems(tx, ids)
    const rows = part.map((i, n) => {
      const of = sources.get(i.id) ?? []
      const requirement = i.featureId === null ? null : requirementFor({ title: i.title, files: files.get(i.id) ?? [] }, requirements.get(i.featureId) ?? [])
      const number = first + nth * AT_ONCE + n
      return {
        id: Bun.randomUUIDv7(),
        past: i.id,
        number,
        title: i.title,
        phase: i.phaseId === null ? null : (phaseOf.get(i.phaseId) ?? null),
        start: dayOf(i.from),
        due: dayOf(i.to),
        purpose: purposeOf(of),
        requirements: requirement?.ref && requirement.ref.length <= 32 ? [requirement.ref] : [],
        feature: i.featureId,
        links: linksOf(of, addresses).map((l) => ({ id: Bun.randomUUIDv7(), ...l })),
        context: Bun.randomUUIDv7(),
        event: Bun.randomUUIDv7(),
        made: { key: workItemKey(project.key, number), title: i.title, status: 'done' },
      }
    })
    const given = { v: rows }
    await tx.named('specs.past_work.items_make')`
      insert into work_items (id, org_id, project_id, number, title, status, type, phase_id, start_date, due_date, purpose, requirement_ids, from_past, created_by, created_at, updated_at)
      select w.id, ${tx.orgId}, ${past.projectId}, w.number, w.title, 'done', 'feature', w.phase, w.start, w.due, w.purpose, array(select jsonb_array_elements_text(w.requirements)), true, ${actor.userId}, ${at}, ${at}
      from jsonb_to_recordset((${given}::jsonb) -> 'v') as w(id uuid, number int, title text, phase uuid, start date, due date, purpose text, requirements jsonb)`
    await tx.named('specs.past_work.links_make')`
      insert into work_item_links (id, org_id, project_id, item_id, kind, ref, origin, created_by, created_at)
      select (l->>'id')::uuid, ${tx.orgId}, ${past.projectId}, w.id, l->>'kind', l->'ref', 'manual', ${actor.userId}, ${at}
      from jsonb_to_recordset((${given}::jsonb) -> 'v') as w(id uuid, links jsonb) cross join lateral jsonb_array_elements(w.links) as l on conflict do nothing`
    await tx.named('specs.past_work.context_make')`
      insert into work_item_context_links (id, org_id, project_id, item_id, kind, document_id, created_by)
      select w.context, ${tx.orgId}, ${past.projectId}, w.id, 'document', w.feature, ${actor.userId} from jsonb_to_recordset((${given}::jsonb) -> 'v') as w(id uuid, context uuid, feature uuid) where w.feature is not null`
    await tx.named('specs.past_work.events_make')`
      insert into work_item_events (id, org_id, project_id, item_id, actor_user_id, source, field, old, new, at)
      select w.event, ${tx.orgId}, ${past.projectId}, w.id, ${actor.userId}, 'person', 'created', null, w.made, ${at} from jsonb_to_recordset((${given}::jsonb) -> 'v') as w(id uuid, event uuid, made jsonb)`
    await tx.named('specs.past_work.items_taken')`
      update past_work_items i set taken_over_at = ${at}, work_item_id = w.id from jsonb_to_recordset((${given}::jsonb) -> 'v') as w(id uuid, past uuid) where i.org_id = ${tx.orgId} and i.id = w.past`
  }
  await said(tx, c, actor, past, 'taken_over', { items: items.length, phases: made })
  await touchProject(tx, past.projectId, at)
  return { items: items.length, phases: made, kept: 0 }
}

/** The sources of these items, those that say most first. */
async function sourcesToLink(tx: OrgTx, itemIds: readonly string[]): Promise<SourceToLink[]> {
  return tx.named('specs.past_work.sources_to_link')<SourceToLink>`
    select * from (
      select s.item_id as "itemId", s.kind, s.sha, s.request_number as number, s.name, s.title, s.at, s.url, x.repository_id as "connectionId",
        row_number() over (partition by s.item_id order by (case when s.kind = 'merge' and s.name is not null then 0 when s.kind <> 'ticket' then 1 else 2 end), s.at, s.id) as nth
      from past_work_sources s left join past_work_repositories x on x.org_id = s.org_id and x.id = s.past_work_repository_id
      where s.org_id = ${tx.orgId} and s.item_id = any(${uuidArray(itemIds)}::uuid[])) o where o.nth <= 200 order by o."itemId", o.nth`
}

/** Items that were taken over before the reading had phases go into them now, but for those that somebody changed. */
async function intoPhases(tx: OrgTx, past: PastWorkRow, at: Date): Promise<number> {
  // each table is read once and by ids: joined, PostgreSQL looked for each item among all work items of the organisation while it had no numbers of them
  const taken = await tx.named('specs.past_work.items_in_phases')<{ id: string; phaseId: string }>`
    select work_item_id as id, phase_id as "phaseId" from past_work_items where org_id = ${tx.orgId} and past_work_id = ${past.id} and work_item_id is not null and phase_id is not null`
  if (taken.length === 0) return 0
  const without = await tx.named('specs.past_work.items_without_phase')<{ id: string }>`
    select id from work_items where org_id = ${tx.orgId} and id = any(${uuidArray(taken.map((i) => i.id))}::uuid[]) and phase_id is null and from_past and version = 1`
  const wanted = new Set(without.map((i) => i.id))
  const phases = await tx.named('specs.past_work.phases_that_are_made')<{ id: string; made: string }>`
    select id, made_phase_id as made from past_work_phases where org_id = ${tx.orgId} and past_work_id = ${past.id} and made_phase_id is not null`
  let moved = 0
  for (const phase of phases) {
    const ids = taken.filter((i) => i.phaseId === phase.id && wanted.has(i.id)).map((i) => i.id)
    if (ids.length === 0) continue
    moved += (await tx.named('specs.past_work.items_into_phases')<{ id: string }>`
      update work_items set phase_id = ${phase.made}, updated_at = ${at} where org_id = ${tx.orgId} and id = any(${uuidArray(ids)}::uuid[]) and phase_id is null and from_past and version = 1 returning id`).length
  }
  return moved
}

// ---- taking back ----

/** The work items of the past work that the person sees. The ids first: PostgreSQL has no numbers of rows that were just made, and would look for each one in the whole list again. */
async function workOf(tx: OrgTx, pastWorkId: string, visible: Visible): Promise<string[]> {
  const rows = await tx.named('specs.past_work.items_that_are_work')<{ id: string }>`select v.work_item_id as id from ${SEEN_ITEMS(tx, pastWorkId, visible)} v where v.work_item_id is not null`
  return rows.map((r) => r.id)
}
/** Somebody changed the work item `w`, one of `ids`, or wrote on it, or something hangs on it. Links, ticks and phases all leave a row in its history. */
const CHANGED = (tx: OrgTx, ids: readonly string[]) => tx.fragment`
  (w.version > 1 or not w.from_past
   or exists (select 1 from work_item_events e where e.org_id = w.org_id and e.item_id = w.id and e.field <> 'created')
   or exists (select 1 from work_item_comments m where m.org_id = w.org_id and m.item_id = w.id)
   or w.id in (select b.parent_id from work_items b where b.org_id = ${tx.orgId} and b.parent_id = any(${uuidArray(ids)}::uuid[]))
   or exists (select 1 from work_item_dependencies d where d.org_id = w.org_id and (d.item_id = w.id or d.waits_for_id = w.id))
   or exists (select 1 from work_item_runs r where r.org_id = w.org_id and r.work_item_id = w.id))`

/** Work items from the past work that somebody changed or wrote on since, of those that the person sees. */
export async function changedSince(tx: OrgTx, pastWorkId: string, visible: Visible): Promise<number> {
  const ids = await workOf(tx, pastWorkId, visible)
  if (ids.length === 0) return 0
  const [row] = await tx.named('specs.past_work.changed_since')<{ n: number }>`
    select count(*)::int as n from work_items w where w.org_id = ${tx.orgId} and w.id = any(${uuidArray(ids)}::uuid[]) and ${CHANGED(tx, ids)}`
  return row!.n
}

/**
 * Deletes the work items and phases that were made of the past work; the proposal stays and can be taken over again. `changedToo`: also the ones
 * that somebody changed since, each with an entry of its own (the caller checked that this person may delete work items).
 */
export async function takeBack(tx: OrgTx, c: WorkItemsContext, actor: SpecsChangeActor, past: PastWorkRow, visible: Visible, changedToo: boolean): Promise<Taken> {
  if (!(await getProject(tx, past.projectId, { forUpdate: true }))) throw new ApiError('not_found')
  const at = new Date(c.now())
  await lockPhases(tx, past.projectId)
  const made = await workOf(tx, past.id, visible)
  // whoever writes on one of them at this moment is waited for, or waits. What they wrote is looked for afterwards: a statement that locks and looks at
  // once sees the comments and the links as they were before it waited, and would delete what somebody just wrote
  await tx.named('specs.past_work.items_lock')`select id from work_items where org_id = ${tx.orgId} and id = any(${uuidArray(made)}::uuid[]) order by id for update`
  const rows = await tx.named('specs.past_work.items_to_take_back')<{ id: string; fromPast: boolean; changed: boolean }>`
    select w.id, w.from_past as "fromPast", ${CHANGED(tx, made)} as changed from work_items w where w.org_id = ${tx.orgId} and w.id = any(${uuidArray(made)}::uuid[]) order by w.id`
  const goes = rows.filter((r) => !r.changed).map((r) => r.id)
  const others = changedToo ? rows.filter((r) => r.changed && r.fromPast).map((r) => r.id) : []
  // before they are deleted: a proposal whose work item somebody else deletes stays out (`taken_over_at` without one)
  for (const part of inParts([...goes, ...others]))
    await tx.named('specs.past_work.items_free')`update past_work_items set taken_over_at = null, work_item_id = null where org_id = ${tx.orgId} and work_item_id = any(${uuidArray(part)}::uuid[])`
  for (const part of inParts(goes)) await tx.named('specs.past_work.items_unmake')`delete from work_items where org_id = ${tx.orgId} and id = any(${uuidArray(part)}::uuid[])`
  for (const id of others) await deleteWorkItem(tx, c, actor, id, { withLinks: true })
  const phases = await tx.named('specs.past_work.phases_unmake')<{ id: string }>`
    delete from spec_project_phases p where p.org_id = ${tx.orgId} and p.project_id = ${past.projectId} and p.from_past and (${changedToo} or p.updated_at = p.created_at)
      and p.id in (select made_phase_id from past_work_phases where org_id = ${tx.orgId} and past_work_id = ${past.id} and made_phase_id is not null)
      and not exists (select 1 from work_items w where w.org_id = p.org_id and w.phase_id = p.id) returning p.id`
  if (phases.length > 0) {
    const left = await tx.named('specs.past_work.phases_left')<{ id: string }>`select id from spec_project_phases where org_id = ${tx.orgId} and project_id = ${past.projectId} order by position, created_at, id`
    await writeOrder(tx, left.map((p) => p.id))
  }
  const items = goes.length + others.length
  if (items + phases.length > 0) {
    await said(tx, c, actor, past, 'taken_back', { items, phases: phases.length })
    await touchProject(tx, past.projectId, at)
  }
  return { items, phases: phases.length, kept: rows.length - items }
}
