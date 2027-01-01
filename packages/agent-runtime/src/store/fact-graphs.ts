/**
 * What the Runtime knows of the facts that it keeps in a Neo4j of the customer (KNW-4): where they are, what of ours lies there, what has changed here
 * since, and what somebody has changed over there. `knowledge-facts/graph/writer.ts` is the only one that writes there, one program at a time.
 *
 * What has changed here is written down by triggers of the database (migration 0214), in the transaction of the change: a document that goes takes its facts along, whoever deletes it.
 */
import { all, type AreaTx, one, partOf, sqlOf } from './internal.ts'
import type { AboutBaseDocument } from './knowledge-bases.ts'
import { type FactReader, numbers, readableOf, thingsWithKeys } from './knowledge-facts.ts'
import { aboutFrom, words } from './knowledge-rows.ts'

/** `begins`: nothing is over there yet. `fills`: nobody asks it yet. `goes`: it is being taken away. `left`: the Runtime cannot reach it any more. */
export type FactGraphState = 'begins' | 'fills' | 'ready' | 'goes' | 'left'
/** A node for a thing, a relation for a fact. */
export type GraphItem = 'thing' | 'fact'
/** What labels and types are called over there. */
export interface GraphNames {
  /** Every node of ours has it. */
  all: string
  /** By the id of the kind. */
  kinds: Record<string, string>
  links: Record<string, string>
}
/** Whoever takes it away. With the last node, their change of the setting is made. */
export interface TakenBy {
  by: string
  reason: string
  replaces: number | null
  /** Nothing is over there any more, and the setting is changed. The row waits until every program knows it, so that none of them begins again. */
  isGone?: true
}
export interface FactGraphRow {
  id: string
  base: string
  connection: string
  place: string
  whose: string
  key: string
  names: GraphNames | null
  state: FactGraphState
  taken: TakenBy | null
  /** Of ours over there, when somebody has counted them last and nobody has written since. */
  nodes: number | null
  relations: number | null
  comparedAt: Date | null
  madeAt: Date
  changedAt: Date
  failures: number
  nextAt: Date | null
  problem: string | null
}
export type NewFactGraph = Pick<FactGraphRow, 'id' | 'base' | 'connection' | 'place' | 'whose' | 'key'>
export interface HeldBy {
  holder: string
  at: Date
  until: Date
}

type RawGraph = Omit<FactGraphRow, 'names' | 'taken'> & { names: string | null; taken: string | null }
const toGraph = ({ names, taken, ...row }: RawGraph): FactGraphRow => ({ ...row, names: names === null ? null : (JSON.parse(names) as GraphNames), taken: taken === null ? null : (JSON.parse(taken) as TakenBy) })
const columns = (tx: AreaTx) => partOf(tx)`
  g.id::text as id, g.base_id as base, g.connection, g.place, g.whose, g.key, g.names::text as names, g.state, g.taken::text as taken, g.nodes, g.relations, g.compared_at as "comparedAt", g.made_at as "madeAt", g.changed_at as "changedAt",
  g.failures, g.next_at as "nextAt", g.problem`

/** All of the area, or those of one base. The oldest first. */
export async function listFactGraphs(tx: AreaTx, base: string | null = null): Promise<FactGraphRow[]> {
  return all(await sqlOf(tx)<RawGraph>`select ${columns(tx)} from fact_graphs g where g.area_id = ${tx.area} and (${base}::text is null or g.base_id = ${base}) order by g.made_at, g.id`).map(toGraph)
}
export async function getFactGraph(tx: AreaTx, id: string): Promise<FactGraphRow | null> {
  const row = one(await sqlOf(tx)<RawGraph>`select ${columns(tx)} from fact_graphs g where g.area_id = ${tx.area} and g.id = ${id}::uuid`)
  return row && toGraph(row)
}

