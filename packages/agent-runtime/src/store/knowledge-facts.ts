/**
 * The facts of the knowledge bases (KBS-9): the kinds that the owner has approved, the things with their names, what the documents say about them, and
 * which names mean the same thing. A fact belongs to one text of one document, so it has the versions and the readers of that text: whoever may not read
 * the document gets neither the fact nor the names that only this document gives.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { all, one, partOf, sqlOf, type AreaTx } from './internal.ts'
import type { AboutBaseDocument, BaseRow } from './knowledge-bases.ts'
import { aboutFrom, words } from './knowledge-rows.ts'
import { saveableJson } from './saveable.ts'

/** Who looks, and into which version of the base. */
export interface FactReader {
  base: string
  edition: number
  /** As `readerOf` says it. Null: a program of the Runtime, which tells nobody. */
  reader: readonly string[] | null
  /** Documents of which nobody can say now who may read them. */
  closed?: readonly string[]
  /** No document at all that comes from one of these systems, such as `sharepoint`. */
  without?: readonly string[]
}
/** `d`: the document of the fact `f`. */
const readable = (tx: AreaTx, { edition, reader, closed = [], without = [] }: Omit<FactReader, 'base'>) => partOf(tx)`
  d.area_id = f.area_id and d.id = f.document_id and d.editions @> ${edition}::int and (${reader === null} or d.readers is null or d.readers && ${words(tx, reader ?? [])})
  and (${closed.length === 0} or d.name <> all(${words(tx, closed)})) and (${without.length === 0} or split_part(d.name, ':', 1) <> all(${words(tx, without)}))`
/** The numbers of things or facts as an array. PostgreSQL sees how many there are, and makes another plan for ten than for ten thousand. */
export const numbers = (tx: AreaTx, list: readonly string[]) => {
  if (list.some((id) => !/^\d{1,19}$/.test(id))) throw new TypeError('This is no number of a thing or a fact.')
  return partOf(tx)`${`{${list.join(',')}}`}::text::bigint[]`
}
export const readableOf = readable

// --- The approved kinds ---------------------------------------------------------------------------------------------------------------------------

export interface FactMapRow {
  /** As `FactMapSchema` reads them. */
  kinds: unknown[]
  links: unknown[]
  trusted: string[]
  trustedBy: string | null
  version: number
  changedBy: string
  changedAt: Date
  /** The version of the base with whose texts the facts were compared last. */
  compared: number
}

/** `holds`: nobody else changes it until the transaction ends. */
export async function getFactMap(tx: AreaTx, base: string, { holds = false }: { holds?: boolean } = {}): Promise<FactMapRow | null> {
  const part = partOf(tx)
  const row = one(await sqlOf(tx)<Omit<FactMapRow, 'kinds' | 'links' | 'trusted'> & { kinds: string; links: string; trusted: string }>`
    select kinds::text as kinds, links::text as links, to_jsonb(trusted)::text as trusted, trusted_by as "trustedBy", version, changed_by as "changedBy", changed_at as "changedAt", compared
    from knowledge_fact_maps where area_id = ${tx.area} and base_id = ${base} ${holds ? part`for update` : part``}`)
  return row && { ...row, kinds: JSON.parse(row.kinds) as unknown[], links: JSON.parse(row.links) as unknown[], trusted: JSON.parse(row.trusted) as string[] }
}

/** `version`: the one that whoever changes it has seen, 0 when there was none. False: somebody else was faster. */
export async function setFactMap(tx: AreaTx, base: Pick<BaseRow, 'id' | 'inUse'>, { kinds, links, trusted, version, by }: { kinds: readonly unknown[]; links: readonly unknown[]; trusted: readonly string[]; version: number; by: string }, at: Date): Promise<boolean> {
  const sql = sqlOf(tx)
  if (version === 0) {
    return (await sql`
      insert into knowledge_fact_maps (area_id, base_id, kinds, links, trusted, trusted_by, version, changed_by, changed_at, compared)
      values (${tx.area}, ${base.id}, ${saveableJson(kinds)}::text::jsonb, ${saveableJson(links)}::text::jsonb, ${words(tx, trusted)}, ${trusted.length === 0 ? null : by}, 1, ${by}, ${at}, ${base.inUse})
      on conflict do nothing returning base_id`).length > 0
  }
  return (await sql`
    update knowledge_fact_maps set kinds = ${saveableJson(kinds)}::text::jsonb, links = ${saveableJson(links)}::text::jsonb, version = version + 1, changed_by = ${by}, changed_at = ${at},
      trusted_by = case when ${trusted.length === 0} then null when trusted @> ${words(tx, trusted)} and trusted <@ ${words(tx, trusted)} then trusted_by else ${by} end, trusted = ${words(tx, trusted)}
    where area_id = ${tx.area} and base_id = ${base.id} and version = ${version} returning base_id`).length > 0
}

/** Links with facts, so that nobody takes one out without knowing it. */
export async function countByLink(tx: AreaTx, base: string): Promise<Map<string, number>> {
  return new Map(all(await sqlOf(tx)<{ link: string; count: number }>`
    select link, count(*)::int as count from knowledge_facts where area_id = ${tx.area} and base_id = ${base} and state in ('approved', 'draft') group by link`).map(({ link, count }) => [link, count]))
}

