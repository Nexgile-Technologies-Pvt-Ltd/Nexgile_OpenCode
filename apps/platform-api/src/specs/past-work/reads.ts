/**
 * PAS-1, PAS-2: what a person reads of the past work: the numbers, the phases, the items with their sources, and what is not told. An
 * item that somebody took out is in no number and in no list but its own.
 *
 * Nothing from a repository that they may not open is in any answer (`visible`, BRN-4): no source, no number, and no item that such a
 * repository has a part in. An item whose sources are all gone, with the repository that they were in, is in no answer either: every item has
 * something behind it.
 */
import type { OrgTx } from '@nexgile/db'
import {
  PAST_WORK_LIMITS,
  type ListPastWorkItemsQuery,
  type ListPastWorkLeftOutQuery,
  type PastWork,
  type PastWorkCertainty,
  type PastWorkItem,
  type PastWorkItems,
  type PastWorkLeftOut,
  type PastWorkLeftOutPage,
  type PastWorkPhase,
  type PastWorkSource,
  type PastWorkYears,
  workItemKey,
} from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { isMoment, momentOf } from '../../http/moments.ts'
import { commitPage } from '../repo-sync/host-pages.ts'
import { uuidArray } from '../work-items/rules.ts'
import { fileKey, requirementFor, requirementJson, requirementsOf } from './requirements.ts'
import { projectKeyOf } from '../work-items/service.ts'
import { addressesOf, type HostPlace, type PastWorkRow, type SourceKind, type Visible } from './store.ts'

const L = PAST_WORK_LIMITS

/** Sources from what the person may open; tickets are in the project's own tracker. */
const seen = (tx: OrgTx, s: ReturnType<OrgTx['fragment']>, visible: Visible) => tx.fragment`(${visible === null} or ${s}.past_work_repository_id is null or ${s}.past_work_repository_id = any(${uuidArray(visible ?? [])}::uuid[]))`

/**
 * The items that the person sees, each with its best source and how many it has: `v`. While a long history is read, PostgreSQL has no
 * numbers of these tables yet or takes them for empty. Then it counted all sources again for each item, or read all items to find one. So
 * the items, their sources and the pages of their features are read once each and put together with a `full join`, which it never does row by
 * row; `offset 0` keeps it from turning it into another one.
 * The title is the one of the reading: whoever shows it asks for the work item too, once it is known which few are shown (`WORK_OF`).
 */
export const SEEN_ITEMS = (tx: OrgTx, pastWorkId: string, visible: Visible) => tx.fragment`
  (select i.id, i.phase_id, i.title, i.from_at, i.to_at, i.page_id as feature_id, coalesce(i.page_title, i.feature_name) as feature_name, i.page_name as feature_slug,
     coalesce(i.page_retired, false) as feature_retired, i.sources, i.version, i.work_item_id, i.taken_out_at is not null or (i.taken_over_at is not null and i.work_item_id is null) as taken_out,
     case when i.requests > 0 then 'pull_request' when i.commits > 0 then 'commits' else 'ticket' end as certainty
   from (select x.*, c.item_id, c.sources, c.requests, c.commits, d.id as page_id, d.title as page_title, d.name as page_name, d.retired_at is not null as page_retired
     from (select s.item_id, count(*)::int as sources, count(*) filter (where s.kind = 'merge' and s.name is not null) as requests, count(*) filter (where s.kind <> 'ticket') as commits
         from past_work_sources s where s.org_id = ${tx.orgId} and s.past_work_id = ${pastWorkId} and s.item_id is not null group by s.item_id having bool_and(${seen(tx, tx.fragment`s`, visible)})) c
       full join (select * from past_work_items x where x.org_id = ${tx.orgId} and x.past_work_id = ${pastWorkId}) x on x.id = c.item_id
       full join (select o.id, o.title, o.name, o.retired_at from spec_documents o where o.org_id = ${tx.orgId} and o.deleted_at is null
         and o.id = any(array(select distinct f.feature_id from past_work_items f where f.org_id = ${tx.orgId} and f.past_work_id = ${pastWorkId} and f.feature_id is not null))) d on d.id = x.feature_id
     offset 0) i
   where i.id is not null and i.item_id is not null)`
