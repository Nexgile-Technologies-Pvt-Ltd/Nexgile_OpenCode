/**
 * What of an area stands still when one of its parts is turned off (RDY-1, docs/agents/new-parts.md). It is only counted: whoever turns a part
 * off reads it before, and every row stays as it is and goes on when the part is on again.
 */
import { one, sqlOf, type AreaTx } from './internal.ts'

interface Counted {
  count: number
}
type Count = (tx: AreaTx, now: Date) => PromiseLike<Counted[]>

const COUNTS = {
  /** Conversations that people may still go on with. */
  conversations: (tx, now) => sqlOf(tx)<Counted>`select count(*)::int as count from conversations where area_id = ${tx.area} and state = 'open' and until > ${now}`,
  /** Those of them that people have in a chat program. */
  talks: (tx, now) => sqlOf(tx)<Counted>`
    select count(*)::int as count from channel_talks t join conversations c on c.area_id = t.area_id and c.id = t.conversation
    where t.area_id = ${tx.area} and c.state = 'open' and c.until > ${now}`,
  /** Sources of knowledge bases that are read again by themselves. */
  sources: (tx) => sqlOf(tx)<Counted>`
    select count(*)::int as count from knowledge_sources where area_id = ${tx.area} and paused_at is null and (next_at is not null or there_next_at is not null)`,
  bases: (tx) => sqlOf(tx)<Counted>`select count(*)::int as count from knowledge_bases where area_id = ${tx.area}`,
  /** Knowledge bases out of whose documents facts are read. */
  basesWithFacts: (tx) => sqlOf(tx)<Counted>`select count(*)::int as count from knowledge_fact_maps where area_id = ${tx.area}`,
  /** Knowledge bases with an index outside. */
  basesOutside: (tx) => sqlOf(tx)<Counted>`select count(distinct base_id)::int as count from outside_indexes where area_id = ${tx.area} and state in ('begins', 'fills', 'ready')`,
  /** Knowledge bases whose facts lie in a Neo4j of the customer, too. */
  graphsOutside: (tx) => sqlOf(tx)<Counted>`select count(distinct base_id)::int as count from fact_graphs where area_id = ${tx.area} and state in ('begins', 'fills', 'ready')`,
  /** Computers on which an agent, or a person in its place, works now. */
  computers: (tx) => sqlOf(tx)<Counted>`select count(*)::int as count from computers where area_id = ${tx.area} and ended_at is null`,
  /** Workbenches on which an agent, or a person in its place, works now. */
  workbenches: (tx) => sqlOf(tx)<Counted>`select count(*)::int as count from workbenches where area_id = ${tx.area} and ended_at is null`,
  /** People outside who were asked and have not answered yet. */
  askedOutside: (tx) => sqlOf(tx)<Counted>`select count(*)::int as count from outside_people where area_id = ${tx.area} and state = 'asked'`,
  /** Tasks of agents of other platforms that are not over. */
  tasksOfOthers: (tx) => sqlOf(tx)<Counted>`
    select count(*)::int as count from a2a_tasks t join runs r on r.area_id = t.area_id and r.id = case when t.works_in is null then t.run_id else t.works_in end where t.area_id = ${tx.area} and r.ended_at is null`,
  /** Addresses that are called when a run is over. */
  webhooks: (tx) => sqlOf(tx)<Counted>`select count(*)::int as count from webhooks where area_id = ${tx.area} and kind = 'address' and off_at is null and removed_at is null`,
} as const satisfies Record<string, Count>

export type WorkOfParts = keyof typeof COUNTS

/** How many there are of each of these now. */
export async function countWorkOfParts<What extends WorkOfParts>(tx: AreaTx, what: readonly What[], now: Date): Promise<Record<What, number>> {
  const found: Partial<Record<What, number>> = {}
  for (const name of what) found[name] = one(await COUNTS[name](tx, now))!.count
  return found as Record<What, number>
}

/** The runs of these releases, by the digests of their packages, that are not over. */
export async function countOpenRunsOf(tx: AreaTx, digests: readonly string[]): Promise<number> {
  if (digests.length === 0) return 0
  return one(await sqlOf(tx)<Counted>`
    select count(*)::int as count from runs r join releases l on l.area_id = r.area_id and l.id = r.release_id
    where r.area_id = ${tx.area} and r.ended_at is null and l.digest = any(array(select jsonb_array_elements_text(${JSON.stringify(digests)}::text::jsonb)))`)!.count
}

/** Runs that are not over, whose start has chosen this connection of the area (docs/agents/connection-choices.md). */
export async function countOpenRunsWithChoice(tx: AreaTx, connection: string): Promise<number> {
  return one(await sqlOf(tx)<Counted>`
    select count(*)::int as count from runs r where r.area_id = ${tx.area} and r.ended_at is null and r.connections is not null
      and exists (select 1 from jsonb_each(r.connections) c where c.value ->> 'connection' = ${connection})`)!.count
}