/** So that two programs do not begin at the same moment. Until the end of the transaction. */
export async function lockFactGraphsOf(tx: AreaTx, base: string): Promise<void> {
  await sqlOf(tx)`select pg_advisory_xact_lock(hashtextextended(${`fact_graphs/${tx.area}/${base}`}, 0))`
}
/** Written down before the database hears of it, so that nothing is over there that nobody here knows. */
export async function addFactGraph(tx: AreaTx, { id, base, connection, place, whose, key }: NewFactGraph, at: Date): Promise<void> {
  await sqlOf(tx)`
    insert into fact_graphs (area_id, id, base_id, connection, place, whose, key, state, made_at, changed_at) values (${tx.area}, ${id}::uuid, ${base}, ${connection}, ${place}, ${whose}, ${key}, 'begins', ${at}, ${at})`
}
export async function deleteFactGraph(tx: AreaTx, id: string): Promise<void> {
  await sqlOf(tx)`delete from fact_graphs where area_id = ${tx.area} and id = ${id}::uuid`
}

/** Null: another program has it now, or it is not its time yet. */
export async function takeFactGraph(tx: AreaTx, id: string, { holder, at, until }: HeldBy): Promise<FactGraphRow | null> {
  const row = one(await sqlOf(tx)<RawGraph>`
    update fact_graphs g set held_by = ${holder}, held_until = ${until}
    where g.area_id = ${tx.area} and g.id = ${id}::uuid and (g.held_until is null or g.held_until <= ${at} or g.held_by = ${holder}) and (g.next_at is null or g.next_at <= ${at}) returning ${columns(tx)}`)
  return row && toGraph(row)
}
/** Null: another program has it now, or it is gone. Then nothing of what was done may be written down. Otherwise its state, which a person can have changed. */
export async function holdFactGraph(tx: AreaTx, id: string, holder: string, until: Date): Promise<FactGraphState | null> {
  return one(await sqlOf(tx)<{ state: FactGraphState }>`update fact_graphs set held_until = ${until} where area_id = ${tx.area} and id = ${id}::uuid and held_by = ${holder} returning state`)?.state ?? null
}
/** Those that this program holds: one of them, or all. */
export async function letGoFactGraphs(tx: AreaTx, holder: string, id: string | null = null): Promise<void> {
  await sqlOf(tx)`update fact_graphs set held_by = null, held_until = null where area_id = ${tx.area} and held_by = ${holder} and (${id}::uuid is null or id = ${id}::uuid)`
}
export async function setFactGraphState(tx: AreaTx, id: string, state: FactGraphState, at: Date, taken: TakenBy | null = null): Promise<void> {
  await sqlOf(tx)`
    update fact_graphs set state = ${state}, changed_at = ${at}, next_at = null, failures = 0, problem = null, taken = ${taken === null ? null : JSON.stringify(taken)}::text::jsonb where area_id = ${tx.area} and id = ${id}::uuid and state <> ${state}`
}
export async function factGraphIsGone(tx: AreaTx, id: string, at: Date): Promise<void> {
  await sqlOf(tx)`update fact_graphs set taken = coalesce(taken, '{}') || '{"isGone": true}', changed_at = ${at} where area_id = ${tx.area} and id = ${id}::uuid and state = 'goes'`
}
/** `null`: it has worked. */
export async function sayHowFactGraphIs(tx: AreaTx, id: string, now: { problem: string; nextAt: Date } | null): Promise<void> {
  await sqlOf(tx)`
    update fact_graphs set failures = case when ${now === null}::boolean then 0 else failures + 1 end, problem = ${now?.problem ?? null}, next_at = ${now?.nextAt ?? null}
    where area_id = ${tx.area} and id = ${id}::uuid and (${now !== null}::boolean or failures > 0 or problem is not null)`
}
/** Somebody has put something right: nobody waits any longer, and the next failure is a first one again. */
export async function hurryFactGraphs(tx: AreaTx, base: string): Promise<void> {
  await sqlOf(tx)`update fact_graphs set next_at = null, failures = 0 where area_id = ${tx.area} and base_id = ${base} and next_at is not null`
}
/** So many of ours are over there now. Null: somebody writes, and nobody has counted since. */
export async function factGraphIsCounted(tx: AreaTx, id: string, count: { nodes: number; relations: number } | null, comparedAt: Date | null = null): Promise<void> {
  await sqlOf(tx)`
    update fact_graphs set nodes = ${count?.nodes ?? null}, relations = ${count?.relations ?? null}, compared_at = coalesce(${comparedAt}::timestamptz, compared_at) where area_id = ${tx.area} and id = ${id}::uuid`
}

