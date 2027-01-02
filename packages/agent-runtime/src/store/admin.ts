/**
 * The functions that see all areas. They are the only ones without an area, and `src/store/__tests__/areas.integration.ts` lists
 * each of them: a new one is added there by hand, with its reason.
 */
import type { SqlFragment } from '@nexgile/db/src/sql-tag.ts'
import type { Json, JsonObject } from '../contracts/json.ts'
import type { StudioLinkMailDesign } from '@nexgile/agent-spec/studio-link'
import { type Talk, talkColumns, type TalkRow, toTalk } from './a2a-talks.ts'
import { type Absence, cardsAnew, isGivenOn, putAbsence, type SaidAway, takeAbsences, todayIn } from './away.ts'
import { toArea, type AreaRow } from './areas.ts'
import { appendTo } from './area-events.ts'
import { arrayOf, isApprovalFor, isQuestionFor } from './inbox-for.ts'
import { all, one, pageSize, partOf, sqlOf, type AdminTx } from './internal.ts'
import type { AreaEventRow, EventPlace, NewAreaEvent, ReceiverName } from './events.ts'
import type { ProofPlace } from './connection-proofs.ts'
import type { FactsOfDay, ProofCounts, ProofDay } from './proofs.ts'
import type { RulesChangeOfStore, RulesChoiceRow, RulesRow, RulesVersionRow } from './organization-rules.ts'
import type { TrustChangeOfStore, TrustRow } from './studio-trust.ts'
import type { KeyRole } from './people.ts'
import type { StopRow } from './stops.ts'
import type { StudioDay } from './studio.ts'
import type { Stop } from '../contracts/stops.ts'
import type { OutsideSessionRow } from './outside-sessions.ts'
import type { DoorGrant } from './door.ts'
import type { GuardGrant } from './guard.ts'
import type { KeyUseRow } from './encrypted.ts'
import type { ProgramGrant } from './program-grant.ts'
import type { KeyMemory } from './program-memory.ts'
import { type CallError, type FunctionName, NO_WORKER, WORKERS_CHANNEL, type WorkerGrant } from './workers.ts'

/**
 * Makes an area, or changes its name, zone and settings: they come from the settings of the installation at each start. `partsFromStart`: the parts that it
 * begins with when it is made now. One that is there already keeps what it began with.
 */
export async function putArea(tx: AdminTx, area: { id: string; name: string; timeZone: string; settings?: Json; partsFromStart?: readonly string[]; at: Date }): Promise<void> {
  const settings = JSON.stringify(area.settings ?? {})
  await sqlOf(tx)`
    insert into areas (id, name, time_zone, settings, parts_from_start, created_at)
    values (${area.id}, ${area.name}, ${area.timeZone}, ${settings}::text::jsonb, array(select jsonb_array_elements_text(${JSON.stringify(area.partsFromStart ?? [])}::text::jsonb)), ${area.at})
    on conflict (id) do update set name = excluded.name, time_zone = excluded.time_zone, settings = excluded.settings, closed_at = null
      where (areas.name, areas.time_zone, areas.settings) is distinct from (excluded.name, excluded.time_zone, excluded.settings) or areas.closed_at is not null`
}

/** Nothing new starts in a closed area. Its record stays. */
export async function closeArea(tx: AdminTx, areaId: string, at: Date): Promise<boolean> {
  return (await sqlOf(tx)`update areas set closed_at = ${at} where id = ${areaId} and closed_at is null returning id`).length > 0
}

/** Without those that were deleted (`closed-areas.ts`). */
export async function listAreas(tx: AdminTx): Promise<AreaRow[]> {
  return (await sqlOf(tx)<Parameters<typeof toArea>[0]>`
    select id, name, time_zone as "timeZone", settings::text as settings, created_at as "createdAt", closed_at as "closedAt" from areas where deleted_at is null order by id`).map(toArea)
}

/** The parts that each area began with when it was made. Those that began with none are not named. */
export async function listPartsFromStart(tx: AdminTx): Promise<Map<string, string[]>> {
  const rows = await sqlOf(tx)<{ area: string; parts: string }>`select id as area, to_json(parts_from_start)::text as parts from areas where parts_from_start <> '{}'`
  return new Map(rows.map(({ area, parts }) => [area, JSON.parse(parts) as string[]]))
}

/** The number of the newest change of each area that is open. */
export async function listSettingNumbers(tx: AdminTx): Promise<Map<string, number>> {
  const rows = await sqlOf(tx)<{ area: string; number: number }>`select id as area, settings_number as number from areas where closed_at is null`
  return new Map(rows.map(({ area, number }) => [area, number]))
}

/** How many runs are not over, in each area that has some. */
export async function openRunsByArea(tx: AdminTx): Promise<Map<string, number>> {
  const rows = await sqlOf(tx)<{ area: string; count: number }>`select area_id as area, count(*)::int as count from runs where ended_at is null group by area_id`
  return new Map(rows.map(({ area, count }) => [area, count]))
}

/** Where a run belongs. An id of a run is there once in all areas. */
export async function areaOfRun(tx: AdminTx, runId: string): Promise<string | null> {
  return one(await sqlOf(tx)<{ area: string }>`select area_id as area from runs where id = ${runId}`)?.area ?? null
}

/** The area whose models they are to run with. Null: nobody here has asked for this order. */
export async function areaOfAskedTests(tx: AdminTx, id: string): Promise<string | null> {
  return one(await sqlOf(tx)<{ area: string }>`select area_id as area from asked_tests where id = ${id}`)?.area ?? null
}

export interface PersonRow {
  id: string
  /** The sign-in service, and the person's id there. */
  issuer: string
  subject: string
  email: string | null
  name: string
  createdAt: Date
  lastSeenAt: Date | null
  deactivatedAt: Date | null
}

/**
 * The person whom the sign-in service names, made at the first sign-in. The name and the address follow what the service says. Whose account
 * the service had closed is back with all roles that were given by hand.
 */
export async function putPerson(tx: AdminTx, person: { id: string; issuer: string; subject: string; email: string | null; name: string; /** In the directory of Microsoft Entra: `<tenant>/<object>`. */ directoryId?: string | null; at: Date }): Promise<PersonRow> {
  const [sql, part] = [sqlOf(tx), partOf(tx)]
  const { id, issuer, subject, email, name, directoryId = null, at } = person
  const known = async (): Promise<PersonRow | undefined> =>
    (await sql<PersonRow>`
      update people set name = ${name}, last_seen_at = ${at}, directory_id = coalesce(${directoryId}::text, directory_id),
        email = ${email}, email_since = case when lower(email) is distinct from lower(${email}::text) then ${at}::timestamptz else email_since end,
        deactivated_at = case when closed_by_service then null else deactivated_at end, closed_by_service = false
      where issuer = ${issuer} and subject = ${subject}
      returning id, issuer, subject, email, name, created_at as "createdAt", last_seen_at as "lastSeenAt", deactivated_at as "deactivatedAt"`)[0]
  const make = (orNot: SqlFragment) => sql`
    insert into people (id, issuer, subject, email, email_since, name, directory_id, created_at, last_seen_at)
    values (${id}, ${issuer}, ${subject}, ${email}, ${at}, ${name}, ${directoryId}, ${at}, ${at}) ${orNot}`
  const before = await known()
  if (before) return before
  // Whoever comes for the first time in two transactions at once: the second one waits here for the first, and finds them then. It is not done with one
  // `on conflict (issuer, subject) do update`: while somebody else changes the row, PostgreSQL can miss it there, and then the rule of the id refuses them
  await make(part`on conflict do nothing`)
  const now = await known()
  if (now) return now
  // the id belongs to somebody else, and the database says so
  await make(part``)
  return (await known())!
}

/**
 * How many people of this sign-in service were here since then, and whether this one was. Whoever asks keeps the others waiting until the end of the transaction: of two who come at the same moment, one gets
 * the last place.
 */
export async function countPeopleSince(tx: AdminTx, { issuer, since }: { issuer: string; since: Date }, comes?: { subject: string }): Promise<{ people: number; isAmong: boolean }> {
  const sql = sqlOf(tx)
  if (comes) await sql`select pg_advisory_xact_lock(hashtextextended('places of people', 0))`
  const row = one(await sql<{ people: number; isAmong: boolean }>`
    select count(*)::int as people, coalesce(bool_or(subject = ${comes?.subject ?? null}::text), false) as "isAmong" from people where issuer = ${issuer} and last_seen_at >= ${since} and deactivated_at is null`)
  return row!
}

/**
 * Whom the sign-in service names in a token: by its own number for them, or by theirs in the directory of Microsoft Entra. `issuers`: the service of today first, then
 * those of before with the same numbers. Null: nobody who was ever here.
 */
export async function findPersonOfToken(tx: AdminTx, { issuers, subject, directoryId }: { issuers: readonly string[]; subject: string; directoryId: string | null }): Promise<PersonRow | null> {
  const rows = await sqlOf(tx)<PersonRow>`
    select id, issuer, subject, email, name, created_at as "createdAt", last_seen_at as "lastSeenAt", deactivated_at as "deactivatedAt" from people
    where issuer in (select jsonb_array_elements_text(${JSON.stringify(issuers)}::text::jsonb)) and (subject = ${subject} or directory_id = ${directoryId}::text) order by issuer = ${issuers[0]!} desc, subject = ${subject} desc limit 1`
  return rows[0] ?? null
}

/** The name and the address as the sign-in service says them now. It is no visit of the person. */
export async function renamePerson(tx: AdminTx, personId: string, now: { name: string; email: string | null }, at = new Date()): Promise<void> {
  await sqlOf(tx)`
    update people set name = ${now.name}, email = ${now.email}, email_since = case when lower(email) is distinct from lower(${now.email}::text) then ${at}::timestamptz else email_since end
    where id = ${personId} and (name, email) is distinct from (${now.name}, ${now.email}::text)`
}

/** Of made-up people whose id is like this, whom nobody has used since then, the name and the address are deleted. The number stays, for what was done as them. */
export async function forgetPlayedPeople(tx: AdminTx, like: string, before: Date): Promise<void> {
  await sqlOf(tx)`update people set name = '', email = null where id like ${like} and last_seen_at < ${before} and (name <> '' or email is not null)`
}

export async function getPerson(tx: AdminTx, personId: string): Promise<PersonRow | null> {
  return one(
    await sqlOf(tx)<PersonRow>`
      select id, issuer, subject, email, name, created_at as "createdAt", last_seen_at as "lastSeenAt", deactivated_at as "deactivatedAt" from people where id = ${personId}`,
  )
}

/** A person who left: every session ends at once, and no role counts any more. `at` null takes it back. */
export async function deactivatePerson(tx: AdminTx, personId: string, at: Date | null): Promise<boolean> {
  const rows = await sqlOf(tx)`update people set deactivated_at = ${at}, closed_by_service = false where id = ${personId} returning id`
  if (at) await endSignInsOf(tx, personId, at)
  return rows.length > 0
}

/** The sign-in service says that the account is closed. It is as with `deactivatePerson`, until the service lets the person sign in again. */
export async function closeAccount(tx: AdminTx, personId: string, at: Date): Promise<void> {
  await sqlOf(tx)`update people set deactivated_at = ${at}, closed_by_service = true where id = ${personId} and deactivated_at is null`
  await endSignInsOf(tx, personId, at)
}

/** Signs somebody out everywhere. */
export async function endSignInsOf(tx: AdminTx, personId: string, at: Date): Promise<void> {
  await sqlOf(tx)`update sign_ins set ended_at = ${at} where person_id = ${personId} and ended_at is null`
}

/** Signs somebody out everywhere who has left and has no role in any area now: with their sign-in ends what they still listen to. */
export async function endSignInsOfLeaver(tx: AdminTx, personId: string, at: Date): Promise<void> {
  const [still] = await sqlOf(tx)`select 1 from area_roles r join areas a on a.id = r.area_id where r.person_id = ${personId} and a.closed_at is null limit 1`
  if (!still) await endSignInsOf(tx, personId, at)
}

/** Whether somebody else has this role in each of these areas: where something holds for all of them, only such a person can agree. */
export async function hasOtherEverywhere(tx: AdminTx, { personId, role, areas }: { personId: string; role: string; areas: readonly string[] }): Promise<boolean> {
  const wanted = [...new Set(areas)]
  const [found] = await sqlOf(tx)`
    select r.person_id from area_roles r join people p on p.id = r.person_id
    where r.role = ${role} and r.area_id in (select jsonb_array_elements_text(${JSON.stringify(wanted)}::text::jsonb)) and p.deactivated_at is null and r.person_id <> ${personId}
    group by r.person_id having count(distinct r.area_id) = ${wanted.length} limit 1`
  return found !== undefined
}

/** Those who signed in with this address, the last one first: somebody can have an account at two sign-in services. */
export async function findPeople(tx: AdminTx, email: string): Promise<Array<PersonRow & { shownName: string }>> {
  return all(
    await sqlOf(tx)<PersonRow & { shownName: string }>`
      select id, issuer, subject, email, name, shown_name(p) as "shownName", created_at as "createdAt", last_seen_at as "lastSeenAt", deactivated_at as "deactivatedAt" from people p
      where lower(email) = lower(${email}) and deactivated_at is null order by last_seen_at desc nulls last, id limit 20`,
  )
}

export interface PersonTour {
  tour: string
  /** Where they left it. Null: they were offered it, or it is over. */
  step: string | null
  /** The page of the Console on which that step stood. */
  address: string | null
}