// --- Things ---------------------------------------------------------------------------------------------------------------------------------------

export interface ThingName {
  kind: string
  name: string
  key: string
  loose: string
}
const placeOfName = ({ kind, key }: Pick<ThingName, 'kind' | 'key'>): string => JSON.stringify([kind, key])

const oneAfterTheOther = (tx: AreaTx, base: string) => sqlOf(tx)`select pg_advisory_xact_lock(hashtextextended(${`knowledge_things ${tx.area} ${base}`}, 0))`

/** The numbers of these names, by kind and key. Whatever is new is there from now on, and beside a name that is nearly the same stands a question for a person. */
export async function putThings(tx: AreaTx, base: string, names: readonly ThingName[], at: Date): Promise<(name: Pick<ThingName, 'kind' | 'key'>) => string> {
  const sql = sqlOf(tx)
  const unique = [...new Map(names.map((name) => [placeOfName(name), name])).values()]
  if (unique.length === 0) return () => { throw new Error('There is no such name.') }
  const asked = saveableJson(unique)
  // one after the other in a base: two that bring "Nordwerk" and "Nordwerk GmbH" at the same moment would not see each other's name, and nobody would ask whether they are one
  await oneAfterTheOther(tx, base)
  const made = all(await sql<{ id: string }>`
    insert into knowledge_things (area_id, base_id, id, kind, name, key, loose, root_id, made_at) overriding system value
    select ${tx.area}, ${base}, n.id, n.kind, n.name, n.key, n.loose, n.id, ${at} from (
      select nextval(pg_get_serial_sequence('knowledge_things', 'id')) as id, r.kind, r.name, r.key, r.loose from (
        select v.value->>'kind' as kind, v.value->>'name' as name, v.value->>'key' as key, v.value->>'loose' as loose from jsonb_array_elements(${asked}::text::jsonb) with ordinality v
        where not exists (select 1 from knowledge_things t where t.area_id = ${tx.area} and t.base_id = ${base} and md5(t.key) = md5(v.value->>'key') and t.kind = v.value->>'kind') order by v.ordinality) r) n
    on conflict do nothing returning id::text as id`).map(({ id }) => id)
  if (made.length > 0) {
    // of many names that are nearly the same each is compared with the oldest one, and not each with each
    await sql`
      insert into knowledge_thing_pairs (area_id, base_id, one_id, two_id, why)
      select ${tx.area}, ${base}, o.id, t.id, 'spelling' from knowledge_things t
      cross join lateral (
        select x.id from knowledge_things x where x.area_id = t.area_id and x.base_id = t.base_id and md5(x.loose) = md5(t.loose) and x.kind = t.kind and x.id < t.id order by x.id limit 1) o
      where t.area_id = ${tx.area} and t.id = any(${numbers(tx, made)}) on conflict do nothing`
  }
  const rows = all(await sql<{ id: string; kind: string; key: string }>`
    select t.id::text as id, t.kind, t.key from jsonb_array_elements(${asked}::text::jsonb) v
    join knowledge_things t on t.area_id = ${tx.area} and t.base_id = ${base} and md5(t.key) = md5(v.value->>'key') and t.kind = v.value->>'kind'`)
  const ids = new Map(rows.map((row) => [placeOfName(row), row.id]))
  return (name) => {
    const id = ids.get(placeOfName(name))
    if (id === undefined) throw new Error('There is no such name.')
    return id
  }
}

/** A document says that these names mean one thing. A person decides whether that is so. */
export async function proposePairs(tx: AreaTx, base: string, pairs: ReadonlyArray<readonly [string, string]>): Promise<void> {
  const rows = pairs.filter(([a, b]) => a !== b).map(([a, b]) => (BigInt(a) < BigInt(b) ? [a, b] : [b, a]))
  if (rows.length === 0) return
  await sqlOf(tx)`
    insert into knowledge_thing_pairs (area_id, base_id, one_id, two_id, why)
    select distinct ${tx.area}, ${base}, (v.value->>0)::bigint, (v.value->>1)::bigint, 'said' from jsonb_array_elements(${JSON.stringify(rows)}::text::jsonb) v on conflict do nothing`
}

// --- Facts ----------------------------------------------------------------------------------------------------------------------------------------

export type FactState = 'draft' | 'approved' | 'refused' | 'gone'
export interface NewFact {
  from: string
  link: string
  to: string
  words: string
  part: number
  place: string
  /** In percent, as the model has said that has read it. */
  sure?: number | null
}

