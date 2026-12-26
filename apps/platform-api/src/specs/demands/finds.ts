/**
 * What somebody finds in a section of the source (SCP-1): the agent with the exact words of each demand, or a person who
 * takes the places that look like one. Nothing found counts before a person accepts it (`answers.ts`).
 *
 * - The words of each demand are looked for in the section (`demandFinder`). What is not there is refused and named, the
 *   rest is kept, and the section counts as read only once nothing in the call was refused.
 * - What the section has already is left as it is, so the same section read twice gives no doubles.
 * - Once every section of a later version of the source is read, its demands are compared with the ones of the list
 *   (`compareDemands`): the same ones keep their answers, and what changed, is new or is gone waits for a person.
 */
import type { OrgTx } from '@nexgile/db'
import { DEMAND_LIMITS } from '@nexgile/platform-client'
import { daysIn } from '@nexgile/spec-model/days'
import { compareDemands, restatedDemands, demandFinder, demandNumberKey, demandTextKey, missedPlaces, type DemandKind, type DemandProblem } from '@nexgile/spec-model/demands'
import { eventActor, recordSpecsEvent } from '../activity.ts'
import type { SpecsChangeActor, SpecsContext } from '../store.ts'
import { sha256, type SourceSection } from './source.ts'
import type { ListRow, SectionRow } from './store.ts'

/** Room for the lines of a section in the order of a list: a section has at most 8,000 characters. */
export const POSITIONS_PER_SECTION = 10_000
/** Where demands stand that a person added without a place in the source: after all others. */
export const ADDED_POSITION = DEMAND_LIMITS.sectionsPerEdition * POSITIONS_PER_SECTION

export interface NewDemand {
  number?: string | null
  /** The words of the source. */
  quote: string
  kind: DemandKind
  /** What a clause of a contract names besides (SCP-2); left out in a list of another kind. */
  clause?: FoundClause
}

export interface FoundClause {
  deliverable: string | null
  acceptance: string | null
  hasPenalty: boolean | null
  /** A day the section names: another one is refused. */
  dueOn: string | null
}
const NO_CLAUSE: FoundClause = { deliverable: null, acceptance: null, hasPenalty: null, dueOn: null }

export interface FoundResult {
  /** `added`: it waits now. `exists`: the section has it already. `refused`: see `problem`. `full`: the list has no room. */
  result: 'added' | 'exists' | 'refused' | 'full'
  problem: DemandProblem | 'date_not_found' | null
  number: string | null
  demandId: string | null
}

/** The two keys a demand is known by: its number and the hash of its words. */
export const keysOf = (number: string | null, text: string) => ({ numberKey: demandNumberKey(number), textKey: sha256(demandTextKey(text)) })

/** A demand a section has. */
export interface KnownDemand {
  id: string
  number: string | null
  numberKey: string
  body: string
  textKey: string
  position: number
}

/** Demands of the list's edition now: what its limit counts. */
export async function countDemands(tx: OrgTx, list: Pick<ListRow, 'id' | 'edition'>): Promise<number> {
  const [row] = await tx.named('specs.demands.edition_count')<{ n: number }>`
    select count(*)::int as n from demands where org_id = ${tx.orgId} and list_id = ${list.id} and edition = ${list.edition} and status in ('found', 'listed')`
  return row?.n ?? 0
}

export interface InsertedDemand {
  id: string
  position: number
  number: string | null
  number_key: string
  body: string
  text_key: string
  kind: DemandKind
  heading_path: string[]
  sheet_row: number | null
  clause: FoundClause
}

