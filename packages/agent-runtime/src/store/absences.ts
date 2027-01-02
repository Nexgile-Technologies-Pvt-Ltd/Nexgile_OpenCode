/**
 * Who is away, on a holiday or ill (docs/agents/approvals.md#when-somebody-is-away). Nobody is asked why, and nothing of it stays: a row goes as soon as its last
 * day is over. The days are those of the area, by its time zone.
 */
import type { SqlFragment } from '@nexgile/db/src/sql-tag.ts'
import { all, one, partOf, sqlOf, type AdminTx, type AreaTx } from './internal.ts'
import type { EndedRole } from './people.ts'

export interface Absence {
  /** Days such as `2027-08-02`. */
  firstDay: string
  lastDay: string
  /** The person, or an administrator of the area. */
  saidBy: string
  /** They are away today, and not only from a later day on. */
  isNow: boolean
}

/** The day that it is in this area. */
const todayIn = (tx: AreaTx | AdminTx, now: Date) => partOf(tx)`(${now}::timestamptz at time zone a.time_zone)::date`
/** The role `r` was not given until a day that is over. `a` is the area. */
export const isGivenOn = (tx: AreaTx | AdminTx, now: Date) => partOf(tx)`(r.until_day is null or r.until_day >= ${todayIn(tx, now)})`

/** What the mark of an area says of the person `x` is about: away today, or a last day that is over and not yet looked at. `a` is the area. */
export const awayMark = (tx: AreaTx | AdminTx, now: Date) => partOf(tx)`case when x.last_day < ${todayIn(tx, now)} then ' over' when x.first_day <= ${todayIn(tx, now)} then ' away' else '' end`

/** Nothing is sent to this person before they are back: also on the first day after it, until `endAbsencesOver` has let through what waited. */
export const isHeldBack = (tx: AreaTx, person: SqlFragment, now: Date) => partOf(tx)`${person} in (
  select x.person_id from absences x join areas a on a.id = x.area_id where x.area_id = ${tx.area} and x.first_day <= ${todayIn(tx, now)})`

/** So far ahead somebody can say it. Nobody plans longer, and a wrong year is no holiday of ten years. */
export const MOST_DAYS_AWAY = 400

/** Who is away today, and the last day of it. */
export async function listAbsent(tx: AreaTx, now: Date): Promise<Map<string, string>> {
  const rows = await sqlOf(tx)<{ person: string; lastDay: string }>`
    select x.person_id as person, x.last_day::text as "lastDay" from absences x join areas a on a.id = x.area_id
    where x.area_id = ${tx.area} and ${todayIn(tx, now)} between x.first_day and x.last_day`
  return new Map(rows.map(({ person, lastDay }) => [person, lastDay]))
}

/** Those of these people who are away or will be, with when. */
export async function listAbsences(tx: AreaTx, people: readonly string[], now: Date): Promise<Map<string, Absence>> {
  if (people.length === 0) return new Map()
  const rows = await sqlOf(tx)<Absence & { person: string }>`
    select x.person_id as person, x.first_day::text as "firstDay", x.last_day::text as "lastDay", x.said_by as "saidBy", x.first_day <= ${todayIn(tx, now)} as "isNow" from absences x join areas a on a.id = x.area_id
    where x.area_id = ${tx.area} and x.person_id = any(array(select jsonb_array_elements_text(${JSON.stringify(people)}::text::jsonb))) and x.last_day >= ${todayIn(tx, now)}`
  return new Map(rows.map(({ person, ...absence }) => [person, absence]))
}

/** The same of one person, in each of their areas. */
export async function absencesOf(tx: AdminTx, personId: string, now: Date): Promise<Map<string, Absence>> {
  const rows = await sqlOf(tx)<Absence & { area: string }>`
    select x.area_id as area, x.first_day::text as "firstDay", x.last_day::text as "lastDay", x.said_by as "saidBy", x.first_day <= ${todayIn(tx, now)} as "isNow" from absences x join areas a on a.id = x.area_id
    where x.person_id = ${personId} and x.last_day >= ${todayIn(tx, now)}`
  return new Map(rows.map(({ area, ...absence }) => [area, absence]))
}