/** The work item `w` of each line of `v`, which has one title with it: the one that somebody may have changed since. */
export const WORK_OF = (tx: OrgTx) => tx.fragment`left join lateral (select o.title, o.number from work_items o where v.work_item_id is not null and o.org_id = ${tx.orgId} and o.id = v.work_item_id offset 0) w on true`

export interface Numbers {
  works: PastWork['works']
  /** Pieces of work that wait for an agent, each with all that belongs to it. */
  waitingWorks: number
  leftOut: PastWork['leftOut']
  items: PastWork['items']
  phases: PastWorkPhase[]
  byRepository: Map<string, { works: number; from: Date | null; to: Date | null }>
}

export async function numbersOf(tx: OrgTx, pastWorkId: string, visible: Visible): Promise<Numbers> {
  const counted = await tx.named('specs.past_work.numbers')<{ repository: string | null; state: 'told' | 'waiting' | 'taken_out' | PastWorkLeftOut; works: number; heads: number; from: Date; to: Date }>`
    with taken_out as materialized (select id from past_work_items where org_id = ${tx.orgId} and past_work_id = ${pastWorkId} and (taken_out_at is not null or (taken_over_at is not null and work_item_id is null)))
    select s.past_work_repository_id as repository, case when s.item_id in (select id from taken_out) then 'taken_out' when s.item_id is not null then 'told' else coalesce(s.left_out, 'waiting') end as state,
      count(*)::int as works, count(*) filter (where s.bundle = s.id)::int as heads, min(s.at) as "from", max(s.at) as "to"
    from past_work_sources s where s.org_id = ${tx.orgId} and s.past_work_id = ${pastWorkId} and ${seen(tx, tx.fragment`s`, visible)} group by 1, 2`
  const [found] = await tx.named('specs.past_work.item_numbers')<PastWork['items'] & { none: number }>`
    select n.*, n.none - n.all as "takenOut" from (
      select count(*) filter (where not v.taken_out)::int as all, count(*) filter (where not v.taken_out and v.certainty = 'pull_request')::int as pull_request, count(*) filter (where not v.taken_out and v.certainty = 'commits')::int as commits,
        count(*) filter (where not v.taken_out and v.certainty = 'ticket')::int as ticket, count(*) filter (where not v.taken_out and v.feature_name is null)::int as "withoutFeature",
        count(*) filter (where not v.taken_out and v.phase_id is null)::int as "withoutPhase", count(*) filter (where not v.taken_out and v.work_item_id is not null)::int as "takenOver", count(*)::int as none
      from ${SEEN_ITEMS(tx, pastWorkId, visible)} v) n`
  // a phase begins with the first item that the person sees of it, and ends when its last one began; the items are added up first and each phase is
  // looked up after it: joined to the phases, all items were read again for each of them while PostgreSQL still took the tables for empty
  const phases = await tx.named('specs.past_work.phase_numbers')<{ id: string; name: string; from: Date; to: Date; items: number; version: number; phaseId: string | null }>`
    with v as materialized (select v.phase_id, min(v.from_at) as "from", max(v.to_at) as "to", count(*)::int as items from ${SEEN_ITEMS(tx, pastWorkId, visible)} v where not v.taken_out and v.phase_id is not null group by v.phase_id)
    select p.id, p.name, v."from", v."to", v.items, p.version, p.made_phase_id as "phaseId"
    from v cross join lateral (select * from past_work_phases x where x.org_id = ${tx.orgId} and x.id = v.phase_id and x.past_work_id = ${pastWorkId} offset 0) p order by v."from", p.id limit ${L.phasesMost}`
  const sum = (of: (c: (typeof counted)[number]) => boolean, n: 'works' | 'heads' = 'works') => counted.filter(of).reduce((a, c) => a + c[n], 0)
  const told = sum((c) => c.state === 'told')
  const waiting = sum((c) => c.state === 'waiting')
  const takenOut = sum((c) => c.state === 'taken_out')
  const all = sum(() => true)
  const reasons = Map.groupBy(counted.filter((c) => c.state !== 'told' && c.state !== 'waiting' && c.state !== 'taken_out'), (c) => c.state as PastWorkLeftOut)
  const byRepository: Numbers['byRepository'] = new Map()
  for (const [repository, rows] of Map.groupBy(counted, (c) => c.repository)) {
    if (repository !== null) byRepository.set(repository, { works: rows.reduce((n, r) => n + r.works, 0), from: new Date(Math.min(...rows.map((r) => r.from.getTime()))), to: new Date(Math.max(...rows.map((r) => r.to.getTime()))) })
  }
  const { none: _none, ...items } = found!
  return {
    works: { all, told, waiting, takenOut, leftOut: all - told - waiting - takenOut },
    waitingWorks: sum((c) => c.state === 'waiting', 'heads'),
    leftOut: [...reasons].map(([reason, rows]) => ({ reason, works: rows.reduce((n, r) => n + r.works, 0) })).sort((a, b) => b.works - a.works || (a.reason < b.reason ? -1 : 1)),
    items,
    phases: phases.map((p) => ({ ...p, from: p.from.toISOString(), to: p.to.toISOString() })),
    byRepository,
  }
}