/** The tours of the Console that a person was offered, and whether they want none to come by itself any more. */
export async function toursOf(tx: AdminTx, personId: string): Promise<{ tours: PersonTour[]; quiet: boolean }> {
  const rows = all(await sqlOf(tx)<PersonTour & { quiet: boolean }>`select tour, step, address, quiet from person_tours where person_id = ${personId} order by tour`)
  return { tours: rows.map(({ quiet: _, ...tour }) => tour), quiet: rows.some(({ quiet }) => quiet) }
}

export async function keepTour(tx: AdminTx, { personId, tour, step, address, quiet, at }: PersonTour & { personId: string; quiet: boolean; at: Date }): Promise<void> {
  await sqlOf(tx)`
    insert into person_tours (person_id, tour, step, address, quiet, changed_at) values (${personId}, ${tour}, ${step}, ${address}, ${quiet}, ${at})
    on conflict (person_id, tour) do update set step = excluded.step, address = excluded.address, quiet = person_tours.quiet or excluded.quiet, changed_at = excluded.changed_at`
}

/** What a person may do in every area at this moment: one of the five roles, or one that packages name. One whose last day is over counts no more, also before it is taken. */
export async function rolesInAreas(tx: AdminTx, personId: string, now: Date): Promise<Array<{ area: string; areaName: string; role: string }>> {
  return all(await sqlOf(tx)<{ area: string; areaName: string; role: string }>`
    select distinct r.area_id as area, a.name as "areaName", r.role from area_roles r join areas a on a.id = r.area_id join people p on p.id = r.person_id
    where r.person_id = ${personId} and p.deactivated_at is null and a.closed_at is null and ${isGivenOn(tx, now)} order by 1, 3`)
}

/**
 * How much waits for a person in each of their areas, at most `most` of each: approvals and questions that are theirs to answer, and for an operator what nobody knows
 * the result of. Areas where nothing waits are left out. `names`: under which they can be asked themselves, in every area. `without`: areas that are not for people.
 */
export async function waitingByArea(tx: AdminTx, { personId, names, without = [], now, most = 100 }: { personId: string; names: readonly string[]; without?: readonly string[]; now: Date; most?: number }): Promise<Array<{ area: string; waiting: number }>> {
  const part = partOf(tx)
  const who = part`mine.who`
  return all(await sqlOf(tx)<{ area: string; waiting: number }>`
    select mine.area, least(x.asked + y.unknown, ${most})::int as waiting from (
      select r.area_id as area, array_agg(distinct r.role) || ${arrayOf(part, names)} as who, bool_or(r.role = 'operator') as operates
      from area_roles r join areas a on a.id = r.area_id join people p on p.id = r.person_id
      where r.person_id = ${personId} and p.deactivated_at is null and a.closed_at is null and ${isGivenOn(tx, now)} and r.area_id <> all(${arrayOf(part, without)}) group by r.area_id) as mine
    cross join lateral (select count(*) as asked from (
      (select 1 from approvals a where a.area_id = mine.area and a.state = 'open' and a.goes_at is null and a.counts_at is null and ${isApprovalFor(part, { personId, who, forThem: true })} limit ${most})
      union all
      (select 1 from questions q where q.area_id = mine.area and q.state = 'open' and ${isQuestionFor(part, { personId, who })} limit ${most})) as found) as x
    cross join lateral (select count(*) as unknown from (
      (select 1 from action_attempts t where mine.operates and t.area_id = mine.area and t.state = 'unknown' limit ${most})
      union all
      (select 1 from action_attempts t where mine.operates and t.area_id = mine.area and t.contradiction is not null and t.noted_by is null and t.state <> 'unknown' limit ${most})) as found) as y
    where x.asked + y.unknown > 0 order by 1`)
}

/** Where this person is away or will be, by area. */
export async function absencesOf(tx: AdminTx, personId: string, now: Date): Promise<Map<string, Absence>> {
  const rows = await sqlOf(tx)<Absence & { area: string }>`
    select x.area_id as area, x.first_day::text as "firstDay", x.last_day::text as "lastDay", x.said_by as "saidBy", x.first_day <= ${todayIn(tx, now)} as "isNow" from absences x join areas a on a.id = x.area_id
    where x.person_id = ${personId} and x.last_day >= ${todayIn(tx, now)}`
  return new Map(rows.map(({ area, ...absence }) => [area, absence]))
}

/** The person says it themselves, for every area in which they have a role, in place of what was said before. The areas: in one where that day is over already, nothing is said. */
export async function sayAwayEverywhere(tx: AdminTx, said: SaidAway): Promise<string[]> {
  await sqlOf(tx)`delete from absences where person_id = ${said.personId}`
  const areas = await putAbsence(tx, said)
  await cardsAnew(tx, [said.personId], said.at)
  return areas
}

/** And they are back. */
export async function endAbsenceEverywhere(tx: AdminTx, personId: string, now: Date): Promise<string[]> {
  return takeAbsences(tx, personId, now)
}

/** Where a role is still there whose last day is over. */
export async function areasWithRolesOver(tx: AdminTx, now: Date): Promise<string[]> {
  return (await sqlOf(tx)<{ area: string }>`
    select distinct r.area_id as area from area_roles r join areas a on a.id = r.area_id where r.until_day is not null and r.until_day < ${todayIn(tx, now)} order by 1`).map(({ area }) => area)
}

/** A role that the settings give: through a group of the sign-in service (`group:<group>`), or an address (`email`). */
export interface RoleOfSettings {
  area: string
  role: string
  through?: string
}

/** What changed for a person. `since`: when they got it, for one that they have not any more, and null for a new one. */
export interface ChangedRole {
  personId: string
  area: string
  role: string
  through: string | null
  since: Date | null
}

/** `appendAreaEvent` from a transaction over all areas, such as a sign-in that changes what somebody may do in several of them. */
export async function appendAreaEventIn(tx: AdminTx, area: string, make: (place: EventPlace) => NewAreaEvent): Promise<AreaEventRow | null> {
  return await appendTo(tx, area, make)
}

/**
 * Whether an administrator has said that somebody has left the area (`role.taken` with `hasLeft`), and nobody has given them a role there since, or said that they
 * are here again (`person.back`). `area` and `person`: what stands for them in the query.
 */
export const hasLeftNow = (tx: AdminTx, area: SqlFragment, person: SqlFragment): SqlFragment => {
  const part = partOf(tx)
  return part`coalesce((
    select e.details ->> 'hasLeft' = 'true' and not exists (select from area_events b where b.area_id = e.area_id and b.type = 'person.back' and b.details ->> 'person' = e.details ->> 'person' and b.number > e.number)
    from area_events e where e.area_id = ${area} and e.type in ('role.given', 'role.taken') and e.details ->> 'person' = ${person} order by e.number desc limit 1), false)`
}

/** Whether somebody has left this area. */
export async function hasLeft(tx: AdminTx, area: string, personId: string): Promise<boolean> {
  const part = partOf(tx)
  return (await sqlOf(tx)<{ left: boolean }>`select ${hasLeftNow(tx, part`${area}`, part`${personId}`)} as "left"`)[0]!.left
}

/**
 * Those of these roles that the settings give to an address, and that were meant for somebody else: a person of the same sign-in service had the address
 * before, was not here any more when this one came with it, and has left (their account is closed, or an administrator has said it). `before`: who that was.
 * What this person has already, or has had through their address, stays theirs.
 */
export async function rolesOfWhoLeft(tx: AdminTx, personId: string, roles: readonly RoleOfSettings[]): Promise<Array<{ area: string; role: string; before: string }>> {
  const byAddress = roles.filter(({ through }) => through === 'email')
  if (byAddress.length === 0) return []
  const part = partOf(tx)
  return all(await sqlOf(tx)<{ area: string; role: string; before: string }>`
    select distinct on (x.area, x.role) x.area, x.role, o.id as before from jsonb_to_recordset(${JSON.stringify(byAddress)}::text::jsonb) as x (area text, role text)
      join people p on p.id = ${personId}
      join people o on lower(o.email) = lower(p.email) and o.issuer = p.issuer and o.id <> p.id and coalesce(p.email_since, p.created_at) > greatest(o.last_seen_at, o.email_since)
        and (o.directory_id is null or o.directory_id is distinct from p.directory_id)
    where (o.deactivated_at is not null or ${hasLeftNow(tx, part`x.area`, part`o.id`)})
      and not exists (select from area_roles r where r.area_id = x.area and r.person_id = p.id and r.role = x.role)
      and not exists (select from area_events e where e.area_id = x.area and e.type = 'role.given' and e.type in ('role.given', 'role.taken') and e.details ->> 'person' = p.id and e.details ->> 'role' = x.role and e.details ->> 'through' = 'email')
    order by x.area, x.role, o.last_seen_at desc`)
}

/**
 * Puts the roles that a person has through the settings in place of the ones from before, and says what changed, for the record of each area. Roles that were
 * given by hand stay. Where somebody has said that the person has left, their groups give nothing. Mostly nothing changes, and then no area is held.
 */
export async function setGroupRoles(tx: AdminTx, personId: string, roles: readonly RoleOfSettings[], at: Date): Promise<ChangedRole[]> {
  const sql = sqlOf(tx)
  const part = partOf(tx)
  const isHere = part`not ${hasLeftNow(tx, part`x.area`, part`${personId}`)}`
  const wanted = JSON.stringify(roles)
  const others = all(await sql<{ area: string }>`
    with wanted as (select x.area, x.role from jsonb_to_recordset(${wanted}::text::jsonb) as x (area text, role text) join areas a on a.id = x.area where ${isHere}),
      has as (select area_id as area, role from area_roles where person_id = ${personId} and source = 'group')
    select distinct d.area from ((table wanted except table has) union all (table has except table wanted)) d order by 1`).map(({ area }) => area)
  // through another group now: the role is the same
  await sql`
    update area_roles r set through = x.through from (select area, role, min(through) as through from jsonb_to_recordset(${wanted}::text::jsonb) as x (area text, role text, through text) group by 1, 2) x
    where r.person_id = ${personId} and r.source = 'group' and r.area_id = x.area and r.role = x.role and x.through is not null and r.through is distinct from x.through`
  if (others.length === 0) return []
  await holdAreas(tx, others)
  // somebody can have said it in this moment: so the last query asks again who is here
  const gone = await sql<ChangedRole>`
    delete from area_roles where person_id = ${personId} and source = 'group'
      and (area_id, role) not in (select x.area, x.role from jsonb_to_recordset(${wanted}::text::jsonb) as x (area text, role text))
    returning person_id as "personId", area_id as area, role, through, given_at as since`
  const given = await sql<ChangedRole>`
    insert into area_roles (area_id, person_id, role, source, given_at, through)
    select x.area, ${personId}, x.role, 'group', ${at}::timestamptz, min(x.through) from jsonb_to_recordset(${wanted}::text::jsonb) as x (area text, role text, through text) join areas a on a.id = x.area where ${isHere} group by x.area, x.role
    on conflict (area_id, person_id, role, source) do nothing returning person_id as "personId", area_id as area, role, through, null::timestamptz as since`
  return inOrder([...all(gone), ...all(given)])
}

/** Whoever takes a role holds its area first, and the record of each area is written at the end, always in this order. */
async function holdAreas(tx: AdminTx, areas: readonly string[]): Promise<void> {
  await sqlOf(tx)`select id from areas where id in (select jsonb_array_elements_text(${JSON.stringify(areas)}::text::jsonb)) order by id for no key update`
}
const inOrder = (changes: ChangedRole[]): ChangedRole[] => {
  const place = ({ area, personId, role }: ChangedRole): string => JSON.stringify([area, personId, role])
  return changes.sort((a, b) => (place(a) < place(b) ? -1 : 1))
}

export interface SignInRow {
  id: string
  personId: string
  groups: string[]
  refreshToken: Uint8Array | null
  startedAt: Date
  checkedAt: Date
  lastSeenAt: Date
  endsAt: Date
}

export async function addSignIn(tx: AdminTx, signIn: { id: string; personId: string; tokenHash: string; groups: readonly string[]; refreshToken: Uint8Array | null; at: Date; endsAt: Date }): Promise<void> {
  await sqlOf(tx)`
    insert into sign_ins (id, person_id, token_hash, groups, refresh_token, started_at, checked_at, last_seen_at, ends_at)
    values (${signIn.id}, ${signIn.personId}, ${signIn.tokenHash}, array(select jsonb_array_elements_text(${JSON.stringify(signIn.groups)}::text::jsonb)), ${signIn.refreshToken}, ${signIn.at}, ${signIn.at}, ${signIn.at}, ${signIn.endsAt})`
}

/** The session of a token, while it holds: not ended, not over at `now`, and its person not deactivated. `usedSince`: only when the person has done something since then. */
export async function findSignIn(tx: AdminTx, tokenHash: string, now: Date, usedSince: Date | null = null): Promise<(SignInRow & { person: PersonRow }) | null> {
  interface Raw extends Omit<SignInRow, 'groups'> {
    groups: string
    p_id: string
    p_issuer: string
    p_subject: string
    p_email: string | null
    p_name: string
    p_created_at: Date
    p_last_seen_at: Date | null
  }
  const row = one(
    await sqlOf(tx)<Raw>`
      select s.id, s.person_id as "personId", to_jsonb(s.groups)::text as groups, s.refresh_token as "refreshToken", s.started_at as "startedAt", s.checked_at as "checkedAt", s.last_seen_at as "lastSeenAt", s.ends_at as "endsAt",
        p.id as p_id, p.issuer as p_issuer, p.subject as p_subject, p.email as p_email, p.name as p_name, p.created_at as p_created_at, p.last_seen_at as p_last_seen_at
      from sign_ins s join people p on p.id = s.person_id where s.token_hash = ${tokenHash} and s.ended_at is null and s.ends_at > ${now} and p.deactivated_at is null and (${usedSince}::timestamptz is null or s.last_seen_at > ${usedSince})`,
  )
  if (!row) return null
  return {
    id: row.id,
    personId: row.personId,
    groups: JSON.parse(row.groups) as string[],
    refreshToken: row.refreshToken && new Uint8Array(row.refreshToken),
    startedAt: row.startedAt,
    checkedAt: row.checkedAt,
    lastSeenAt: row.lastSeenAt,
    endsAt: row.endsAt,
    person: { id: row.p_id, issuer: row.p_issuer, subject: row.p_subject, email: row.p_email, name: row.p_name, createdAt: row.p_created_at, lastSeenAt: row.p_last_seen_at, deactivatedAt: null },
  }
}

