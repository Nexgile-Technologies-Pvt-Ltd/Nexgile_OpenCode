/** What an operator has to see and act on, beside the runs (RTM-5): one row for each thing that is wrong. */
import { SEVERITIES, type Severity } from '@nexgile/agent-spec/content-rules'
import { startOf } from '@nexgile/agent-spec/cut'
import type { Json } from '../contracts/json.ts'
import { NUMBER_THERE_IN_TEXT } from '../http/number-there.ts'
import { all, one, pageSize, partOf, sqlOf, type AreaTx } from './internal.ts'
import { sha256 } from './objects.ts'
import { madeSaveable } from './saveable.ts'

export interface NewTrouble {
  /** Such as `model.gone`. */
  code: string
  /** What it is about, by its names. The same code about the same thing is the same trouble. Never a secret. */
  about: { [name: string]: string }
  message: string
  at: Date
  /** How bad it is, where a rule says so. */
  severity?: Severity | undefined
}

export interface TroubleRow extends Omit<NewTrouble, 'at' | 'severity'> {
  id: string
  severity: Severity | null
  firstAt: Date
  lastAt: Date
  times: number
  notedBy: string | null
  notedAt: Date | null
}

const SEVERITIES_IN_ORDER = `{${SEVERITIES.join(',')}}`
const idOf = (code: string, about: { [name: string]: string }): string => sha256(JSON.stringify([code, Object.entries(about).sort(([a], [b]) => (a < b ? -1 : 1))]))

/** Writes a trouble, or counts it once more. One that somebody took note of is new again. Until somebody does, it is as bad as the worst time of it. */
export async function addTrouble(tx: AreaTx, trouble: NewTrouble): Promise<{ id: string; times: number }> {
  const row = one(
    await sqlOf(tx)<{ id: string; times: number }>`
      insert into troubles (area_id, id, code, about, severity, message, first_at, last_at)
      values (${tx.area}, ${idOf(trouble.code, trouble.about)}, ${trouble.code}, ${JSON.stringify(trouble.about satisfies Json)}::text::jsonb, ${trouble.severity ?? null}, ${madeSaveable(startOf(trouble.message, 2000))}, ${trouble.at}, ${trouble.at})
      on conflict (area_id, id) do update set
        times = troubles.times + 1, message = excluded.message, last_at = greatest(troubles.last_at, excluded.last_at), noted_by = null, noted_at = null,
        severity = case when troubles.noted_at is null and array_position(${SEVERITIES_IN_ORDER}::text[], troubles.severity) > coalesce(array_position(${SEVERITIES_IN_ORDER}::text[], excluded.severity), 0) then troubles.severity else excluded.severity end
      returning id, times`,
  )
  return row!
}

/**
 * Brings the troubles with this code to what holds now, for what is looked at again and again: a new one is written down, one that says
 * something else now is new again, one that says the same stays as it is, and one that is not among them is over and goes away.
 * `firstWordsStay`: a message has something in it that goes on changing, such as when a key was used, and that alone is no news.
 * `notLookedAt`: what cannot be looked at now, by a part of `about`. What was said of it stays.
 */
export async function settleTroubles(tx: AreaTx, code: string, now: ReadonlyArray<Omit<NewTrouble, 'code' | 'at'>>, at: Date, { firstWordsStay = false, notLookedAt = [] }: { firstWordsStay?: boolean; notLookedAt?: ReadonlyArray<TroubleRow['about']> } = {}): Promise<void> {
  const rows = now.map(({ about, message }) => ({ id: idOf(code, about), about, message: madeSaveable(startOf(message, 2000)) }))
  await endTroubles(tx, code, now.map(({ about }) => about), notLookedAt)
  if (rows.length === 0) return
  await sqlOf(tx)`
    insert into troubles (area_id, id, code, about, message, first_at, last_at)
    select ${tx.area}, r.id, ${code}, r.about, r.message, ${at}, ${at} from jsonb_to_recordset(${JSON.stringify(rows satisfies Json)}::text::jsonb) as r (id text, about jsonb, message text) order by r.id
    on conflict (area_id, id) do update set
      times = troubles.times + 1, message = excluded.message, last_at = greatest(troubles.last_at, excluded.last_at), noted_by = null, noted_at = null
      where regexp_replace(troubles.message, ${NUMBER_THERE_IN_TEXT}, '') <> regexp_replace(excluded.message, ${NUMBER_THERE_IN_TEXT}, '') and not ${firstWordsStay}::boolean`
}

/**
 * Of the troubles with this code, only those about `still` hold: the others are over and go away. For what is written down once, when it
 * begins, and not at each look. `notLookedAt`: as with `settleTroubles`.
 */