interface Said {
  personId: string
  /** Null, or a day that is over: from today on, by the clock of each area. */
  firstDay: string | null
  lastDay: string
  by: string
  at: Date
}

/** The person says it themselves, for every area in which they have a role, in place of what was said before. The areas: in one where that day is over already, nothing is said. */
export async function sayAwayEverywhere(tx: AdminTx, said: Said): Promise<string[]> {
  await sqlOf(tx)`delete from absences where person_id = ${said.personId}`
  const areas = await putAbsence(tx, said)
  await cardsAnew(tx, [said.personId], said.at)
  return areas
}

/** An administrator says it of somebody, for this area. False: the person has no role here, or the day is over. */
export async function sayAway(tx: AreaTx, said: Said): Promise<boolean> {
  const isSaid = (await putAbsence(tx, said)).length > 0
  if (isSaid) await cardsAnew(tx, [said.personId], said.at)
  return isSaid
}

async function putAbsence(tx: AreaTx | AdminTx, { personId, firstDay, lastDay, by, at }: Said): Promise<string[]> {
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
async function cardsAnew(tx: AreaTx | AdminTx, people: readonly string[], now: Date): Promise<void> {
  if (people.length === 0) return
  await sqlOf(tx)`
    update channel_cards set asked_at = ${now} where (${tx.area} = '*' or area_id = ${tx.area}) and state = 'open' and wanted > round
      and person_id = any(array(select jsonb_array_elements_text(${JSON.stringify(people)}::text::jsonb)))`
}

/** Somebody is back, or will not be away after all. The areas in which something was said of them. */
export async function endAbsence(tx: AreaTx | AdminTx, personId: string, now: Date): Promise<string[]> {
  const areas = (await sqlOf(tx)<{ area: string }>`delete from absences where (${tx.area} = '*' or area_id = ${tx.area}) and person_id = ${personId} returning area_id as area`).map(({ area }) => area)
  if (areas.length > 0) await cardsAnew(tx, [personId], now)
  return areas.sort()
}

/** Those whose last day is over are here again. No email and no card goes to them before this has been. */
export async function endAbsencesOver(tx: AreaTx, now: Date): Promise<string[]> {
  const people = (await sqlOf(tx)<{ person: string }>`
    delete from absences x using areas a where a.id = x.area_id and x.area_id = ${tx.area} and x.last_day < ${todayIn(tx, now)} returning x.person_id as person`).map(({ person }) => person)
  await cardsAnew(tx, people, now)
  return people
}

/** Takes the roles that were given until a day, and whose last day is over. */
export async function endRolesOver(tx: AreaTx, now: Date): Promise<Array<EndedRole & { personId: string; untilDay: string }>> {
  const sql = sqlOf(tx)
  await sql`select id from areas where id = ${tx.area} for no key update`
  return all(await sql<EndedRole & { personId: string; untilDay: string }>`
    delete from area_roles r using areas a where a.id = r.area_id and r.area_id = ${tx.area} and r.until_day < ${todayIn(tx, now)}
    returning r.person_id as "personId", r.role, r.source, r.given_by as "givenBy", r.given_at as since, r.reason, r.through, r.until_day::text as "untilDay"`)
}

/** The areas in which such a role is there. */
export async function areasWithRolesOver(tx: AdminTx, now: Date): Promise<string[]> {
  return (await sqlOf(tx)<{ area: string }>`
    select distinct r.area_id as area from area_roles r join areas a on a.id = r.area_id where r.until_day is not null and r.until_day < ${todayIn(tx, now)} order by 1`).map(({ area }) => area)
}

/** The day that it is in this area, such as `2027-08-02`. */
export async function todayOf(tx: AreaTx, now: Date): Promise<string> {
  return one(await sqlOf(tx)<{ day: string }>`select ${todayIn(tx, now)}::text as day from areas a where a.id = ${tx.area}`)!.day
}
