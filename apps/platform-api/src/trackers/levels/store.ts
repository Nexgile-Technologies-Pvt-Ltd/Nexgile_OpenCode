/**
 * The rows of the levels: the tickets of a spec and of its requirements (`plan_tickets`), and what a person asked for last
 * (`plan_ticket_runs`); and the whole plan of a spec with the tickets that are there (`levelsOf`). Nothing here calls the
 * tracker.
 */
import type { OrgTx } from '@nexgile/db'
import type { MakePlanTicketsBody, PlanTicketRunState, PlanTicketTypes, TicketFieldValues, TicketLevel, TrackerCategory, WorkItemTicket } from '@nexgile/platform-client'
import { parseRequirementsMd } from '@nexgile/spec-model/ears'
import { requirementItemsOf } from '@nexgile/spec-model/requirement-changes'
import { keyOf, readItemsByIds, ticketJson } from '../../specs/work-items/records.ts'
import { readWorkPlan } from '../../specs/work-items/plan.ts'
import { EARLIER_MS, isUnsure, makingsOf, titleDigest } from '../send/making.ts'
import type { PairToSend } from '../send/store.ts'
import { ticketAddress } from '../client.ts'
import { ticketLinks } from '../groups.ts'
import type { TrackerRow } from '../store.ts'
import type { Known } from '../sync/rules.ts'
import { changedTurn } from '../sync/store.ts'
import { commonParent, EPIC, epicText, rowsOfStories, storyText, type LevelsHere, type StoryHere, type TaskHere } from './rules.ts'

// ── the tickets of a spec and its requirements ───────────────────────────────

export interface PlanTicketRow {
  id: string
  level: 'epic' | 'story'
  /** The requirement and its title when it was asked for or sent last; empty for the epic. */
  storyId: string
  title: string
  askedAt: Date
  askedTitle: string
  /** Null: the tracker was asked, and nobody heard its answer yet. */
  externalId: string | null
  key: string | null
  /** The copy says that the ticket is not there any more. */
  gone: boolean
}

export const planTicketsOf = (tx: OrgTx, trackerId: string, specId: string) => tx.named('trackers.levels.tickets')<PlanTicketRow>`
  select t.id, t.level, t.story_id as "storyId", t.title, t.asked_at as "askedAt", t.asked_title as "askedTitle", t.external_id::text as "externalId", coalesce(i.key, t.key) as key, coalesce(i.state = 'gone', false) as gone
  from plan_tickets t left join tracker_items i on i.org_id = t.org_id and i.tracker_id = t.tracker_id and i.external_id = t.external_id
  where t.org_id = ${tx.orgId} and t.tracker_id = ${trackerId} and t.spec_id = ${specId} order by t.asked_at, t.id`

/** Noted before the tracker is asked, in place of a row whose ticket is gone or whose answer never came. */
export async function noteAsked(tx: OrgTx, of: { trackerId: string; specId: string; level: 'epic' | 'story'; storyId: string; title: string; ticketTitle: string; instead: string | null }, now: Date): Promise<string> {
  if (of.instead) await tx.named('trackers.levels.replace')`delete from plan_tickets where org_id = ${tx.orgId} and id = ${of.instead}`
  const id = Bun.randomUUIDv7()
  await tx.named('trackers.levels.asked')`
    insert into plan_tickets (id, org_id, tracker_id, spec_id, level, story_id, title, asked_at, asked_title)
    values (${id}, ${tx.orgId}, ${of.trackerId}, ${of.specId}, ${of.level}, ${of.storyId}, ${of.title}, ${now}, ${titleDigest(of.ticketTitle)})`
  return id
}
/** The tracker told which ticket it made; null: it made none. */
export async function noteAnswer(tx: OrgTx, id: string, ticket: { id: string; key: string } | null): Promise<void> {
  if (ticket) await tx.named('trackers.levels.made')`update plan_tickets set external_id = ${ticket.id}::text::bigint, key = ${ticket.key} where org_id = ${tx.orgId} and id = ${id}`
  else await tx.named('trackers.levels.not_made')`delete from plan_tickets where org_id = ${tx.orgId} and id = ${id} and external_id is null`
}

