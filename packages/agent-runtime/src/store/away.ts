/** Who is away: what `absences.ts` writes for an area, `admin.ts` for all areas of a person, and the lists of what waits ask for. Nobody outside the store gets it. */
import type { SqlFragment } from '@nexgile/db/src/sql-tag.ts'
import { partOf, sqlOf, type AdminTx, type AreaTx } from './internal.ts'

export interface Absence {
  /** Days such as `2027-08-02`. */
  firstDay: string
  lastDay: string
  /** The person, or an administrator of the area. */
  saidBy: string
  /** They are away today, and not only from a later day on. */
  isNow: boolean
}

export interface SaidAway {
  personId: string
  /** Null, or a day that is over: from today on, by the clock of each area. */
  firstDay: string | null
  lastDay: string
  by: string
  at: Date
}

/** The day that it is in this area. */
export const todayIn = (tx: AreaTx | AdminTx, now: Date) => partOf(tx)`(${now}::timestamptz at time zone a.time_zone)::date`
/** The role `r` was not given until a day that is over. `a` is the area. */
export const isGivenOn = (tx: AreaTx | AdminTx, now: Date) => partOf(tx)`(r.until_day is null or r.until_day >= ${todayIn(tx, now)})`

/** What the mark of an area says of the person `x` is about: away today, or a last day that is over and not yet looked at. `a` is the area. */
export const awayMark = (tx: AreaTx | AdminTx, now: Date) => partOf(tx)`case when x.last_day < ${todayIn(tx, now)} then ' over' when x.first_day <= ${todayIn(tx, now)} then ' away' else '' end`

/** Nothing is sent to this person before they are back: also on the first day after it, until `endAbsencesOver` has let through what waited. */
export const isHeldBack = (tx: AreaTx, person: SqlFragment, now: Date) => partOf(tx)`${person} in (
  select x.person_id from absences x join areas a on a.id = x.area_id where x.area_id = ${tx.area} and x.first_day <= ${todayIn(tx, now)})`

/** For this area, or for every one in which the person has a role. The areas: where the last day is over already, nothing is said. */
export async function putAbsence(tx: AreaTx | AdminTx, { personId, firstDay, lastDay, by, at }: SaidAway): Promise<string[]> {
  const today = todayIn(tx, at)
  const rows = await sqlOf(tx)<{ area: string }>`
    insert into absences (area_id, person_id, first_day, last_day, said_by, said_at)
    select a.id, ${personId}, greatest(${firstDay}::text::date, ${today}), ${lastDay}::text::date, ${by}, ${at} from areas a
    where a.closed_at is null and (${tx.area} = '*' or a.id = ${tx.area}) and ${lastDay}::text::date >= ${today} and exists (select 1 from area_roles r where r.area_id = a.id and r.person_id = ${personId})
    order by a.id
    on conflict (area_id, person_id) do update set first_day = excluded.first_day, last_day = excluded.last_day, said_by = excluded.said_by, said_at = excluded.said_at
    returning area_id as area`
  return rows.map(({ area }) => area).sort()
}

/**
 * Whoever is here again gets the cards that waited for them, and for as long as a card comes, no email about the same thing goes out (`takeNotices`). Of those who
 * are still away it changes nothing.
 */
export async function cardsAnew(tx: AreaTx | AdminTx, people: readonly string[], now: Date): Promise<void> {
  if (people.length === 0) return
  await sqlOf(tx)`
    update channel_cards set asked_at = ${now} where (${tx.area} = '*' or area_id = ${tx.area}) and state = 'open' and wanted > round
      and person_id = any(array(select jsonb_array_elements_text(${JSON.stringify(people)}::text::jsonb)))`
}

/** Somebody is back, or will not be away after all. The areas in which something was said of them. */
export async function takeAbsences(tx: AreaTx | AdminTx, personId: string, now: Date): Promise<string[]> {
  const areas = (await sqlOf(tx)<{ area: string }>`delete from absences where (${tx.area} = '*' or area_id = ${tx.area}) and person_id = ${personId} returning area_id as area`).map(({ area }) => area)
  if (areas.length > 0) await cardsAnew(tx, [personId], now)
  return areas.sort()
}