/** Which of these sessions are not over. That a page stays open is no use of a session, so nothing is written down. `usedSince`: as in `findSignIn`. */
export async function openSignIns(tx: AdminTx, ids: readonly string[], now: Date, usedSince: Date | null = null): Promise<string[]> {
  const rows = await sqlOf(tx)<{ id: string }>`select id from sign_ins where id = any(array(select jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb))) and ended_at is null and ends_at > ${now} and (${usedSince}::timestamptz is null or last_seen_at > ${usedSince})`
  return rows.map(({ id }) => id)
}

/** Notes that a session was used; or, with `checked`, what the sign-in service said when it was asked again. */
export async function touchSignIn(tx: AdminTx, signInId: string, seen: { at: Date; checked?: { groups: readonly string[]; refreshToken: Uint8Array | null } }): Promise<boolean> {
  const sql = sqlOf(tx)
  // the person before the session in both cases: an answer of the sign-in service changes the person afterwards, and a request of them comes at the same moment
  if (seen.checked) await sql`select 1 from people where id = (select person_id from sign_ins where id = ${signInId}) for no key update`
  else await sql`update people set last_seen_at = ${seen.at} from sign_ins s where s.id = ${signInId} and people.id = s.person_id and people.last_seen_at < ${seen.at}`
  const rows = seen.checked
    ? await sql`
        update sign_ins set checked_at = ${seen.at}, checking_until = null, groups = array(select jsonb_array_elements_text(${JSON.stringify(seen.checked.groups)}::text::jsonb)), refresh_token = ${seen.checked.refreshToken}
        where id = ${signInId} and ended_at is null returning id`
    : await sql`update sign_ins set last_seen_at = ${seen.at} where id = ${signInId} and ended_at is null returning id`
  return rows.length > 0
}

/**
 * Takes sessions whose person was last confirmed before `before`, for the caller alone until `until`; two programs never get the same
 * one. With `id` only this session, when it is due. Those without a refresh token cannot be asked for and are left out.
 *
 * Without `id`, a session whose row somebody writes at this moment is left for the next time. With `id` a request waits for the answer,
 * and nothing here would say "not due" from "written at this moment": so this waits until the row is free, and then looks.
 */
export async function takeSignInsToCheck(tx: AdminTx, due: { id?: string; before: Date; now: Date; until: Date; limit: number }): Promise<Array<{ id: string; personId: string; subject: string; refreshToken: Uint8Array }>> {
  // what this transaction holds, `skip locked` below does not skip
  if (due.id) await sqlOf(tx)`select 1 from sign_ins where id = ${due.id} for update`
  const rows = await sqlOf(tx)<{ id: string; personId: string; subject: string; refreshToken: Uint8Array }>`
    update sign_ins s set checking_until = ${due.until} from people p
    where p.id = s.person_id and s.id = any(array(
      select id from sign_ins where ended_at is null and ends_at > ${due.now} and refresh_token is not null and checked_at < ${due.before} and (checking_until is null or checking_until <= ${due.now}) and (${due.id ?? null}::text is null or id = ${due.id ?? null})
      order by checked_at limit ${due.limit} for update skip locked))
    returning s.id, s.person_id as "personId", p.subject, s.refresh_token as "refreshToken"`
  return rows.map((row) => ({ ...row, refreshToken: new Uint8Array(row.refreshToken) }))
}

/** Takes the roles of the settings from people who were not here since `before`: nobody can say any more whether they still have their groups. Gives them, for the record of each area. */
export async function deleteOldGroupRoles(tx: AdminTx, before: Date): Promise<ChangedRole[]> {
  const sql = sqlOf(tx)
  const areas = all(await sql<{ area: string }>`
    select distinct r.area_id as area from area_roles r join people p on p.id = r.person_id where r.source = 'group' and coalesce(p.last_seen_at, p.created_at) < ${before}`).map(({ area }) => area)
  if (areas.length === 0) return []
  await holdAreas(tx, areas)
  return inOrder(all(await sql<ChangedRole>`
    delete from area_roles r using people p where p.id = r.person_id and r.source = 'group' and coalesce(p.last_seen_at, p.created_at) < ${before} and r.area_id in (select jsonb_array_elements_text(${JSON.stringify(areas)}::text::jsonb))
    returning r.person_id as "personId", r.area_id as area, r.role, r.through, r.given_at as since`))
}

export async function endSignIn(tx: AdminTx, signInId: string, at: Date): Promise<boolean> {
  return (await sqlOf(tx)`update sign_ins set ended_at = ${at} where id = ${signInId} and ended_at is null returning id`).length > 0
}

/** Deletes sessions that ended before `before`. */
export async function deleteOldSignIns(tx: AdminTx, before: Date): Promise<number> {
  return (await sqlOf(tx)`delete from sign_ins where ends_at < ${before} or ended_at < ${before} returning id`).length
}

export interface FoundKey {
  area: string
  id: string
  name: string
  role: KeyRole
  /** Only for the role `worker`. */
  worker: WorkerGrant | null
  /** What a key of the role `memory` reads and writes. */
  memory: KeyMemory | null
  /** Only for the role `agent`. */
  agent: DoorGrant | null
  /** Only for the role `guard`. */
  guard: GuardGrant | null
  /** Only for the role `program`. */
  program: ProgramGrant | null
  /** Only for a program that comes with a token of the sign-in service. */
  clientId: string | null
  createdBy: string
  createdAt: Date
  lastUsedAt: Date | null
}

/** The key of a program, while it holds. The key is looked up by its hash, and says itself for which area it is. */
export async function findAccessKey(tx: AdminTx, keyHash: string, now: Date): Promise<FoundKey | null> {
  const row = one(
    await sqlOf(tx)<Omit<FoundKey, 'worker' | 'agent' | 'memory' | 'guard' | 'program'> & { worker: string | null; agent: string | null; memory: string | null; guard: string | null; program: string | null }>`
      select k.area_id as area, k.id, k.name, k.role, k.worker::text as worker, k.agent::text as agent, k.memory::text as memory, k.guard::text as guard, k.program::text as program, k.client_id as "clientId", k.created_by as "createdBy", k.created_at as "createdAt", k.last_used_at as "lastUsedAt" from access_keys k join areas a on a.id = k.area_id
      where k.key_hash = ${keyHash} and k.revoked_at is null and k.ends_at > ${now} and a.closed_at is null`,
  )
  return row && { ...row, worker: row.worker === null ? null : (JSON.parse(row.worker) as WorkerGrant), guard: row.guard === null ? null : (JSON.parse(row.guard) as GuardGrant), program: row.program === null ? null : (JSON.parse(row.program) as ProgramGrant), agent: row.agent === null ? null : (JSON.parse(row.agent) as DoorGrant), memory: row.memory === null ? null : (JSON.parse(row.memory) as KeyMemory) }
}

/** By their hashes, the keys of an area with this name that hold now. A name can stand there twice. */
export async function keysNamed(tx: AdminTx, area: string, name: string, now: Date): Promise<string[]> {
  const rows = await sqlOf(tx)<{ hash: string }>`
    select key_hash as hash from access_keys where area_id = ${area} and name = ${name} and revoked_at is null and ends_at > ${now} order by created_at limit 2`
  return rows.map(({ hash }) => hash)
}

/** Which of these keys still hold. */
export async function openAccessKeys(tx: AdminTx, ids: readonly string[], now: Date): Promise<string[]> {
  const rows = await sqlOf(tx)<{ id: string }>`
    select k.id from access_keys k join areas a on a.id = k.area_id
    where k.id = any(array(select jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb))) and k.revoked_at is null and k.ends_at > ${now} and a.closed_at is null`
  return rows.map(({ id }) => id)
}

/** `before`: the use that was known. False: another call has written its own since then. */
export async function touchAccessKey(tx: AdminTx, area: string, keyId: string, at: Date, before?: Date | null): Promise<boolean> {
  const part = partOf(tx)
  const rows = await sqlOf(tx)`update access_keys set last_used_at = ${at} where area_id = ${area} and id = ${keyId} ${before === undefined ? part`` : part`and last_used_at is not distinct from ${before}::timestamptz`} returning id`
  return rows.length > 0
}

/** Stops the whole Runtime: every area sees it. */
export async function addRuntimeStop(tx: AdminTx, stop: { id: string; form: Stop['form']; reason: string; by: string; at: Date; until?: Date | null }): Promise<void> {
  await sqlOf(tx)`insert into stops (id, area_id, covers, target, form, reason, set_by, set_at, until) values (${stop.id}, null, 'runtime', '', ${stop.form}, ${stop.reason}, ${stop.by}, ${stop.at}, ${stop.until ?? null})`
}

export async function endRuntimeStop(tx: AdminTx, stopId: string, end: { by: string; reason: string; at: Date }): Promise<boolean> {
  return (await sqlOf(tx)`update stops set ended_by = ${end.by}, end_reason = ${end.reason}, ended_at = ${end.at} where area_id is null and id = ${stopId} and ended_at is null returning id`).length > 0
}

export async function listRuntimeStops(tx: AdminTx): Promise<StopRow[]> {
  return all(await sqlOf(tx)<StopRow>`
    select id, covers, target, form, allows_reserve as "allowsReserve", reason, set_by as "setBy", set_at as "setAt", reminded_at as "remindedAt", ended_by as "endedBy", ended_at as "endedAt", end_reason as "endReason", until, planned_id as "plannedId"
    from stops where area_id is null and ended_at is null order by set_at, id`)
}

export async function remindRuntimeStop(tx: AdminTx, stopId: string, at: Date): Promise<boolean> {
  return (await sqlOf(tx)`update stops set reminded_at = ${at} where area_id is null and id = ${stopId} and ended_at is null and reminded_at is null returning id`).length > 0
}

/**
 * The areas in which a stop has something to do now, so that the program looks only at those: runs to end, runs that have to hear that a stop
 * is over, a stop whose runs are over, a stop that nobody was reminded of since `remindBefore`, a case that goes on in another way, and any stop while a workbench has a box.
 */
export async function areasWithStops(tx: AdminTx, remindBefore: Date, now: Date): Promise<string[]> {
  return all(await sqlOf(tx)<{ id: string }>`
    select a.id from areas a
    where exists (select 1 from stops s where (s.area_id = a.id or s.area_id is null) and s.ended_at is null and (s.form = 'end' or s.covers in ('run', 'release') or (s.reminded_at is null and s.until is null and s.set_at <= ${remindBefore})))
      or exists (select 1 from stopped_runs w join stops s on s.id = w.stop_id where w.area_id = a.id and w.told_at is null and s.ended_at is not null)
      or exists (select 1 from stops s where s.area_id = a.id and s.old_releases is not null)
      or exists (select 1 from held_runs h where h.area_id = a.id and h.next_at <= ${now})
      or (exists (select 1 from workbenches b where b.area_id = a.id and b.ended_at is null and b.box is not null)
        and exists (select 1 from stops s where (s.area_id = a.id or s.area_id is null) and s.ended_at is null))
    order by a.id`).map((row) => row.id)
}

/** The areas in which a run waits at a stop now. */
export async function areasWithStoppedRuns(tx: AdminTx): Promise<string[]> {
  return all(await sqlOf(tx)<{ id: string }>`select distinct area_id as id from stopped_runs where told_at is null order by area_id`).map((row) => row.id)
}

/**
 * The areas in which a pause is over by itself, or a planned one begins or is over, so that the program looks only at those. Another time zone of an area moves its plans.
 */
export async function areasWithPausesDue(tx: AdminTx, now: Date): Promise<string[]> {
  return all(await sqlOf(tx)<{ id: string }>`
    select distinct area_id as id from stops where area_id is not null and ended_at is null and until <= ${now}
    union
    select p.area_id from planned_pauses p join areas a on a.id = p.area_id where a.closed_at is null and (p.next_at <= ${now} or p.time_zone <> a.time_zone)
    order by id`).map((row) => row.id)
}

/**
 * The areas in which a schedule is due, a start waits in line, or a run waits for the engine, so that the program looks only at those. In an
 * area that is closed, nothing new starts. The two kinds of starts are asked for one by one: each has a small index of its own.
 */
export async function areasWithStarts(tx: AdminTx, now: Date): Promise<string[]> {
  return all(await sqlOf(tx)<{ id: string }>`
    select a.id from areas a
    where (a.closed_at is null and exists (select 1 from triggers t where t.area_id = a.id and t.next_at <= ${now} and t.paused_at is null))
      or exists (select 1 from starts s where s.area_id = a.id and s.begun_at is null and s.given_at is null)
      or exists (select 1 from starts s where s.area_id = a.id and s.begun_at is not null and s.given_at is null)
      or (a.closed_at is null and exists (select 1 from run_series q where q.area_id = a.id and q.state = 'waits' and q.next_at <= ${now}))
      or (a.closed_at is null and exists (select 1 from run_series q join runs r on r.area_id = q.area_id and r.id = q.run_id where q.area_id = a.id and q.state = 'runs' and r.ended_at is not null))
    order by a.id`).map((row) => row.id)
}