/** Tickets whose answer was lost, found by their title among those that were made since and that nothing here has. */
export async function findLost(tx: OrgTx, trackerId: string, specId: string): Promise<void> {
  for (const row of await planTicketsOf(tx, trackerId, specId)) {
    if (row.externalId !== null) continue
    const [ticket] = await tx.named('trackers.levels.find')<{ id: string; key: string }>`
      select i.external_id::text as id, i.key from tracker_items i
      where i.org_id = ${tx.orgId} and i.tracker_id = ${trackerId} and i.state = 'here' and i.created_on >= ${new Date(row.askedAt.getTime() - EARLIER_MS)} and encode(sha256(convert_to(i.title, 'UTF8')), 'hex') = ${row.askedTitle}
        and not exists (select 1 from tracker_links l where l.org_id = i.org_id and l.tracker_id = i.tracker_id and l.external_id = i.external_id)
        and not exists (select 1 from plan_tickets t where t.org_id = i.org_id and t.tracker_id = i.tracker_id and t.external_id = i.external_id)
      order by i.external_id limit 1`
    if (ticket) await noteAnswer(tx, row.id, ticket)
  }
}

/** Whether a ticket is one of a spec or a requirement, or may be one that is being made of them: it becomes no work item. */
export async function isOfPlan(tx: OrgTx, trackerId: string, externalId: string): Promise<boolean> {
  const [row] = await tx.named('trackers.levels.is_of_plan')<{ is: boolean }>`
    select exists (
      select 1 from plan_tickets t left join tracker_items i on i.org_id = t.org_id and i.tracker_id = t.tracker_id and i.external_id = ${externalId}::text::bigint
      where t.org_id = ${tx.orgId} and t.tracker_id = ${trackerId} and (t.external_id = ${externalId}::text::bigint
        or (t.external_id is null and i.created_on >= t.asked_at - interval '5 minutes' and encode(sha256(convert_to(i.title, 'UTF8')), 'hex') = t.asked_title))) as is`
  return row!.is
}

// ── what was asked for ───────────────────────────────────────────────────────

export interface Refusal {
  /** By which it is left out (`refOf`). */
  ref: string
  level: TicketLevel
  title: string
  words: string
}
export interface RunRow {
  types: PlanTicketTypes
  /** What the person said for the fields that the project there wants. */
  fields: TicketFieldValues
  state: 'making' | 'done' | 'stopped'
  askedBy: string | null
  askedByName: string | null
  askedAt: Date
  made: number
  refused: Refusal[]
  problem: string | null
  turnBy: string | null
  nextAt: Date | null
}

export async function runOf(tx: OrgTx, trackerId: string, specId: string, opts: { lock?: boolean } = {}): Promise<RunRow | null> {
  if (opts.lock) await tx.named('trackers.levels.run_lock')`select 1 from plan_ticket_runs where org_id = ${tx.orgId} and tracker_id = ${trackerId} and spec_id = ${specId} for no key update`
  const [row] = await tx.named('trackers.levels.run')<RunRow>`
    select r.types, r.fields, r.state, r.asked_by as "askedBy", left(u.display_name, 200) as "askedByName", r.asked_at as "askedAt", r.made, r.refused, r.problem, r.turn_by as "turnBy", r.next_at as "nextAt"
    from plan_ticket_runs r left join users u on u.id = r.asked_by where r.org_id = ${tx.orgId} and r.tracker_id = ${trackerId} and r.spec_id = ${specId}`
  return row ?? null
}

/** The types that were chosen last for any spec of a tracker's project. */
export async function lastTypes(tx: OrgTx, trackerId: string): Promise<PlanTicketTypes | null> {
  const [row] = await tx.named('trackers.levels.last_types')<{ types: PlanTicketTypes }>`
    select types from plan_ticket_runs where org_id = ${tx.orgId} and tracker_id = ${trackerId} order by asked_at desc limit 1`
  return row?.types ?? null
}

export async function askRun(tx: OrgTx, trackerId: string, specId: string, { types, fields = {} }: Pick<MakePlanTicketsBody, 'types' | 'fields'>, by: string, now: Date): Promise<void> {
  await tx.named('trackers.levels.ask')`
    insert into plan_ticket_runs (org_id, tracker_id, spec_id, types, fields, state, asked_by, asked_at) values (${tx.orgId}, ${trackerId}, ${specId}, ${JSON.stringify(types)}::text::jsonb, ${JSON.stringify(fields)}::text::jsonb, 'making', ${by}, ${now})
    on conflict (org_id, tracker_id, spec_id) do update set types = excluded.types, fields = excluded.fields, state = 'making', asked_by = excluded.asked_by, asked_at = excluded.asked_at, made = 0, refused = '[]'::jsonb, problem = null, turn_by = null, next_at = null`
}