// --- What has to be written -------------------------------------------------------------------------------------------------------------------------

/** The fact `f` of the document `d` lies over there: a person or a rule has approved it, its link is one of the approved kinds, and its document says it in the version that answers. */
const lies = (tx: AreaTx, links: readonly string[]) => partOf(tx)`
  f.state = 'approved' and f.link = any(${words(tx, links)}) and exists (
    select 1 from search_documents d join knowledge_bases b on b.area_id = d.area_id and b.shelf_id = d.shelf_id where d.area_id = f.area_id and d.id = f.document_id and b.id = f.base_id and d.editions @> b.in_use)`
/** The same for a few facts that were found by something else: only their documents are looked at, however many the base has. */
const theseLie = (tx: AreaTx, links: readonly string[]) => partOf(tx)`
  f.state = 'approved' and f.link = any(${words(tx, links)}) and (
    select d.shelf_id = b.shelf_id and d.editions @> b.in_use from search_documents d, knowledge_bases b where d.area_id = f.area_id and d.id = f.document_id and b.area_id = f.area_id and b.id = f.base_id)`

/** Everything that lies over there with other names now, or that does not lie there yet: from the beginning, or after somebody has changed the kinds. `links`: those that are approved. */
export async function writeAllFacts(tx: AreaTx, graph: Pick<FactGraphRow, 'id' | 'base'>, links: readonly string[]): Promise<void> {
  await sqlOf(tx)`
    insert into fact_graph_changes (area_id, graph_id, what, item_id)
    select ${tx.area}, ${graph.id}::uuid, 'fact', f.id from knowledge_facts f where f.area_id = ${tx.area} and f.base_id = ${graph.base} and ${lies(tx, links)}
    union all select ${tx.area}, ${graph.id}::uuid, what, item_id from fact_graph_items where area_id = ${tx.area} and graph_id = ${graph.id}::uuid`
}
/** Its new names hold from now on, and nobody asks it until everything has them. */
export async function nameFactGraph(tx: AreaTx, { id, base }: Pick<FactGraphRow, 'id' | 'base'>, names: GraphNames, at: Date): Promise<void> {
  await sqlOf(tx)`update fact_graphs set names = ${JSON.stringify(names)}::text::jsonb, state = 'fills', changed_at = case when state = 'fills' then changed_at else ${at} end where area_id = ${tx.area} and id = ${id}::uuid and state in ('begins', 'fills', 'ready')`
  await writeAllFacts(tx, { id, base }, Object.keys(names.links))
}
/**
 * In case nobody has written down a change: a fact that should lie there and does not, and one that lies there and should not. So many were found. They are written down as changes now.
 */
export async function findForgotten(tx: AreaTx, { id, base }: Pick<FactGraphRow, 'id' | 'base'>, links: readonly string[]): Promise<number> {
  return (await sqlOf(tx)`
    insert into fact_graph_changes (area_id, graph_id, what, item_id)
    select ${tx.area}, ${id}::uuid, 'fact', coalesce(f.id, i.item_id) from
      (select f.id from knowledge_facts f where f.area_id = ${tx.area} and f.base_id = ${base} and ${lies(tx, links)}) f
      full join (select item_id from fact_graph_items where area_id = ${tx.area} and graph_id = ${id}::uuid and what = 'fact') i on i.item_id = f.id
    where f.id is null or i.item_id is null returning number`).length
}