/** What one text says. What it has said before stays as it is, with what a person has said about it. How many are new. */
export async function addFacts(tx: AreaTx, base: string, document: string, facts: readonly NewFact[], { reading, rule }: { reading: number | null; /** The person whose rule approves them. Null: they wait for somebody. */ rule: string | null }, at: Date): Promise<number> {
  if (facts.length === 0) return 0
  return (await sqlOf(tx)`
    insert into knowledge_facts (area_id, base_id, document_id, from_id, link, to_id, words, part, place, state, by_rule, decided_by, decided_at, reading, sure, made_at)
    select ${tx.area}, ${base}, ${document}::uuid, (v.value->>'from')::bigint, v.value->>'link', (v.value->>'to')::bigint, v.value->>'words', (v.value->>'part')::int, v.value->>'place',
      ${rule === null ? 'draft' : 'approved'}, ${rule !== null}, ${rule}, ${rule === null ? null : at}::timestamptz, ${reading}, (v.value->>'sure')::smallint, ${at}
    from jsonb_array_elements(${saveableJson(facts)}::text::jsonb) with ordinality v order by v.ordinality
    on conflict (area_id, document_id, from_id, link, to_id) do nothing returning id`).length
}

export interface FactRow {
  id: string
  /** The thing, and not only the name in this document: `root_id`. */
  from: ThingOfFact
  link: string
  to: ThingOfFact
  words: string
  part: number
  place: string
  state: FactState
  byRule: boolean
  decidedBy: string | null
  decidedAt: Date | null
  /** In percent, how sure the model was that has read it. Null: nobody has said it. */
  sure: number | null
  foundAt: Date
  document: { name: string; title: string; about: AboutBaseDocument; version: number }
}
export interface ThingOfFact {
  id: string
  kind: string
  /** As this document writes it. */
  name: string
  /** As it is called everywhere. */
  main: string
}
type RawFact = Omit<FactRow, 'from' | 'to' | 'document'> & Record<'fromId' | 'fromKind' | 'fromName' | 'fromMain' | 'toId' | 'toKind' | 'toName' | 'toMain' | 'docName' | 'docTitle' | 'docAbout', string>
const toFact = ({ fromId, fromKind, fromName, fromMain, toId, toKind, toName, toMain, docName, docTitle, docAbout, ...row }: RawFact): FactRow => {
  const about = aboutFrom(docAbout)
  return {
    ...row, from: { id: fromId, kind: fromKind, name: fromName, main: fromMain }, to: { id: toId, kind: toKind, name: toName, main: toMain },
    document: { name: docName, title: docTitle, about, version: Number(about.version) },
  }
}
const factColumns = (tx: AreaTx) => partOf(tx)`
  f.id::text as id, f.link, f.words, f.part, f.place, f.state, f.by_rule as "byRule", f.decided_by as "decidedBy", f.decided_at as "decidedAt", f.sure::int as sure, f.made_at as "foundAt",
  a.root_id::text as "fromId", a.kind as "fromKind", a.name as "fromName", ar.name as "fromMain", b.root_id::text as "toId", b.kind as "toKind", b.name as "toName", br.name as "toMain",
  d.name as "docName", d.title as "docTitle", d.about::text as "docAbout"`
/**
 * One thing by its number, for each row (`offset 0`). While PostgreSQL has not counted a table that a reading has just filled, it would go through all things of the area for each
 * row instead: three seconds for the thousand facts of one document.
 */
export const thingBy = (tx: AreaTx, id: ReturnType<ReturnType<typeof partOf>>) => partOf(tx)`lateral (select t.id, t.root_id, t.kind, t.name, t.key from knowledge_things t where t.area_id = ${tx.area} and t.id = ${id} offset 0)`
const factJoins = (tx: AreaTx) => {
  const part = partOf(tx)
  return part`cross join ${thingBy(tx, part`f.from_id`)} a cross join ${thingBy(tx, part`a.root_id`)} ar cross join ${thingBy(tx, part`f.to_id`)} b cross join ${thingBy(tx, part`b.root_id`)} br`
}

/** These facts, in this order. One that this reader may not read is left out. */
export async function readFacts(tx: AreaTx, who: FactReader, ids: readonly string[]): Promise<FactRow[]> {
  if (ids.length === 0) return []
  const rows = all(await sqlOf(tx)<RawFact>`
    select ${factColumns(tx)} from knowledge_facts f join search_documents d on ${readable(tx, who)} ${factJoins(tx)}
    where f.area_id = ${tx.area} and f.base_id = ${who.base} and f.id = any(${numbers(tx, ids)})`).map(toFact)
  const known = new Map(rows.map((row) => [row.id, row]))
  return ids.flatMap((id) => known.get(id) ?? [])
}

export interface FactCounts {
  approved: number
  draft: number
  /** Said by an earlier text of a document, and not by the one of this version. */
  gone: number
}
export async function countFacts(tx: AreaTx, who: FactReader): Promise<FactCounts> {
  const rows = all(await sqlOf(tx)<{ state: FactState; count: number }>`
    select f.state, sum(f.count)::int as count from (
      select area_id, document_id, state, count(*) as count from knowledge_facts where area_id = ${tx.area} and base_id = ${who.base} and state in ('approved', 'draft', 'gone') group by area_id, document_id, state) f
    join search_documents d on ${readable(tx, who)} group by f.state`)
  const of = (state: FactState): number => rows.find((row) => row.state === state)?.count ?? 0
  return { approved: of('approved'), draft: of('draft'), gone: of('gone') }
}