/** What is new among the demands somebody names in a section, and what became of each: `known` are the ones it has. */
export function matchFound(source: SourceSection, known: readonly KnownDemand[], demands: readonly NewDemand[], sectionPosition: number, room: number): { results: FoundResult[]; added: InsertedDemand[] } {
  const all = [...known]
  let left = room
  const finder = demandFinder(source)
  const days = new Set(demands.some((d) => d.clause?.dueOn) ? daysIn(source.text).map((d) => d.day) : [])
  const added: InsertedDemand[] = []
  const results = demands.map((demand): FoundResult => {
    const found = finder.find(demand.quote, demand.number ?? null)
    if (typeof found === 'string') return { result: 'refused', problem: found, number: demand.number ?? null, demandId: null }
    if (demand.clause?.dueOn && !days.has(demand.clause.dueOn)) return { result: 'refused', problem: 'date_not_found', number: found.number, demandId: null }
    const { numberKey, textKey } = keysOf(found.number, found.text)
    const position = sectionPosition * POSITIONS_PER_SECTION + Math.min(found.line, POSITIONS_PER_SECTION - 1)
    const key = demandTextKey(found.text)
    const same = all.find((k) => {
      if (k.numberKey === numberKey && k.textKey === textKey) return true
      // the same line quoted a little shorter or longer
      if (k.position !== position || (k.numberKey !== '' && numberKey !== '' && k.numberKey !== numberKey)) return false
      const other = demandTextKey(k.body)
      return other.includes(key) || key.includes(other)
    })
    if (same) return { result: 'exists', problem: null, number: same.number, demandId: same.id }
    if (left <= 0) return { result: 'full', problem: null, number: found.number, demandId: null }
    left--
    const id = Bun.randomUUIDv7()
    all.push({ id, number: found.number, numberKey, body: found.text, textKey, position })
    added.push({ id, position, number: found.number, number_key: numberKey, body: found.text, text_key: textKey, kind: demand.kind, heading_path: found.headingPath.slice(-20), sheet_row: found.row, clause: demand.clause ?? NO_CLAUSE })
    return { result: 'added', problem: null, number: found.number, demandId: id }
  })
  return { results, added }
}

/**
 * Adds demands to a section and says for each what became of it. The caller holds the list's lock. `readBy` is who read
 * the section: with nothing refused, it is read now, unless the caller refused something itself (`isAll` false).
 */
export async function addFound(
  tx: OrgTx,
  ctx: SpecsContext,
  actor: SpecsChangeActor,
  list: ListRow,
  section: SectionRow,
  source: SourceSection,
  demands: readonly NewDemand[],
  readBy: 'agent' | 'person',
  isAll = true,
): Promise<FoundResult[]> {
  const known = await tx.named('specs.demands.section_demands')<KnownDemand>`
    select id, number, number_key as "numberKey", body, text_key as "textKey", position from demands where org_id = ${tx.orgId} and section_id = ${section.id}`
  const named: readonly NewDemand[] = list.kind === 'contract' ? demands : demands.map(({ clause: _, ...d }) => d)
  const { results, added } = matchFound(source, known, named, section.position, DEMAND_LIMITS.perList - (await countDemands(tx, list)))
  const at = new Date(ctx.now())
  if (added.length > 0) {
    // a later version is compared as a whole first: until then nothing of it can be accepted
    const pending = list.edition === 1 ? 'add' : null
    await tx.named('specs.demands.insert_found')`
      insert into demands (id, org_id, list_id, section_id, edition, position, number, number_key, body, text_key, kind, heading_path, file_id, file_version, sheet_row, status, pending, source, created_by, created_at, updated_at, deliverable, acceptance, has_penalty, due_on)
      select r.id, ${tx.orgId}, ${list.id}, ${section.id}, ${list.edition}, r.position, r.number, r.number_key, r.body, r.text_key, r.kind,
        array(select jsonb_array_elements_text(r.heading_path)), ${source.fileId}, ${source.fileVersion}, r.sheet_row, 'found', ${pending}::text, ${readBy}, ${actor.userId}, ${at}, ${at},
        r.clause ->> 'deliverable', r.clause ->> 'acceptance', (r.clause ->> 'hasPenalty')::boolean, (r.clause ->> 'dueOn')::date
      from jsonb_to_recordset((${{ rows: added }}::jsonb) -> 'rows') as r(id uuid, position int, number text, number_key text, body text, text_key text, kind text, heading_path jsonb, sheet_row int, clause jsonb)`
  }
  // one that was found before and still waits: what nobody named of it yet
  const more = results.flatMap((r, i) => (r.result === 'exists' && named[i]!.clause ? [{ id: r.demandId, ...named[i]!.clause }] : []))
  if (more.length > 0) {
    await tx.named('specs.demands.name_more')`
      update demands d set deliverable = coalesce(d.deliverable, r.deliverable), acceptance = coalesce(d.acceptance, r.acceptance), has_penalty = coalesce(d.has_penalty, r."hasPenalty"), due_on = coalesce(d.due_on, r."dueOn"), updated_at = ${at}
      from jsonb_to_recordset((${{ rows: more }}::jsonb) -> 'rows') as r(id uuid, deliverable text, acceptance text, "hasPenalty" boolean, "dueOn" date) where d.org_id = ${tx.orgId} and d.id = r.id and d.status = 'found'`
  }
  if (results.some((d) => d.result === 'full')) ctx.onLimit?.('demands_per_list')
  if (isAll && results.every((d) => d.result === 'added' || d.result === 'exists')) await markRead(tx, actor, section.id, readBy, at)
  return results
}