/** A job that says nothing for so long is none any more. */
const TURN_MS = 3 * 60_000

/** Takes the turn for a spec: to make its tickets (`making`), or to tell those that are there what changed; false: it is another job's, or it is too early. */
export async function takeRun(tx: OrgTx, trackerId: string, specId: string, making: boolean, holder: string, now: Date): Promise<boolean> {
  const rows = await tx.named('trackers.levels.take')`
    update plan_ticket_runs set turn_by = ${holder}, next_at = ${new Date(now.getTime() + TURN_MS)}
    where org_id = ${tx.orgId} and tracker_id = ${trackerId} and spec_id = ${specId} and (state = 'making') = ${making} and (next_at is null or next_at <= ${now}) returning 1`
  return rows.length > 0
}
export async function keepRun(tx: OrgTx, trackerId: string, specId: string, holder: string, now: Date): Promise<boolean> {
  const rows = await tx.named('trackers.levels.keep')`
    update plan_ticket_runs set next_at = ${new Date(now.getTime() + TURN_MS)} where org_id = ${tx.orgId} and tracker_id = ${trackerId} and spec_id = ${specId} and turn_by = ${holder} returning 1`
  return rows.length > 0
}
/** A making that cannot start now, because a kill switch is off: the schedule tries it again. */
export async function postponeRun(tx: OrgTx, trackerId: string, specId: string, until: Date): Promise<void> {
  await tx.named('trackers.levels.postpone')`
    update plan_ticket_runs set next_at = ${until} where org_id = ${tx.orgId} and tracker_id = ${trackerId} and spec_id = ${specId} and state = 'making' and turn_by is null`
}
/** `problem` stays as it is when nothing is said of it. */
export async function endRun(tx: OrgTx, trackerId: string, specId: string, holder: string, end: { state?: RunRow['state']; nextAt?: Date | null; problem?: string | null; lookedAt?: Date }): Promise<boolean> {
  const rows = await tx.named('trackers.levels.end')`
    update plan_ticket_runs set turn_by = null, state = coalesce(${end.state ?? null}, state), next_at = ${end.nextAt ?? null}, problem = case when ${end.problem !== undefined} then ${end.problem ?? null} else problem end,
      looked_at = case when turn_by = ${holder} then coalesce(${end.lookedAt ?? null}, looked_at) end
    where org_id = ${tx.orgId} and tracker_id = ${trackerId} and spec_id = ${specId} and turn_by in (${holder}, ${changedTurn(holder)}) returning 1`
  return rows.length > 0
}
export async function countMade(tx: OrgTx, trackerId: string, specId: string, refusal: Refusal | null): Promise<void> {
  if (refusal) await tx.named('trackers.levels.refused')`update plan_ticket_runs set refused = refused || ${JSON.stringify([refusal])}::text::jsonb where org_id = ${tx.orgId} and tracker_id = ${trackerId} and spec_id = ${specId}`
  else await tx.named('trackers.levels.count')`update plan_ticket_runs set made = made + 1 where org_id = ${tx.orgId} and tracker_id = ${trackerId} and spec_id = ${specId}`
}
export const publicState = (run: RunRow): PlanTicketRunState => (run.state === 'making' && run.problem !== null ? 'waiting' : run.state)

// ── the plan with its tickets ────────────────────────────────────────────────

export interface SpecLevels extends LevelsHere {
  spec: { id: string; projectId: string; slug: string; title: string }
  /** The rows by which the tickets of the spec and its requirements are known, by `EPIC` and the requirement's id. */
  rows: Map<string, PlanTicketRow>
  epicText: string
  /** By the requirement's id. */
  storyTexts: Map<string, string>
}

interface PlaceRow {
  /** In capitals, to compare with. */
  key: string
  /** As the tracker writes it. */
  name: string
  id: string
  parentKey: string | null
  level: string | null
}