export interface FactGroup {
  document: string
  name: string
  title: string
  /** Of the document, when a source has brought it. */
  source: string | null
  count: number
}
/** The documents of which facts wait for a person, the ones with the most first. */
export async function listWaitingDocuments(tx: AreaTx, who: FactReader, { after, limit }: { after: { count: number; document: string } | null; limit: number }): Promise<FactGroup[]> {
  return all(await sqlOf(tx)<FactGroup>`
    select d.id::text as document, d.name, d.title, d.about->>'source' as source, f.count from (
      select area_id, document_id, count(*)::int as count from knowledge_facts where area_id = ${tx.area} and base_id = ${who.base} and state = 'draft' group by area_id, document_id) f
    join search_documents d on ${readable(tx, who)}
    where ${after === null} or (f.count, f.document_id) < (${after?.count ?? 0}::int, ${after?.document ?? '00000000-0000-0000-0000-000000000000'}::uuid)
    order by f.count desc, f.document_id desc limit ${limit}`)
}

/** What a text of a document says, in the order in which it stands there. */
export async function listFactsOfDocument(tx: AreaTx, who: FactReader, document: string, { states, after, limit }: { states: readonly FactState[]; after: { part: number; id: string } | null; limit: number }): Promise<FactRow[]> {
  const ids = all(await sqlOf(tx)<{ id: string }>`
    select f.id::text as id from knowledge_facts f join search_documents d on ${readable(tx, who)}
    where f.area_id = ${tx.area} and f.base_id = ${who.base} and f.document_id = ${document}::uuid and f.state = any(${words(tx, states)})
      and (${after === null} or (f.part, f.id) > (${after?.part ?? 0}::int, ${after?.id ?? '0'}::bigint))
    order by f.part, f.id limit ${limit}`)
  return readFacts(tx, who, ids.map(({ id }) => id))
}

/**
 * A person has compared these facts with their documents. `was`: as they saw them; one that somebody else has decided in the meantime stays as that
 * person has said. `draft`: they take back what they have said, and it waits for a person again. The numbers of those that were changed.
 */
export async function decideFacts(tx: AreaTx, who: FactReader, ids: readonly string[], { was, is, by }: { was: FactState; is: Exclude<FactState, 'gone'>; by: string }, at: Date): Promise<string[]> {
  if (ids.length === 0) return []
  const [decidedBy, decidedAt] = is === 'draft' ? [null, null] : [by, at]
  return all(await sqlOf(tx)<{ id: string }>`
    update knowledge_facts f set state = ${is}, by_rule = false, decided_by = ${decidedBy}::text, decided_at = ${decidedAt}::timestamptz from search_documents d
    where ${readable(tx, who)} and f.area_id = ${tx.area} and f.base_id = ${who.base} and f.id = any(${numbers(tx, ids)}) and f.state = ${was} returning f.id::text as id`).map(({ id }) => id)
}

// --- What belongs to a thing ------------------------------------------------------------------------------------------------------------------------

export interface ThingRow {
  id: string
  kind: string
  name: string
  /** Every other name that a person has said to mean the same thing. */
  also: string[]
}
interface RawThing extends Omit<ThingRow, 'also'> {
  also: string
}
const toThing = <T extends RawThing>({ also, ...row }: T) => ({ ...row, also: JSON.parse(also) as string[] })

/** Some approved fact, or one that waits for a person, that this reader may read says something about the thing `t`. */
const isTold = (tx: AreaTx, who: FactReader, { drafts = false }: { drafts?: boolean } = {}) => partOf(tx)`exists (
  select 1 from knowledge_things m cross join lateral (
    select f.area_id, f.document_id from knowledge_facts f where f.area_id = m.area_id and f.from_id = m.id and (f.state = 'approved' or (${drafts} and f.state = 'draft'))
    union all select f.area_id, f.document_id from knowledge_facts f where f.area_id = m.area_id and f.to_id = m.id and (f.state = 'approved' or (${drafts} and f.state = 'draft'))) f
  join search_documents d on ${readable(tx, who)} where m.area_id = t.area_id and m.root_id = t.root_id)`
/** The other names of the thing `t`, which stands for all of them. Only those that a document gives which this reader may read. */
const alsoOf = (tx: AreaTx, who: FactReader) => partOf(tx)`coalesce((
  select jsonb_agg(o.name order by o.id) from knowledge_things o where o.area_id = t.area_id and o.root_id = t.id and o.id <> t.id and exists (
    select 1 from (
      select f.area_id, f.document_id from knowledge_facts f where f.area_id = o.area_id and f.from_id = o.id and f.state <> 'refused'
      union all select f.area_id, f.document_id from knowledge_facts f where f.area_id = o.area_id and f.to_id = o.id and f.state <> 'refused') f
    join search_documents d on ${readable(tx, who)})), '[]')::text as also`

