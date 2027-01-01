/** How long the models of an area take, from their calls in `model_calls` (SEE-1). Only calls that were measured are there. One that was broken off with its run says nothing about a model, and is left out. */
import { all, type AreaTx, pageSize, sqlOf } from './internal.ts'

/** Of all numbers the one that 50, 95 and 99 of 100 do not go over. `of`: from so many calls, because the others say nothing about it. */
export interface Spread {
  of: number
  half: number
  p95: number
  p99: number
}

export interface TimesOfModel {
  /** Both empty: no model was asked, because there was none. */
  connection: string
  model: string
  /** The day by the clock of the area, such as `2027-01-04`. Null: all days together. */
  day: string | null
  calls: number
  /** Those that gave no answer. */
  failed: number
  /** Until the first word, in milliseconds. Null: no call wrote one, such as when it only called tools. */
  firstWord: Spread | null
  /** The whole call with its tries, in milliseconds. */
  whole: Spread
  /** Tokens for thinking. Null: the vendor told it for no call. */
  thinking: Spread | null
  /** How many words it wrote in a second, half of the times. */
  wordsInSecond: number | null
}

const SPREAD = [0.5, 0.95, 0.99]

/** `days`: today and those before it, by the clock of the area. The model with the most calls first, and of each one all days together before the single ones. */
export async function timesOfModels(tx: AreaTx, { days, now }: { days: number; now: Date }): Promise<TimesOfModel[]> {
  interface Raw {
    connection: string
    model: string
    day: string | null
    calls: number
    failed: number
    firstWords: number
    firstWord: string | null
    whole: string
    told: number
    thinking: string | null
    speed: number | null
  }
  const at = SPREAD.join(',')
  const rows = await sqlOf(tx)<Raw>`
    with found as (
      select c.connection, c.model, (c.at at time zone a.time_zone)::date as day, c.failure, c.ms, c.first_word_ms, c.thinking, case when c.failure is null and c.writing_ms > 0 then c.words / c.writing_ms * 1000 end as speed
      from areas a join model_calls c on c.area_id = a.id
      where a.id = ${tx.area} and c.at >= ((${now}::timestamptz at time zone a.time_zone)::date - (${days}::int - 1))::timestamp at time zone a.time_zone and c.at <= ${now} and c.failure is distinct from 'canceled'
    )
    select connection, model, day::text as day, count(*)::int as calls, count(failure)::int as failed, count(first_word_ms)::int as "firstWords", count(thinking)::int as told,
      array_to_json(percentile_disc(string_to_array(${at}, ',')::float8[]) within group (order by first_word_ms))::text as "firstWord",
      array_to_json(percentile_disc(string_to_array(${at}, ',')::float8[]) within group (order by ms))::text as whole,
      array_to_json(percentile_disc(string_to_array(${at}, ',')::float8[]) within group (order by thinking))::text as thinking,
      percentile_disc(0.5) within group (order by speed) as speed
    from found group by grouping sets ((connection, model), (connection, model, day))
    order by sum(count(*)) filter (where day is null) over (partition by connection, model) desc, connection collate "C", model collate "C", day nulls first`
  const spread = (text: string | null, of: number): Spread | null => {
    if (text === null || of === 0) return null
    const [half, p95, p99] = JSON.parse(text) as [number, number, number]
    return { of, half, p95, p99 }
  }
  return all(rows).map(({ connection, model, day, calls, failed, firstWords, firstWord, whole, told, thinking, speed }) => ({
    connection, model, day, calls, failed, firstWord: spread(firstWord, firstWords), whole: spread(whole, calls)!, thinking: spread(thinking, told), wordsInSecond: speed === null ? null : Math.round(speed * 10) / 10,
  }))
}

/** For so many days the calls stay: nobody can ask for more than 30, and a day of an area can begin 14 hours before that of another one. */
export const MODEL_CALLS_DAYS = 35

/**
 * A page of the calls from before `before`: there is one for each time that an agent asked a model. What the run has used stays in its facts, and the call in its record.
 * By the place of each row: with other words PostgreSQL compares every row with every other one when it does not know yet how many there are.
 */
export async function deleteOldModelCalls(tx: AreaTx, before: Date, limit?: number): Promise<number> {
  return (await sqlOf(tx)`
    delete from model_calls where area_id = ${tx.area} and ctid = any (array(
      select ctid from model_calls where area_id = ${tx.area} and at < ${before} order by at limit ${pageSize(limit, 5000, 5000)} for update skip locked)) returning 1`).length
}