/** Null when the spec is gone. */
export async function levelsOf(tx: OrgTx, tracker: TrackerRow, specId: string, opts: { scope: boolean; now: Date; planUrl: (slug: string) => string }): Promise<SpecLevels | null> {
  const plan = await readWorkPlan(tx, specId, { scope: opts.scope })
  if (!plan) return null
  const documents = await tx.named('trackers.levels.documents')<{ kind: string; markdown: string }>`
    select kind, markdown from spec_documents where org_id = ${tx.orgId} and spec_id = ${specId} and kind in ('requirements', 'bugfix') and deleted_at is null order by created_at limit 1`
  const source = documents[0]
  const parsed = source?.kind === 'requirements' ? parseRequirementsMd(source.markdown) : null
  const requirements = new Map((source ? requirementItemsOf(source.markdown, source.kind) : []).map((r) => [r.id, r]))
  const url = opts.planUrl(plan.spec.slug)

  const all = [...plan.stories.flatMap((s) => s.tasks), ...plan.others].flatMap((t) => t.item ?? [])
  const items = new Map((await readItemsByIds(tx, all.map((i) => i.id))).map((i) => [i.id, i]))
  const making = await makingsOf(tx, tracker.id)
  // also a link that nobody made a pair of yet, because the two are not kept in step or were linked a moment ago
  const linked = new Map((await ticketLinks(tx, plan.spec.projectId, tracker.address)).map(({ item, name }) => [item, name]))
  /** The keys of the tickets in this project that the items have, by the item. */
  const own = new Map<string, string>()
  const taskOf = (id: string): TaskHere | null => {
    const item = items.get(id)
    if (!item) return null
    const key = keyOf(item)
    const link = linked.get(key)
    const pair = ticketJson(item)
    const ticket = pair ? { key: pair.key, url: pair.url } : link ? { key: link, url: ticketAddress(tracker.address, link) } : null
    const asked = making[id]
    if (item.ticket?.trackerId === tracker.id || (!pair && link)) own.set(id, ticket!.key.toUpperCase())
    return { itemId: id, key, title: item.title, type: item.type, status: item.status, ticket, lost: !ticket && asked !== undefined && (asked.ticket !== undefined || isUnsure(new Date(asked.at), tracker, opts.now)) }
  }
  const tasksOf = (tasks: (typeof plan)['others']) => tasks.flatMap((t) => (t.item ? (taskOf(t.item.id) ?? []) : []))

  const kept = await planTicketsOf(tx, tracker.id, specId)
  const rows = new Map<string, PlanTicketRow>(rowsOfStories(kept.filter((r) => r.level === 'story'), plan.stories))
  const epicRow = kept.find((r) => r.level === 'epic')
  const here = (row: PlanTicketRow | undefined) => (row?.externalId && !row.gone ? { id: row.externalId, key: row.key! } : null)
  const lost = (row: PlanTicketRow | undefined) => row !== undefined && row.externalId === null && isUnsure(row.askedAt, tracker, opts.now)
  const stories = plan.stories.map((s): StoryHere => ({ id: s.id, title: s.title, notNow: s.notNow, ticket: here(rows.get(s.id)), lost: lost(rows.get(s.id)), tasks: tasksOf(s.tasks) }))
  const others = tasksOf(plan.others)
  if (epicRow) rows.set(EPIC, epicRow)

  // where somebody else's tickets are already
  const places = new Map<string, PlaceRow>()
  const levels = new Map((tracker.shape.types ?? []).map((t) => [t.id, t.level]))
  const placesOf = async (keys: ReadonlyArray<string | null>) => {
    const wanted = [...new Set(keys.flatMap((k) => (k && !places.has(k) ? [k] : [])))]
    if (wanted.length === 0) return
    const found = await tx.named('trackers.levels.places')<Omit<PlaceRow, 'level'> & { typeId: string }>`
      select upper(key) as key, key as name, external_id::text as id, upper(parent_key) as "parentKey", type_id as "typeId" from tracker_items
      where org_id = ${tx.orgId} and tracker_id = ${tracker.id} and state = 'here' and upper(key) = any(array(select value from jsonb_array_elements_text(${JSON.stringify(wanted)}::text::jsonb)))`
    for (const { typeId, ...place } of found) places.set(place.key, { ...place, level: levels.get(typeId) ?? null })
  }
  await placesOf([...own.values()])
  await placesOf([...own.values()].map((key) => places.get(key)?.parentKey ?? null))
  const mine = new Set(kept.flatMap((r) => (r.key ? [r.key.toUpperCase()] : [])))
  const above = (tasks: readonly TaskHere[], level: 'epic' | 'item') => {
    const parents = tasks.flatMap((t) => (own.has(t.itemId) ? [places.get(own.get(t.itemId)!)?.parentKey ?? null] : []))
    // of a part, the ticket above its ticket is the epic
    const at = parents.map((key) => (level === 'epic' && key && places.get(key)?.level === 'item' ? (places.get(key)!.parentKey ?? null) : key))
    const key = commonParent(at)
    return key && !mine.has(key) && places.get(key)?.level === level ? { id: places.get(key)!.id, key: places.get(key)!.name } : null
  }
  for (const story of stories) story.ticket ??= story.lost ? null : above(story.tasks, 'item')
  const everything = [...stories.flatMap((s) => s.tasks), ...others]
  if (!here(epicRow) && !lost(epicRow)) await placesOf([...own.values()].map((key) => places.get(places.get(key)?.parentKey ?? '')?.parentKey ?? null))
  return {
    spec: plan.spec,
    epic: here(epicRow) ?? (lost(epicRow) ? null : above(everything, 'epic')),
    lost: lost(epicRow),
    stories,
    others,
    rows,
    epicText: epicText({ title: plan.spec.title, introduction: parsed?.introduction ?? '' }, url),
    storyTexts: new Map([...requirements.values()].map((r) => [r.id, storyText(r, parsed?.requirements.find((p) => p.id === r.id), plan.spec, url)])),
  }
}

