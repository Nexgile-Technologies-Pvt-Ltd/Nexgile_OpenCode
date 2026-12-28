/** How hard the requests of agent steps were, and which model did them (MDL-3). */
import type { Decimal, RequestLevel } from '../contracts/index.ts'
import { all, type AreaTx, sqlOf } from './internal.ts'

/** How many steps the model of each level has done in these runs. A step that went up counts where it ended. Null: no role had levels. */
export async function countLevels(tx: AreaTx, runIds: readonly string[]): Promise<Record<RequestLevel, number> | null> {
  const rows = all(await sqlOf(tx)<{ level: RequestLevel; steps: number }>`
    select level, count(*)::int as steps from (
      select distinct on (run_id, details ->> 'step') details ->> 'level' as level from run_events
      where area_id = ${tx.area} and run_id = any(array(select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb))) and type = 'model.level' order by run_id, details ->> 'step', number desc
    ) as steps group by level`)
  return rows.length === 0 ? null : { easy: 0, normal: 0, hard: 0, ...Object.fromEntries(rows.map(({ level, steps }) => [level, steps])) }
}

/** What the levels of a role did in a month. */
export interface LevelsOfMonth {
  /** How many steps of agents the model of each level has done. */
  steps: Record<RequestLevel, number>
  /** What the calls of these models cost, in US dollars, and of that what the question cost how hard a request is. */
  usd: Decimal
  decidesUsd: Decimal
  /** What the same work costs with the model of the role. */
  normalUsd: Decimal
  /** The difference. Below zero, the levels cost more than they saved. */
  savedUsd: Decimal
}

/** What the levels did since this day, by their roles. A role without a step or a call is not there. */
export async function levelsSince(tx: AreaTx, { from, timeZone }: { from: string; timeZone: string }): Promise<Map<string, LevelsOfMonth>> {
  type Row = Omit<LevelsOfMonth, 'steps'> & { role: string } & Record<RequestLevel, number>
  const rows = all(await sqlOf(tx)<Row>`
    select role, coalesce(sum(steps) filter (where level = 'easy'), 0)::int as easy, coalesce(sum(steps) filter (where level = 'normal'), 0)::int as normal,
      coalesce(sum(steps) filter (where level = 'hard'), 0)::int as hard, trim_scale(sum(usd))::text as usd, trim_scale(coalesce(sum(usd) filter (where level = 'decides'), 0))::text as "decidesUsd",
      trim_scale(sum(normal_usd))::text as "normalUsd", trim_scale(sum(normal_usd) - sum(usd))::text as "savedUsd"
    from model_levels where area_id = ${tx.area} and began >= ${from}::text::date::timestamp at time zone ${timeZone} group by role`)
  return new Map(rows.map(({ role, easy, normal, hard, ...sums }) => [role, { steps: { easy, normal, hard }, ...sums }]))
}

/** What nobody asks for any more: the page says what this month was. */
export async function deleteOldLevels(tx: AreaTx, before: Date): Promise<void> {
  await sqlOf(tx)`delete from model_levels where area_id = ${tx.area} and began < ${before}`
}