export async function getThing(tx: AreaTx, who: FactReader, id: string): Promise<ThingRow | null> {
  const row = one(await sqlOf(tx)<RawThing>`
    select r.id::text as id, r.kind, r.name, r.also from knowledge_things asked cross join lateral (
      select t.id, t.kind, t.name, ${alsoOf(tx, who)} from knowledge_things t where t.area_id = asked.area_id and t.id = asked.root_id and ${isTold(tx, who, { drafts: true })}) r
    where asked.area_id = ${tx.area} and asked.base_id = ${who.base} and asked.id = ${id}::bigint`)
  return row && toThing(row)
}

const forLike = (text: string): string => text.replace(/[\\%_]/g, '\\$&')
/** Things by their name. `beginsWith`: with these letters; otherwise they stand anywhere in it. */
export async function listThings(tx: AreaTx, who: FactReader, { find, kind, beginsWith = false, after, limit }: { find: string | null; kind: string | null; beginsWith?: boolean; after: { key: string; id: string } | null; limit: number }): Promise<Array<ThingRow & { key: string; /** The name that was found: the next page begins behind it. */ nameId: string }>> {
  const part = partOf(tx)
  const named = find === null ? part`true` : beginsWith ? part`left(t.key, 100) like ${`${forLike(startOf(find, 100))}%`}` : part`t.key like ${`%${forLike(find)}%`}`
  // a name that was joined with another one is found as well, and shows the thing that stands for both
  return all(await sqlOf(tx)<RawThing & { key: string; nameId: string }>`
    select r.id::text as id, r.kind, r.name, f.key, f.id::text as "nameId", to_jsonb(array(select o.name from knowledge_things o where o.area_id = r.area_id and o.root_id = r.id and o.id <> r.id order by o.id))::text as also
    from (
      select t.area_id, t.id, t.root_id, left(t.key, 100) as key from knowledge_things t
      where t.area_id = ${tx.area} and t.base_id = ${who.base} and ${named} and (${kind}::text is null or t.kind = ${kind})
        and (${find === null ? part`t.id = t.root_id` : part`true`})
        and (${after === null} or (left(t.key, 100), t.id) > (${after?.key ?? ''}, ${after?.id ?? '0'}::bigint)) and ${isTold(tx, who)}
      order by left(t.key, 100), t.id limit ${limit}) f
    join knowledge_things r on r.area_id = f.area_id and r.id = f.root_id order by f.key, f.id`).map(toThing)
}
/** The names with one of these keys, each with the thing that it means. */
export async function thingsWithKeys(tx: AreaTx, who: FactReader, keys: readonly { key: string; loose: string }[], limit: number): Promise<Array<{ id: string; kind: string; name: string; main: string; key: string; loose: string }>> {
  if (keys.length === 0) return []
  const [exact, near] = [[...new Set(keys.map(({ key }) => key))], [...new Set(keys.map(({ loose }) => loose))]]
  return all(await sqlOf(tx)<{ id: string; kind: string; name: string; main: string; key: string; loose: string }>`
    select t.root_id::text as id, t.kind, t.name, r.name as main, t.key, t.loose from (
      select id from knowledge_things where area_id = ${tx.area} and base_id = ${who.base} and md5(key) = any(array(select md5(k) from unnest(${words(tx, exact)}) k))
      union select id from knowledge_things where area_id = ${tx.area} and base_id = ${who.base} and md5(loose) = any(array(select md5(k) from unnest(${words(tx, near)}) k))) x
    join knowledge_things t on t.area_id = ${tx.area} and t.id = x.id join knowledge_things r on r.area_id = t.area_id and r.id = t.root_id
    where ${isTold(tx, who)} order by t.id limit ${limit}`)
}

/** The facts on both sides of a thing. `counts`: how many there are of each link and direction, whatever the limit leaves out. */
export async function factsAround(tx: AreaTx, who: FactReader, thing: string, { states = ['approved'], each }: { states?: readonly FactState[]; /** Of one link in one direction. */ each: number }): Promise<{ facts: FactRow[]; counts: Array<{ link: string; isBack: boolean; count: number }> }> {
  const sql = sqlOf(tx)
  const part = partOf(tx)
  const sides = [false, true] as const
  const facts: FactRow[] = []
  const counts: Array<{ link: string; isBack: boolean; count: number }> = []
  for (const isBack of sides) {
    const own = isBack ? part`f.to_id` : part`f.from_id`
    const found = part`
      select f.area_id, f.id, f.link, count(*) over (partition by f.link)::int as count, row_number() over (partition by f.link order by f.id) as place
      from knowledge_things m join knowledge_facts f on f.area_id = m.area_id and ${own} = m.id and f.state = any(${words(tx, states)}) join search_documents d on ${readable(tx, who)}
      where m.area_id = ${tx.area} and m.base_id = ${who.base} and m.root_id = ${thing}::bigint`
    const rows = all(await sql<{ id: string; link: string; count: number }>`select id::text as id, link, count from (${found}) x where place <= ${each} order by link, place`)
    for (const [link, of] of Map.groupBy(rows, (row) => row.link)) counts.push({ link, isBack, count: of[0]!.count })
    facts.push(...(await readFacts(tx, who, rows.map(({ id }) => id))))
  }
  return { facts, counts }
}

