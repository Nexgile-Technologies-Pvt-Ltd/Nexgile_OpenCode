/**
 * Many facts of a base at once (KNW-5, `knowledge-facts/whole/`): the whole graph as numbers, and the same facts as a list. Both ask with the same words
 * here, so a picture and a list with the same filters cannot have different numbers.
 *
 * The graph comes as text with one row for each link: PostgreSQL reads a hundred thousand facts in a tenth of a second, and joining them with their
 * things there would take four times as long as doing it in the program.
 */
import { all, one, partOf, sqlOf, type AreaTx } from './internal.ts'
import { type FactReader, type FactRow, type FactState, numbers, readableOf, readFacts } from './knowledge-facts.ts'
import { words } from './knowledge-rows.ts'

export const CONFIRMED = ['yes', 'person', 'rule', 'no', 'all'] as const
export interface FactFilter {
  /** At least one of the two things of a fact is of one of these kinds. Empty: of any. */
  kinds?: readonly string[]
  /** Empty: every relation. */
  links?: readonly string[]
  /** The name of a document in the base. */
  document?: string | null
  /** The fact was found then or later, and before `until`. */
  since?: Date | null
  until?: Date | null
  /** The model was at least so sure, in percent. Leaves out facts of which nobody has said it. */
  sure?: number | null
  /** `yes`: approved. `person`, `rule`: approved by one. `no`: it waits for a person. `all`: approved, or it waits. */
  confirmed?: (typeof CONFIRMED)[number]
  /** The one thing is of this kind, and the other one of that: the facts of one line of the picture. */
  from?: string | null
  to?: string | null
}

type Part = ReturnType<ReturnType<typeof partOf>>
const together = (tx: AreaTx, conditions: readonly Part[]): Part => conditions.reduce((left, right) => partOf(tx)`${left} and ${right}`)
export const statesOf = ({ confirmed = 'yes' }: FactFilter): FactState[] => (confirmed === 'no' ? ['draft'] : confirmed === 'all' ? ['approved', 'draft'] : ['approved'])

/** The fact `f` of the document `d` fits, and this reader may read it. Only what somebody has chosen is asked, so the database has a plan for just that. */
function fits(tx: AreaTx, who: FactReader, filter: FactFilter, states: readonly FactState[] = statesOf(filter)): Part {
  const part = partOf(tx)
  const { kinds = [], links = [], document = null, since = null, until = null, sure = null, confirmed = 'yes', from = null, to = null } = filter
  // the things of a kind are looked up once, and not again for each fact
  const ofKinds = (these: readonly string[]): Part => part`(select k.id from knowledge_things k where k.area_id = ${tx.area} and k.base_id = ${who.base} and k.kind = any(${words(tx, these)}))`
  const conditions = [part`${readableOf(tx, who)} and f.area_id = ${tx.area} and f.base_id = ${who.base} and f.state = any(${words(tx, states)})`]
  if (confirmed === 'person' || confirmed === 'rule') conditions.push(part`f.by_rule = ${confirmed === 'rule'}`)
  if (links.length > 0) conditions.push(part`f.link = any(${words(tx, links)})`)
  if (document !== null) conditions.push(part`d.name = ${document}`)
  if (since !== null) conditions.push(part`f.made_at >= ${since}`)
  if (until !== null) conditions.push(part`f.made_at < ${until}`)
  if (sure !== null) conditions.push(part`f.sure >= ${sure}`)
  if (kinds.length > 0) conditions.push(part`(f.from_id in ${ofKinds(kinds)} or f.to_id in ${ofKinds(kinds)})`)
  if (from !== null) conditions.push(part`f.from_id in ${ofKinds([from])}`)
  if (to !== null) conditions.push(part`f.to_id in ${ofKinds([to])}`)
  return together(tx, conditions)
}

/** The facts and things of a graph, as numbers. */
export interface WholeRows {
  /** Of each link: `<number of the one name> <number of the other one> <number of the fact>`, one after the other. */
  facts: Array<{ link: string; state: FactState; numbers: string }>
  /** Of each kind: `<number of a name> <number of the thing that it means>`. Also names that none of these facts has. */
  things: Array<{ kind: string; numbers: string }>
  /** There are more facts that fit than could be read. */
  isPart: boolean
}