/** Notes who read a section, the first time. */
export async function markRead(tx: OrgTx, actor: SpecsChangeActor, sectionId: string, readBy: 'agent' | 'person', at: Date): Promise<void> {
  await tx.named('specs.demands.section_read')`
    update demand_sections set read_at = ${at}, read_by = ${readBy}, read_user_id = ${actor.userId} where org_id = ${tx.orgId} and id = ${sectionId} and read_at is null`
}

/** The record of sections somebody read, and how many demands they gave. It also tells the open pages of the project. */
export async function recordFound(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, list: Pick<ListRow, 'id' | 'projectId'>, sections: number, found: number): Promise<void> {
  await recordSpecsEvent(tx, ctx, {
    projectId: list.projectId,
    objectType: 'demand_list',
    objectId: list.id,
    ...eventActor(actor),
    meta: actor.meta,
    verb: 'specs.demands.found',
    data: { project_id: list.projectId, sections, found },
  })
}

/** The places of a section that no demand of it covers, a declined one included: somebody looked at it. */
export async function missedOf(tx: OrgTx, sectionId: string, source: SourceSection) {
  const rows = await tx.named('specs.demands.section_texts')<{ number: string | null; text: string }>`
    select number, body as text from demands where org_id = ${tx.orgId} and section_id = ${sectionId}`
  return missedPlaces(source.places, rows)
}

interface ComparedRow {
  id: string
  number: string | null
  text: string
  headingPath: string[]
  numberKey: string
  textKey: string
  status: 'found' | 'listed' | 'declined'
}

/**
 * Compares a later version of the source with the demands of the list, once every section of it is read. Answers whether
 * it did. The same demands move to the new version with their answers; the rest waits for a person.
 */
