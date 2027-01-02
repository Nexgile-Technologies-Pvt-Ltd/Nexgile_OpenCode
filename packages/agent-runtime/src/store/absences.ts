/**
 * Who is away, on a holiday or ill (docs/agents/approvals.md#when-somebody-is-away). Nobody is asked why, and nothing of it stays: a row goes as soon as its last
 * day is over. The days are those of the area, by its time zone.
 */
import { type Absence, cardsAnew, putAbsence, type SaidAway, takeAbsences, todayIn } from './away.ts'
import { all, one, sqlOf, type AreaTx } from './internal.ts'
import type { EndedRole } from './people.ts'

export type { Absence, SaidAway }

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

/** An administrator says it of somebody, for this area. False: the person has no role here, or the day is over. */
export async function sayAway(tx: AreaTx, said: SaidAway): Promise<boolean> {
  const isSaid = (await putAbsence(tx, said)).length > 0
  if (isSaid) await cardsAnew(tx, [said.personId], said.at)
  return isSaid
}

/** Somebody is back, or will not be away after all. False: nobody had said of them that they are away. */
export async function endAbsence(tx: AreaTx, personId: string, now: Date): Promise<boolean> {
  return (await takeAbsences(tx, personId, now)).length > 0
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

/** The day that it is in this area, such as `2027-08-02`. */
export async function todayOf(tx: AreaTx, now: Date): Promise<string> {
  return one(await sqlOf(tx)<{ day: string }>`select ${todayIn(tx, now)}::text as day from areas a where a.id = ${tx.area}`)!.day
}