export interface GraphChange {
  /** All of its lines that were read. */
  numbers: string[]
  what: GraphItem
  id: string
  isForced: boolean
}
/** What has changed here and is not over there yet, the oldest first, each thing and each fact once. */
export async function nextGraphChanges(tx: AreaTx, graph: string, most: number): Promise<GraphChange[]> {
  const rows = all(await sqlOf(tx)<{ number: string; what: GraphItem; id: string; forced: boolean }>`
    select number::text as number, what, item_id::text as id, is_forced as forced from fact_graph_changes where area_id = ${tx.area} and graph_id = ${graph}::uuid order by fact_graph_changes.number limit ${most}`)
  return [...Map.groupBy(rows, ({ what, id }) => `${what} ${id}`).values()].map((of) => ({ numbers: of.map(({ number }) => number), what: of[0]!.what, id: of[0]!.id, isForced: of.some(({ forced }) => forced) }))
}
export async function addGraphChanges(tx: AreaTx, graph: string, changes: ReadonlyArray<{ what: GraphItem; id: string; isForced?: boolean }>): Promise<void> {
  if (changes.length === 0) return
  await sqlOf(tx)`
    insert into fact_graph_changes (area_id, graph_id, what, item_id, is_forced)
    select ${tx.area}, ${graph}::uuid, v.value->>'what', (v.value->>'id')::bigint, coalesce((v.value->>'isForced')::boolean, false) from jsonb_array_elements(${JSON.stringify(changes)}::text::jsonb) v`
}
export async function countGraphChanges(tx: AreaTx, graph: string, most = 1_000_000): Promise<number> {
  return one(await sqlOf(tx)<{ count: number }>`select count(*)::int as count from (select distinct what, item_id from fact_graph_changes where area_id = ${tx.area} and graph_id = ${graph}::uuid limit ${most}) x`)!.count
}

/** A fact as it lies over there. */
export interface FactToWrite {
  id: string
  link: string
  /** The things, whatever this document calls them. */
  from: string
  to: string
  words: string
  place: string
  byRule: boolean
  /** The name of the person who has approved it, or whose rule has. */
  decidedBy: string | null
  decidedAt: Date | null
  /** Null: everybody who may search in the base. */
  readers: string[] | null
  document: { name: string; title: string; about: AboutBaseDocument }
}
/** Of these facts the ones that lie over there. */
export async function factsToWrite(tx: AreaTx, base: string, ids: readonly string[], links: readonly string[]): Promise<Map<string, FactToWrite>> {
  if (ids.length === 0) return new Map()
  const rows = all(await sqlOf(tx)<Omit<FactToWrite, 'readers' | 'document'> & { readers: string | null; docName: string; docTitle: string; docAbout: string }>`
    select f.id::text as id, f.link, a.root_id::text as "from", b.root_id::text as "to", f.words, f.place, f.by_rule as "byRule", (select coalesce(shown_name(p), p.email) from people p where p.id = f.decided_by) as "decidedBy", f.decided_at as "decidedAt",
      to_jsonb(d.readers)::text as readers, d.name as "docName", d.title as "docTitle", d.about::text as "docAbout"
    from knowledge_facts f join search_documents d on d.area_id = f.area_id and d.id = f.document_id
      join knowledge_things a on a.area_id = f.area_id and a.id = f.from_id join knowledge_things b on b.area_id = f.area_id and b.id = f.to_id
    where f.area_id = ${tx.area} and f.base_id = ${base} and f.id = any(${numbers(tx, ids)}) and ${theseLie(tx, links)}`)
  return new Map(rows.map(({ readers, docName, docTitle, docAbout, ...row }) => [row.id, { ...row, readers: readers === null ? null : (JSON.parse(readers) as string[]), document: { name: docName, title: docTitle, about: aboutFrom(docAbout) } }]))
}
export interface ThingToWrite {
  id: string
  kind: string
  name: string
  /** Its other names, as far as a fact that lies over there uses them. */
  also: string[]
}
/** Of these names the things that they stand for, as far as a fact that lies over there says something about them. A name that is not here any more, or that stands for nothing, is left out. */
export async function thingsToWrite(tx: AreaTx, base: string, ids: readonly string[], links: readonly string[]): Promise<{ rootOf: Map<string, string>; things: Map<string, ThingToWrite> }> {
  if (ids.length === 0) return { rootOf: new Map(), things: new Map() }
  const sql = sqlOf(tx)
  const rootOf = new Map(all(await sql<{ id: string; root: string }>`select id::text as id, root_id::text as root from knowledge_things where area_id = ${tx.area} and base_id = ${base} and id = any(${numbers(tx, ids)})`).map(({ id, root }) => [id, root]))
  const roots = [...new Set(rootOf.values())]
  // the first one is enough. With "exists" the database would go over all facts of the base each time
  const said = (side: ReturnType<typeof lies>) => partOf(tx)`coalesce((select true from knowledge_facts f where f.area_id = n.area_id and ${side} = n.id and ${theseLie(tx, links)} limit 1), false)`
  const rows = all(await sql<{ id: string; kind: string; name: string; also: string }>`
    select r.id::text as id, r.kind, r.name, n.also from knowledge_things r cross join lateral (
      select coalesce(jsonb_agg(n.name order by n.id) filter (where n.id <> r.id), '[]')::text as also, count(*) as count from knowledge_things n where n.area_id = r.area_id and n.root_id = r.id and (
        ${said(partOf(tx)`f.from_id`)} or ${said(partOf(tx)`f.to_id`)})) n
    where r.area_id = ${tx.area} and r.id = any(${numbers(tx, roots)}) and n.count > 0`)
  return { rootOf, things: new Map(rows.map(({ also, ...row }) => [row.id, { ...row, also: JSON.parse(also) as string[] }])) }
}