// ── keeping the tickets of the spec and its requirements as the spec says ────

export type PlanPair = Pick<PairToSend, 'externalId' | 'key' | 'digest' | 'known' | 'problems' | 'ticket'> & { id: string; level: 'epic' | 'story'; storyId: string; storyTitle: string }

export async function planPairs(tx: OrgTx, trackerId: string, specId: string): Promise<PlanPair[]> {
  const rows = await tx.named('trackers.levels.pairs')<Omit<PlanPair, 'ticket'> & { title: string; statusId: string; status: string; category: TrackerCategory | null; body: string; leftOut: string | null; resolution: string | null }>`
    select t.id, t.level, t.story_id as "storyId", t.title as "storyTitle", t.external_id::text as "externalId", i.key, encode(i.digest, 'hex') as digest, t.known, t.problems,
      i.title, i.status_id as "statusId", i.status, i.category, i.body, i.left_out as "leftOut", i.facts->>'resolution' as resolution
    from plan_tickets t join tracker_items i on i.org_id = t.org_id and i.tracker_id = t.tracker_id and i.external_id = t.external_id
    where t.org_id = ${tx.orgId} and t.tracker_id = ${trackerId} and t.spec_id = ${specId} and i.state = 'here' order by t.level, t.asked_at, t.id`
  return rows.map(({ title, statusId, status, category, body, leftOut, resolution, ...pair }) => ({
    ...pair,
    ticket: { statusId, statusName: status, category, resolution, title, body, leftOut: { title: leftOut !== null && title === pair.key, body: leftOut !== null && body === '' }, priority: null, assignee: null, dueDate: null, labels: [] },
  }))
}

export async function noteSending(tx: OrgTx, id: string, sent: Known): Promise<void> {
  await tx.named('trackers.levels.on_its_way')`update plan_tickets set known = known || ${JSON.stringify(sent)}::text::jsonb where org_id = ${tx.orgId} and id = ${id}`
}
export async function settlePlanTicket(tx: OrgTx, id: string, to: { storyId: string; title: string; digest: string; known: Known; problems: WorkItemTicket['problems'] }): Promise<void> {
  await tx.named('trackers.levels.settle')`
    update plan_tickets set story_id = ${to.storyId}, title = ${to.title}, seen = decode(${to.digest}, 'hex'), known = ${JSON.stringify(to.known)}::text::jsonb, problems = ${JSON.stringify(to.problems)}::text::jsonb
    where org_id = ${tx.orgId} and id = ${id}`
}
