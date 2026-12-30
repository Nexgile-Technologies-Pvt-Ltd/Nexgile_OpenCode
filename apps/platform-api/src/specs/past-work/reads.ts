/**
 * PAS-1: what a person reads of the past work: the numbers, the phases, the items with their sources, and what is not told.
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
} from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { commitPage } from '../repo-sync/host-pages.ts'
import { uuidArray } from '../work-items/rules.ts'
import { addressesOf, type HostPlace, type SourceKind, type Visible } from './store.ts'

const L = PAST_WORK_LIMITS

/** Sources from what the person may open; tickets are in the project's own tracker. */
const seen = (tx: OrgTx, s: ReturnType<OrgTx['fragment']>, visible: Visible) => tx.fragment`(${visible === null} or ${s}.past_work_repository_id is null or ${s}.past_work_repository_id = any(${uuidArray(visible ?? [])}::uuid[]))`

/**
 * The items that the person sees, each with its best source and how many it has: `v`. The sources are counted once, and each item
 * is looked up behind them (`offset 0` keeps that order): while a long history is read, PostgreSQL has no numbers of these tables yet, and
 * a plan of its own counted all sources again for each item.
 */
const SEEN_ITEMS = (tx: OrgTx, pastWorkId: string, visible: Visible) => tx.fragment`
  (select i.id, i.phase_id, i.title, i.from_at, i.to_at, case when d.id is null then null else i.feature_id end as feature_id, coalesce(d.title, i.feature_name) as feature_name, c.sources,
     case when c.requests > 0 then 'pull_request' when c.commits > 0 then 'commits' else 'ticket' end as certainty
   from (select s.item_id, count(*)::int as sources, count(*) filter (where s.kind = 'merge' and s.name is not null) as requests, count(*) filter (where s.kind <> 'ticket') as commits
       from past_work_sources s where s.org_id = ${tx.orgId} and s.past_work_id = ${pastWorkId} and s.item_id is not null group by s.item_id having bool_and(${seen(tx, tx.fragment`s`, visible)})) c
     cross join lateral (select * from past_work_items x where x.org_id = ${tx.orgId} and x.id = c.item_id offset 0) i
     left join lateral (select o.id, o.title from spec_documents o where o.org_id = ${tx.orgId} and o.id = i.feature_id and o.deleted_at is null offset 0) d on true)`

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
  const counted = await tx.named('specs.past_work.numbers')<{ repository: string | null; state: 'told' | 'waiting' | PastWorkLeftOut; works: number; heads: number; from: Date; to: Date }>`
    select s.past_work_repository_id as repository, case when s.item_id is not null then 'told' else coalesce(s.left_out, 'waiting') end as state, count(*)::int as works, count(*) filter (where s.bundle = s.id)::int as heads, min(s.at) as "from", max(s.at) as "to"
    from past_work_sources s where s.org_id = ${tx.orgId} and s.past_work_id = ${pastWorkId} and ${seen(tx, tx.fragment`s`, visible)} group by 1, 2`
  const [items] = await tx.named('specs.past_work.item_numbers')<PastWork['items']>`
    select count(*)::int as all, count(*) filter (where certainty = 'pull_request')::int as pull_request, count(*) filter (where certainty = 'commits')::int as commits, count(*) filter (where certainty = 'ticket')::int as ticket,
      count(*) filter (where feature_name is null)::int as "withoutFeature" from ${SEEN_ITEMS(tx, pastWorkId, visible)} v`
  // a phase begins with the first item that the person sees of it, and ends when its last one began
  const phases = await tx.named('specs.past_work.phase_numbers')<{ id: string; name: string; from: Date; to: Date; items: number }>`
    select p.id, p.name, min(v.from_at) as "from", max(v.from_at) as "to", count(*)::int as items from past_work_phases p join ${SEEN_ITEMS(tx, pastWorkId, visible)} v on v.phase_id = p.id
    where p.org_id = ${tx.orgId} and p.past_work_id = ${pastWorkId} group by p.id, p.name order by min(v.from_at), p.id limit ${L.phases}`
  const sum = (of: (c: (typeof counted)[number]) => boolean, n: 'works' | 'heads' = 'works') => counted.filter(of).reduce((a, c) => a + c[n], 0)
  const told = sum((c) => c.state === 'told')
  const waiting = sum((c) => c.state === 'waiting')
  const all = sum(() => true)
  const reasons = Map.groupBy(counted.filter((c) => c.state !== 'told' && c.state !== 'waiting'), (c) => c.state as PastWorkLeftOut)
  const byRepository: Numbers['byRepository'] = new Map()
  for (const [repository, rows] of Map.groupBy(counted, (c) => c.repository)) {
    if (repository !== null) byRepository.set(repository, { works: rows.reduce((n, r) => n + r.works, 0), from: new Date(Math.min(...rows.map((r) => r.from.getTime()))), to: new Date(Math.max(...rows.map((r) => r.to.getTime()))) })
  }
  return {
    works: { all, told, waiting, leftOut: all - told - waiting },
    waitingWorks: sum((c) => c.state === 'waiting', 'heads'),
    leftOut: [...reasons].map(([reason, rows]) => ({ reason, works: rows.reduce((n, r) => n + r.works, 0) })).sort((a, b) => b.works - a.works || (a.reason < b.reason ? -1 : 1)),
    items: items!,
    phases: phases.map((p) => ({ ...p, from: p.from.toISOString(), to: p.to.toISOString() })),
    byRepository,
  }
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
  certainty: PastWorkCertainty
  sources: number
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
const cursorOf = (at: Date, id: string) => Buffer.from(JSON.stringify([at.toISOString(), id])).toString('base64url')
/** The place after which a page goes on. */
function placeOf(cursor: string | undefined): { at: Date; id: string } | null {
  if (cursor === undefined) return null
  let place: unknown
  try {
    place = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
  } catch {
    place = null
  }
  const [at, id] = Array.isArray(place) ? (place as unknown[]) : []
  if (typeof at !== 'string' || !/^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(at) || Number.isNaN(Date.parse(at)) || typeof id !== 'string' || !UUID.test(id)) throw invalid('is not one of this list')
  return { at: new Date(at), id }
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

async function itemsJson(tx: OrgTx, pastWorkId: string, items: readonly ItemRead[], most: number): Promise<PastWorkItem[]> {
  if (items.length === 0) return []
  const rows = await tx.named('specs.past_work.item_sources')<SourceRead>`
    select * from (select ${SOURCE(tx)}, row_number() over (partition by s.item_id order by (case when s.kind = 'merge' and s.name is not null then 0 when s.kind <> 'ticket' then 1 else 2 end), s.at, s.id) as nth
      from past_work_sources s left join past_work_repositories x on x.org_id = s.org_id and x.id = s.past_work_repository_id
      where s.org_id = ${tx.orgId} and s.item_id = any(${uuidArray(items.map((i) => i.id))}::uuid[])) o where o.nth <= ${most} order by o."itemId", o.nth`
  const addresses = await addressesOf(tx, pastWorkId)
  const of = Map.groupBy(rows, (r) => r.itemId!)
  return items.map((i) => ({
    id: i.id,
    phaseId: i.phaseId,
    title: i.title,
    feature: i.featureName === null ? null : { id: i.featureId, name: i.featureName },
    from: i.from.toISOString(),
    to: i.to.toISOString(),
    certainty: i.certainty,
    sources: (of.get(i.id) ?? []).map((s) => sourceJson(s, addresses)),
    sourcesTotal: i.sources,
  }))
}

const ITEM = (tx: OrgTx) => tx.fragment`v.id, v.phase_id as "phaseId", v.title, v.feature_id as "featureId", v.feature_name as "featureName", v.from_at as "from", v.to_at as "to", v.certainty, v.sources`

/** The items, the oldest first. */
export async function itemsPage(tx: OrgTx, pastWorkId: string, visible: Visible, query: ListPastWorkItemsQuery): Promise<PastWorkItems> {
  const after = placeOf(query.cursor)
  const feature = query.feature && query.feature !== 'none' ? query.feature : null
  const rows = await tx.named('specs.past_work.items_page')<ItemRead>`
    select ${ITEM(tx)} from ${SEEN_ITEMS(tx, pastWorkId, visible)} v
    where (${query.phase ?? null}::uuid is null or v.phase_id = ${query.phase ?? null}::uuid) and (${feature}::uuid is null or v.feature_id = ${feature}::uuid) and (${query.feature !== 'none'} or v.feature_name is null)
      and (${query.certainty ?? null}::text is null or v.certainty = ${query.certainty ?? null}::text) and (${after === null} or (v.from_at, v.id) > (${after?.at ?? null}::timestamptz, ${after?.id ?? null}::uuid))
    order by v.from_at, v.id limit ${L.page + 1}`
  const page = rows.slice(0, L.page)
  const last = page.at(-1)
  return { items: await itemsJson(tx, pastWorkId, page, L.sources), nextCursor: rows.length > page.length && last ? cursorOf(last.from, last.id) : null }
}

/** One item with all its sources. */
export async function itemOf(tx: OrgTx, pastWorkId: string, visible: Visible, id: string): Promise<PastWorkItem | null> {
  const rows = await tx.named('specs.past_work.item')<ItemRead>`select ${ITEM(tx)} from ${SEEN_ITEMS(tx, pastWorkId, visible)} v where v.id = ${id}`
  return (await itemsJson(tx, pastWorkId, rows, 200))[0] ?? null
}

/** The work that is counted and not told, the newest first. */
export async function leftOutPage(tx: OrgTx, pastWorkId: string, visible: Visible, query: ListPastWorkLeftOutQuery): Promise<PastWorkLeftOutPage> {
  const after = placeOf(query.cursor)
  const rows = await tx.named('specs.past_work.left_out_page')<SourceRead & { reason: PastWorkLeftOut }>`
    select ${SOURCE(tx)}, s.left_out as reason from past_work_sources s left join past_work_repositories x on x.org_id = s.org_id and x.id = s.past_work_repository_id
    where s.org_id = ${tx.orgId} and s.past_work_id = ${pastWorkId} and s.left_out is not null and (${query.reason ?? null}::text is null or s.left_out = ${query.reason ?? null}::text) and ${seen(tx, tx.fragment`s`, visible)}
      and (${after === null} or (s.at, s.id) < (${after?.at ?? null}::timestamptz, ${after?.id ?? null}::uuid))
    order by s.at desc, s.id desc limit ${L.page + 1}`
  const page = rows.slice(0, L.page)
  const last = page.at(-1)
  const addresses = await addressesOf(tx, pastWorkId)
  return { works: page.map((r) => ({ ...sourceJson(r, addresses), reason: r.reason })), nextCursor: rows.length > page.length && last ? cursorOf(last.at, last.id) : null }
}