/** So few names are asked for by their numbers. */
const FEW = 5_000
/** Every fact that fits, but at most so many. `inOrder`: when it is only a part, always the same one: document after document. */
export async function loadWhole(tx: AreaTx, who: FactReader, filter: FactFilter, { most, inOrder = false, states }: { most: number; inOrder?: boolean; states?: readonly FactState[] }): Promise<WholeRows> {
  const part = partOf(tx)
  const isFitting = fits(tx, who, filter, states)
  const facts = all(await sqlOf(tx)<{ link: string; state: FactState; count: number; numbers: string }>`
    select x.link, x.state, count(*)::int as count, string_agg(x.from_id || ' ' || x.to_id || ' ' || x.id, ' ') as numbers from (
      ${inOrder
        ? part`select g.link, g.state, g.from_id, g.to_id, g.id from search_documents o cross join lateral (
            select f.link, f.state, f.from_id, f.to_id, f.id from knowledge_facts f join search_documents d on ${isFitting} where f.area_id = o.area_id and f.document_id = o.id order by f.id limit ${most}) g
            where o.area_id = ${tx.area} and o.shelf_id = (select b.shelf_id from knowledge_bases b where b.area_id = ${tx.area} and b.id = ${who.base}) order by o.id limit ${most}`
        : part`select f.link, f.state, f.from_id, f.to_id, f.id from knowledge_facts f join search_documents d on ${isFitting} limit ${most + 1}`}) x
    group by x.link, x.state`)
  const count = facts.reduce((sum, row) => sum + row.count, 0)
  if (count > most) return loadWhole(tx, who, filter, { most, inOrder: true, ...(states && { states }) })
  const names = count * 2 > FEW ? null : [...new Set(facts.flatMap((row) => row.numbers.split(' ').filter((_, at) => at % 3 !== 2)))]
  const things = count === 0 ? [] : all(await sqlOf(tx)<{ kind: string; numbers: string }>`
    select t.kind, string_agg(t.id || ' ' || t.root_id, ' ') as numbers from knowledge_things t
    where t.area_id = ${tx.area} and t.base_id = ${who.base} and ${names === null ? part`true` : part`t.id = any(${numbers(tx, names)})`} group by t.kind`)
  return { facts: facts.map(({ link, state, numbers: ids }) => ({ link, state, numbers: ids })), things, isPart: inOrder }
}

/** The same facts one after the other, the first one that was found first. */
export async function listFacts(tx: AreaTx, who: FactReader, filter: FactFilter, { after, limit }: { after: string | null; limit: number }): Promise<FactRow[]> {
  const part = partOf(tx)
  const ids = all(await sqlOf(tx)<{ id: string }>`
    select f.id::text as id from knowledge_facts f join search_documents d on ${fits(tx, who, filter)} where ${after === null ? part`true` : part`f.id > ${after}::bigint`} order by f.id limit ${limit}`)
  return readFacts(tx, who, ids.map(({ id }) => id))
}
export async function countListed(tx: AreaTx, who: FactReader, filter: FactFilter): Promise<number> {
  return one(await sqlOf(tx)<{ count: number }>`select count(*)::int as count from knowledge_facts f join search_documents d on ${fits(tx, who, filter)}`)!.count
}

export interface NamedRow {
  id: string
  kind: string
  name: string
}
/** What these things are called. */
export async function namesById(tx: AreaTx, base: string, ids: readonly string[]): Promise<Map<string, NamedRow>> {
  if (ids.length === 0) return new Map()
  const rows = all(await sqlOf(tx)<NamedRow>`select t.id::text as id, t.kind, t.name from knowledge_things t where t.area_id = ${tx.area} and t.base_id = ${base} and t.id = any(${numbers(tx, ids)})`)
  return new Map(rows.map((row) => [row.id, row]))
}

/** Of each fact, the document in which it stands, as the list of what waits names it. */
export async function documentsOfFacts(tx: AreaTx, base: string, ids: readonly string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map()
  const rows = all(await sqlOf(tx)<{ id: string; document: string }>`select f.id::text as id, f.document_id::text as document from knowledge_facts f where f.area_id = ${tx.area} and f.base_id = ${base} and f.id = any(${numbers(tx, ids)})`)
  return new Map(rows.map(({ id, document }) => [id, document]))
}

const forLike = (text: string): string => text.replace(/[\\%_]/g, '\\$&')
/**
 * The numbers of the things of the base in the order of their names, or only of those with these letters in one of their names. It names also what somebody may not read, so
 * whoever asks takes out of it only what they have found in a graph.
 */
export async function orderedByName(tx: AreaTx, base: string, { kind = null, find = null }: { kind?: string | null; find?: string | null } = {}): Promise<number[]> {
  const part = partOf(tx)
  const row = one(await sqlOf(tx)<{ ids: string | null }>`
    select string_agg(t.id::text, ' ' order by left(t.key, 100), t.id) as ids from knowledge_things t
    where t.area_id = ${tx.area} and t.base_id = ${base} and t.id = t.root_id and ${kind === null ? part`true` : part`t.kind = ${kind}`}
      and ${find === null ? part`true` : part`t.id in (select o.root_id from knowledge_things o where o.area_id = ${tx.area} and o.base_id = ${base} and o.key like ${`%${forLike(find)}%`})`}`)
  return row?.ids ? row.ids.split(' ').map(Number) : []
}