/** The features that each year brought: one belongs to the year of its first item, by its page in the project or, where there is none, by its name. */
export async function yearsOf(tx: OrgTx, pastWorkId: string, visible: Visible, timeZone: string): Promise<PastWorkYears> {
  const rows = await tx.named('specs.past_work.feature_years')<PastWorkYears['years'][number]>`
    select y.year, count(*)::int as features from (
      select extract(year from min(v.from_at) at time zone ${timeZone})::int as year
      from ${SEEN_ITEMS(tx, pastWorkId, visible)} v where not v.taken_out and v.feature_name is not null
      group by coalesce(v.feature_id::text, lower(btrim(v.feature_name)))) y
    where y.year between 1 and 9999 group by y.year order by y.year desc limit ${L.years}`
  return { years: rows.reverse() }
}

// ---- items ----

interface ItemRead {
  id: string
  phaseId: string | null
  title: string
  featureId: string | null
  featureName: string | null
  from: Date
  to: Date
  featureSlug: string | null
  featureRetired: boolean
  certainty: PastWorkCertainty
  sources: number
  version: number
  workItemId: string | null
  workItemNumber: number | null
  takenOut: boolean
}
interface SourceRead {
  id: string
  itemId: string | null
  kind: SourceKind
  sha: string | null
  name: string | null
  title: string
  at: Date
  url: string | null
  connectionId: string | null
}

const invalid = (message: string) => new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message }] })
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
const cursorOf = (at: string, id: string) => Buffer.from(JSON.stringify([at, id])).toString('base64url')
/** The place after which a page goes on. */
function placeOf(cursor: string | undefined): { at: string; id: string } | null {
  if (cursor === undefined) return null
  let place: unknown
  try {
    place = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
  } catch {
    place = null
  }
  const [at, id] = Array.isArray(place) ? (place as unknown[]) : []
  if (!isMoment(at) || typeof id !== 'string' || !UUID.test(id)) throw invalid('is not one of this list')
  return { at, id }
}

const SOURCE = (tx: OrgTx) => tx.fragment`s.id, s.item_id as "itemId", s.kind, s.sha, s.name, s.title, s.at, s.url, x.repository_id as "connectionId"`