/** How many runs are at work in the whole Runtime: the engine has them, and they do not only wait. Without tests, those that another run has started, those of outside agents, which work elsewhere, and those of the areas `without`. */
export async function countRunsAtWork(tx: AdminTx, without: readonly string[]): Promise<number> {
  const row = one(await sqlOf(tx)<{ n: number }>`
    select count(*)::int as n from runs r join starts s on s.area_id = r.area_id and s.run_id = r.id and s.given_at is not null
    where r.ended_at is null and r.state in ('queued', 'running') and r.parent_run_id is null and not r.is_test and not (r.area_id = any(array(select jsonb_array_elements_text(${JSON.stringify(without)}::text::jsonb))))`)
  return row!.n
}

/**
 * Starts that may begin and wait for one of the places of the whole Runtime (`RunPlaces`). `next`: at most `free`, the oldest of each area by turns, so that one area with a long line does not hold up the
 * others. `over`: those that ended in the line or whose time is over begin only to end, and need no place. `waiting`: how many there are, up to a page of each area.
 */
export async function startsForPlaces(tx: AdminTx, { free, without, most, now }: { free: number; without: readonly string[]; most: number; now: Date }): Promise<{ next: Array<{ areaId: string; runId: string }>; over: Array<{ areaId: string; runId: string }>; waiting: number }> {
  const rows = all(await sqlOf(tx)<{ areaId: string; runId: string; isOver: boolean; turn: number }>`
    select w.area_id as "areaId", w.run_id as "runId", w.is_over as "isOver", (row_number() over (partition by w.area_id, w.is_over order by w.begun_at, w.run_id))::int as turn
    from areas a cross join lateral (
      select s.area_id, s.run_id, s.begun_at, r.ended_at is not null or coalesce(r.deadline_at <= ${now}, false) as is_over from starts s join runs r on r.area_id = s.area_id and r.id = s.run_id
      where s.area_id = a.id and s.begun_at is not null and s.given_at is null order by s.begun_at, s.run_id limit ${most}
    ) w
    where not (a.id = any(array(select jsonb_array_elements_text(${JSON.stringify(without)}::text::jsonb)))) order by turn, w.begun_at, w.run_id`)
  const place = ({ areaId, runId }: { areaId: string; runId: string }) => ({ areaId, runId })
  const next = rows.filter(({ isOver }) => !isOver)
  return { next: next.slice(0, Math.max(0, free)).map(place), over: rows.filter(({ isOver }) => isOver).map(place), waiting: next.length }
}

/** Whose time to ask has come, in all areas that are open. Those that wait longest come first. */
export async function dueAppStarts(tx: AdminTx, now: Date, limit: number): Promise<Array<{ areaId: string; triggerId: string }>> {
  return all(await sqlOf(tx)<{ areaId: string; triggerId: string }>`
    select s.area_id as "areaId", s.trigger_id as "triggerId" from app_starts s join areas a on a.id = s.area_id
    where s.next_at <= ${now} and a.closed_at is null order by s.next_at, s.area_id, s.trigger_id limit ${limit}`)
}

/**
 * Who hears of new events from now on (CNS-5). One that was there goes on where it stood; what was noted for one that is left out is
 * deleted. Gives the salt of each, and since when it is there.
 */
export async function putReceivers(tx: AdminTx, names: readonly ReceiverName[], at: Date): Promise<Map<ReceiverName, { salt: Uint8Array; since: Date }>> {
  const sql = sqlOf(tx)
  for (const name of names) await sql`insert into receivers (name, since, salt) values (${name}, ${at}, ${crypto.getRandomValues(new Uint8Array(32))}) on conflict (name) do nothing`
  const gone = await sql<{ name: string }>`delete from receivers where name <> all (string_to_array(${names.join(',')}, ',')) returning name`
  if (gone.length > 0) await sql`delete from unsent_events where receiver <> all (string_to_array(${names.join(',')}, ','))`
  return new Map((await sql<{ name: ReceiverName; salt: Uint8Array; since: Date }>`select name, salt, since from receivers`).map(({ name, salt, since }) => [name, { salt: new Uint8Array(salt), since }]))
}

/** Of several programs, one sends to a receiver. False: another one does until its time is over. */
export async function takeReceiver(tx: AdminTx, name: ReceiverName, taken: { by: string; now: Date; until: Date }): Promise<boolean> {
  return (
    (await sqlOf(tx)`
      update receivers set taken_by = ${taken.by}, taken_until = ${taken.until}
      where name = ${name} and (taken_by is null or taken_by = ${taken.by} or taken_until <= ${taken.now}) returning name`).length > 0
  )
}

export async function leaveReceiver(tx: AdminTx, name: ReceiverName, by: string): Promise<void> {
  await sqlOf(tx)`update receivers set taken_by = null, taken_until = null where name = ${name} and taken_by = ${by}`
}

/** The areas with events that a receiver has not had yet. */
export async function listAreasWithUnsent(tx: AdminTx, name: ReceiverName): Promise<string[]> {
  return (await sqlOf(tx)<{ id: string }>`select id from areas a where exists (select 1 from unsent_events u where u.area_id = a.id and u.receiver = ${name}) order by id`).map(({ id }) => id)
}

/** Gives up what a receiver has not had since `before`. How many events. */
export async function deleteOldUnsent(tx: AdminTx, name: ReceiverName, before: Date): Promise<number> {
  return (await sqlOf(tx)`delete from unsent_events where receiver = ${name} and at < ${before} returning id`).length
}

/** What each receiver has not had yet, and since when. */
export async function countUnsent(tx: AdminTx): Promise<Array<{ receiver: ReceiverName; events: number; oldestAt: Date | null }>> {
  return all(
    await sqlOf(tx)<{ receiver: ReceiverName; events: number; oldestAt: Date | null }>`
      select r.name as receiver, count(u.id)::int as events, min(u.at) as "oldestAt" from receivers r left join unsent_events u on u.receiver = r.name group by r.name order by r.name`,
  )
}

/** How this Runtime is known in Studio, and what Studio said last (STU-12). */
export interface StudioLinkRow {
  runtimeId: string
  /** What the people in Studio call it, and their organisation. */
  name: string
  organization: string
  publicKey: string
  /** Encrypted with the key `keyId` of the settings. */
  privateKey: Uint8Array
  keyId: string
  pairedBy: string
  pairedAt: Date
  heardAt: Date | null
  refused: string | null
  refusedAt: Date | null
  clockBehindMs: number
  releasesDigest: string | null
  rulesDigest: string | null
  /** The newest version of the organisation's content rules of which Studio has told, whether or not it holds here (SAF-1). */
  contentRules: { number: number; digest: string } | null
  /** The designs of emails of which Studio has told (STP-3), and the digest of that list. Null: it has told of none yet. */
  mailDesigns: { digest: string; designs: StudioLinkMailDesign[] } | null
  /** Whether Studio has said with which keys the organisation signs. The list of releases that was kept before that is asked for once more. */
  hasSigningKeys: boolean
}

export async function getStudioLink(tx: AdminTx): Promise<StudioLinkRow | null> {
  const row = one(
    await sqlOf(tx)<Omit<StudioLinkRow, 'contentRules' | 'mailDesigns'> & { contentRules: string | null; mailDesigns: string | null; mailDesignsDigest: string | null }>`
      select runtime_id as "runtimeId", name, organization, public_key as "publicKey", private_key as "privateKey", key_id as "keyId", paired_by as "pairedBy", paired_at as "pairedAt",
        heard_at as "heardAt", refused, refused_at as "refusedAt", clock_behind_ms::float8 as "clockBehindMs", releases_digest as "releasesDigest", rules_digest as "rulesDigest",
        content_rules::text as "contentRules", mail_designs::text as "mailDesigns", mail_designs_digest as "mailDesignsDigest", signing_keys is not null as "hasSigningKeys" from studio_link`,
  )
  if (!row) return null
  const { mailDesignsDigest: digest, mailDesigns: designs, ...link } = row
  return {
    ...link, privateKey: new Uint8Array(row.privateKey), contentRules: row.contentRules === null ? null : (JSON.parse(row.contentRules) as StudioLinkRow['contentRules']),
    mailDesigns: digest === null || designs === null ? null : { digest, designs: JSON.parse(designs) as StudioLinkMailDesign[] },
  }
}

/** Keeps the key of a new pairing. False: there is one already, and somebody has to leave it first. Studio gets the numbers of every day again. */
export async function addStudioLink(tx: AdminTx, link: Pick<StudioLinkRow, 'runtimeId' | 'name' | 'organization' | 'publicKey' | 'privateKey' | 'keyId' | 'pairedBy' | 'pairedAt'>): Promise<boolean> {
  const sql = sqlOf(tx)
  const rows = await sql`
    insert into studio_link (runtime_id, name, organization, public_key, private_key, key_id, paired_by, paired_at)
    values (${link.runtimeId}, ${link.name}, ${link.organization}, ${link.publicKey}, ${link.privateKey}, ${link.keyId}, ${link.pairedBy}, ${link.pairedAt})
    on conflict (only_one) do nothing returning runtime_id`
  if (rows.length === 0) return false
  await tellDaysAgain(tx)
  return true
}

async function tellDaysAgain(tx: AdminTx): Promise<void> {
  await sqlOf(tx)`update studio_agent_days set told = 0 where told > 0`
  await sqlOf(tx)`update studio_days set told = 0 where told > 0`
  await sqlOf(tx)`update proof_days set told = 0 where told > 0`
}

/** Keeps which numbers Studio does not get. When they are others than before, Studio gets every day again, without them or with them. */
export async function keepBackFromStudio(tx: AdminTx, publicKey: string, numbers: readonly string[]): Promise<boolean> {
  const rows = await sqlOf(tx)`
    update studio_link set keeps_back = array(select jsonb_array_elements_text(${JSON.stringify([...numbers].sort())}::text::jsonb))
    where public_key = ${publicKey} and keeps_back <> array(select jsonb_array_elements_text(${JSON.stringify([...numbers].sort())}::text::jsonb)) returning runtime_id`
  if (rows.length === 0) return false
  await tellDaysAgain(tx)
  return true
}

/** Forgets the key, if it is still this one. The numbers of the days stay. */
export async function deleteStudioLink(tx: AdminTx, publicKey: string): Promise<boolean> {
  return (await sqlOf(tx)`delete from studio_link where public_key = ${publicKey} returning runtime_id`).length > 0
}

/**
 * Studio answered, or it did not want to hear this Runtime. For the pairing with this key alone: another one may be there by now. The times are
 * those of the database, because the clock of the server can be the very thing that is wrong.
 */
export async function noteStudioAnswer(tx: AdminTx, publicKey: string, answer: { refused: string | null; clockBehindMs: number }): Promise<void> {
  await sqlOf(tx)`
    update studio_link set heard_at = case when ${answer.refused}::text is null then clock_timestamp() else heard_at end, clock_behind_ms = ${answer.clockBehindMs},
      refused = ${answer.refused}, refused_at = case when ${answer.refused}::text is null then null when refused = ${answer.refused} then refused_at else clock_timestamp() end
    where public_key = ${publicKey}`
}

/** The list of the organisation's releases, as Studio said it last. The caller knows what is in it. */
export async function putStudioReleases(tx: AdminTx, publicKey: string, list: { digest: string; releases: Json; keys: Json }): Promise<void> {
  await sqlOf(tx)`
    update studio_link set releases_digest = ${list.digest}, releases = ${JSON.stringify(list.releases)}::text::jsonb, signing_keys = ${JSON.stringify(list.keys)}::text::jsonb where public_key = ${publicKey}`
}

/** Studio has told of a newer version of the content rules of the organisation. */
export async function putStudioContentRules(tx: AdminTx, publicKey: string, rules: NonNullable<StudioLinkRow['contentRules']>): Promise<void> {
  await sqlOf(tx)`update studio_link set content_rules = ${JSON.stringify({ number: rules.number, digest: rules.digest })}::text::jsonb where public_key = ${publicKey}`
}

/** The designs of which Studio has told, for the connection with this key. */
export async function putStudioMailDesigns(tx: AdminTx, publicKey: string, { digest, designs }: { digest: string; designs: readonly StudioLinkMailDesign[] }): Promise<void> {
  await sqlOf(tx)`update studio_link set mail_designs = ${JSON.stringify(designs)}::text::jsonb, mail_designs_digest = ${digest} where public_key = ${publicKey}`
}

export async function getStudioReleases(tx: AdminTx): Promise<{ digest: string; releases: Json; keys: Json } | null> {
  const row = one(await sqlOf(tx)<{ digest: string | null; releases: string; keys: string }>`select releases_digest as digest, releases::text as releases, coalesce(signing_keys, '[]')::text as keys from studio_link`)
  return row?.digest ? { digest: row.digest, releases: JSON.parse(row.releases) as Json, keys: JSON.parse(row.keys) as Json } : null
}

/** The share of this Runtime in a limit of a unit, in runs, tokens or millionths of a US dollar (`StudioLinkShare`). */
export interface StudioShare {
  number: number
  share: number
  most: number
  elsewhere: number
  runtimes: number
}