export async function endTroubles(tx: AreaTx, code: string, still: ReadonlyArray<TroubleRow['about']>, notLookedAt: ReadonlyArray<TroubleRow['about']> = []): Promise<void> {
  await sqlOf(tx)`delete from troubles where area_id = ${tx.area} and code = ${code} and id not in (select jsonb_array_elements_text(${JSON.stringify(still.map((about) => idOf(code, about)))}::text::jsonb))
    and not exists (select 1 from jsonb_array_elements(${JSON.stringify(notLookedAt)}::text::jsonb) as one (about) where troubles.about @> one.about)`
}

/** Whether this trouble is written down, also when somebody took note of it: for what is found again after each start of the program. */
export async function hasTrouble(tx: AreaTx, { code, about }: Pick<NewTrouble, 'code' | 'about'>): Promise<boolean> {
  return (await sqlOf(tx)`select 1 from troubles where area_id = ${tx.area} and id = ${idOf(code, about)}`).length > 0
}

/** Since when there are troubles with these codes, also of those that somebody took note of. */
export async function troublesSince(tx: AreaTx, codes: readonly string[]): Promise<Array<Pick<TroubleRow, 'code' | 'about' | 'firstAt'>>> {
  const rows = await sqlOf(tx)<Pick<TroubleRow, 'code' | 'firstAt'> & { about: string }>`
    select code, about::text as about, first_at as "firstAt" from troubles where area_id = ${tx.area} and code in (select jsonb_array_elements_text(${JSON.stringify(codes)}::text::jsonb)) order by first_at, id`
  return all(rows).map((row) => ({ ...row, about: JSON.parse(row.about) as TroubleRow['about'] }))
}

/** What is over: this one trouble, or all with a code that began before a time. */
export async function deleteTrouble(tx: AreaTx, { code, about, before }: Pick<NewTrouble, 'code'> & ({ about: NewTrouble['about']; before?: undefined } | { about?: undefined; before: Date })): Promise<void> {
  await sqlOf(tx)`delete from troubles where area_id = ${tx.area} and code = ${code} and (${about ? idOf(code, about) : null}::text is null or id = ${about ? idOf(code, about) : null}) and (${before ?? null}::timestamptz is null or first_at < ${before ?? null})`
}

/** What is over, of several codes at once. */
export async function deleteTroubles(tx: AreaTx, those: ReadonlyArray<Pick<NewTrouble, 'code' | 'about'>>): Promise<void> {
  await sqlOf(tx)`delete from troubles where area_id = ${tx.area} and id in (select jsonb_array_elements_text(${JSON.stringify(those.map(({ code, about }) => idOf(code, about)))}::text::jsonb))`
}

/** Those that nobody took note of, or also the others; the newest first. `severities`: only those that a rule rates so. `by: 'severity'`: the worst first, and those without one last. */
export async function listTroubles(tx: AreaTx, page: { withNoted?: boolean; /** Only these, and then all of them without a `limit`. */ codes?: readonly string[] | undefined; severities?: readonly Severity[] | undefined; by?: 'time' | 'severity' | undefined; limit?: number } = {}): Promise<TroubleRow[]> {
  const part = partOf(tx)
  const rows = await sqlOf(tx)<Omit<TroubleRow, 'about'> & { about: string }>`
    select id, code, about::text as about, message, first_at as "firstAt", last_at as "lastAt", times, severity, noted_by as "notedBy", noted_at as "notedAt"
    from troubles where area_id = ${tx.area} and (${page.withNoted ?? false} or noted_at is null) ${page.codes ? part`and code = any(${`{${page.codes.join(',')}}`}::text[])` : part``} ${page.severities ? part`and severity = any(${`{${page.severities.join(',')}}`}::text[])` : part``}
    order by ${page.by === 'severity' ? part`coalesce(array_position(${SEVERITIES_IN_ORDER}::text[], severity), 0) desc,` : part``} last_at desc, id ${page.codes && page.limit === undefined ? part`` : part`limit ${pageSize(page.limit)}`}`
  return all(rows).map((row) => ({ ...row, about: JSON.parse(row.about) as TroubleRow['about'] }))
}

/**
 * An operator took note of a trouble. `times` is the number that they saw: when it happened again meanwhile, it stays open. False:
 * that, or there is none, or somebody took note of it already.
 */
export async function noteTrouble(tx: AreaTx, id: string, noted: { by: string; at: Date; times: number }): Promise<boolean> {
  return (await sqlOf(tx)`update troubles set noted_by = ${noted.by}, noted_at = ${noted.at} where area_id = ${tx.area} and id = ${id} and times = ${noted.times} and noted_at is null returning id`).length > 0
}

/** Deletes those that somebody took note of before `before`. */
export async function deleteOldTroubles(tx: AreaTx, before: Date): Promise<number> {
  return (await sqlOf(tx)`delete from troubles where area_id = ${tx.area} and noted_at < ${before} returning id`).length
}