function sourceJson(s: SourceRead, addresses: ReadonlyMap<string, HostPlace>): PastWorkSource {
  const repository = s.connectionId === null ? undefined : addresses.get(s.connectionId)
  const kind = s.kind === 'ticket' ? 'ticket' : s.kind === 'merge' && s.name !== null ? 'pull_request' : 'commit'
  return {
    id: s.id,
    kind,
    name: s.name ?? s.sha!.slice(0, 7),
    title: s.title,
    at: s.at.toISOString(),
    url: s.url ?? (repository && s.sha !== null ? commitPage(repository, s.sha) : null),
    repositoryId: s.connectionId,
    repository: repository?.fullName ?? null,
  }
}

/** The files that each of these items changed, as `requirements.ts` names them. */
export async function filesOfItems(tx: OrgTx, itemIds: readonly string[]): Promise<Map<string, string[]>> {
  if (itemIds.length === 0) return new Map()
  const rows = await tx.named('specs.past_work.item_files')<{ itemId: string; connectionId: string | null; paths: string[] }>`
    select s.item_id as "itemId", x.repository_id as "connectionId", array_agg(distinct f.path) as paths
    from past_work_sources s cross join lateral unnest(s.files) as f(path) left join past_work_repositories x on x.org_id = s.org_id and x.id = s.past_work_repository_id
    where s.org_id = ${tx.orgId} and s.item_id = any(${uuidArray(itemIds)}::uuid[]) group by s.item_id, x.repository_id`
  return new Map([...Map.groupBy(rows, (r) => r.itemId)].map(([id, of]) => [id, of.flatMap((r) => r.paths.map((path) => fileKey(r.connectionId, path)))]))
}

async function itemsJson(tx: OrgTx, past: Pick<PastWorkRow, 'id' | 'projectId'>, items: readonly ItemRead[], most: number): Promise<PastWorkItem[]> {
  if (items.length === 0) return []
  const rows = await tx.named('specs.past_work.item_sources')<SourceRead>`
    select * from (select ${SOURCE(tx)}, row_number() over (partition by s.item_id order by (case when s.kind = 'merge' and s.name is not null then 0 when s.kind <> 'ticket' then 1 else 2 end), s.at, s.id) as nth
      from past_work_sources s left join past_work_repositories x on x.org_id = s.org_id and x.id = s.past_work_repository_id
      where s.org_id = ${tx.orgId} and s.item_id = any(${uuidArray(items.map((i) => i.id))}::uuid[])) o where o.nth <= ${most} order by o."itemId", o.nth`
  const addresses = await addressesOf(tx, past.id)
  const of = Map.groupBy(rows, (r) => r.itemId!)
  const requirements = await requirementsOf(tx, items.flatMap((i) => i.featureId ?? []))
  const files = requirements.size === 0 ? null : await filesOfItems(tx, items.map((i) => i.id))
  const made = (i: ItemRead) => (i.featureId === null ? null : requirementFor({ title: i.title, files: files?.get(i.id) ?? [] }, requirements.get(i.featureId) ?? []))
  const projectKey = items.some((i) => i.workItemId !== null) ? await projectKeyOf(tx, past.projectId) : null
  return items.map((i) => {
    const requirement = made(i)
    return {
      id: i.id,
      phaseId: i.phaseId,
      title: i.title,
      feature: i.featureName === null ? null : { id: i.featureId, name: i.featureName, slug: i.featureSlug, ...(i.featureRetired ? { retired: true as const } : {}) },
      requirement: requirement && requirementJson(requirement),
      from: i.from.toISOString(),
      to: i.to.toISOString(),
      certainty: i.certainty,
      sources: (of.get(i.id) ?? []).map((s) => sourceJson(s, addresses)),
      sourcesTotal: i.sources,
      version: i.version,
      workItem: i.workItemId === null || i.workItemNumber === null || projectKey === null ? null : { id: i.workItemId, key: workItemKey(projectKey, i.workItemNumber) },
      takenOut: i.takenOut,
    }
  })
}

const ITEM = (tx: OrgTx) => tx.fragment`v.id, v.phase_id as "phaseId", coalesce(w.title, v.title) as title, v.feature_id as "featureId", v.feature_name as "featureName", v.feature_slug as "featureSlug", v.feature_retired as "featureRetired", v.from_at as "from", v.to_at as "to", v.certainty, v.sources, v.version,
  v.work_item_id as "workItemId", w.number as "workItemNumber", v.taken_out as "takenOut"`