/** What the units of the organisation say, as Studio said it last. */
export async function putStudioRules(tx: AdminTx, publicKey: string, { digest, ...rules }: { digest: string } & JsonObject): Promise<void> {
  await sqlOf(tx)`update studio_link set rules_digest = ${digest}, rules = ${JSON.stringify(rules)}::text::jsonb where public_key = ${publicKey}`
}

/** `known`: the digest that the caller has read already. `rules` is null when it is still that one, and when Studio has said nothing. */
export async function getStudioRules(tx: AdminTx, known: string | null): Promise<{ digest: string | null; rules: Json }> {
  const row = one(await sqlOf(tx)<{ digest: string | null; rules: string | null }>`select rules_digest as digest, case when rules_digest is distinct from ${known} then rules::text end as rules from studio_link`)
  return { digest: row?.digest ?? null, rules: row?.rules ? (JSON.parse(row.rules) as Json) : null }
}

/** What Studio lets this Runtime use of each limit of a unit. A late word is not taken in place of a newer one. A limit that is not among them is there no more. */
export async function putStudioShares(tx: AdminTx, publicKey: string, shares: ReadonlyArray<{ id: string } & StudioShare>): Promise<void> {
  const said = JSON.stringify(Object.fromEntries(shares.map(({ id, number, share, most, elsewhere, runtimes }) => [id, { number, share, most, elsewhere, runtimes }])))
  await sqlOf(tx)`
    update studio_link l set shares = (
        select coalesce(jsonb_object_agg(x.key, case when (l.shares #>> array[x.key, 'number'])::bigint > (x.value ->> 'number')::bigint then l.shares -> x.key else x.value end), '{}') from jsonb_each(${said}::text::jsonb) x),
        shares_wanted = (select coalesce(jsonb_object_agg(w.key, w.value), '{}') from jsonb_each(l.shares_wanted) w where ${said}::text::jsonb ? w.key)
      where l.public_key = ${publicKey} and l.shares <> ${said}::text::jsonb`
}

/** What the models of each package cost in each area since this day, in US dollars. Runs for tests are not in it. */
export async function listStudioCosts(tx: AdminTx, from: string): Promise<Array<{ area: string; package: string; usd: string }>> {
  return all(await sqlOf(tx)<{ area: string; package: string; usd: string }>`
    select area_id as area, package, sum(cost_usd)::text as usd from studio_days where day >= ${from}::text::date and cost_usd > 0 group by area_id, package order by area_id, package`)
}

/** The days that changed since Studio heard of them, the oldest first. */
export async function listUntoldDays(tx: AdminTx, limit: number): Promise<StudioDay[]> {
  return all(await sqlOf(tx)<StudioDay>`
    select area_id as area, to_char(day, 'YYYY-MM-DD') as day, package, started, done, failed, canceled, overdue, trim_scale(round(cost_usd, 6))::text as "costUsd",
      judged, trim_scale(round(score_sum, 6))::text as "scoreSum", version
    from studio_days where told < version order by studio_days.day, area_id, package limit ${limit}`)
}

/** Studio has these. What was counted in the meantime stays to be told. */
export async function markDaysTold(tx: AdminTx, days: ReadonlyArray<Pick<StudioDay, 'area' | 'day' | 'package' | 'version'>>): Promise<void> {
  await sqlOf(tx)`
    update studio_days d set told = x.version from jsonb_to_recordset(${JSON.stringify(days)}::text::jsonb) as x (area text, day date, package text, version int)
    where d.area_id = x.area and d.day = x.day and d.package = x.package and d.told < x.version`
}

/** Deletes the days before `before` (`2026-01-31`), which no page of Studio shows any more. */
export async function deleteOldStudioDays(tx: AdminTx, before: string): Promise<number> {
  return (await sqlOf(tx)`delete from studio_days where day < ${before}::date returning day`).length
}

/** What one agent did on a day, for Studio (`studio-agents.ts`). */
export interface StudioAgentDay {
  area: string
  /** `2027-01-31` in the time zone of the area. */
  day: string
  package: string
  agent: string
  /** Runs in which it worked, and those of them that failed. */
  runs: number
  failed: number
  /** With at most six digits after the point. */
  costUsd: string
  /** Its runs of the sample of this day that judges have scored, and the sum of their scores from 1 to 5. */
  judged: number
  scoreSum: string
  version: number
}

/** The days of agents that changed since Studio heard of them, the oldest first. Without a line that an older program wrote as `facts/librarian`: Studio refuses the whole message for it. */
export async function listUntoldAgentDays(tx: AdminTx, limit: number): Promise<StudioAgentDay[]> {
  return all(await sqlOf(tx)<StudioAgentDay>`
    select area_id as area, to_char(day, 'YYYY-MM-DD') as day, package, agent, runs, failed, trim_scale(round(cost_usd, 6))::text as "costUsd", judged, trim_scale(round(score_sum, 6))::text as "scoreSum", version
    from studio_agent_days where told < version and strpos(agent, '/') = 0 order by studio_agent_days.day, area_id, package, agent limit ${limit}`)
}

/** Studio has these. What was counted in the meantime stays to be told. */
export async function markAgentDaysTold(tx: AdminTx, days: ReadonlyArray<Pick<StudioAgentDay, 'area' | 'day' | 'package' | 'agent' | 'version'>>): Promise<void> {
  await sqlOf(tx)`
    update studio_agent_days d set told = x.version from jsonb_to_recordset(${JSON.stringify(days)}::text::jsonb) as x (area text, day date, package text, agent text, version int)
    where d.area_id = x.area and d.day = x.day and d.package = x.package and d.agent = x.agent and d.told < x.version`
}

/** Deletes the days before `before` (`2026-01-31`), which no page of Studio shows any more. */
export async function deleteOldAgentDays(tx: AdminTx, before: string): Promise<number> {
  return (await sqlOf(tx)`delete from studio_agent_days where day < ${before}::date returning day`).length
}

interface RawDay extends Omit<ProofDay, 'counts' | 'facts' | 'requests'> {
  counts: string | null
  facts: string | null
  requests: string | null
}
const dayOf = ({ counts, facts, requests, ...row }: RawDay): ProofDay => ({
  ...row, counts: counts === null ? null : (JSON.parse(counts) as ProofCounts), facts: facts === null ? null : (JSON.parse(facts) as FactsOfDay), requests: requests === null ? null : (JSON.parse(requests) as ProofDay['requests']),
})

/** The days that changed since Studio heard of them, the oldest first. */
export async function listUntoldProofDays(tx: AdminTx, limit: number): Promise<ProofDay[]> {
  return all(await sqlOf(tx)<RawDay>`
    select area_id as area, to_char(day, 'YYYY-MM-DD') as day, counts::text as counts, facts::text as facts, requests::text as requests, is_whole as "isWhole", version from proof_days where told < version order by proof_days.day, area_id limit ${limit}`).map(dayOf)
}
/** Studio has these. What was counted in the meantime stays to be told. */
export async function markProofDaysTold(tx: AdminTx, days: ReadonlyArray<Pick<ProofDay, 'area' | 'day' | 'version'>>): Promise<void> {
  await sqlOf(tx)`
    update proof_days d set told = x.version from jsonb_to_recordset(${JSON.stringify(days)}::text::jsonb) as x (area text, day date, version int) where d.area_id = x.area and d.day = x.day and d.told < x.version`
}
export async function deleteOldProofDays(tx: AdminTx, before: string): Promise<number> {
  return (await sqlOf(tx)`delete from proof_days where day < ${before}::date returning day`).length
}

/** As `tellWorkers`. */
export async function tellAllWorkers(tx: AdminTx, message: object): Promise<void> {
  await sqlOf(tx)`select pg_notify(${WORKERS_CHANNEL}, ${JSON.stringify(message)})`
}

export interface AskedFor extends FunctionName {
  area: string
  connection: string
}

/** What waits for a worker now, and how often. */
export async function listAskedFor(tx: AdminTx, now: Date): Promise<Array<AskedFor & { count: number }>> {
  return all(
    await sqlOf(tx)<AskedFor & { count: number }>`
      select area_id as area, connection, function as name, version, kind, count(*)::int as count from worker_calls
      where state in ('waiting', 'wanted') and ended_at is null and (invite_from is null or invite_from <= ${now}) group by 1, 2, 3, 4, 5 order by min(asked_at) limit 1000`,
  )
}

/** Which of these calls have ended. */
export async function endedCalls(tx: AdminTx, ids: readonly string[]): Promise<string[]> {
  return (await sqlOf(tx)<{ id: string }>`select id from worker_calls where id = any(array(select jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb))) and ended_at is not null`).map(({ id }) => id)
}

export interface LookAfter {
  now: Date
  /** Given before this and not begun: the worker never got it. */
  givenBefore: Date
  /** Nobody has these any more, so no worker can hear what a waiting call asks. Its run asks again. */
  lostKeys: readonly string[]
  /** Null: this program or its database was away, so nobody knows which workers are lost, or late. */
  lost: { /** No sign since then. */ silentBefore: Date; /** A result that is on its way may be so late. */ graceMs: number; /** So often a read is begun. */ mostTimes: number } | null
}

/** Brings the calls to their next state that no worker brings there. Gives those that have ended, and what waits again. */
export async function lookAfterCalls(tx: AdminTx, { now, givenBefore, lostKeys, lost }: LookAfter): Promise<{ ended: string[]; again: AskedFor[] }> {
  const sql = sqlOf(tx)
  const words = (code: string, message: string, nothingHappened: boolean): string => JSON.stringify({ code, message, again: true, nothingHappened } satisfies CallError)
  const ended = [
    ...(await sql<{ id: string }>`
      update worker_calls c set state = 'canceled', ended_at = ${now}, signal_due = false from runs r
      where r.area_id = c.area_id and r.id = c.run_id and r.ended_at is not null and c.ends_with_run and c.ended_at is null returning c.id`),
    ...(await sql<{ id: string }>`
      update worker_calls set state = 'failed', ended_at = ${now}, error = ${words(NO_WORKER, 'No worker began with it in time.', true)}::text::jsonb
      where ended_at is null and state in ('waiting', 'given') and begin_by <= ${now} returning id`),
    ...(await sql<{ id: string }>`
      update worker_calls set state = 'failed', ended_at = ${now}, error = ${words(NO_WORKER, 'Nobody has the key of the Runtime any more that opens what it asks.', true)}::text::jsonb
      where ended_at is null and state = 'waiting' and input_key = any(array(select jsonb_array_elements_text(${JSON.stringify(lostKeys)}::text::jsonb))) returning id`),
  ]
  const again = [
    ...(await sql<AskedFor>`
      update worker_calls set state = 'waiting' where ended_at is null and state = 'given' and given_at < ${givenBefore} returning area_id as area, connection, function as name, version, kind`),
  ]
  if (lost) {
    const { silentBefore, graceMs, mostTimes } = lost
    ended.push(
      ...(await sql<{ id: string }>`
        update worker_calls set state = case kind when 'action' then 'unknown' else 'failed' end, ended_at = ${now}, error = ${words('timeout', 'The function took too long.', false)}::text::jsonb
        where ended_at is null and state = 'begun' and begun_at + (timeout_ms + ${graceMs}::int) * interval '1 millisecond' < ${now} returning id`),
      ...(await sql<{ id: string }>`
        update worker_calls set state = case kind when 'action' then 'unknown' else 'failed' end, ended_at = ${now}, error = ${words('worker_lost', 'The worker disappeared while the function ran.', false)}::text::jsonb
        where ended_at is null and state = 'begun' and heard_at < ${silentBefore} and (kind = 'action' or times >= ${mostTimes}) returning id`),
    )
    again.push(
      ...(await sql<AskedFor>`
        update worker_calls set state = 'waiting' where ended_at is null and state = 'begun' and heard_at < ${silentBefore} returning area_id as area, connection, function as name, version, kind`),
    )
  }
  return { ended: ended.map(({ id }) => id), again }
}

/** Ends that a run in the engine has not heard of. */
export async function listDueSignals(tx: AdminTx, limit = 500): Promise<Array<{ area: string; id: string; runId: string }>> {
  return all(
    await sqlOf(tx)<{ area: string; id: string; runId: string }>`select area_id as area, id, run_id as "runId" from worker_calls where signal_due and ended_at is not null order by ended_at limit ${limit}`,
  )
}

/** The areas in which something waits for a worker since before then, and the operators have not heard of it. */
export async function areasWithUnanswered(tx: AdminTx, before: Date): Promise<string[]> {
  return (await sqlOf(tx)<{ id: string }>`select distinct area_id as id from worker_calls where ended_at is null and state in ('waiting', 'wanted') and trouble_at is null and asked_at < ${before} order by 1`).map(({ id }) => id)
}

/** Calls whose end is so old that nobody asks for them again, and workers that were not here for long. An action stays until the ledger knows its end. */
export async function deleteOldWorkerRows(tx: AdminTx, before: { calls: Date; workers: Date }): Promise<void> {
  const sql = sqlOf(tx)
  await sql`
    delete from worker_calls c where c.ended_at < ${before.calls} and not c.signal_due
      and not exists (select 1 from action_attempts a where c.kind = 'action' and a.area_id = c.area_id and a.id = c.question and a.ended_at is null)`
  // `noteWorker` holds the key too: a worker that comes back at this moment finds its offer, or writes it anew
  const held = await sql<{ area: string; key: string }>`
    select k.area_id as area, k.id as key from access_keys k where exists (select 1 from workers w where w.area_id = k.area_id and w.access_key = k.id and w.seen_at < ${before.workers}) order by 1, 2 for no key update`
  if (held.length === 0) return
  const keys = JSON.stringify(all(held))
  await sql`delete from workers where seen_at < ${before.workers} and (area_id, access_key) in (select x.area, x.key from jsonb_to_recordset(${keys}::text::jsonb) as x (area text, key text))`
  await sql`
    delete from worker_offers o where (o.area_id, o.access_key) in (select x.area, x.key from jsonb_to_recordset(${keys}::text::jsonb) as x (area text, key text))
      and not exists (select 1 from workers w where w.area_id = o.area_id and w.access_key = o.access_key and w.offer = o.offer)`
}