// --- What lies over there ---------------------------------------------------------------------------------------------------------------------------

export interface GraphItemRow {
  what: GraphItem
  id: string
  called: string
  digest: string
  from: string | null
  to: string | null
}
const itemColumns = (tx: AreaTx) => partOf(tx)`i.what, i.item_id::text as id, i.called, i.digest, i.from_id::text as "from", i.to_id::text as "to"`
export async function readGraphItems(tx: AreaTx, graph: string, what: GraphItem, ids: readonly string[]): Promise<Map<string, GraphItemRow>> {
  if (ids.length === 0) return new Map()
  // each by its own key, also when the database has not counted a new table yet
  return new Map(all(await sqlOf(tx)<GraphItemRow>`
    select ${itemColumns(tx)} from unnest(${numbers(tx, ids)}) x(id) cross join lateral (
      select * from fact_graph_items o where o.area_id = ${tx.area} and o.graph_id = ${graph}::uuid and o.what = ${what} and o.item_id = x.id limit 1) i`).map((row) => [row.id, row]))
}
/** In the order of their numbers, to compare each of them. */
export async function graphItemsAfter(tx: AreaTx, graph: string, what: GraphItem, after: string, most: number): Promise<GraphItemRow[]> {
  return all(await sqlOf(tx)<GraphItemRow>`
    select ${itemColumns(tx)} from fact_graph_items i where i.area_id = ${tx.area} and i.graph_id = ${graph}::uuid and i.what = ${what} and i.item_id > ${after}::bigint order by i.item_id limit ${most}`)
}
export async function countGraphItems(tx: AreaTx, graph: string): Promise<{ things: number; facts: number }> {
  const rows = all(await sqlOf(tx)<{ what: GraphItem; count: number }>`select what, count(*)::int as count from fact_graph_items where area_id = ${tx.area} and graph_id = ${graph}::uuid group by what`)
  const of = (what: GraphItem): number => rows.find((row) => row.what === what)?.count ?? 0
  return { things: of('thing'), facts: of('fact') }
}
/** So many facts of the base are to lie there. */
export async function countFactsToLie(tx: AreaTx, base: string, links: readonly string[]): Promise<number> {
  return one(await sqlOf(tx)<{ count: number }>`select count(*)::int as count from knowledge_facts f where f.area_id = ${tx.area} and f.base_id = ${base} and ${lies(tx, links)}`)!.count
}