/** Of these things, on this side of the link: the facts that name another thing on the other side than these do. Only one of them can be true. */
export async function otherFacts(tx: AreaTx, who: FactReader, { link, side, things, limit }: { link: string; side: 'from' | 'to'; things: readonly string[]; limit: number }): Promise<Array<{ thing: string; facts: string[] }>> {
  if (things.length === 0) return []
  const part = partOf(tx)
  const [own, far] = side === 'from' ? [part`f.from_id`, part`f.to_id`] : [part`f.to_id`, part`f.from_id`]
  return all(await sqlOf(tx)<{ thing: string; facts: string }>`
    select x.thing::text as thing, jsonb_agg(x.id::text order by x.id)::text as facts from (
      select m.root_id as thing, o.root_id as other, min(f.id) as id from knowledge_things m
      join knowledge_facts f on f.area_id = m.area_id and ${own} = m.id and f.link = ${link} and f.state = 'approved' join search_documents d on ${readable(tx, who)}
      cross join ${thingBy(tx, far)} o
      where m.area_id = ${tx.area} and m.root_id = any(${numbers(tx, things)}) group by m.root_id, o.root_id) x
    group by x.thing having count(*) > 1 order by x.thing limit ${limit}`).map(({ thing, facts }) => ({ thing, facts: JSON.parse(facts) as string[] }))
}

// --- One thing under two names ------------------------------------------------------------------------------------------------------------------------

export interface PairRow {
  one: ThingRow
  two: ThingRow
  why: 'spelling' | 'said'
  state: 'open' | 'same' | 'two'
  decidedBy: string | null
  decidedAt: Date | null
}
const pairJoins = (tx: AreaTx) => {
  const part = partOf(tx)
  return part`cross join ${thingBy(tx, part`p.one_id`)} a cross join ${thingBy(tx, part`p.two_id`)} b`
}
const pairsWanted = (tx: AreaTx, who: FactReader, state: PairRow['state']) => partOf(tx)`
  p.area_id = ${tx.area} and p.base_id = ${who.base} and p.state = ${state} and (${state !== 'open'} or a.root_id <> b.root_id)
  and case when exists (select 1 from knowledge_things t where t.area_id = p.area_id and t.id = p.two_id and ${toldAsNamed(tx, who)})
    then exists (select 1 from knowledge_things t where t.area_id = p.area_id and t.id = p.one_id and ${toldAsNamed(tx, who)}) else false end`
/**
 * A document that this reader may read uses this very name. The name of the own company can stand in each of 50,000 facts: so one fact after the other is looked at, until one is found, and
 * of two names the one that came later is looked at first, because it is seldom the one that stands everywhere.
 */
const toldAsNamed = (tx: AreaTx, who: FactReader) => partOf(tx)`exists (
  select 1 from (
    select f.area_id, f.document_id from knowledge_facts f where f.area_id = t.area_id and f.from_id = t.id and f.state in ('approved', 'draft')
    union all select f.area_id, f.document_id from knowledge_facts f where f.area_id = t.area_id and f.to_id = t.id and f.state in ('approved', 'draft')) f
  cross join lateral (select 1 from search_documents d where ${readable(tx, who)} offset 0) d)`

export async function listPairs(tx: AreaTx, who: FactReader, state: PairRow['state'], { after, limit }: { after: { one: string; two: string } | null; limit: number }): Promise<PairRow[]> {
  const rows = all(await sqlOf(tx)<Record<'oneId' | 'oneKind' | 'oneName' | 'twoId' | 'twoKind' | 'twoName', string> & Pick<PairRow, 'why' | 'state' | 'decidedBy' | 'decidedAt'>>`
    select a.id::text as "oneId", a.kind as "oneKind", a.name as "oneName", b.id::text as "twoId", b.kind as "twoKind", b.name as "twoName", p.why, p.state, p.decided_by as "decidedBy", p.decided_at as "decidedAt"
    from knowledge_thing_pairs p ${pairJoins(tx)}
    where ${pairsWanted(tx, who, state)} and (${after === null} or (p.one_id, p.two_id) > (${after?.one ?? '0'}::bigint, ${after?.two ?? '0'}::bigint)) order by p.one_id, p.two_id limit ${limit}`)
  return rows.map(({ oneId, oneKind, oneName, twoId, twoKind, twoName, ...row }) => ({ ...row, one: { id: oneId, kind: oneKind, name: oneName, also: [] }, two: { id: twoId, kind: twoKind, name: twoName, also: [] } }))
}
export async function countPairs(tx: AreaTx, who: FactReader, state: PairRow['state'], most = 1_000): Promise<number> {
  return one(await sqlOf(tx)<{ count: number }>`
    select count(*)::int as count from (select 1 from knowledge_thing_pairs p ${pairJoins(tx)}
      where ${pairsWanted(tx, who, state)} limit ${most}) x`)!.count
}