/** The entries for the operators of functions for which no run waits any more, because a worker has taken them or nobody asks. */
export async function endWorkerTroubles(tx: AdminTx): Promise<void> {
  await sqlOf(tx)`
    delete from troubles t where t.code = 'worker.missing' and not exists (
      select 1 from worker_calls c where c.area_id = t.area_id and c.ended_at is null and c.trouble_at is not null and c.state in ('waiting', 'wanted')
        and c.connection = t.about ->> 'connection' and c.function = t.about ->> 'function' and c.version = t.about ->> 'version')`
}

/** What was said to the operators of every area at once, and is over. */
export async function endTroubleEverywhere(tx: AdminTx, { code, about }: { code: string; about: { [name: string]: string } }): Promise<void> {
  await sqlOf(tx)`delete from troubles where code = ${code} and about = ${JSON.stringify(about)}::text::jsonb`
}

/** Which life of the installation this database holds (SHP-2). Every few seconds it counts a beat up, and leaves it in the object store. */
export interface InstallationRow {
  life: string
  /** Lives that are no longer, or that are not this one, the newest first. */
  known: string[]
  beat: number
  beatAt: Date
  /** This life has left its mark once; while it waits, its own one. */
  isMarked: boolean
  /** It began after a restore, and leaves no mark before somebody has opened an area. */
  waits: boolean
  /** While it waits: the mark of the other life. `movedAt`: when that one was seen to go on. */
  other: { life: string; beat: number; since: Date; movedAt: Date | null; lookedAt: Date } | null
}

interface RawInstallation extends Omit<InstallationRow, 'known' | 'other' | 'beat'> {
  known: string
  beat: string
  otherLife: string | null
  otherBeat: string | null
  otherSince: Date | null
  otherMovedAt: Date | null
  otherLookedAt: Date | null
}

function toInstallation({ known, beat, otherLife, otherBeat, otherSince, otherMovedAt, otherLookedAt, ...row }: RawInstallation): InstallationRow {
  const other = otherLife === null ? null : { life: otherLife, beat: Number(otherBeat), since: otherSince!, movedAt: otherMovedAt, lookedAt: otherLookedAt! }
  return { ...row, known: JSON.parse(known) as string[], beat: Number(beat), other }
}

const installationColumns = (tx: AdminTx) => partOf(tx)`
  life, known::text as known, beat::text as beat, beat_at as "beatAt", is_marked as "isMarked", waits,
  other_life as "otherLife", other_beat::text as "otherBeat", other_since as "otherSince", other_moved_at as "otherMovedAt", other_looked_at as "otherLookedAt"`

/** The installation as it is now. Null: no program has worked with this database yet. */
export async function readInstallation(tx: AdminTx): Promise<InstallationRow | null> {
  const [row] = await sqlOf(tx)<RawInstallation>`select ${installationColumns(tx)} from installation`
  return row ? toInstallation(row) : null
}

/** Reads the installation, and holds it until the end of the transaction. A new database gets the life `life`. */
export async function holdInstallation(tx: AdminTx, { life, at }: { life: string; at: Date }): Promise<InstallationRow> {
  const sql = sqlOf(tx)
  await sql`insert into installation (life, beat_at) values (${life}, ${at}) on conflict do nothing`
  const [row] = await sql<RawInstallation>`select ${installationColumns(tx)} from installation for update`
  return toInstallation(row!)
}

/** Writes what `holdInstallation` gave, with its changes. */
export async function putInstallation(tx: AdminTx, { life, known, beat, beatAt, isMarked, waits, other }: InstallationRow): Promise<void> {
  await sqlOf(tx)`
    update installation set life = ${life}, known = ${JSON.stringify(known)}::text::jsonb, beat = ${beat}, beat_at = ${beatAt}, is_marked = ${isMarked}, waits = ${waits},
      other_life = ${other?.life ?? null}, other_beat = ${other?.beat ?? null}, other_since = ${other?.since ?? null}, other_moved_at = ${other?.movedAt ?? null}, other_looked_at = ${other?.lookedAt ?? null}`
}

/** The mark of this life is in the object store. From now on it is missed when it is gone. */
export async function noteMarked(tx: AdminTx, { life, waits }: Pick<InstallationRow, 'life' | 'waits'>): Promise<void> {
  await sqlOf(tx)`update installation set is_marked = true where life = ${life} and waits = ${waits} and not is_marked`
}

/** The moment to which the database came back, while an area waits since then. Where one goes back further than the others, that one. Null: none waits. */
export async function waitsSince(tx: AdminTx): Promise<Date | null> {
  const [row] = await sqlOf(tx)<{ at: Date | null }>`select min(back_to) as at from recoveries where id in (select id from recoveries where opened_at is null)`
  return row?.at ?? null
}
/** The moment to which this restore took the database, for all its areas. */
export async function wentBackTo(tx: AdminTx, recoveryId: string): Promise<Date | null> {
  const [row] = await sqlOf(tx)<{ at: Date | null }>`select min(back_to) as at from recoveries where id = ${recoveryId}`
  return row?.at ?? null
}
/** Since when no area waits after a restore. Null: one does, or there was none. */
export async function allOpenSince(tx: AdminTx): Promise<Date | null> {
  const [row] = await sqlOf(tx)<{ at: Date | null }>`select case when bool_and(opened_at is not null) then max(opened_at) end as at from recoveries`
  return row?.at ?? null
}

const RESTORED_AGAIN = 'server:restored-again'

/**
 * After a restore, the actions of every area wait, also in one that is closed. Gives the areas. Where they waited already, that recovery is
 * over: what people said for it was said about another state of the business systems. Nobody has compared the time since its backup yet, so
 * the new one goes back as far.
 */
export async function beginRecoveries(tx: AdminTx, recovery: { id: string; why: 'older' | 'other' | 'missing' | 'by_hand'; at: Date; backTo: Date | null }): Promise<string[]> {
  const sql = sqlOf(tx)
  // the operators hear of the new one, and what lists it lost is looked up for both
  await sql`
    update recoveries set opened_at = ${recovery.at}, opened_by = ${RESTORED_AGAIN}, reason = 'The database came back from a backup once more.', look_until = ${recovery.at},
      told_at = coalesce(told_at, ${recovery.at}) where opened_at is null`
  const rows = await sql<{ area: string }>`
    insert into recoveries (area_id, id, why, began_at, back_to)
    select a.id, ${recovery.id}, ${recovery.why}, ${recovery.at},
      case when w.id is null then ${recovery.backTo}::timestamptz when w.back_to is not null then least(w.back_to, ${recovery.backTo}::timestamptz) end
    from areas a left join recoveries w on w.area_id = a.id and w.opened_at = ${recovery.at} and w.opened_by = ${RESTORED_AGAIN} returning area_id as area`
  return rows.map(({ area }) => area).sort()
}

/** Nobody waits for an operator any more: what the copy was made for is another thing. */
export async function endOpenRecoveries(tx: AdminTx, { at, by }: { at: Date; by: string }): Promise<void> {
  await sqlOf(tx)`update recoveries set opened_at = ${at}, opened_by = ${by}, reason = 'The copy was set apart.', look_until = ${at}, told_at = coalesce(told_at, ${at}) where opened_at is null`
}

/** Everybody signs in again. After a restore, a session that was ended since the backup would be there again. */
export async function endAllSessions(tx: AdminTx, at: Date): Promise<number> {
  return (await sqlOf(tx)`update sign_ins set ended_at = ${at} where ended_at is null returning 1 as ok`).length
}

/**
 * What waited in a chat program when the backup was made may have been answered since, and nobody can take a message back. So nothing of it is
 * sent, and a link of that time leads nowhere.
 *
 * An approval or a question that was open then is open again, whatever became of it since. Its card may say "Lena said yes", and nobody would look for
 * it any more: so whoever is asked gets a new card, and the old one says where it is.
 */
export async function endChannelWork(tx: AdminTx, at: Date): Promise<number> {
  const sql = sqlOf(tx)
  // the cards, the links to sign in, the events and the messages, in the order of everybody who works for a chat program
  await sql`update channel_cards set wanted = round + 1, look_at = '-infinity', touches = touches + 1, tries = 0 where state = 'open' and round > 0`
  await sql`update channel_offers set ended_at = ${at} where ended_at is null`
  await sql`select 1 from channel_events where state <> 'done' order by area_id, id for update`
  const events = await sql`update channel_events set state = 'done', result = 'restored', content = null, key_id = null, next_at = null, ended_at = ${at} where state <> 'done' returning 1 as ok`
  const messages = await sql`update channel_messages set state = 'ended', result = 'restored', content = null, key_id = null, next_at = null, ended_at = ${at} where state in ('waits', 'sending') returning 1 as ok`
  return events.length + messages.length
}

/**
 * An entry of a memory that waited for the service of another company when the backup was made has most likely gone there since. So the service is asked for
 * it first, as when an answer was lost, and it is not there twice.
 */
export async function askForSentMemory(tx: AdminTx, at: Date): Promise<number> {
  return (await sqlOf(tx)`update memory_outside set tried_at = ${at} where there is null and tried_at is null and state in ('waits', 'doubt') returning 1 as ok`).length
}

/**
 * The same for the copies of conversations: each one is compared with what stands in the service, before anything goes there. What came to them since the
 * backup comes back out of the service, and a copy that no row names any more is deleted there.
 */
export async function askForSentTalks(tx: AdminTx, at: Date): Promise<number> {
  const sql = sqlOf(tx)
  await sql`update memory_services set talks_lost = true where talks = 'on'`
  return (await sql`update talks_outside set state = 'waits', news = news + 1, unsure_at = ${at}, again_at = null, tries = 0, after = null, holder = null, held_until = null where state <> 'goes' and begun_at is not null returning 1 as ok`).length
}

/**
 * The database came back from a backup, and the stores did not: what was written or deleted since is over there, and stands otherwise here. So everything is
 * written once more, and until then the database answers. A part that only the store knows finds nothing: its text is looked for here.
 */
export async function fillOwnIndexesAgain(tx: AdminTx, at: Date): Promise<number> {
  await sqlOf(tx)`delete from outside_documents`
  return (await sqlOf(tx)`update outside_indexes set state = 'fills', whole_to = 0, changed_at = ${at}, next_at = null, held_by = null, held_until = null where state in ('fills', 'ready') returning 1 as ok`).length
}

/**
 * The same of the facts that lie in a Neo4j of the customer: nobody here knows what was written there since the copy, so all of it is written once more. No new
 * thing and no new fact gets a number that one had since then: what the customer has hung on a node of ours would hang on another thing.
 */
export async function writeFactGraphsAgain(tx: AdminTx, at: Date): Promise<number> {
  const sql = sqlOf(tx)
  if ((await sql`select 1 as ok from fact_graphs limit 1`).length === 0) return 0
  for (const sequence of ['knowledge_things_id_seq', 'knowledge_facts_id_seq']) await sql`select setval(${sequence}::text::regclass, nextval(${sequence}::text::regclass) + 100000000)`
  const again = partOf(tx)`select 1 from fact_graphs g where g.area_id = x.area_id and g.id = x.graph_id and g.state in ('begins', 'fills', 'ready')`
  await sql`delete from fact_graph_items x where exists (${again})`
  await sql`delete from fact_graph_changes x where exists (${again})`
  await sql`delete from fact_graph_differences x where exists (${again})`
  await sql`update fact_graphs set held_by = null, held_until = null, next_at = null`
  return (await sql`update fact_graphs set state = 'begins', changed_at = ${at}, nodes = null, relations = null, compared_at = null where state in ('begins', 'fills', 'ready') returning 1 as ok`).length
}

/**
 * What people outside have open in a browser is closed, and no code of that time counts: a link that somebody took back since the backup would
 * be good again. Whoever has a link asks for a new code.
 */
export async function closeOutsidePages(tx: AdminTx): Promise<number> {
  return (await sqlOf(tx)`update outside_people set code_hash = null, session_hash = null, session_until = null where code_hash is not null or session_hash is not null returning 1 as ok`).length
}

/**
 * No worker gets an action any more that waited for one when the backup was made: it may have been done since. Whoever asked for it hears
 * that nobody knows, and the ledger looks. One that a worker had begun stays, because it is never given to another one, and its worker may
 * still say how it ended.
 */
export async function endActionsOfWorkers(tx: AdminTx, at: Date): Promise<number> {
  const error: CallError = { code: 'restored', message: 'The database came back from a backup, and nobody knows whether a worker has done this since then.', again: true, nothingHappened: false }
  return (
    await sqlOf(tx)`
      update worker_calls set state = 'unknown', ended_at = ${at}, error = ${JSON.stringify(error)}::text::jsonb
      where ended_at is null and kind = 'action' and state in ('waiting', 'given') returning 1 as ok`
  ).length
}

/** The areas with an event that nobody has looked at. What a closed area has beside the database is deleted, and nothing comes after it. */
export async function areasWithNewEvents(tx: AdminTx): Promise<string[]> {
  return all(await sqlOf(tx)<{ id: string }>`
    select a.id from areas a left join change_notes n on n.area_id = a.id where a.closed_at is null and a.event_count > coalesce(n.events, 0) order by a.id`).map(({ id }) => id)
}

