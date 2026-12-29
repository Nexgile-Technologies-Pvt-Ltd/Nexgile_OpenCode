/**
 * One link of a checked path at a time (KBS-9, `knowledge-facts/path.ts`): from these things over this link to those on its other side. The names of the
 * link and the numbers of the things are values here, so a path can only read, and only in its own base.
 */
import { all, partOf, sqlOf, type AreaTx } from './internal.ts'
import { type FactReader, numbers, readableOf, thingBy } from './knowledge-facts.ts'

const LATE = '57014'
/** All of it took longer than it may. */
export const tookTooLong = (error: unknown): boolean => {
  const { code, errno } = (error ?? {}) as { code?: unknown; errno?: unknown }
  return code === LATE || errno === LATE
}

/** From here on, each question of this transaction ends after so many milliseconds, and gets a plan for the things that it is about. */
export async function endAfter(tx: AreaTx, ms: number): Promise<void> {
  await sqlOf(tx)`select set_config('statement_timeout', ${String(Math.max(1, Math.ceil(ms)))}, true), set_config('plan_cache_mode', 'force_custom_plan', true)`
}

export interface StepOfPath {
  link: string
  isBack: boolean
}
const sidesOf = (tx: AreaTx, { isBack }: StepOfPath) => {
  const part = partOf(tx)
  return isBack ? { here: part`f.to_id`, there: part`f.from_id` } : { here: part`f.from_id`, there: part`f.to_id` }
}

/**
 * Every name of these things. Each step asks for them first, then for their facts, and only then which documents the person may read: the database cannot
 * know how many documents those are, and would go over all of them.
 */
const namesOf = (tx: AreaTx, who: FactReader, things: readonly string[]) =>
  partOf(tx)`select n.id, n.root_id from knowledge_things n where n.area_id = ${tx.area} and n.base_id = ${who.base} and n.root_id = any(${numbers(tx, things)})`

/** The things on the other side, each once. One more than `most` when there are others. `gone`: facts, up to a hundred, that a document said before and does not say any more. */
export async function stepForward(tx: AreaTx, who: FactReader, step: StepOfPath, things: readonly string[], most: number): Promise<{ reached: string[]; gone: number }> {
  const { here, there } = sidesOf(tx, step)
  const rows = all(await sqlOf(tx)<{ id: string | null; gone: number }>`
    with m as materialized (${namesOf(tx, who, things)}),
    said as materialized (select f.area_id, f.document_id, ${there} as far, f.state from m join knowledge_facts f on f.area_id = ${tx.area} and ${here} = m.id and f.link = ${step.link} and f.state in ('approved', 'gone')),
    f as materialized (select f.far, bool_or(f.state = 'approved') as good, count(*) filter (where f.state = 'gone') as gone from said f join search_documents d on ${readableOf(tx, who)} group by 1),
    r as (select distinct o.root_id from knowledge_things o where o.area_id = ${tx.area} and o.id = any(array(select far from f where good)) limit ${most + 1})
    select root_id::text as id, 0 as gone from r union all select null, least(coalesce(sum(gone), 0), 100)::int from f`)
  return { reached: rows.flatMap(({ id }) => id ?? []), gone: rows.find(({ id }) => id === null)!.gone }
}

/** For each of these things one fact that leads there from one of those before it: the first one that was found. */
export async function stepBack(tx: AreaTx, who: FactReader, step: StepOfPath, reached: readonly string[], before: readonly string[]): Promise<Array<{ there: string; here: string; fact: string }>> {
  const { here, there } = sidesOf(tx, step)
  return all(await sqlOf(tx)<{ there: string; here: string; fact: string }>`
    with m as materialized (${namesOf(tx, who, reached)}),
    said as materialized (select f.area_id, f.document_id, m.root_id as there, ${here} as near, f.id from m join knowledge_facts f on f.area_id = ${tx.area} and ${there} = m.id and f.link = ${step.link} and f.state = 'approved'),
    f as materialized (select f.there, f.near, min(f.id) as fact from said f join search_documents d on ${readableOf(tx, who)} group by 1, 2)
    select distinct on (f.there) f.there::text as there, h.root_id::text as here, f.fact::text as fact from f join knowledge_things h on h.area_id = ${tx.area} and h.id = f.near
    where h.root_id in (select y.id from unnest(${numbers(tx, before)}) y (id)) order by f.there, f.fact`)
}

/** The names of these things, sorted as a person reads them, and no more than `limit`. */
export async function namesOfThings(tx: AreaTx, things: readonly string[], limit: number): Promise<Array<{ id: string; kind: string; name: string }>> {
  return all(await sqlOf(tx)<{ id: string; kind: string; name: string }>`
    select t.id::text as id, t.kind, t.name from unnest(${numbers(tx, things)}) x (id) cross join ${thingBy(tx, partOf(tx)`x.id`)} t order by length(t.key) > 40, t.key, t.id limit ${limit}`)
}