/** Those of these things that can be the same as another one, and nobody has decided it. */
export async function undecidedOf(tx: AreaTx, who: FactReader, things: readonly string[]): Promise<Set<string>> {
  if (things.length === 0) return new Set()
  return new Set(all(await sqlOf(tx)<{ id: string }>`
    select distinct m.root_id::text as id from knowledge_things m join knowledge_thing_pairs p on p.area_id = m.area_id and m.id in (p.one_id, p.two_id)
      ${pairJoins(tx)}
    where m.area_id = ${tx.area} and m.root_id = any(${numbers(tx, things)}) and ${pairsWanted(tx, who, 'open')}`).map(({ id }) => id))
}

/**
 * What a person says about two names, or takes back (`open`). `was`: as they saw it. False: somebody else was faster, or there is no such pair. The names
 * that belong together are found again from what still holds, so undoing one step leaves every other one as it was.
 */
export async function decidePair(tx: AreaTx, base: string, [one_, two]: readonly [string, string], { was, is, by }: { was: PairRow['state']; is: PairRow['state']; by: string }, at: Date): Promise<boolean> {
  const sql = sqlOf(tx)
  // two people who join names of one group at once would each see only half of it
  await sql`select 1 from knowledge_fact_maps where area_id = ${tx.area} and base_id = ${base} for update`
  const [first, last] = BigInt(one_) < BigInt(two) ? [one_, two] : [two, one_]
  const isChanged = (await sql`
    update knowledge_thing_pairs set state = ${is}, decided_by = ${is === 'open' ? null : by}, decided_at = ${is === 'open' ? null : at}::timestamptz
    where area_id = ${tx.area} and base_id = ${base} and one_id = ${first}::bigint and two_id = ${last}::bigint and state = ${was} returning one_id`).length > 0
  if (isChanged && (was === 'same' || is === 'same')) await regroup(tx, [first, last])
  return isChanged
}

/**
 * A person says that a thing is called otherwise from now on. What documents write stays their word: the name before is another name of the same thing, and
 * the facts that say it stay with it. `taken`: another thing of this kind has the name, so the two may be one, and that is another question.
 */
export async function renameThing(tx: AreaTx, base: string, id: string, { name, key, loose }: Omit<ThingName, 'kind'>, by: string, at: Date): Promise<'done' | 'taken' | 'gone'> {
  const sql = sqlOf(tx)
  await sql`select 1 from knowledge_fact_maps where area_id = ${tx.area} and base_id = ${base} for update`
  await oneAfterTheOther(tx, base)
  const now = one(await sql<{ kind: string; name: string; key: string; loose: string }>`select kind, name, key, loose from knowledge_things where area_id = ${tx.area} and base_id = ${base} and id = ${id}::bigint and root_id = id`)
  if (!now) return 'gone'
  if (now.name === name) return 'done'
  const other = one(await sql<{ id: string; root: string }>`select id::text as id, root_id::text as root from knowledge_things where area_id = ${tx.area} and base_id = ${base} and kind = ${now.kind} and md5(key) = md5(${key})`)
  if (other && other.root !== id) return 'taken'
  const move = async (from: string, to: string): Promise<void> => {
    await sql`update knowledge_facts set from_id = ${to}::bigint where area_id = ${tx.area} and from_id = ${from}::bigint`
    await sql`update knowledge_facts set to_id = ${to}::bigint where area_id = ${tx.area} and to_id = ${from}::bigint`
  }
  /** A row without a name of its own yet: no name begins with this sign. */
  const make = async (): Promise<string> =>
    one(await sql<{ id: string }>`insert into knowledge_things (area_id, base_id, kind, name, key, loose, root_id, made_at) values (${tx.area}, ${base}, ${now.kind}, '-', ${`\u0001${Bun.randomUUIDv7()}`}, '-', ${id}::bigint, ${at}) returning id::text as id`)!.id
  const call = (row: string, its: { name: string; key: string; loose: string }) => sql`update knowledge_things set name = ${its.name}, key = ${its.key}, loose = ${its.loose} where area_id = ${tx.area} and id = ${row}::bigint`
  if (key === now.key) await call(id, { name, key, loose })
  else {
    // the two change places, and each document stays with the name that it writes
    const [before, between] = [other?.id ?? (await make()), other ? await make() : null]
    await move(id, between ?? before)
    if (between !== null) {
      await move(before, id)
      await move(between, before)
      await call(before, { ...now, key: `\u0001${Bun.randomUUIDv7()}` })
      await sql`delete from knowledge_things where area_id = ${tx.area} and id = ${between}::bigint`
    }
    await call(id, { name, key, loose })
    await call(before, now)
    await sql`
      insert into knowledge_thing_pairs (area_id, base_id, one_id, two_id, why, state, decided_by, decided_at) values (${tx.area}, ${base}, ${id}::bigint, ${before}::bigint, 'said', 'same', ${by}, ${at})
      on conflict (area_id, one_id, two_id) do update set state = 'same', decided_by = excluded.decided_by, decided_at = excluded.decided_at`
  }
  return 'done'
}