/** The items in the order of the day on which they were done, which is the one that a row shows. */
export async function itemsPage(tx: OrgTx, past: Pick<PastWorkRow, 'id' | 'projectId'>, visible: Visible, query: ListPastWorkItemsQuery): Promise<PastWorkItems> {
  const after = placeOf(query.cursor)
  const feature = query.feature && query.feature !== 'none' ? query.feature : null
  const phase = query.phase && query.phase !== 'none' ? query.phase : null
  const { state = null } = query
  const rows = await tx.named('specs.past_work.items_page')<ItemRead & { moment: string }>`
    select ${ITEM(tx)}, ${momentOf(tx, tx.fragment`v.to_at`)} as moment from (select v.* from ${SEEN_ITEMS(tx, past.id, visible)} v
    where v.taken_out = ${state === 'taken_out'} and (${state !== 'taken_over'} or v.work_item_id is not null) and (${state !== 'proposed'} or v.work_item_id is null)
      and (${phase}::uuid is null or v.phase_id = ${phase}::uuid) and (${query.phase !== 'none'} or v.phase_id is null) and (${feature}::uuid is null or v.feature_id = ${feature}::uuid) and (${query.feature !== 'none'} or v.feature_name is null)
      and (${query.certainty ?? null}::text is null or v.certainty = ${query.certainty ?? null}::text) and (${after === null} or (v.to_at, v.id) > (${after?.at ?? null}::timestamptz, ${after?.id ?? null}::uuid))
    order by v.to_at, v.id limit ${L.page + 1}) v ${WORK_OF(tx)} order by v.to_at, v.id`
  const page = rows.slice(0, L.page)
  const last = page.at(-1)
  return { items: await itemsJson(tx, past, page, L.sources), nextCursor: rows.length > page.length && last ? cursorOf(last.moment, last.id) : null }
}

/** One item with all its sources. */
export async function itemOf(tx: OrgTx, past: Pick<PastWorkRow, 'id' | 'projectId'>, visible: Visible, id: string): Promise<PastWorkItem | null> {
  const rows = await tx.named('specs.past_work.item')<ItemRead>`select ${ITEM(tx)} from ${SEEN_ITEMS(tx, past.id, visible)} v ${WORK_OF(tx)} where v.id = ${id}`
  return (await itemsJson(tx, past, rows, 200))[0] ?? null
}

/** The work that is counted and not told, the newest first. */
export async function leftOutPage(tx: OrgTx, pastWorkId: string, visible: Visible, query: ListPastWorkLeftOutQuery): Promise<PastWorkLeftOutPage> {
  const after = placeOf(query.cursor)
  const rows = await tx.named('specs.past_work.left_out_page')<SourceRead & { reason: PastWorkLeftOut; moment: string }>`
    select ${SOURCE(tx)}, s.left_out as reason, ${momentOf(tx, tx.fragment`s.at`)} as moment from past_work_sources s left join past_work_repositories x on x.org_id = s.org_id and x.id = s.past_work_repository_id
    where s.org_id = ${tx.orgId} and s.past_work_id = ${pastWorkId} and s.left_out is not null and (${query.reason ?? null}::text is null or s.left_out = ${query.reason ?? null}::text) and ${seen(tx, tx.fragment`s`, visible)}
      and (${after === null} or (s.at, s.id) < (${after?.at ?? null}::timestamptz, ${after?.id ?? null}::uuid))
    order by s.at desc, s.id desc limit ${L.page + 1}`
  const page = rows.slice(0, L.page)
  const last = page.at(-1)
  const addresses = await addressesOf(tx, pastWorkId)
  return { works: page.map((r) => ({ ...sourceJson(r, addresses), reason: r.reason })), nextCursor: rows.length > page.length && last ? cursorOf(last.moment, last.id) : null }
}