/** A new life has begun on a copy. Each area reads what the one of the copy wrote after it, and writes its own notes from the first number on. */
export async function readChangesAgain(tx: AdminTx, { life, recoveryId, at }: { life: string; recoveryId: string; at: Date }): Promise<void> {
  const sql = sqlOf(tx)
  await sql`
    insert into changes_to_read (area_id, life, after, asked_at)
    select a.id, ${life}, coalesce(n.notes, 0), ${at} from areas a left join change_notes n on n.area_id = a.id where a.closed_at is null on conflict do nothing`
  await sql`update change_notes set notes = 0`
  // what an operator has not seen to after the restore before this one is there for them still
  await sql`
    update changes_since c set recovery_id = ${recoveryId} from recoveries r
    where r.area_id = c.area_id and r.id = c.recovery_id and r.opened_at = ${at}`
}

export async function areasWithChangesToRead(tx: AdminTx): Promise<string[]> {
  return all(await sqlOf(tx)<{ id: string }>`select distinct area_id as id from changes_to_read where read_at is null order by area_id`).map(({ id }) => id)
}

export async function areasWithChangesToDo(tx: AdminTx): Promise<string[]> {
  return all(await sqlOf(tx)<{ id: string }>`select distinct area_id as id from changes_since where state = 'to_do' order by area_id`).map(({ id }) => id)
}

/** The areas with something to do after a restore: the operators are not told yet, or runs wait for a question that is over (`isOver` of `listWaitingActions`). */
export async function areasToTellOfRecovery(tx: AdminTx): Promise<string[]> {
  const rows = await sqlOf(tx)<{ area: string }>`
    select distinct r.area_id as area from recoveries r
    where (r.opened_at is null and r.told_at is null) or (r.opened_at is not null and exists (
      select 1 from recovery_questions w join questions q on q.area_id = w.area_id and q.id = w.question_id
      where w.area_id = r.area_id and w.recovery_id = r.id and q.state = 'open'
        and (w.saw = 'not_there' or exists (select 1 from recoveries n where n.area_id = r.area_id and n.began_at > r.began_at))))
    order by 1`
  return rows.map(({ area }) => area)
}

// --- The keys of the settings that the database rests on (0065) ---------------------------------------------------------------

/** A key of `encryptionKeys` that this database has seen. `mark` is what only this key makes; null when no program has had it since the list is there. */
export interface KnownKey {
  name: string
  mark: string | null
  /** A program encrypts with it, or has done so. A new one waits until every program that works has it. */
  isInUse: boolean
}

/** So that no program begins to encrypt with a key while another one that lacks it starts. Until the end of the transaction. */
export async function lockKnownKeys(tx: AdminTx): Promise<void> {
  await sqlOf(tx)`select pg_advisory_xact_lock(hashtextextended('encryption_keys', 0))`
}

export async function listKnownKeys(tx: AdminTx): Promise<KnownKey[]> {
  return all(await sqlOf(tx)<KnownKey>`select name, mark, in_use_since is not null as "isInUse" from encryption_keys order by name`)
}

/** Notes keys. A mark that is there already stays, and so does what is in use. */
export async function putKnownKeys(tx: AdminTx, keys: readonly KnownKey[]): Promise<void> {
  await sqlOf(tx)`
    insert into encryption_keys as k (name, mark, in_use_since)
    select n.name, n.mark, case when n."isInUse" then now() end from jsonb_to_recordset(${JSON.stringify(keys)}::text::jsonb) as n (name text, mark text, "isInUse" boolean) order by n.name
    on conflict (name) do update set mark = coalesce(k.mark, excluded.mark), in_use_since = coalesce(k.in_use_since, excluded.in_use_since)
      where (k.mark is null and excluded.mark is not null) or (k.in_use_since is null and excluded.in_use_since is not null)`
}

/** The programs that work now, each with the names of the keys that it can open. Null: one of an older version, which does not say so. */
export async function listProgramKeys(tx: AdminTx): Promise<Array<{ program: string; keys: string[] | null }>> {
  // a row of a program that was killed stays until another one looks after it, and there may be none
  const rows = all(await sqlOf(tx)<{ program: string; keys: string | null }>`
    select worker_id as program, to_jsonb(keys)::text as keys from agent_engine.workers where seen_at > now() - interval '1 minute' order by worker_id`)
  return rows.map(({ program, keys }) => ({ program, keys: keys === null ? null : (JSON.parse(keys) as string[]) }))
}

export async function deleteKnownKey(tx: AdminTx, name: string): Promise<void> {
  await sqlOf(tx)`delete from encryption_keys where name = ${name}`
}

/** What needs a key beside the areas: the connection with Studio and what people decided about it, the rules of the organisation, and what the sign-in service gave for each session. */
export async function countKeyUsesBesides(tx: AdminTx): Promise<KeyUseRow[]> {
  return all(await sqlOf(tx)<KeyUseRow>`
    select key_id as "keyId", use, count(*)::int as count from (
      select key_id, 'studio' as use from studio_link
      union all select key_id, 'studio_trust' from studio_trust
      union all select key_id, 'organization_rules' from organization_rules
      union all select convert_from(substring(refresh_token from 1 for position('\\x00'::bytea in refresh_token) - 1), 'UTF8'), 'session' from sign_ins where refresh_token is not null
    ) encrypted group by 1, 2 order by 1, 2`)
}

/** The sessions with something that one of these keys has encrypted, held until the end of the transaction. One that somebody else holds is left out. */
export async function takeEncryptedSessions(tx: AdminTx, { keys, after, limit }: { keys: readonly string[]; after: string; limit: number }): Promise<Array<{ id: string; refreshToken: Uint8Array }>> {
  const rows = await sqlOf(tx)<{ id: string; refreshToken: Uint8Array }>`
    select id, refresh_token as "refreshToken" from sign_ins where id > ${after} and refresh_token is not null
      and convert_from(substring(refresh_token from 1 for position('\\x00'::bytea in refresh_token) - 1), 'UTF8') in (select jsonb_array_elements_text(${JSON.stringify(keys)}::text::jsonb))
    order by id limit ${limit} for update skip locked`
  return rows.map(({ id, refreshToken }) => ({ id, refreshToken: new Uint8Array(refreshToken) }))
}

export async function putEncryptedSessions(tx: AdminTx, sessions: ReadonlyArray<{ id: string; refreshToken: Uint8Array }>): Promise<void> {
  await sqlOf(tx)`
    update sign_ins s set refresh_token = decode(n.bytes, 'hex')
    from jsonb_to_recordset(${JSON.stringify(sessions.map(({ id, refreshToken }) => ({ id, bytes: Buffer.from(refreshToken).toString('hex') })))}::text::jsonb) as n (id text, bytes text) where s.id = n.id`
}

/** Encrypts the key of the connection with Studio anew, unless there is another connection by now. */
export async function renewStudioKey(tx: AdminTx, publicKey: string, sealed: { ciphertext: Uint8Array; keyId: string }): Promise<void> {
  await sqlOf(tx)`update studio_link set private_key = ${sealed.ciphertext}, key_id = ${sealed.keyId} where public_key = ${publicKey}`
}

/** In these areas the news of the runs (`run-news.ts`) are noted from now on, and in no other one. What was noted in an area that has the part off now is deleted. */
export async function setRunNews(tx: AdminTx, areas: readonly string[], { series, at }: { series: string; at: Date }): Promise<void> {
  const sql = sqlOf(tx)
  const list = JSON.stringify(areas)
  await sql`delete from run_news_areas where area_id not in (select jsonb_array_elements_text(${list}::text::jsonb))`
  await sql`delete from run_news_unnumbered where area_id not in (select area_id from run_news_areas)`
  await sql`delete from run_news where area_id not in (select area_id from run_news_areas)`
  await sql`insert into run_news_areas (area_id, series, since) select id, ${series}, ${at} from jsonb_array_elements_text(${list}::text::jsonb) id on conflict do nothing`
}

/** After a restore the same numbers would come again for other events. So a number of before means nothing any more, and whoever has one hears it. */
export async function beginNewSeries(tx: AdminTx, series: string): Promise<void> {
  await sqlOf(tx)`update run_news_areas set series = ${series}, kept_from = last + 1`
  await sqlOf(tx)`delete from run_news`
}

export async function listAreasWithNews(tx: AdminTx): Promise<string[]> {
  const rows = await sqlOf(tx)<{ area: string }>`select area_id as area from run_news_areas a where exists (select 1 from run_news_unnumbered u where u.area_id = a.area_id) order by 1`
  return rows.map(({ area }) => area)
}

// ── the rules of the whole organisation (`organization-rules.ts` says what a row is) ──

interface RawRules extends RulesChangeOfStore {
  kind: RulesRow['kind']
  number: number | null
  organization: string | null
  digest: string | null
  file: Uint8Array | null
  takes: boolean | null
}
const rulesColumns = (tx: AdminTx) => partOf(tx)`change, kind, number, organization, digest, file, takes, by_id as by, reason, at, key_id as "keyId", seal`
function toRulesRow({ kind, number, organization, digest, file, takes, ...change }: RawRules): RulesRow {
  const common = { ...change, seal: new Uint8Array(change.seal) }
  if (kind === 'version') return { kind, number: number!, organization: organization!, digest: digest!, file: new Uint8Array(file!), ...common }
  return kind === 'choice' ? { kind, takes: takes!, ...common } : { kind, ...common }
}

/** The number of the newest change, 0 for none, and the areas whose record lacks some. Both are asked for every two seconds. A change that an area has in its record was there, also when its line is gone. */
export async function lookAtOrganizationRules(tx: AdminTx): Promise<{ change: number; behind: string[] }> {
  const row = one(await sqlOf(tx)<{ change: number; behind: string }>`
    select n.change, coalesce((select jsonb_agg(id order by id) from areas where closed_at is null and organization_rules < n.change), '[]')::text as behind
    from (select coalesce(max(change), 0) as change from organization_rules) n`)!
  return { change: row.change, behind: JSON.parse(row.behind) as string[] }
}

/** Nobody else adds one until the end of the transaction. */
export async function holdOrganizationRules(tx: AdminTx): Promise<void> {
  await sqlOf(tx)`select pg_advisory_xact_lock(hashtextextended('organization_rules', 0))`
}

/** The changes of a kind, the newest first. */
export async function listOrganizationRules(tx: AdminTx, kind: RulesRow['kind'], { before, limit = 1 }: { before?: number; limit?: number } = {}): Promise<RulesRow[]> {
  const part = partOf(tx)
  return all(await sqlOf(tx)<RawRules>`select ${rulesColumns(tx)} from organization_rules where kind = ${kind} ${before === undefined ? part`` : part`and change < ${before}`} order by change desc limit ${limit}`).map(toRulesRow)
}

/** Adds a change, after `holdOrganizationRules` in the same transaction. */
export async function addOrganizationRules(tx: AdminTx, row: RulesRow): Promise<void> {
  const { number = null, organization = null, digest = null, file = null, takes = null } = row as Partial<RulesVersionRow & Omit<RulesChoiceRow, 'kind'>>
  await sqlOf(tx)`
    insert into organization_rules (change, kind, number, organization, digest, file, takes, by_id, reason, at, key_id, seal)
    values (${row.change}, ${row.kind}, ${number}, ${organization}, ${digest}, ${file}, ${takes}, ${row.by}, ${row.reason}, ${row.at}, ${row.keyId}, ${row.seal})`
}

/** The changes that one of these keys has sealed, the oldest first. Each version has its whole file. */
export async function takeSealedRules(tx: AdminTx, { keys, after, limit }: { keys: readonly string[]; after: number; limit: number }): Promise<RulesRow[]> {
  return all(await sqlOf(tx)<RawRules>`
    select ${rulesColumns(tx)} from organization_rules where change > ${after} and key_id in (select jsonb_array_elements_text(${JSON.stringify(keys)}::text::jsonb)) order by change limit ${limit}`).map(toRulesRow)
}

/** The seal of a change with another key of the settings. Nothing else of it can be another one. */
export async function putRulesSeal(tx: AdminTx, { change, keyId, seal }: Pick<RulesRow, 'change' | 'keyId' | 'seal'>): Promise<void> {
  await sqlOf(tx)`update organization_rules set key_id = ${keyId}, seal = ${seal} where change = ${change}`
}

/** What each change after `after` was, without its file, for the record of an area. */
export async function listRulesForRecord(tx: AdminTx, after: number): Promise<Array<Omit<RulesRow, 'file' | 'keyId' | 'seal'>>> {
  const rows = all(await sqlOf(tx)<Omit<RawRules, 'file' | 'keyId' | 'seal'>>`select change, kind, number, organization, digest, takes, by_id as by, reason, at from organization_rules where change > ${after} order by change`)
  return rows.map((row) => Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null)) as Omit<RulesRow, 'file' | 'keyId' | 'seal'>)
}

// ── with whom this Runtime is connected, and the keys of releases of the page (`studio-trust.ts` says what a row is) ──

type RawTrust = TrustChangeOfStore & Record<'kind' | 'name', string> & Record<'organization' | 'signingKey' | 'publicKey', string | null> & { answers: number | null }
const withoutNulls = (row: object): object => Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null))