/** Makes the groups of these names again, out of what people have said. */
async function regroup(tx: AreaTx, names: readonly string[]): Promise<void> {
  const sql = sqlOf(tx)
  // whoever is in a group with them now, or will be
  const members = all(await sql<{ id: string }>`
    with recursive near (id) as (
      select id from knowledge_things where area_id = ${tx.area} and root_id in (select root_id from knowledge_things where area_id = ${tx.area} and id = any(${numbers(tx, names)}))
      union select case when p.one_id = n.id then p.two_id else p.one_id end from near n join knowledge_thing_pairs p on p.area_id = ${tx.area} and p.state = 'same' and (p.one_id = n.id or p.two_id = n.id))
    select id::text as id from near`).map(({ id }) => id)
  const edges = all(await sql<{ one: string; two: string }>`
    select one_id::text as one, two_id::text as two from knowledge_thing_pairs where area_id = ${tx.area} and state = 'same' and one_id = any(${numbers(tx, members)}) and two_id = any(${numbers(tx, members)})`)
  const root = new Map(members.map((id) => [id, id]))
  const top = (id: string): string => {
    let at = id
    while (root.get(at) !== at) at = root.get(at)!
    return at
  }
  for (const { one: a, two: b } of edges) {
    const [x, y] = [top(a), top(b)]
    if (x !== y) root.set(BigInt(x) < BigInt(y) ? y : x, BigInt(x) < BigInt(y) ? x : y)
  }
  await sql`
    update knowledge_things t set root_id = (v.value->>1)::bigint from jsonb_array_elements(${JSON.stringify(members.map((id) => [id, top(id)]))}::text::jsonb) v
    where t.area_id = ${tx.area} and t.id = (v.value->>0)::bigint and t.root_id <> (v.value->>1)::bigint`
}

/**
 * Takes out names of which no document says anything any more. `ids`: only of these; null: of the whole base, but for names about which a person has said
 * something. When a name goes that held two others together, these stay together.
 */
export async function dropThings(tx: AreaTx, base: string, ids: readonly string[] | null): Promise<number> {
  const sql = sqlOf(tx)
  const part = partOf(tx)
  // a document that says something about one of them at this moment is written down first
  await oneAfterTheOther(tx, base)
  const empty = all(await sql<{ id: string }>`
    select t.id::text as id from knowledge_things t where t.area_id = ${tx.area} and t.base_id = ${base}
      and ${ids === null ? part`not exists (select 1 from knowledge_thing_pairs p where p.area_id = t.area_id and t.id in (p.one_id, p.two_id) and p.state <> 'open')` : part`t.id = any(${numbers(tx, ids)})`}
      and not exists (select 1 from knowledge_facts f where f.area_id = t.area_id and f.from_id = t.id) and not exists (select 1 from knowledge_facts f where f.area_id = t.area_id and f.to_id = t.id)`).map(({ id }) => id)
  if (empty.length === 0) return 0
  const left = new Set<string>()
  // nobody has said anything about the others: their pairs go with them
  for (const id of ids === null ? [] : empty) {
    const near = all(await sql<{ id: string; by: string; at: Date }>`
      delete from knowledge_thing_pairs where area_id = ${tx.area} and ${id}::bigint in (one_id, two_id) and state = 'same'
      returning (case when one_id = ${id}::bigint then two_id else one_id end)::text as id, decided_by as by, decided_at as at`)
    for (const one of near) left.add(one.id)
    const [first, ...others] = near
    for (const other of others) {
      const [a, b] = BigInt(first!.id) < BigInt(other.id) ? [first!.id, other.id] : [other.id, first!.id]
      await sql`
        insert into knowledge_thing_pairs (area_id, base_id, one_id, two_id, why, state, decided_by, decided_at) values (${tx.area}, ${base}, ${a}::bigint, ${b}::bigint, 'said', 'same', ${other.by}, ${other.at})
        on conflict (area_id, one_id, two_id) do update set state = 'same', decided_by = excluded.decided_by, decided_at = excluded.decided_at`
    }
  }
  await sql`delete from knowledge_things where area_id = ${tx.area} and id = any(${numbers(tx, empty)})`
  const still = [...left].filter((id) => !empty.includes(id))
  if (still.length > 0) {
    await regroup(tx, still)
    // a name that only a person has given says nothing without the document whose thing it names
    await sql`
      delete from knowledge_things t where t.area_id = ${tx.area} and t.id = any(${numbers(tx, still)}) and not exists (select 1 from knowledge_things o where o.area_id = t.area_id and o.root_id = t.id and o.id <> t.id)
        and not exists (select 1 from knowledge_facts f where f.area_id = t.area_id and f.from_id = t.id) and not exists (select 1 from knowledge_facts f where f.area_id = t.area_id and f.to_id = t.id)`
  }
  return empty.length
}
/** The names in the facts of these texts, for whoever takes the texts out. */
export async function thingsOfDocuments(tx: AreaTx, documents: readonly string[]): Promise<string[]> {
  if (documents.length === 0) return []
  const part = partOf(tx)
  const which = part`area_id = ${tx.area} and document_id = any(array(select jsonb_array_elements_text(${JSON.stringify(documents)}::text::jsonb)::uuid))`
  return all(await sqlOf(tx)<{ id: string }>`select from_id::text as id from knowledge_facts where ${which} union select to_id::text from knowledge_facts where ${which}`).map(({ id }) => id)
}