export async function compareEdition(tx: OrgTx, ctx: SpecsContext, list: ListRow): Promise<boolean> {
  if (list.edition === 1 || list.comparedAt !== null) return false
  const [open] = await tx.named('specs.demands.unread')<{ n: number }>`
    select count(*)::int as n from demand_sections where org_id = ${tx.orgId} and list_id = ${list.id} and edition = ${list.edition} and read_at is null`
  if ((open?.n ?? 0) > 0) return false
  const at = new Date(ctx.now())
  const rows = await tx.named('specs.demands.to_compare')<ComparedRow>`
    select id, number, body as text, heading_path as "headingPath", number_key as "numberKey", text_key as "textKey", status from demands
    where org_id = ${tx.orgId} and list_id = ${list.id} and section_id is not null
      and ((edition < ${list.edition} and status in ('listed', 'declined')) or (edition = ${list.edition} and status = 'found'))
    order by position, id for update`
  const after = rows.filter((r) => r.status === 'found')
  // what a person declined before is not asked again
  const declined = rows.filter((r) => r.status === 'declined')
  const again: Array<{ before: string; after: string }> = []
  for (const row of [...after]) {
    const i = declined.findIndex((d) => d.textKey === row.textKey && d.numberKey === row.numberKey)
    if (i === -1) continue
    again.push({ before: declined[i]!.id, after: row.id })
    declined.splice(i, 1)
    after.splice(after.indexOf(row), 1)
  }
  const result = compareDemands(rows.filter((r) => r.status === 'listed'), after)
  await takeOver(tx, list, [...again, ...result.same.filter((s) => !s.renumbered)], at)
  // a further file can say a clause of a part that stayed as it was once more, in other words (an amendment): that is a
  // change of the clause, not a second clause with its number
  const added = new Set(result.added)
  if (added.size > 0) {
    const kept = await tx.named('specs.demands.kept_to_compare')<ComparedRow>`
      select id, number, body as text, heading_path as "headingPath", number_key as "numberKey", text_key as "textKey", status from demands
      where org_id = ${tx.orgId} and list_id = ${list.id} and section_id is not null and edition = ${list.edition} and status = 'listed' and pending is null
      order by position, id for update`
    for (const pair of restatedDemands(kept, after.filter((r) => added.has(r.id)))) {
      result.changed.push(pair)
      added.delete(pair.after)
    }
    result.added = [...added]
  }
  const wait = async (pairs: ReadonlyArray<{ before: string | null; after: string }>, pending: 'add' | 'change' | 'number') => {
    if (pairs.length === 0) return
    await tx.named('specs.demands.set_pending')`
      update demands d set pending = ${pending}, replaces = r.before, updated_at = ${at}
      from jsonb_to_recordset((${{ rows: pairs }}::jsonb) -> 'rows') as r(before uuid, after uuid) where d.org_id = ${tx.orgId} and d.id = r.after`
  }
  await wait(result.added.map((id) => ({ before: null, after: id })), 'add')
  await wait(result.changed, 'change')
  await wait(result.same.filter((s) => s.renumbered), 'number')
  if (result.dropped.length > 0) {
    await tx.named('specs.demands.set_dropped')`update demands set pending = 'drop', updated_at = ${at} where org_id = ${tx.orgId} and id = any(${`{${result.dropped.join(',')}}`}::uuid[])`
  }
  await tx.named('specs.demands.compared')`
    update demand_lists set compared_at = ${at}, updated_at = ${at},
      same_count = (select count(*) from demands d where d.org_id = ${tx.orgId} and d.list_id = ${list.id} and d.edition = ${list.edition} and d.section_id is not null and d.status = 'listed'
        and not exists (select 1 from demands c where c.org_id = d.org_id and c.replaces = d.id and c.pending = 'change'))
    where org_id = ${tx.orgId} and id = ${list.id}`
  return true
}

/** The place in the new version for a demand that is the same there; what was found of it is not kept twice. */
async function takeOver(tx: OrgTx, list: ListRow, pairs: ReadonlyArray<{ before: string; after: string }>, at: Date): Promise<void> {
  if (pairs.length === 0) return
  await tx.named('specs.demands.take_over')`
    with pairs as (select * from jsonb_to_recordset((${{ rows: pairs }}::jsonb) -> 'rows') as r(before uuid, after uuid)),
    gone as (delete from demands d using pairs where d.org_id = ${tx.orgId} and d.id = pairs.after returning d.*)
    update demands d set edition = ${list.edition}, position = gone.position, heading_path = gone.heading_path, file_id = gone.file_id, file_version = gone.file_version,
      sheet_row = gone.sheet_row, section_id = gone.section_id, updated_at = ${at},
      deliverable = coalesce(d.deliverable, gone.deliverable), acceptance = coalesce(d.acceptance, gone.acceptance), has_penalty = coalesce(d.has_penalty, gone.has_penalty), due_on = coalesce(d.due_on, gone.due_on)
    from pairs join gone on gone.id = pairs.after where d.org_id = ${tx.orgId} and d.id = pairs.before`
}
