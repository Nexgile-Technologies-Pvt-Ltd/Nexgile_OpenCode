/** What waits in an area and who has not heard of it, for the look after somebody got a role or lost one (`people/changed-roles.ts`). */
import { isLastWord } from './inbox-for.ts'
import { all, partOf, sqlOf, type AreaTx } from './internal.ts'
import { awayMark } from './away.ts'
import { type InboxKind, type NoticeKind, type PersonInArea, tellOfAsked } from './inbox.ts'

/**
 * Another text as soon as anybody of the area has other roles, another address, an account that is turned off or on, or goes away or comes back. `rolesMarks` asks
 * for that of all areas.
 */
export async function rolesMark(tx: AreaTx, now: Date): Promise<string> {
  const [row] = await sqlOf(tx)<{ mark: string }>`
    select coalesce(md5(string_agg(r.person_id || ' ' || r.role || ' ' || coalesce(address_of(p), '') || ${awayMark(tx, now)}, chr(10) order by r.person_id, r.role, r.source)), '') as mark
    from area_roles r join people p on p.id = r.person_id join areas a on a.id = r.area_id left join absences x on x.area_id = r.area_id and x.person_id = r.person_id where r.area_id = ${tx.area} and p.deactivated_at is null`
  return row!.mark
}

export async function listEverybody(tx: AreaTx): Promise<PersonInArea[]> {
  return all(await sqlOf(tx)<PersonInArea>`
    select p.id, p.name, address_of(p) as email, true as active, array_agg(distinct r.role) as roles from area_roles r join people p on p.id = r.person_id
    where r.area_id = ${tx.area} and p.deactivated_at is null group by p.id order by p.id`)
}

export interface OpenAsked {
  kind: InboxKind
  id: string
  caseId: string
  /** Null when `toPeople` names somebody. */
  role: string | null
  toPeople: string[] | null
  standIn: string | null
  standInAskedAt: Date | null
  peopleNeeded: number
  /** Null for a question. */
  effect: 'reversible' | 'compensated' | 'final' | null
  /** Those outside the company who can still answer it are enough. */
  isOutsideOpen: boolean
  notBy: string[]
  ownAllowed: string | null
  wantedBy: string[]
  /** Also of a question. */
  neverBy: string[]
  /** Who has said yes, when two are needed. */
  saidYes: string[]
}

/**
 * Everything that is open, but not what is asked for `without`, nor a question that only its person can answer: to connect their own account. Nor
 * what waits for somebody outside alone: people of the area hear of that when half of the time is over.
 */
export async function listOpenAsked(tx: AreaTx, without: string): Promise<OpenAsked[]> {
  const sql = sqlOf(tx)
  type Raw = Omit<OpenAsked, 'notBy' | 'wantedBy' | 'neverBy' | 'saidYes'> & { notBy: string[] | null; wantedBy: string[] | null; neverBy: string[] | null; saidYes: string[] | null }
  const rows = await sql<Raw>`
    select 'approval' as kind, id, (select r.case_id from runs r where r.area_id = a.area_id and r.id = a.run_id) as "caseId", role, null::text[] as "toPeople", stand_in_role as "standIn", stand_in_asked_at as "standInAskedAt", people_needed as "peopleNeeded", effect,
      exists (select 1 from outside_people o where o.area_id = a.area_id and o.approval_id = a.id and o.state = 'asked' and o.can_settle) as "isOutsideOpen",
      not_by as "notBy", own_allowed as "ownAllowed", wanted_by as "wantedBy", never_by as "neverBy",
      case when people_needed > 1 then (select array_agg(coalesce('outside:' || d.outside_id, d.person_id)) from decisions d where d.area_id = a.area_id and d.approval_id = a.id and d.answer = 'yes' and ${isLastWord(partOf(tx))}) end as "saidYes"
    from approvals a where area_id = ${tx.area} and state = 'open' and goes_at is null and counts_at is null and role <> ${without}
      and (effect = 'final' or people_needed > 1 or not exists (select 1 from outside_people o where o.area_id = a.area_id and o.approval_id = a.id and o.state = 'asked' and o.can_settle and (o.reminded_at is null or o.enough is not null)))
    union all
    select 'question', id, (select r.case_id from runs r where r.area_id = q.area_id and r.id = q.run_id), role, to_people, stand_in_role, stand_in_asked_at, 1, null,
      exists (select 1 from outside_people o where o.area_id = q.area_id and o.question_id = q.id and o.state = 'asked' and o.can_settle), null, null, null, never_by, null
    from questions q where area_id = ${tx.area} and state = 'open' and role is distinct from ${without}
      and not exists (select 1 from access_questions x where x.area_id = q.area_id and x.question_id = q.id)
      and not exists (select 1 from outside_people o where o.area_id = q.area_id and o.question_id = q.id and o.state = 'asked' and o.can_settle and (o.reminded_at is null or o.enough is not null))`
  return rows.map((row) => ({ ...row, notBy: row.notBy ?? [], wantedBy: row.wantedBy ?? [], neverBy: row.neverBy ?? [], saidYes: row.saidYes ?? [] }))
}

/**
 * Who of these people has no notice of one of these kinds about what they stand beside. Thousands can wait and hundreds of people can answer each of them: so only what
 * is missing comes back, which is mostly nothing.
 */
export async function whoHasNotHeard(tx: AreaTx, of: ReadonlyArray<{ ids: readonly string[]; people: readonly string[] }>, kinds: readonly NoticeKind[]): Promise<Array<{ id: string; person: string }>> {
  if (of.length === 0) return []
  return all(await sqlOf(tx)<{ id: string; person: string }>`
    select i.id, p.person from jsonb_array_elements(${JSON.stringify(of)}::text::jsonb) one
      cross join lateral jsonb_array_elements_text(one->'ids') i(id) cross join lateral jsonb_array_elements_text(one->'people') p(person)
    where not exists (
      select 1 from notices n where n.area_id = ${tx.area} and n.about_id = i.id and n.person_id = p.person and n.kind = any(array(select jsonb_array_elements_text(${JSON.stringify(kinds)}::text::jsonb))))`)
}

/** An open question that waits for people who are not here any more now waits for a role. False: it was answered meanwhile, or somebody is at it. */
export async function giveQuestionTo(tx: AreaTx, id: string, role: string): Promise<boolean> {
  const sql = sqlOf(tx)
  if ((await sql`select id from questions where area_id = ${tx.area} and id = ${id} and state = 'open' and to_people is not null for update skip locked`).length === 0) return false
  await sql`update questions set role = ${role}, to_people = null where area_id = ${tx.area} and id = ${id}`
  await tellOfAsked(tx, 'question', id)
  return true
}