/** Before the database hears of them, so that nothing is over there that nobody here knows. Without a digest: perhaps it is there. */
export async function noteGraphPlans(tx: AreaTx, graph: string, plans: ReadonlyArray<Omit<GraphItemRow, 'digest'>>): Promise<void> {
  if (plans.length === 0) return
  await sqlOf(tx)`
    insert into fact_graph_items (area_id, graph_id, what, item_id, called, digest, from_id, to_id)
    select ${tx.area}, ${graph}::uuid, r.what, r.id, r.called, '', r."from", r."to" from jsonb_to_recordset(${JSON.stringify(plans)}::text::jsonb) as r (what text, id bigint, called text, "from" bigint, "to" bigint)
    on conflict (area_id, graph_id, what, item_id) do update set called = excluded.called, digest = '', from_id = excluded.from_id, to_id = excluded.to_id`
}
/** The facts that lie beside these things over there, or that wait for them. */
export async function itemsBeside(tx: AreaTx, graph: string, things: readonly string[]): Promise<string[]> {
  if (things.length === 0) return []
  return all(await sqlOf(tx)<{ id: string }>`
    select item_id::text as id from fact_graph_items where area_id = ${tx.area} and graph_id = ${graph}::uuid and what = 'fact' and (from_id = any(${numbers(tx, things)}) or to_id = any(${numbers(tx, things)}))`).map(({ id }) => id)
}
/** Every type that a relation of ours has or had over there. */
export async function typesOfGraph(tx: AreaTx, graph: string): Promise<string[]> {
  return all(await sqlOf(tx)<{ called: string }>`select distinct called from fact_graph_items where area_id = ${tx.area} and graph_id = ${graph}::uuid and what = 'fact' order by called`).map(({ called }) => called)
}

export interface GraphDone {
  written: readonly GraphItemRow[]
  /** They are not over there any more. */
  removed: ReadonlyArray<{ what: GraphItem; id: string }>
  /** The numbers of the changes that are done with it. One that came in the meantime stays. */
  changes: readonly string[]
  /** Somebody has changed them over there, and a person has to look. */
  differences: readonly NewDifference[]
  /** What has to be looked at because of it, such as a node whose last relation went. */
  next: ReadonlyArray<{ what: GraphItem; id: string }>
}
/** After the database has taken it. */
export async function noteGraphDone(tx: AreaTx, graph: string, { written, removed, changes, differences, next }: GraphDone, at: Date): Promise<void> {
  const sql = sqlOf(tx)
  if (written.length > 0) {
    await sql`
      insert into fact_graph_items (area_id, graph_id, what, item_id, called, digest, from_id, to_id)
      select ${tx.area}, ${graph}::uuid, r.what, r.id, r.called, r.digest, r."from", r."to" from jsonb_to_recordset(${JSON.stringify(written)}::text::jsonb) as r (what text, id bigint, called text, digest text, "from" bigint, "to" bigint)
      on conflict (area_id, graph_id, what, item_id) do update set called = excluded.called, digest = excluded.digest, from_id = excluded.from_id, to_id = excluded.to_id`
  }
  const settled = [...written.map(({ what, id }) => ({ what, id })), ...removed]
  for (const [what, of] of Map.groupBy(settled, (one) => one.what)) {
    await sql`delete from fact_graph_differences where area_id = ${tx.area} and graph_id = ${graph}::uuid and what = ${what} and item_id = any(${numbers(tx, of.map(({ id }) => id))})`
  }
  for (const [what, of] of Map.groupBy(removed, (one) => one.what)) {
    await sql`delete from fact_graph_items where area_id = ${tx.area} and graph_id = ${graph}::uuid and what = ${what} and item_id = any(${numbers(tx, of.map(({ id }) => id))})`
  }
  await noteDifferences(tx, graph, differences, at)
  await addGraphChanges(tx, graph, next)
  if (changes.length === 0) return
  // they were read one after the other, so nothing else lies between them. Without the first and the last one the database, which has not counted a new table yet, goes over all of it
  const [first, last] = changes.reduce(([least, most], one) => [BigInt(one) < least ? BigInt(one) : least, BigInt(one) > most ? BigInt(one) : most], [BigInt(changes[0]!), BigInt(changes[0]!)])
  await sql`delete from fact_graph_changes where area_id = ${tx.area} and graph_id = ${graph}::uuid and number >= ${String(first)}::bigint and number <= ${String(last)}::bigint and number = any(${numbers(tx, changes)})`
}

// --- What somebody has changed over there -----------------------------------------------------------------------------------------------------------