/** The number of the newest change, 0 for none, and the areas whose record lacks some. Both are asked for every two seconds. A change that an area has in its record was there, also when its line is gone. */
export async function lookAtStudioTrust(tx: AdminTx): Promise<{ change: number; behind: string[] }> {
  const row = one(await sqlOf(tx)<{ change: number; behind: string }>`
    select n.change, coalesce((select jsonb_agg(id order by id) from areas where closed_at is null and studio_trust < n.change), '[]')::text as behind
    from (select greatest((select max(change) from studio_trust), (select max(studio_trust) from areas), 0) as change) n`)!
  return { change: row.change, behind: JSON.parse(row.behind) as string[] }
}

/** Nobody else adds one until the end of the transaction. */
export async function holdStudioTrust(tx: AdminTx): Promise<void> {
  await sqlOf(tx)`select pg_advisory_xact_lock(hashtextextended('studio_trust', 0))`
}

/** All changes, the oldest first: a company makes a few of them in a year. */
export async function listStudioTrust(tx: AdminTx): Promise<TrustRow[]> {
  const rows = all(await sqlOf(tx)<RawTrust>`
    select change, kind, name, organization, signing_key as "signingKey", public_key as "publicKey", answers, by_id as by, reason, at, key_id as "keyId", seal from studio_trust order by change`)
  return rows.map((row) => ({ ...withoutNulls(row), seal: new Uint8Array(row.seal) }) as TrustRow)
}

/** Adds a change, after `holdStudioTrust` in the same transaction. */
export async function addStudioTrust(tx: AdminTx, row: TrustRow): Promise<void> {
  const { organization = null, signingKey = null, publicKey = null, answers = null } = row as Partial<Omit<RawTrust, 'kind'>>
  await sqlOf(tx)`
    insert into studio_trust (change, kind, name, organization, signing_key, public_key, answers, by_id, reason, at, key_id, seal)
    values (${row.change}, ${row.kind}, ${row.name}, ${organization}, ${signingKey}, ${publicKey}, ${answers}, ${row.by}, ${row.reason}, ${row.at}, ${row.keyId}, ${row.seal})`
}

/** The seal of a change with another key of the settings. Nothing else of it can be another one. */
export async function putTrustSeal(tx: AdminTx, { change, keyId, seal }: Pick<TrustRow, 'change' | 'keyId' | 'seal'>): Promise<void> {
  await sqlOf(tx)`update studio_trust set key_id = ${keyId}, seal = ${seal} where change = ${change}`
}

/** Those that two people have agreed to and Studio does not have, in all areas. The one that waits longest comes first. */
export async function listCaseTestsForStudio(tx: AdminTx, at: Date, limit?: number): Promise<Array<{ areaId: string; id: string }>> {
  return all(await sqlOf(tx)<{ areaId: string; id: string }>`select area_id as "areaId", id::text as id from case_tests where state = 'agreed' and set_id is null and next_at <= ${at} order by next_at, id limit ${pageSize(limit)}`)
}
/** Sets to which two people have agreed, whose tests were all looked at once more, in all areas. The one that waits longest comes first. */
export async function listCaseSetsForStudio(tx: AdminTx, at: Date, limit?: number): Promise<Array<{ areaId: string; id: string }>> {
  return all(await sqlOf(tx)<{ areaId: string; id: string }>`
    select area_id as "areaId", id::text as id from case_sets s where state = 'agreed' and (next_at is null or next_at <= ${at})
      and not exists (select 1 from case_set_runs r join case_tests t on t.area_id = r.area_id and t.id = r.test_id where r.area_id = s.area_id and r.set_id = s.id and t.state = 'asked')
    order by agreed_at, id limit ${pageSize(limit)}`)
}

export interface DueTalk {
  areaId: string
  talk: Talk
  isWrite: boolean
  looks: number
  silences: number
  begunAt: Date
}

/**
 * Takes tasks at which somebody has to look, for the caller alone until `until`: two programs never get the same one. One whose run is over is
 * given up at once when no other run waits for it (`isGivenUp`): nobody wants it any more.
 */
export async function takeDueTalks(tx: AdminTx, due: { now: Date; until: Date; limit: number }): Promise<DueTalk[]> {
  const rows = await sqlOf(tx)<TalkRow & { areaId: string; isWrite: boolean; looks: number; silences: number; begunAt: Date }>`
    with due as (
      select t.area_id, t.id, t.is_given_up or (t.state <> 'over' and r.ended_at is not null and w.waits is null) as is_given_up
      from a2a_talks t join runs r on r.area_id = t.area_id and r.id = t.run_id
        left join lateral (
          select true as waits from a2a_waits w join runs o on o.area_id = w.area_id and o.id = w.run_id where r.ended_at is not null and w.area_id = t.area_id and w.talk_id = t.id and o.ended_at is null limit 1) w on true
      where t.look_at is not null and (t.look_at <= ${due.now} or (r.ended_at is not null and w.waits is null and t.state <> 'over' and not t.is_given_up))
      order by t.look_at limit ${due.limit} for update of t skip locked
    )
    update a2a_talks t set look_at = ${due.until}, is_given_up = due.is_given_up from due where t.area_id = due.area_id and t.id = due.id
    returning t.area_id as "areaId", ${talkColumns(tx)}, is_write as "isWrite", looks, silences, begun_at as "begunAt"`
  return rows.map(({ areaId, isWrite, looks, silences, begunAt, ...talk }) => ({ areaId, isWrite, looks, silences, begunAt, talk: toTalk(talk) }))
}

export interface RefusedConnection {
  areaId: string
  connection: string
  /** A digest of what was tested. */
  of: string
  lookAt: Date
  looks: number
}

/** The connections whose sign-in a system refuses, so that somebody looks whether they are repaired. */
export async function listRefusedConnections(tx: AdminTx): Promise<RefusedConnection[]> {
  return all(
    await sqlOf(tx)<RefusedConnection>`
      select area_id as "areaId", connection, tested_what as of, look_at as "lookAt", looks from connection_tests where refused_since is not null order by look_at, area_id, connection`,
  )
}

/** The checks of ready connections in these areas on which nobody works now, the oldest first. */
export async function listConnectionChecksToTake(tx: AdminTx, areas: readonly string[], now: Date, limit: number): Promise<Array<{ areaId: string; connection: string }>> {
  return all(
    await sqlOf(tx)<{ areaId: string; connection: string }>`
      select area_id as "areaId", connection from connection_checks c
      where state in ('open', 'leaving') and area_id in (select jsonb_array_elements_text(${JSON.stringify(areas)}::text::jsonb)) and (held_until is null or held_until <= ${now})
        and not exists (select 1 from recoveries r where r.area_id = c.area_id and r.opened_at is null)
      order by asked_at, area_id, connection limit ${limit}`,
  )
}

/** The same of databases, indexes, models and services that look at texts. */
export async function listConnectionProofsToTake(tx: AdminTx, areas: readonly string[], now: Date, limit: number): Promise<Array<{ areaId: string } & ProofPlace>> {
  return all(
    await sqlOf(tx)<{ areaId: string } & ProofPlace>`
      select area_id as "areaId", kind, name from connection_proofs p
      where state in ('open', 'leaving') and area_id in (select jsonb_array_elements_text(${JSON.stringify(areas)}::text::jsonb)) and (held_until is null or held_until <= ${now})
        and not exists (select 1 from recoveries r where r.area_id = p.area_id and r.opened_at is null)
      order by asked_at, area_id, kind, name limit ${limit}`,
  )
}

/**
 * For which connections runs wait that nothing holds up: none of them is refused. Whether the settings have it now is for the caller to say. Before
 * that, the waits of runs that are over go. `tellAgain`: a signal that was on its way before then and never came counts as not sent.
 */
export async function listConnectionsWaitedFor(tx: AdminTx, tellAgain: Date): Promise<Array<{ areaId: string; connection: string; kind: string }>> {
  await sqlOf(tx)`delete from connection_waits w using runs r where r.area_id = w.area_id and r.id = w.run_id and r.ended_at is not null`
  return all(
    await sqlOf(tx)<{ areaId: string; connection: string; kind: string }>`
      select distinct w.area_id as "areaId", w.connection, w.kind from connection_waits w
      where (w.told_at is null or w.told_at < ${tellAgain}) and not exists (select 1 from connection_tests t where t.area_id = w.area_id and t.connection = w.connection and t.refused_since is not null)
      order by 1, 2, 3`,
  )
}

// ── One pace for the whole Runtime (APP-3) ───────────────────────────
// Some systems know us by our address on the internet and by no account. They see all areas, and all copies of the program, as one. The times are those of
// the database, so the clocks of several machines do not matter.

/** Null: the call may go now. Else: so many milliseconds until it is worth asking again. */
export type PaceWait = number | null

/** One call at a time, and `everyMs` between the end of one and the beginning of the next. It counts as open for `openMs` when nobody says that it is over. */
export async function beginAlone(tx: AdminTx, { name, holder, everyMs, openMs }: { name: string; holder: string; everyMs: number; openMs: number }): Promise<PaceWait> {
  const [began] = await sqlOf(tx)`
    insert into shared_paces as p (name, holder, next_at) values (${name}, ${holder}, clock_timestamp() + ${openMs + everyMs}::int * interval '1 millisecond')
    on conflict (name) do update set holder = excluded.holder, next_at = clock_timestamp() + ${openMs + everyMs}::int * interval '1 millisecond'
    where p.next_at <= clock_timestamp()
    returning name`
  if (began) return null
  const row = one(await sqlOf(tx)<{ isOpen: boolean; ms: number }>`
    select holder is not null as "isOpen", greatest(0, extract(epoch from next_at - clock_timestamp()) * 1000)::int as ms from shared_paces where name = ${name}`)
  // when the open one is over nobody knows, and then the pause begins
  return !row ? 0 : row.isOpen ? Math.min(row.ms, everyMs) : row.ms
}

/** The call is over, and the pause begins. One that somebody else has taken over in the meantime stays theirs. */
export async function endAlone(tx: AdminTx, { name, holder, everyMs }: { name: string; holder: string; everyMs: number }): Promise<void> {
  await sqlOf(tx)`
    update shared_paces set holder = null, next_at = clock_timestamp() + ${everyMs}::int * interval '1 millisecond'
    where name = ${name} and holder = ${holder}`
}

/** A tenth of an hour's calls may come at once. The others come at an even pace, so that no hour has more than its number, whenever somebody begins to count. */
const AT_ONCE = 0.1

export async function countInHour(tx: AdminTx, { name, perHour }: { name: string; perHour: number }): Promise<PaceWait> {
  const [each, ahead] = [3_600_000 / (perHour * (1 - AT_ONCE)), (3_600_000 * AT_ONCE) / (1 - AT_ONCE)]
  const [counted] = await sqlOf(tx)`
    insert into shared_paces as p (name, next_at) values (${name}, clock_timestamp() + ${each}::float8 * interval '1 millisecond')
    on conflict (name) do update set next_at = greatest(p.next_at, clock_timestamp()) + ${each}::float8 * interval '1 millisecond'
    where p.next_at <= clock_timestamp() + ${ahead - each}::float8 * interval '1 millisecond'
    returning name`
  if (counted) return null
  const row = one(await sqlOf(tx)<{ ms: number }>`
    select greatest(0, extract(epoch from next_at - clock_timestamp()) * 1000 - ${ahead - each}::float8)::int as ms from shared_paces where name = ${name}`)
  return row?.ms ?? 0
}

/**
 * Those that nobody has held for a while, for whoever ends them now: until then it holds them, so two programs do not take the same ones. What the service
 * has ended itself by now leaves the list.
 */
export async function takeLeftOutsideSessions(tx: AdminTx, { holdSeconds, limit }: { holdSeconds: number; limit: number }): Promise<OutsideSessionRow[]> {
  const sql = sqlOf(tx)
  await sql`delete from outside_sessions where ends_at < now() - interval '1 minute' and held_until < now()`
  const rows = all(await sql<Omit<OutsideSessionRow, 'settings'> & { settings: string }>`
    with one as materialized (select area_id, id from outside_sessions where held_until < now() order by held_until limit ${limit} for update skip locked)
    update outside_sessions s set held_until = now() + make_interval(secs => ${holdSeconds}) from one
    where s.area_id = one.area_id and s.id = one.id
    returning s.area_id as "areaId", s.id::text as id, s.place, s.settings::text as settings, s.theirs, extract(epoch from now() - s.began_at)::float8 as "beganSecondsAgo"`)
  return rows.map((row) => ({ ...row, settings: JSON.parse(row.settings) as Json }))
}

/** The holder lives. Gives those that it still has and that somebody wants. */
export async function holdOutsideComputers(tx: AdminTx, holder: string, holdSeconds: number): Promise<Array<{ areaId: string; id: string }>> {
  return all(await sqlOf(tx)<{ areaId: string; id: string }>`
    update outside_computers set held_until = now() + make_interval(secs => ${holdSeconds}) where holder = ${holder} and not is_unwanted returning area_id as "areaId", id`)
}

/** The acts that wait for this holder, the oldest first. */
export async function listOutsideActs(tx: AdminTx, holder: string): Promise<Array<{ areaId: string; computer: string; id: string }>> {
  return all(await sqlOf(tx)<{ areaId: string; computer: string; id: string }>`
    select a.area_id as "areaId", a.computer, a.id::text as id from outside_computer_acts a join outside_computers c on c.area_id = a.area_id and c.id = a.computer
    where c.holder = ${holder} and a.answer is null order by a.asked_at limit 100`)
}

/** Those that nobody holds any more, and the answers that nobody has fetched. */
export async function cleanOutsideComputers(tx: AdminTx): Promise<void> {
  const sql = sqlOf(tx)
  await sql`delete from outside_computers where held_until < now() - interval '1 minute'`
  await sql`delete from outside_computer_acts where asked_at < now() - interval '10 minutes'`
}