export type DifferenceKind = 'gone' | 'changed' | 'held'
export interface NewDifference {
  what: GraphItem
  id: string
  kind: DifferenceKind
  /** What stands there now. */
  theirs: Record<string, unknown> | null
}
export interface DifferenceRow extends NewDifference {
  seenAt: Date
}
export async function noteDifferences(tx: AreaTx, graph: string, differences: readonly NewDifference[], at: Date): Promise<void> {
  if (differences.length === 0) return
  await sqlOf(tx)`
    insert into fact_graph_differences (area_id, graph_id, what, item_id, kind, theirs, seen_at)
    select ${tx.area}, ${graph}::uuid, r.what, r.id, r.kind, r.theirs, ${at} from jsonb_to_recordset(${JSON.stringify(differences)}::text::jsonb) as r (what text, id bigint, kind text, theirs jsonb)
    on conflict (area_id, graph_id, what, item_id) do update set kind = excluded.kind, theirs = excluded.theirs, seen_at = case when fact_graph_differences.kind = excluded.kind then fact_graph_differences.seen_at else excluded.seen_at end`
}
/** They are as we have written them again. */
export async function dropDifferences(tx: AreaTx, graph: string, what: GraphItem, ids: readonly string[]): Promise<void> {
  if (ids.length > 0) await sqlOf(tx)`delete from fact_graph_differences where area_id = ${tx.area} and graph_id = ${graph}::uuid and what = ${what} and item_id = any(${numbers(tx, ids)})`
}
/** They belong to somebody else now. */
export async function forgetGraphItem(tx: AreaTx, graph: string, what: GraphItem, ids: readonly string[]): Promise<void> {
  await dropDifferences(tx, graph, what, ids)
  if (ids.length > 0) await sqlOf(tx)`delete from fact_graph_items where area_id = ${tx.area} and graph_id = ${graph}::uuid and what = ${what} and item_id = any(${numbers(tx, ids)})`
}
/** Of these, the ones that somebody has changed. */
export async function differencesOf(tx: AreaTx, graph: string, what: GraphItem, ids: readonly string[]): Promise<Map<string, DifferenceRow>> {
  if (ids.length === 0) return new Map()
  const rows = all(await sqlOf(tx)<Omit<DifferenceRow, 'theirs'> & { theirs: string | null }>`
    select what, item_id::text as id, kind, theirs::text as theirs, seen_at as "seenAt" from fact_graph_differences where area_id = ${tx.area} and graph_id = ${graph}::uuid and what = ${what} and item_id = any(${numbers(tx, ids)})`)
  return new Map(rows.map(({ theirs, ...row }) => [row.id, { ...row, theirs: theirs === null ? null : (JSON.parse(theirs) as Record<string, unknown>) }]))
}
/** A node that is gone takes its relations with it: they are not listed beside it. The ones that are seen first come first. */
const alone = (tx: AreaTx) => partOf(tx)`(x.what = 'thing' or not exists (
  select 1 from fact_graph_items i join fact_graph_differences n on n.area_id = i.area_id and n.graph_id = i.graph_id and n.what = 'thing' and n.item_id in (i.from_id, i.to_id) and n.kind = 'gone'
  where i.area_id = x.area_id and i.graph_id = x.graph_id and i.what = 'fact' and i.item_id = x.item_id and x.kind = 'gone'))`
export async function listDifferences(tx: AreaTx, graph: string, { after, limit }: { after: { at: Date; what: GraphItem; id: string } | null; limit: number }): Promise<DifferenceRow[]> {
  const rows = all(await sqlOf(tx)<Omit<DifferenceRow, 'theirs'> & { theirs: string | null }>`
    select x.what, x.item_id::text as id, x.kind, x.theirs::text as theirs, x.seen_at as "seenAt" from fact_graph_differences x
    where x.area_id = ${tx.area} and x.graph_id = ${graph}::uuid and ${alone(tx)} and (${after === null} or (x.seen_at, x.what, x.item_id) > (${after?.at ?? new Date(0)}::timestamptz, ${after?.what ?? ''}, ${after?.id ?? '0'}::bigint))
    order by x.seen_at, x.what, x.item_id limit ${limit}`)
  return rows.map(({ theirs, ...row }) => ({ ...row, theirs: theirs === null ? null : (JSON.parse(theirs) as Record<string, unknown>) }))
}
export async function countDifferences(tx: AreaTx, graph: string, most = 10_000): Promise<number> {
  return one(await sqlOf(tx)<{ count: number }>`select count(*)::int as count from (select 1 from fact_graph_differences x where x.area_id = ${tx.area} and x.graph_id = ${graph}::uuid and ${alone(tx)} limit ${most}) y`)!.count
}

// --- For whoever asks --------------------------------------------------------------------------------------------------------------------------------

/**
 * The graph that says the same as our own facts at this moment: it is whole, nothing has changed here since, and nobody has changed anything over there that counts for a question. Null: ask here.
 * `edition`: only the version that answers lies there.
 */
export async function readyFactGraph(tx: AreaTx, { base, place, edition, names }: { base: string; place: string; edition: number; names: GraphNames }): Promise<FactGraphRow | null> {
  const row = one(await sqlOf(tx)<RawGraph>`
    select ${columns(tx)} from fact_graphs g join knowledge_bases b on b.area_id = g.area_id and b.id = g.base_id
    where g.area_id = ${tx.area} and g.base_id = ${base} and g.place = ${place} and g.state = 'ready' and b.in_use = ${edition} and g.names = ${JSON.stringify(names)}::text::jsonb
      and not exists (select 1 from fact_graph_changes c where c.area_id = g.area_id and c.graph_id = g.id)
      and not exists (select 1 from fact_graph_differences x where x.area_id = g.area_id and x.graph_id = g.id and x.kind <> 'held') order by g.made_at limit 1`)
  return row && toGraph(row)
}
/** Facts beside these things that a document said once and does not say any more, up to a hundred. */
export async function countGone(tx: AreaTx, who: FactReader, { link, isBack }: { link: string; isBack: boolean }, things: readonly string[]): Promise<number> {
  const sql = sqlOf(tx)
  const part = partOf(tx)
  if ((await sql`select 1 from knowledge_facts where area_id = ${tx.area} and base_id = ${who.base} and state = 'gone' limit 1`).length === 0) return 0
  return one(await sql<{ count: number }>`
    select count(*)::int as count from (
      select 1 from knowledge_things n join knowledge_facts f on f.area_id = n.area_id and ${isBack ? part`f.to_id` : part`f.from_id`} = n.id and f.link = ${link} and f.state = 'gone' join search_documents d on ${readableOf(tx, who)}
      where n.area_id = ${tx.area} and n.base_id = ${who.base} and n.root_id = any(${numbers(tx, things)}) limit 100) x`)!.count
}
/** Every name of these things that a document gives which this reader may read, for looking for the same one in the graph of the customer. */
export async function namesTold(tx: AreaTx, who: FactReader, things: readonly string[]): Promise<Array<{ id: string; name: string }>> {
  if (things.length === 0) return []
  return all(await sqlOf(tx)<{ id: string; name: string }>`
    select n.root_id::text as id, n.name from knowledge_things n where n.area_id = ${tx.area} and n.base_id = ${who.base} and n.root_id = any(${numbers(tx, things)}) and (n.id = n.root_id or exists (
      select 1 from (
        select f.area_id, f.document_id from knowledge_facts f where f.area_id = n.area_id and f.from_id = n.id and f.state = 'approved'
        union all select f.area_id, f.document_id from knowledge_facts f where f.area_id = n.area_id and f.to_id = n.id and f.state = 'approved') f
      join search_documents d on ${readableOf(tx, who)}))`)
}
/** Names of things of a kind, to see how many of them another graph knows. The newest first, because a graph that is there often begins with the old ones. */
export async function namesToTry(tx: AreaTx, base: string, kind: string, most: number): Promise<string[]> {
  return all(await sqlOf(tx)<{ name: string }>`select name from knowledge_things where area_id = ${tx.area} and base_id = ${base} and kind = ${kind} and id = root_id order by id desc limit ${most}`).map(({ name }) => name)
}
/** The things of a kind that have one of these names, for this reader. */
export async function thingsNamed(tx: AreaTx, who: FactReader, kind: string, keys: readonly string[]): Promise<Map<string, string>> {
  const known = await thingsWithKeys(tx, who, [...new Set(keys)].map((key) => ({ key, loose: key })), 2 * keys.length + 200)
  const wanted = new Set(keys)
  return new Map(known.flatMap((one) => (one.kind === kind && wanted.has(one.key) ? [[one.key, one.id] as const] : [])))
}
