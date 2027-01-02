/**
 * The inbox (GTW-4): approvals, questions, what people decided, and who has to hear of it. `src/people` has the rules; here are only the
 * queries. Whoever changes an approval or a question holds its row (`lock…`), so that two people who answer at the same moment go one
 * after the other.
 *
 * A list of ids is `= any(array(select …))`: with `in (select …)` PostgreSQL reads every row of the area and compares.
 */
import { lookedForIn } from '@nexgile/agent-spec/signs'
import type { AnswerClock, ReadingLevel } from '@nexgile/agent-spec/schema'
import type { WantedKind } from '@nexgile/agent-spec/set-days'
import type { Json, JsonObject } from '../contracts/json.ts'
import type { SqlFragment } from '@nexgile/db/src/sql-tag.ts'
import type { ToldFile } from './files.ts'
import { all, one, pageSize, partOf, sqlOf, type AreaTx } from './internal.ts'
import { ASKING, CARD_COMES_MS, touchCards, wakeCards, wantCards } from './channel-cards.ts'
import { tellOfRun } from './conversation-events.ts'
import { holdConversationOfCase } from './conversations.ts'
import type { FarAbove } from './far-above.ts'
import type { SenderDoubt } from './mail-sender.ts'
import { runFamily } from './run-family.ts'
import { FINAL_RUN_STATES, type RunState } from './runs.ts'
import { OUTSIDE, outsideIdOf } from './outside.ts'
import { toReadOf } from './only-thanks.ts'
import { wantedRuns } from './promises.ts'
import { isGivenOn, isHeldBack } from './away.ts'
import { arrayOf, isApprovalFor, isKeptOut, isLastWord, isQuestionFor } from './inbox-for.ts'
import { fromColumns, toColumns, type Kept } from './values.ts'

export type ClockStep = 'remind' | 'stand_in' | 'remind_stand_in' | 'end'

/** When an open row is looked at, and what the clockwork did last. */
export interface InboxTimes {
  askedAt: Date
  remindAt: Date
  deadlineAt: Date
  remindStandInAt: Date | null
  endsAt: Date
  lastStep: ClockStep | null
  standInAskedAt: Date | null
  /** Which part of the time counts. Null or left out: every hour. */
  clock?: AnswerClock | null
}

// ---------------------------------------------------------------------------------------------------------------------
// People and their roles in the area at this moment

export interface PersonInArea {
  id: string
  name: string
  /** At which they are reached today. Null too when somebody else has their address by now (`address_of`). */
  email: string | null
  /** False once the account is turned off. */
  active: boolean
  roles: string[]
}

type RawPerson = Omit<PersonInArea, 'roles'> & { roles: string[] | null }
const toPerson = (row: RawPerson): PersonInArea => ({ ...row, roles: row.roles ?? [] })

/** `now`: for somebody who decides at this moment, a role whose last day is over counts no more, also in the seconds before the clockwork takes it. */
export async function getPersonInArea(tx: AreaTx, personId: string, now: Date | null = null): Promise<PersonInArea | null> {
  const part = partOf(tx)
  const [row] = await sqlOf(tx)<RawPerson>`
    select p.id, p.name, address_of(p) as email, p.deactivated_at is null as active,
      (select array_agg(distinct r.role) from area_roles r join areas a on a.id = r.area_id where r.area_id = ${tx.area} and r.person_id = p.id and ${now === null ? part`true` : isGivenOn(tx, now)}) as roles
    from people p where p.id = ${personId}`
  return row ? toPerson(row) : null
}

/** The groups in which the sign-in service of the company has this person, as it said them at their newest sign-in or its last look. Without any, when the account is turned off. */
export async function groupsOfPerson(tx: AreaTx, personId: string): Promise<string[]> {
  const [row] = await sqlOf(tx)<{ groups: string }>`
    select to_jsonb(s.groups)::text as groups from sign_ins s join people p on p.id = s.person_id
    where s.person_id = ${personId} and p.deactivated_at is null order by s.checked_at desc limit 1`
  return row ? (JSON.parse(row.groups) as string[]) : []
}

/** How many of these groups, email addresses or roles somebody has who has a role in the area. */
export async function countKnownReaders(tx: AreaTx, kind: 'groups' | 'emails' | 'roles', values: readonly string[]): Promise<number> {
  const [row] = await sqlOf(tx)<{ count: number }>`
    with here as (select r.role, p.id, address_of(p) as email from area_roles r join people p on p.id = r.person_id where r.area_id = ${tx.area} and p.deactivated_at is null),
      asked as (select distinct value from jsonb_array_elements_text(${JSON.stringify(values)}::text::jsonb) value)
    select count(*)::int as count from asked where case ${kind}::text
      when 'roles' then exists (select from here where here.role = asked.value)
      when 'emails' then exists (select from here where lower(here.email) = lower(asked.value))
      else exists (select from sign_ins s where s.person_id in (select id from here) and asked.value = any(s.groups)) end`
  return row!.count
}

/**
 * Which of these addresses, all in small letters, are of somebody who has left: their account is closed, or somebody took the last role they had in
 * the area. Whoever was only not here for long, and lost the roles of their groups by that, still reads their emails. So does a new colleague who has the
 * address now.
 */
export async function addressesOfLeft(tx: AreaTx, addresses: readonly string[]): Promise<Set<string>> {
  // the record is read once for all of them: no index finds in it what was said of one person
  const rows = await sqlOf(tx)<{ address: string }>`
    with asked as materialized (
      select p.id, lower(p.email) as address, p.deactivated_at is not null as is_closed, exists (select 1 from area_roles r where r.area_id = ${tx.area} and r.person_id = p.id) as has_role from people p
      where lower(p.email) = any(array(select jsonb_array_elements_text(${JSON.stringify(addresses)}::text::jsonb))) and address_taken_at(p) is null),
    last as (
      select distinct on (e.details ->> 'person') e.details ->> 'person' as person, not e.details ? 'away' as is_said from area_events e
      where e.area_id = ${tx.area} and e.type = 'role.taken' and e.details ->> 'person' in (select id from asked where not is_closed and not has_role) order by e.details ->> 'person', e.number desc)
    select a.address from asked a left join last l on l.person = a.id
    group by a.address having bool_and(a.is_closed or (not a.has_role and coalesce(l.is_said, false)))`
  return new Set(rows.map(({ address }) => address))
}

/**
 * All accounts of the people with these addresses: also those of the same person under another one, as far as the directory of the company says so. Who has had the
 * address before is one of them too.
 */
export async function accountsAt(tx: AreaTx, addresses: readonly string[]): Promise<string[]> {
  if (addresses.length === 0) return []
  const rows = await sqlOf(tx)<{ id: string }>`
    with theirs as materialized (select p.id, p.directory_id from people p where lower(p.email) = any(${arrayOf(partOf(tx), addresses.map((address) => address.trim().toLowerCase()))}))
    select id from theirs union select o.id from people o join theirs t on o.directory_id = t.directory_id order by id`
  return rows.map(({ id }) => id)
}

/** The one whom the directory of the company knows under this number (`people.directory_id`). Null: nobody, or several, whose accounts come from different sign-in services. */
export async function findPersonOfDirectory(tx: AreaTx, directoryId: string): Promise<PersonInArea | null> {
  const rows = await sqlOf(tx)<RawPerson>`
    select p.id, p.name, address_of(p) as email, p.deactivated_at is null as active,
      (select array_agg(distinct r.role) from area_roles r where r.area_id = ${tx.area} and r.person_id = p.id) as roles
    from people p where p.directory_id = ${directoryId} limit 2`
  return rows.length === 1 ? toPerson(rows[0]!) : null
}

/**
 * Everybody with one of these roles in the area, and those of `people` (ids or email addresses) who have any role here. Each approval asks this: so it
 * goes from the role and the names to the people, by the indexes of both, and does not read everybody of an area with thousands of people. `offset 0`
 * keeps that order: the database does not know how few names stand in a list, and would read whole tables.
 */
export async function listPeopleFor(tx: AreaTx, who: { roles: readonly string[]; people: readonly string[] }): Promise<PersonInArea[]> {
  const rows = await sqlOf(tx)<RawPerson>`
    with named as (select distinct value from jsonb_array_elements_text(${JSON.stringify(who.people)}::text::jsonb) value),
      found as (
        select h.id from (select distinct value from jsonb_array_elements_text(${JSON.stringify(who.roles)}::text::jsonb) value) n
          cross join lateral (select r.person_id as id from area_roles r where r.area_id = ${tx.area} and r.role = n.value offset 0) h
        union select h.id from named n cross join lateral (select p.id from people p where p.id = n.value offset 0) h
        union select h.id from named n cross join lateral (select p.id from people p where lower(p.email) = lower(n.value) and address_taken_at(p) is null offset 0) h)
    select p.id, p.name, address_of(p) as email, true as active, r.roles
    from found f
      cross join lateral (select * from people one where one.id = f.id and one.deactivated_at is null offset 0) p
      cross join lateral (select array_agg(distinct a.role) as roles from area_roles a where a.area_id = ${tx.area} and a.person_id = p.id) r
    where r.roles is not null
    order by p.id`
  return rows.map(toPerson)
}

/** For a column of text: the title may hold what a customer wrote. The request itself keeps every character. */
const oneText = (text: string): string => text.replaceAll('\u0000', '\ufffd').toWellFormed()

// ---------------------------------------------------------------------------------------------------------------------
// Approvals

export type ApprovalRowState = 'open' | 'given' | 'refused' | 'over' | 'withdrawn' | 'used'

export interface NewApproval extends InboxTimes {
  id: string
  runId: string
  requestKey: string
  digest: string
  rule: string
  title: string
  effect: 'reversible' | 'compensated' | 'final'
  amount: { value: string; currency: string } | null
  /** The whole request, as `store.keep` gave it back. */
  request: Kept
  role: string
  standIn: string | null
  peopleNeeded: number
  notBy: readonly string[]
  ownAllowed: string | null
  wantedBy: readonly string[]
  /** Who must not decide, whatever else they may: `keysOfPerson` (people/never.ts). */
  neverBy?: readonly string[]
  /** How often a person had let a step of the run go again when this was asked. */
  retries: number
  /** To how many people it goes and how many records it changes, as its system says. */
  people?: number | null
  records?: number | null
  /** What of it is far above the ones before. None: nothing, or too few were there before. */
  farAbove?: readonly FarAbove[]
  /** An email stands behind it, and nothing proves who has sent that. */
  mailSender?: SenderDoubt | null
  /** The email that it began with is written to somebody else, and our mailbox stands only in its copy. */
  mailInCopy?: boolean
}

/** What the record needs beside the run: read with every row, so that the clockwork does not need the request. */
export interface OfRun {
  caseId: string
  releaseDigest: string
}

export interface ApprovalRow extends NewApproval, OfRun {
  neverBy: readonly string[]
  state: ApprovalRowState
  handedOverBy: string | null
  endedAt: Date | null
  endedReason: string | null
  usedByKey: string | null
  signalDue: boolean
  /** The stand-in was asked before the deadline, because too few of those who are asked first were here. */
  passedOn: boolean
  /** Everybody who has to has said yes for this time. While it is open it waits for that and for no person. Null: at once, or nobody has yet. */
  goesAt: Date | null
  /** Everybody who has to has decided, yes or no, and until this time they can take it back. While it is open it waits for that and for no person. Null: nobody has yet, or it counted at once. */
  countsAt: Date | null
}

interface RawApproval extends Omit<ApprovalRow, 'amount' | 'request' | 'notBy' | 'wantedBy' | 'neverBy' | 'farAbove'> {
  farAbove: string | null
  amount: string | null
  currency: string | null
  requestJson: string | null
  requestDigest: string | null
  requestSize: string | number | null
  notBy: string[] | null
  wantedBy: string[] | null
  neverBy: string[] | null
}

function toApproval(row: RawApproval): ApprovalRow {
  const { requestJson, requestDigest, requestSize, amount, currency, ...rest } = row
  return {
    ...rest,
    amount: amount === null ? null : { value: amount, currency: currency ?? '' },
    request: fromColumns(`runs/${row.runId}`, requestJson, requestDigest, requestSize)!,
    notBy: row.notBy ?? [],
    wantedBy: row.wantedBy ?? [],
    neverBy: row.neverBy ?? [],
    farAbove: row.farAbove === null ? [] : (JSON.parse(row.farAbove) as FarAbove[]),
  }
}

/** Two workers that ask for the same run, or ask and withdraw, go one after the other until their transaction ends. */
export async function lockInboxOfRun(tx: AreaTx, runId: string): Promise<{ isOver: boolean; /** It tries a draft. */ isTry: boolean; /** `NewApproval.mailInCopy` */ mailInCopy: boolean }> {
  const sql = sqlOf(tx)
  await sql`select pg_advisory_xact_lock(hashtextextended(${`inbox:${tx.area}:${runId}`}, 0))`
  // read after the lock: a cancel that was first is seen, one that comes later finds what is asked now
  const [run] = await sql<{ state: RunState; isTry: boolean; mailInCopy: boolean }>`
    select r.state, c.is_try as "isTry", r.mail_in_copy as "mailInCopy" from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id where r.area_id = ${tx.area} and r.id = ${runId}`
  return { isOver: run !== undefined && (FINAL_RUN_STATES as readonly RunState[]).includes(run.state), isTry: run?.isTry ?? false, mailInCopy: run?.mailInCopy ?? false }
}

/** Null for nobody: nearly every request keeps nobody out, and the lists need not look. */
const keptOut = (tx: AreaTx, keys: readonly string[] = []): SqlFragment | null => (keys.length === 0 ? null : arrayOf(partOf(tx), keys))

/** Adds an approval. With `ended` it is over from the beginning, because its run is. */
export async function addApproval(tx: AreaTx, a: NewApproval, ended?: { state: 'withdrawn'; reason: string }): Promise<void> {
  const request = toColumns(a.request, `runs/${a.runId}`)
  await sqlOf(tx)`
    insert into approvals (area_id, id, run_id, request_key, digest, rule, title, effect, amount, currency, request, request_digest, request_size, role, stand_in_role,
      not_by, own_allowed, wanted_by, retries, people_needed, state, created_at, remind_at, due_at, remind_stand_in_at, ends_at, next_at, ended_at, ended_reason, clock, people, records, far_above, mail_sender, mail_in_copy, never_by)
    values (${tx.area}, ${a.id}, ${a.runId}, ${a.requestKey}, ${a.digest}, ${oneText(a.rule)}, ${oneText(a.title)}, ${a.effect}, ${a.amount?.value ?? null}, ${a.amount?.currency ?? null},
      ${request.json}::text::jsonb, ${request.digest}, ${request.size}, ${a.role}, ${a.standIn},
      array(select jsonb_array_elements_text(${JSON.stringify(a.notBy)}::text::jsonb)), ${a.ownAllowed}, array(select jsonb_array_elements_text(${JSON.stringify(a.wantedBy)}::text::jsonb)),
      ${a.retries}, ${a.peopleNeeded}, ${ended?.state ?? 'open'}, ${a.askedAt}, ${a.remindAt}, ${a.deadlineAt}, ${a.remindStandInAt}, ${a.endsAt}, ${ended ? null : a.remindAt}, ${ended ? a.askedAt : null}, ${ended?.reason ?? null}, ${a.clock ?? null},
      ${a.people ?? null}, ${a.records ?? null}, ${a.farAbove?.length ? JSON.stringify(a.farAbove) : null}::text::jsonb, ${a.mailSender ?? null}, ${a.mailInCopy ?? false}, ${keptOut(tx, a.neverBy)})`
  await tellOfRun(tx, a.runId)
}

async function listApprovalsById(tx: AreaTx, ids: readonly string[]): Promise<ApprovalRow[]> {
  if (ids.length === 0) return []
  const rows = await sqlOf(tx)<RawApproval>`
    select a.id, a.run_id as "runId", r.case_id as "caseId", rel.digest as "releaseDigest", a.request_key as "requestKey", a.digest, a.rule, a.title,
      a.effect, a.amount, a.currency, a.request::text as "requestJson", a.request_digest as "requestDigest", a.request_size as "requestSize", a.role, a.stand_in_role as "standIn", a.not_by as "notBy",
      a.own_allowed as "ownAllowed", a.wanted_by as "wantedBy", a.retries, a.people_needed as "peopleNeeded", a.state, a.created_at as "askedAt", a.remind_at as "remindAt",
      a.due_at as "deadlineAt", a.remind_stand_in_at as "remindStandInAt", a.ends_at as "endsAt", a.last_step as "lastStep", a.stand_in_asked_at as "standInAskedAt",
      a.handed_over_by as "handedOverBy", a.ended_at as "endedAt", a.ended_reason as "endedReason", a.used_by as "usedByKey", a.signal_due as "signalDue", a.goes_at as "goesAt", a.counts_at as "countsAt", a.clock, a.passed_on as "passedOn",
      a.people, a.records, a.far_above::text as "farAbove", a.mail_sender as "mailSender", a.mail_in_copy as "mailInCopy", a.never_by as "neverBy"
    from approvals a join runs r on r.area_id = a.area_id and r.id = a.run_id join releases rel on rel.area_id = r.area_id and rel.id = r.release_id
    where a.area_id = ${tx.area} and a.id = any(array(select jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb)))
    order by a.created_at desc, a.id desc`
  return rows.map(toApproval)
}

/** The approvals of a run that a request could mean: the same request, or another one for exactly the same. The newest first, and held. */
export async function lockApprovalsLike(tx: AreaTx, request: { runId: string; requestKey: string; digest: string }): Promise<ApprovalRow[]> {
  const held = await sqlOf(tx)<{ id: string }>`
    select id from approvals where area_id = ${tx.area} and run_id = ${request.runId} and (request_key = ${request.requestKey} or digest = ${request.digest}) order by id for update`
  return await listApprovalsById(tx, held.map(row => row.id))
}

/** Everything that a run asked for one request, the newest first: a no and what was wanted instead stand beside what is asked now. */
export async function listApprovalsOfRequest(tx: AreaTx, request: { runId: string; requestKey: string }): Promise<ApprovalRow[]> {
  const rows = await sqlOf(tx)<{ id: string }>`
    select id from approvals where area_id = ${tx.area} and run_id = ${request.runId} and request_key = ${request.requestKey} order by created_at desc, id desc limit 20`
  return await listApprovalsById(tx, rows.map(row => row.id))
}

/** Every approval that a run asked for, the first one first. */
export async function listApprovalsOfRun(tx: AreaTx, runId: string): Promise<ApprovalRow[]> {
  const rows = await sqlOf(tx)<{ id: string }>`select id from approvals where area_id = ${tx.area} and run_id = ${runId} order by created_at, id`
  const place = new Map(rows.map((row, index) => [row.id, index]))
  return (await listApprovalsById(tx, [...place.keys()])).sort((a, b) => place.get(a.id)! - place.get(b.id)!)
}

/** Open approvals that the same rule asked the same people for, in runs of the same workflow: those that could be decided together. */
export async function listApprovalsAlike(tx: AreaTx, approvalId: string, limit = 200): Promise<ApprovalRow[]> {
  const rows = await sqlOf(tx)<{ id: string }>`
    with this as materialized (
      select a.role, a.rule, a.effect, r.package, r.workflow from approvals a join runs r on r.area_id = a.area_id and r.id = a.run_id where a.area_id = ${tx.area} and a.id = ${approvalId}
    )
    select a.id from this join approvals a on a.area_id = ${tx.area} and a.state = 'open' and a.goes_at is null and a.counts_at is null and a.role = this.role and a.rule = this.rule and a.effect = this.effect
    -- the run of each open one, and not all runs of the workflow to find the open ones among them
    where (select r.package = this.package and r.workflow = this.workflow from runs r where r.area_id = a.area_id and r.id = a.run_id)
    order by a.id <> ${approvalId}, a.due_at, a.id limit ${limit}`
  const place = new Map(rows.map((row, index) => [row.id, index]))
  return (await listApprovalsById(tx, [...place.keys()])).sort((a, b) => place.get(a.id)! - place.get(b.id)!)
}

/** The requests of these runs about which people were asked, however it ended. */
export async function listAskedRequests(tx: AreaTx, runIds: readonly string[]): Promise<Array<{ runId: string; requestKey: string }>> {
  return all(await sqlOf(tx)<{ runId: string; requestKey: string }>`
    select distinct run_id as "runId", request_key as "requestKey" from approvals where area_id = ${tx.area} and run_id = any(array(select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb)))`)
}

/** `hold`: `no` only reads; `wait` holds the row until the transaction ends; `skip` gives null when somebody else holds it. */
export async function getApproval(tx: AreaTx, id: string, hold: 'no' | 'wait' | 'skip' = 'no'): Promise<ApprovalRow | null> {
  const sql = sqlOf(tx)
  if (hold === 'wait') await sql`select id from approvals where area_id = ${tx.area} and id = ${id} for update`
  if (hold === 'skip' && (await sql`select id from approvals where area_id = ${tx.area} and id = ${id} for update skip locked`).length === 0) return null
  return one(await listApprovalsById(tx, [id]))
}

/** The ids of what a run still waits for, or could still use. */
export async function listLiveApprovals(tx: AreaTx, runId: string): Promise<string[]> {
  return (await sqlOf(tx)<{ id: string }>`select id from approvals where area_id = ${tx.area} and run_id = ${runId} and state in ('open', 'given') order by id`).map(row => row.id)
}

/** What the clockwork did, and when it looks again. */
export async function moveApproval(tx: AreaTx, id: string, times: InboxTimes & { nextAt: Date; at: Date; handedOverBy?: string | null; passedOn?: boolean }): Promise<void> {
  await sqlOf(tx)`
    update approvals set due_at = ${times.deadlineAt}, remind_stand_in_at = ${times.remindStandInAt}, ends_at = ${times.endsAt}, last_step = ${times.lastStep},
      stand_in_asked_at = ${times.standInAskedAt}, next_at = ${times.nextAt}, handed_over_by = coalesce(${times.handedOverBy ?? null}::text, handed_over_by), passed_on = passed_on or ${times.passedOn ?? false},
      reminded_at = case when ${times.lastStep}::text in ('remind', 'remind_stand_in') then ${times.at}::timestamptz else reminded_at end
    where area_id = ${tx.area} and id = ${id} and state = 'open'`
  await tellOfAsked(tx, 'approval', id)
}

/** Ends an approval, and with it what was asked back about it. A signal is due unless the run itself took it back. `isHeard`: a person did that, and the run goes on. */
export async function endApproval(tx: AreaTx, id: string, end: { state: 'given' | 'refused' | 'over' | 'withdrawn'; reason: string | null; at: Date; isHeard?: boolean }): Promise<void> {
  const sql = sqlOf(tx)
  await sql`
    update approvals set state = ${end.state}, ended_at = coalesce(ended_at, ${end.at}), ended_reason = ${end.reason}, next_at = null, signal_due = ${end.state !== 'withdrawn' || end.isHeard === true}
    where area_id = ${tx.area} and id = ${id} and (state = 'open' or (state = 'given' and ${end.state}::text = 'withdrawn'))`
  await endAskedBack(tx, id, end.at)
  await tellOfAsked(tx, 'approval', id)
}

/** Nobody has to answer any more what was asked back about it. */
async function endAskedBack(tx: AreaTx, approvalId: string, at: Date): Promise<void> {
  const askedBack = await sqlOf(tx)<{ id: string }>`
    update questions set state = 'withdrawn', ended_at = ${at}, ended_reason = 'The approval is closed.', next_at = null
    where area_id = ${tx.area} and about_approval = ${approvalId} and state = 'open' returning id`
  await touchCards(tx, askedBack.map((row) => row.id))
}

/** Everybody who has to has said yes, for this time. It stays open until then, and the clockwork looks at it when the time has come. */
export async function putApprovalOff(tx: AreaTx, id: string, { goesAt, at }: { goesAt: Date; at: Date }): Promise<void> {
  await sqlOf(tx)`update approvals set goes_at = ${goesAt}, next_at = ${goesAt} where area_id = ${tx.area} and id = ${id} and state = 'open'`
  await endAskedBack(tx, id, at)
  await tellOfAsked(tx, 'approval', id)
}

/** Everybody has said yes, and it goes out later than they had said: at their time it would wake somebody. */
export async function putGivenOff(tx: AreaTx, id: string, goesAt: Date): Promise<void> {
  await sqlOf(tx)`update approvals set goes_at = ${goesAt} where area_id = ${tx.area} and id = ${id} and state = 'given'`
}

/** It goes out at once after all, so its yes is one without a time. */
export async function putApprovalForward(tx: AreaTx, id: string): Promise<void> {
  await sqlOf(tx)`update approvals set goes_at = null where area_id = ${tx.area} and id = ${id} and state = 'open'`
}

/** Everybody who has to has decided, and until this time they can take it back. It stays open until then, and the clockwork looks at it when the time has come. */
export async function holdApproval(tx: AreaTx, id: string, countsAt: Date): Promise<void> {
  await sqlOf(tx)`update approvals set goes_at = null, counts_at = ${countsAt}, next_at = ${countsAt} where area_id = ${tx.area} and id = ${id} and state = 'open'`
  await tellOfAsked(tx, 'approval', id)
}

/** It waits for people again, as before they had decided. `nextAt`: when the clockwork looks at it. */
export async function openAgain(tx: AreaTx, id: string, nextAt: Date): Promise<void> {
  await sqlOf(tx)`update approvals set goes_at = null, counts_at = null, next_at = ${nextAt} where area_id = ${tx.area} and id = ${id} and state = 'open'`
  await tellOfAsked(tx, 'approval', id)
  await wakeCards(tx, id)
}

/** Nobody needed an email about it while it only waited for its time. Now it waits for people after all, and they have heard nothing. */
export async function needNoticesAgain(tx: AreaTx, id: string, at: Date): Promise<void> {
  await sqlOf(tx)`
    update notices set ended_at = null, result = null, next_at = ${at}, tries = 0
    where area_id = ${tx.area} and about = 'approval' and about_id = ${id} and kind in ('asked', 'stand_in') and result = 'not_needed'`
}

/** The window hears it that shows the conversation for which somebody was asked, and so do the cards of whoever was asked in a chat program. */
export async function tellOfAsked(tx: AreaTx, kind: InboxKind, id: string): Promise<void> {
  await touchCards(tx, [id])
  const part = partOf(tx)
  const [found] = await sqlOf(tx)<{ runId: string }>`select run_id as "runId" from ${kind === 'approval' ? part`approvals` : part`questions`} where area_id = ${tx.area} and id = ${id}`
  if (found) await tellOfRun(tx, found.runId)
}

/** Why a yes led to nothing so far. It goes when the yes is used after all. */
export async function noteNothingDone(tx: AreaTx, id: string, reason: string): Promise<void> {
  await sqlOf(tx)`update approvals set ended_reason = ${reason} where area_id = ${tx.area} and id = ${id} and state = 'given'`
}

export async function useApproval(tx: AreaTx, id: string, use: { requestKey: string; at: Date }): Promise<boolean> {
  return (await sqlOf(tx)`update approvals set state = 'used', used_at = ${use.at}, used_by = ${use.requestKey}, ended_reason = null where area_id = ${tx.area} and id = ${id} and state = 'given' returning id`).length > 0
}

/**
 * The yes of a request whose call was held back can be used again. Not when a call has left under it, and not beside another approval for the
 * same that can be used: there is never more than one.
 */
export async function giveApprovalBack(tx: AreaTx, { id, runId, requestKey }: { id: string; runId: string; requestKey: string }): Promise<boolean> {
  const back = await sqlOf(tx)`
    update approvals a set state = 'given', used_at = null, used_by = null
    where a.area_id = ${tx.area} and a.id = ${id} and a.run_id = ${runId} and a.state = 'used' and a.used_by = ${requestKey}
      and not exists (select 1 from action_attempts t where t.area_id = a.area_id and t.run_id = a.run_id and t.request_key = a.used_by and t.sent_at is not null)
      and not exists (select 1 from approvals other where other.area_id = a.area_id and other.run_id = a.run_id and other.digest = a.digest and other.state in ('open', 'given'))
    returning a.id`
  return back.length > 0
}

// ---------------------------------------------------------------------------------------------------------------------
// Questions

export type QuestionRowState = 'open' | 'answered' | 'over' | 'withdrawn'

export interface NewQuestion extends InboxTimes {
  id: string
  runId: string
  requestKey: string
  title: string
  /** The whole request, as `store.keep` gave it back. */
  request: Kept
  /** Exactly one of the two: a role, or named people when an approver asks back. */
  role: string | null
  toPeople: readonly string[] | null
  standIn: string | null
  about: { approvalId: string; askedBy: string } | null
  /** As of an approval. */
  neverBy?: readonly string[]
  /** `QuestionRequest.same` */
  sameAs?: string | null
}

export interface QuestionRow extends NewQuestion, OfRun {
  neverBy: readonly string[]
  state: QuestionRowState
  answer: Kept | undefined
  answeredBy: { id: string; name: string } | null
  /** The chat program in which they did, `teams`. Null: in the Console, or nobody has. */
  answeredIn: string | null
  /** The answer was looked at before it was kept. */
  isLookedAt: boolean
  askedByName: string | null
  endedAt: Date | null
  endedReason: string | null
  signalDue: boolean
  /** As of an approval. */
  passedOn: boolean
}

interface RawQuestion extends Omit<QuestionRow, 'request' | 'answer' | 'about' | 'answeredBy' | 'neverBy'> {
  neverBy: string[] | null
  requestJson: string | null
  requestDigest: string | null
  requestSize: string | number | null
  aboutApproval: string | null
  askedBy: string | null
  answerJson: string | null
  answerDigest: string | null
  answerSize: string | number | null
  answeredById: string | null
  answeredByName: string | null
}

function toQuestion(row: RawQuestion): QuestionRow {
  const { requestJson, requestDigest, requestSize, aboutApproval, askedBy, answerJson, answerDigest, answerSize, answeredById, answeredByName, ...rest } = row
  return {
    ...rest,
    request: fromColumns(`runs/${row.runId}`, requestJson, requestDigest, requestSize)!,
    about: aboutApproval === null ? null : { approvalId: aboutApproval, askedBy: askedBy! },
    neverBy: row.neverBy ?? [],
    answer: fromColumns(`runs/${row.runId}`, answerJson, answerDigest, answerSize),
    answeredBy: answeredById === null ? null : { id: answeredById, name: answeredByName ?? '' },
  }
}

/** Adds a question, unless this request of the run has asked already. Returns whether it is new. */
export async function addQuestion(tx: AreaTx, q: NewQuestion, ended?: { state: 'withdrawn'; reason: string }): Promise<boolean> {
  const request = toColumns(q.request, `runs/${q.runId}`)
  const rows = await sqlOf(tx)`
    insert into questions (area_id, id, run_id, request_key, title, request, request_digest, request_size, role, to_people, stand_in_role, about_approval, asked_by, state, created_at, remind_at, due_at,
      remind_stand_in_at, ends_at, next_at, ended_at, ended_reason, same_as, clock, never_by)
    values (${tx.area}, ${q.id}, ${q.runId}, ${q.requestKey}, ${oneText(q.title)}, ${request.json}::text::jsonb, ${request.digest}, ${request.size}, ${q.role},
      case when ${q.toPeople !== null} then array(select jsonb_array_elements_text(${JSON.stringify(q.toPeople ?? [])}::text::jsonb)) end, ${q.standIn},
      ${q.about?.approvalId ?? null}, ${q.about?.askedBy ?? null}, ${ended?.state ?? 'open'}, ${q.askedAt}, ${q.remindAt}, ${q.deadlineAt}, ${q.remindStandInAt}, ${q.endsAt},
      ${ended ? null : q.remindAt}, ${ended ? q.askedAt : null}, ${ended?.reason ?? null}, ${q.sameAs ?? null}, ${q.clock ?? null}, ${keptOut(tx, q.neverBy)})
    on conflict (area_id, run_id, request_key) do nothing returning id`
  await tellOfRun(tx, q.runId)
  return rows.length > 0
}

/** The other open questions that ask exactly the same, and so the same role. */
export async function listSameQuestions(tx: AreaTx, id: string): Promise<string[]> {
  const rows = await sqlOf(tx)<{ id: string }>`
    select o.id from questions q join questions o on o.area_id = q.area_id and o.state = 'open' and o.role = q.role and o.same_as = q.same_as and o.id <> q.id
    where q.area_id = ${tx.area} and q.id = ${id} order by o.created_at, o.id`
  return rows.map((row) => row.id)
}

export async function getQuestion(tx: AreaTx, by: { id: string } | { runId: string; requestKey: string }, hold: 'no' | 'wait' | 'skip' = 'no'): Promise<QuestionRow | null> {
  const sql = sqlOf(tx)
  const id = 'id' in by ? by.id : one(await sql<{ id: string }>`select id from questions where area_id = ${tx.area} and run_id = ${by.runId} and request_key = ${by.requestKey}`)?.id
  if (id === undefined) return null
  if (hold === 'wait') await sql`select id from questions where area_id = ${tx.area} and id = ${id} for update`
  if (hold === 'skip' && (await sql`select id from questions where area_id = ${tx.area} and id = ${id} for update skip locked`).length === 0) return null
  return one(await listQuestionsWhere(tx, { id }))
}

/** What was asked back about an approval, in the order of time. */
export async function listQuestionsAbout(tx: AreaTx, approvalId: string): Promise<QuestionRow[]> {
  return await listQuestionsWhere(tx, { approvalId })
}

/** Every question of a run, the first one first. */
export async function listQuestionsOfRun(tx: AreaTx, runId: string): Promise<QuestionRow[]> {
  return await listQuestionsWhere(tx, { runId })
}

async function listQuestionsWhere(tx: AreaTx, by: { id?: string; approvalId?: string; runId?: string }): Promise<QuestionRow[]> {
  const rows = await sqlOf(tx)<RawQuestion>`
    select q.id, q.run_id as "runId", r.case_id as "caseId", rel.digest as "releaseDigest", q.request_key as "requestKey", q.title,
      q.request::text as "requestJson", q.request_digest as "requestDigest", q.request_size as "requestSize", q.role, q.to_people as "toPeople", q.stand_in_role as "standIn", q.never_by as "neverBy",
      q.about_approval as "aboutApproval", q.asked_by as "askedBy", shown_name(asker) as "askedByName", q.state, q.answer::text as "answerJson", q.answer_digest as "answerDigest", q.is_looked_at as "isLookedAt",
      q.answer_size as "answerSize", coalesce('outside:' || d.outside_id, d.person_id) as "answeredById", shown_name(answerer) as "answeredByName", d.channel as "answeredIn", q.created_at as "askedAt", q.remind_at as "remindAt",
      q.due_at as "deadlineAt", q.remind_stand_in_at as "remindStandInAt", q.ends_at as "endsAt", q.last_step as "lastStep", q.stand_in_asked_at as "standInAskedAt",
      q.ended_at as "endedAt", q.ended_reason as "endedReason", q.signal_due as "signalDue", q.clock, q.passed_on as "passedOn"
    from questions q
      join runs r on r.area_id = q.area_id and r.id = q.run_id
      join releases rel on rel.area_id = r.area_id and rel.id = r.release_id
      left join people asker on asker.id = q.asked_by
      left join decisions d on d.area_id = q.area_id and d.question_id = q.id
      left join people answerer on answerer.id = d.person_id
    where q.area_id = ${tx.area} and (q.id = ${by.id ?? null}::text or q.about_approval = ${by.approvalId ?? null}::text or q.run_id = ${by.runId ?? null}::text)
    order by q.created_at, q.id`
  return rows.map(toQuestion)
}

/**
 * Holds everything of a run that is live, until the transaction ends. Whoever ends more than one of them does this first: each end writes into
 * the record of the run, and whoever decides one holds that and then waits for the record. In another order the two would wait for each other.
 */
export async function holdLiveInbox(tx: AreaTx, runId: string): Promise<{ approvals: string[]; questions: string[] }> {
  const sql = sqlOf(tx)
  const approvals = await sql<{ id: string }>`select id from approvals where area_id = ${tx.area} and run_id = ${runId} and state in ('open', 'given') order by id for update`
  const questions = await sql<{ id: string }>`select id from questions where area_id = ${tx.area} and run_id = ${runId} and state = 'open' order by id for update`
  return { approvals: approvals.map((row) => row.id), questions: questions.map((row) => row.id) }
}

/**
 * Whoever deletes something of a case holds first what others hold before its runs: its conversation, what is asked in it, and its actions. Then come the runs, and then
 * the case. False, and nothing is held: a run of it is not over. Such a run holds itself and then asks for others of its case, so nobody waits for one.
 */
export async function holdWorkOfCase(tx: AreaTx, caseId: string): Promise<boolean> {
  const sql = sqlOf(tx)
  if ((await sql`select 1 from runs where area_id = ${tx.area} and case_id = ${caseId} and ended_at is null limit 1`).length > 0) return false
  await holdConversationOfCase(tx, caseId)
  // who answers one of them, or takes it back at the end of a run, holds it before the run
  await sql`select id from approvals where area_id = ${tx.area} and run_id = any(array(select id from runs where area_id = ${tx.area} and case_id = ${caseId})) order by id for update`
  await sql`select id from questions where area_id = ${tx.area} and state = 'open' and run_id = any(array(select id from runs where area_id = ${tx.area} and case_id = ${caseId})) order by id for update`
  // as in the ledger: something can still be found out about an action after the end of its run
  await sql`select id from action_attempts where area_id = ${tx.area} and run_id = any(array(select id from runs where area_id = ${tx.area} and case_id = ${caseId})) order by id for update`
  return true
}

/** Holds what was asked back about an approval and has no answer yet: the end of the approval ends it. For the same reason, before anything is written into the record. */
export async function holdQuestionsAbout(tx: AreaTx, approvalId: string): Promise<void> {
  await sqlOf(tx)`select id from questions where area_id = ${tx.area} and about_approval = ${approvalId} and state = 'open' order by id for update`
}

/** The open questions with this key, of whichever runs: a case that goes on, and the one before it, can ask about the same thing. */
export async function listQuestionsFor(tx: AreaTx, requestKey: string): Promise<string[]> {
  return all(await sqlOf(tx)<{ id: string }>`select id from questions where area_id = ${tx.area} and request_key = ${requestKey} and state = 'open' order by created_at, id limit 100`).map(({ id }) => id)
}
export async function listOpenQuestions(tx: AreaTx, runId: string): Promise<string[]> {
  return (await sqlOf(tx)<{ id: string }>`select id from questions where area_id = ${tx.area} and run_id = ${runId} and state = 'open' order by id`).map(row => row.id)
}

export async function moveQuestion(tx: AreaTx, id: string, times: InboxTimes & { nextAt: Date; at: Date; passedOn?: boolean }): Promise<void> {
  await sqlOf(tx)`
    update questions set due_at = ${times.deadlineAt}, remind_stand_in_at = ${times.remindStandInAt}, ends_at = ${times.endsAt}, last_step = ${times.lastStep},
      stand_in_asked_at = ${times.standInAskedAt}, next_at = ${times.nextAt}, passed_on = passed_on or ${times.passedOn ?? false},
      reminded_at = case when ${times.lastStep}::text in ('remind', 'remind_stand_in') then ${times.at}::timestamptz else reminded_at end
    where area_id = ${tx.area} and id = ${id} and state = 'open'`
  await tellOfAsked(tx, 'question', id)
}

/** Ends a question. The run hears of it, unless it took the question back itself, or an approver had asked. `isHeard`: a person took it back, and the run goes on. */
/** An `answer` holds signs in place of what the area hides. */
/** This person has chosen somebody outside who answers it, so they cannot decide it themselves any more, whatever the package allows them. */
export async function excludeFromApproval(tx: AreaTx, id: string, personId: string): Promise<void> {
  await sqlOf(tx)`update approvals set wanted_by = array_append(coalesce(wanted_by, '{}'), ${personId}) where area_id = ${tx.area} and id = ${id} and not (${personId} = any(coalesce(wanted_by, '{}')))`
  await touchCards(tx, [id])
}

export async function endQuestion(tx: AreaTx, q: Pick<QuestionRow, 'id' | 'runId' | 'about'>, end: { state: 'answered' | 'over' | 'withdrawn'; reason: string | null; answer?: Kept; at: Date; isHeard?: boolean }): Promise<void> {
  const answer = toColumns(end.answer, `runs/${q.runId}`)
  await sqlOf(tx)`
    update questions set state = ${end.state}, ended_at = ${end.at}, ended_reason = ${end.reason}, answer = ${answer.json}::text::jsonb, answer_digest = ${answer.digest}, answer_size = ${answer.size}, is_looked_at = ${end.answer !== undefined},
      next_at = null, signal_due = ${(end.state !== 'withdrawn' || end.isHeard === true) && q.about === null}
    where area_id = ${tx.area} and id = ${q.id} and state = 'open'`
  await touchCards(tx, [q.id, ...(q.about ? [q.about.approvalId] : [])])
  await tellOfRun(tx, q.runId)
}

export interface QuestionFile {
  id: string
  questionId: string
  /** A person, or `outside:<id>`. */
  personId: string
  field: string
  name: string
  type: string
  digest: string
  size: number
  /** As of `FileRow`. */
  told: ToldFile | null
  /** As of `FileRow`. */
  reading: ReadingLevel | null
  addedAt: Date
}

export async function addQuestionFile(tx: AreaTx, f: Omit<QuestionFile, 'told' | 'reading'> & Partial<Pick<QuestionFile, 'told' | 'reading'>>): Promise<void> {
  const outsideId = outsideIdOf(f.personId)
  await sqlOf(tx)`
    insert into question_files (area_id, id, question_id, person_id, outside_id, field, name, type, digest, size, told, reading, added_at)
    values (${tx.area}, ${f.id}, ${f.questionId}, ${outsideId === null ? f.personId : OUTSIDE}, ${outsideId}, ${f.field}, ${f.name}, ${f.type}, ${f.digest}, ${f.size}, ${f.told ?? null}, ${f.reading ?? null}, ${f.addedAt})`
}

export async function listQuestionFiles(tx: AreaTx, questionId: string): Promise<QuestionFile[]> {
  const rows = await sqlOf(tx)<Omit<QuestionFile, 'size'> & { size: string | number }>`
    select id, question_id as "questionId", coalesce('outside:' || outside_id, person_id) as "personId", field, name, type, digest, size, told, reading, added_at as "addedAt"
    from question_files where area_id = ${tx.area} and question_id = ${questionId} and state <> 'gone' order by added_at, id`
  return rows.map(row => ({ ...row, size: Number(row.size) }))
}

/** One of them, with the run that asked for it. */
/** `isAnswered`: until then it is a draft of whoever has put it into the form. */
export type AnswerFile = QuestionFile & { runId: string; caseId: string; givenBy: string | null; isAnswered: boolean }
export const getQuestionFile = async (tx: AreaTx, id: string): Promise<AnswerFile | null> => one(await answerFiles(tx, partOf(tx)`f.id = ${id}`))
/** Those of these that are there. */
export const getQuestionFiles = async (tx: AreaTx, ids: readonly string[]): Promise<AnswerFile[]> =>
  ids.length === 0 ? [] : answerFiles(tx, partOf(tx)`f.id = any(array(select jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb)))`)
/** Those of all questions of a case, the oldest first. */
export const listQuestionFilesOfCase = (tx: AreaTx, caseId: string): Promise<AnswerFile[]> => answerFiles(tx, partOf(tx)`q.run_id in (select id from runs where area_id = ${tx.area} and case_id = ${caseId})`)

async function answerFiles(tx: AreaTx, which: ReturnType<ReturnType<typeof partOf>>): Promise<AnswerFile[]> {
  return all(await sqlOf(tx)<AnswerFile>`
    select f.id, f.question_id as "questionId", coalesce('outside:' || f.outside_id, f.person_id) as "personId", f.field, f.name, f.type, f.digest, f.size::float8 as size, f.told, f.reading, f.added_at as "addedAt",
      q.run_id as "runId", q.state <> 'open' as "isAnswered", r.case_id as "caseId", (select shown_name(p) from people p where p.id = f.person_id) as "givenBy"
    from question_files f join questions q on q.area_id = f.area_id and q.id = f.question_id join runs r on r.area_id = q.area_id and r.id = q.run_id
    where f.area_id = ${tx.area} and f.state <> 'gone' and ${which} order by f.added_at, f.id`)
}

/**
 * The approvals and the questions of a case whose words or values name this file, 100 of them: first those that ask one of `names` (`namesOf` a person), and of these
 * the open ones and then the newest. A case of a thousand approvals of one list names it in each of them, and whoever decides about the first ones has to read it too.
 * One whose words are so many that they lie in the object store comes too, because nobody has read them here.
 */
export async function listNamingFile(tx: AreaTx, file: { id: string; caseId: string; questionId: string }, names: readonly string[]): Promise<{ approvals: string[]; questions: string[] }> {
  const rows = await sqlOf(tx)<{ kind: 'approval' | 'question'; id: string }>`
    with runs_of as materialized (select id from runs where area_id = ${tx.area} and case_id = ${file.caseId}), named as (
      select 'approval' as kind, a.id, a.created_at, a.role, a.stand_in_role, a.state from runs_of r join approvals a on a.area_id = ${tx.area} and a.run_id = r.id where a.request is null or strpos(a.request::text, ${file.id}) > 0
      union all
      select 'question', q.id, q.created_at, q.role, q.stand_in_role, q.state from runs_of r join questions q on q.area_id = ${tx.area} and q.run_id = r.id
      where q.id <> ${file.questionId} and (q.request is null or strpos(q.request::text, ${file.id}) > 0 or q.request_key = ${`locked-file:${file.id}`}))
    select kind, id from named order by ${asksOneOf(tx, names)} desc, state = 'open' desc, created_at desc, id desc limit 100`
  const of = (kind: string) => rows.filter(row => row.kind === kind).map(({ id }) => id)
  return { approvals: of('approval'), questions: of('question') }
}

/** Whether an approval or a question asks one of these names, or has one of them as its stand-in. */
const asksOneOf = (tx: AreaTx, names: readonly string[]) => partOf(tx)`coalesce(role = any(array(select jsonb_array_elements_text(${JSON.stringify(names)}::text::jsonb))) or stand_in_role = any(array(select jsonb_array_elements_text(${JSON.stringify(names)}::text::jsonb))), false)`

/** The approvals of a case that somebody still has to give and that name one of these files, the oldest first. One whose values lie in the object store names none. */
export async function listAsksForFiles(tx: AreaTx, { caseId, files }: { caseId: string; files: readonly string[] }): Promise<Array<{ id: string; role: string; file: string }>> {
  return all(await sqlOf(tx)<{ id: string; role: string; file: string }>`
    select a.id, a.role, f.id as file from runs r join approvals a on a.area_id = ${tx.area} and a.run_id = r.id and a.state = 'open'
      cross join lateral jsonb_array_elements_text(${JSON.stringify(files)}::text::jsonb) as f(id)
    where r.area_id = ${tx.area} and r.case_id = ${caseId} and strpos(a.request::text, f.id) > 0 order by a.created_at, a.id, f.id limit 100`)
}

/** The approvals that show this file (`listFilesBehind`), 100 of them in the same order. `runId`: the run that began with it, or has made it. */
export async function listApprovalsWithFile(tx: AreaTx, { id, runId }: { id: string; runId: string }, names: readonly string[]): Promise<string[]> {
  const rows = await sqlOf(tx)<{ id: string }>`
    with recursive ${runFamily(tx, runId)}
    select a.id from family f join runs r on r.area_id = ${tx.area} and r.id = f.id join approvals a on a.area_id = ${tx.area} and a.run_id = r.id
    where r.parent_run_id is null or strpos(r.input::text, ${id}) > 0 order by ${asksOneOf(tx, names)} desc, a.state = 'open' desc, a.created_at desc, a.id desc limit 100`
  return rows.map(({ id }) => id)
}

/**
 * Who is asked for an approval that shows this file (`listFilesBehind`). `runId`: the run that began with it. `isStandInAsked`: the stand-in too,
 * also when the clockwork is late.
 */
export async function listAskedWithFile(tx: AreaTx, { id, runId }: { id: string; runId: string }, now: Date): Promise<Array<{ role: string; standIn: string | null; isStandInAsked: boolean; neverBy: string[] }>> {
  return all(await sqlOf(tx)`
    with recursive ${runFamily(tx, runId)}
    select distinct a.role, a.stand_in_role as "standIn", a.stand_in_role is not null and (a.stand_in_asked_at is not null or (a.state = 'open' and a.due_at <= ${now})) as "isStandInAsked", coalesce(a.never_by, '{}') as "neverBy"
    from family f join runs r on r.area_id = ${tx.area} and r.id = f.id join approvals a on a.area_id = ${tx.area} and a.run_id = r.id
    where r.parent_run_id is null or strpos(r.input::text, ${id}) > 0`)
}

// ---------------------------------------------------------------------------------------------------------------------
// What people said

export interface DecisionRow {
  id: string
  /** A person, or `outside:<id>`. */
  person: string
  personName: string
  /** `taken_back`: what they had said before counts for nothing any more. */
  answer: 'yes' | 'no' | 'ask_back' | 'answered' | 'taken_back'
  /** With a no the reason, with `ask_back` the question. */
  reason: string | null
  wanted: Json
  role: string | null
  ownReason: string | null
  /** Their own email address stood in the input. */
  isAboutThem: boolean
  saw: string
  /** The chat program in which they said it. Null: in the Console, or on the page for somebody outside. */
  channel: string | null
  /** With a yes: when it is to go out. Null: at once. */
  goesAt: Date | null
  /** Which of their words this is, from 0: whoever has put it off can name another time, or say no after all, and each of them can be taken back. */
  turn: number
  at: Date
  /** So many things that came later for the case they had before them. */
  cameAgain: number
}

export interface NewDecision extends Omit<DecisionRow, 'personName' | 'channel' | 'goesAt' | 'turn' | 'isAboutThem' | 'cameAgain'> {
  isAboutThem?: boolean
  channel?: string | null
  goesAt?: Date | null
  turn?: number
  cameAgain?: number
  approvalId?: string
  questionId?: string
  seenDigest: string
  asStandIn: boolean
}

export async function addDecision(tx: AreaTx, d: NewDecision): Promise<void> {
  const outsideId = outsideIdOf(d.person)
  await sqlOf(tx)`
    insert into decisions (area_id, id, approval_id, question_id, person_id, outside_id, answer, reason, wanted, role, own_reason, saw, seen_digest, as_stand_in, channel, goes_at, turn, at, is_about_them, came_again)
    values (${tx.area}, ${d.id}, ${d.approvalId ?? null}, ${d.questionId ?? null}, ${outsideId === null ? d.person : OUTSIDE}, ${outsideId}, ${d.answer}, ${d.reason}, ${d.wanted === null ? null : JSON.stringify(d.wanted)}::text::jsonb,
      ${d.role}, ${d.ownReason}, ${d.saw}, ${d.seenDigest}, ${d.asStandIn}, ${d.channel ?? null}, ${d.goesAt ?? null}, ${d.turn ?? 0}, ${d.at}, ${d.isAboutThem ?? false}, ${d.cameAgain ?? 0})`
  if (d.approvalId) await tellOfAsked(tx, 'approval', d.approvalId)
}

/** Everything that was said about an approval, in the order of time. */
export async function listDecisions(tx: AreaTx, approvalId: string): Promise<DecisionRow[]> {
  return all(await sqlOf(tx)<DecisionRow>`
    select d.id, coalesce('outside:' || d.outside_id, d.person_id) as person, shown_name(p) as "personName", d.answer, d.reason, d.wanted, d.role, d.own_reason as "ownReason", d.is_about_them as "isAboutThem", d.saw, d.channel, d.goes_at as "goesAt", d.turn, d.at, d.came_again as "cameAgain"
    from decisions d join people p on p.id = d.person_id where d.area_id = ${tx.area} and d.approval_id = ${approvalId} order by d.at, d.turn, d.id`)
}

/** What one person said, to an approval or to a question. */
export interface DecisionOfRun extends Pick<DecisionRow, 'person' | 'answer' | 'reason' | 'wanted' | 'role' | 'at'> {
  /** The id of the approval or of the question. */
  about: string
  asStandIn: boolean
}

/** Everything that was said to what a run asked, in the order of time. */
export async function listDecisionsOfRun(tx: AreaTx, runId: string): Promise<DecisionOfRun[]> {
  return all(await sqlOf(tx)<DecisionOfRun>`
    select coalesce(d.approval_id, d.question_id) as about, coalesce('outside:' || d.outside_id, d.person_id) as person, d.answer, d.reason, d.wanted, d.role, d.as_stand_in as "asStandIn", d.at
    from (
      -- each by its own index: with "or" between them, PostgreSQL reads the decisions of all runs
      select one.* from approvals a cross join lateral (select * from decisions where area_id = ${tx.area} and approval_id = a.id offset 0) one where a.area_id = ${tx.area} and a.run_id = ${runId}
      union all
      select one.* from questions q cross join lateral (select * from decisions where area_id = ${tx.area} and question_id = q.id offset 0) one where q.area_id = ${tx.area} and q.run_id = ${runId}
    ) d order by d.at, d.id`)
}

/** So many runs of a case are looked through for what people wanted instead: the one that asks, and the newest others. */
const RUNS_OF_CASE = 50
/** What people of the area wanted instead when they said no to something in the case of this run, the newest first. `request`: what they had said no to. */
export async function listWantedInstead(tx: AreaTx, runId: string): Promise<Array<{ person: string; wanted: JsonObject; request: Kept }>> {
  const rows = await sqlOf(tx)<Pick<RawApproval, 'runId' | 'requestJson' | 'requestDigest' | 'requestSize'> & { person: string; wanted: JsonObject }>`
    with this as materialized (select case_id from runs where area_id = ${tx.area} and id = ${runId}), of_case as materialized (
      select r.id from runs r where r.area_id = ${tx.area} and r.case_id = (select case_id from this) and r.record_deleted_by is null order by r.id = ${runId} desc, r.id desc limit ${RUNS_OF_CASE}
    )
    select d.person_id as person, d.wanted, a.run_id as "runId", a.request::text as "requestJson", a.request_digest as "requestDigest", a.request_size as "requestSize"
    from of_case
    cross join lateral (select * from approvals where area_id = ${tx.area} and run_id = of_case.id and state = 'refused' offset 0) a
    cross join lateral (select * from decisions where area_id = ${tx.area} and approval_id = a.id and answer = 'no' and outside_id is null and jsonb_typeof(wanted) = 'object' offset 0) d
    where ${isLastWord(partOf(tx))}
    order by d.at desc, d.id limit 200`
  return rows.map(({ person, wanted, runId: of, requestJson, requestDigest, requestSize }) => ({ person, wanted, request: fromColumns(`runs/${of}`, requestJson, requestDigest, requestSize)! }))
}

/** Who says yes and who says no to each of these approvals, in the order of time: of each person their last word. */
export async function listVotes(tx: AreaTx, approvalIds: readonly string[]): Promise<Array<{ approvalId: string; person: string; personName: string; answer: 'yes' | 'no'; at: Date }>> {
  if (approvalIds.length === 0) return []
  return all(await sqlOf(tx)<{ approvalId: string; person: string; personName: string; answer: 'yes' | 'no'; at: Date }>`
    select d.approval_id as "approvalId", coalesce('outside:' || d.outside_id, d.person_id) as person, shown_name(p) as "personName", d.answer, d.at from decisions d join people p on p.id = d.person_id
    where d.area_id = ${tx.area} and d.approval_id = any(array(select jsonb_array_elements_text(${JSON.stringify(approvalIds)}::text::jsonb))) and d.answer in ('yes', 'no') and ${isLastWord(partOf(tx))}
    order by d.at, d.id`)
}

// ---------------------------------------------------------------------------------------------------------------------
// The clockwork: what is due, in the order in which it became due

export type InboxKind = 'approval' | 'question'

export async function listDue(tx: AreaTx, now: Date, limit?: number): Promise<Array<{ kind: InboxKind; id: string }>> {
  return all(await sqlOf(tx)<{ kind: InboxKind; id: string }>`
    (select 'approval' as kind, id, next_at from approvals where area_id = ${tx.area} and next_at <= ${now} order by next_at limit ${pageSize(limit)})
    union all
    (select 'question' as kind, id, next_at from questions where area_id = ${tx.area} and next_at <= ${now} order by next_at limit ${pageSize(limit)})
    order by next_at, id limit ${pageSize(limit)}`).map(({ kind, id }) => ({ kind, id }))
}

/** When the clockwork has something to do here next, and whether a run has not yet heard what was decided. */
export async function nextOfInbox(tx: AreaTx): Promise<{ at: Date | null; signalDue: boolean }> {
  const [row] = await sqlOf(tx)<{ at: Date | null; signalDue: boolean }>`
    select least((select min(next_at) from approvals where area_id = ${tx.area}), (select min(next_at) from questions where area_id = ${tx.area}), (select min(next_at) from outside_people where area_id = ${tx.area})) as at,
      exists (select 1 from approvals where area_id = ${tx.area} and signal_due) or exists (select 1 from questions where area_id = ${tx.area} and signal_due) as "signalDue"`
  return row!
}

/** What is decided, and the run does not know it yet. */
export async function listSignalsDue(tx: AreaTx, limit?: number): Promise<Array<{ kind: InboxKind; id: string }>> {
  return all(await sqlOf(tx)<{ kind: InboxKind; id: string }>`
    (select 'approval' as kind, id, ended_at from approvals where area_id = ${tx.area} and signal_due order by ended_at limit ${pageSize(limit)})
    union all
    (select 'question' as kind, id, ended_at from questions where area_id = ${tx.area} and signal_due order by ended_at limit ${pageSize(limit)})
    order by ended_at, id limit ${pageSize(limit)}`).map(({ kind, id }) => ({ kind, id }))
}

/** The run has heard it. `said`: what it has heard of an approval. A yes that was taken back in the same moment is something else, and it hears that too. */
export async function endSignal(tx: AreaTx, kind: InboxKind, id: string, said?: string): Promise<void> {
  const sql = sqlOf(tx)
  if (kind === 'approval') await sql`update approvals set signal_due = false where area_id = ${tx.area} and id = ${id} and (${said ?? null}::text is distinct from 'given' or state <> 'withdrawn')`
  else await sql`update questions set signal_due = false where area_id = ${tx.area} and id = ${id}`
}

// ---------------------------------------------------------------------------------------------------------------------
// The list of a person

export interface InboxEntry {
  kind: InboxKind
  id: string
  title: string
  runId: string
  /** Whom it waits for: the role or the person that the package names. */
  role: string | null
  standIn: string | null
  effect: 'reversible' | 'compensated' | 'final' | null
  amount: string | null
  currency: string | null
  askedAt: Date
  /** The deadline, or the last end once the stand-in is asked. */
  until: Date
  /** The time that the list is in order of: this one, or the end of the day by which somebody outside wants something in this matter when that comes first. */
  orderedBy: Date
  /** That day. Null: nobody has set one. */
  wanted: { what: WantedKind; dueOn: string; inTalk: boolean; isLast: boolean } | null
  endsAt: Date
  standInAsked: boolean
  /** The person started it, or wanted exactly this: they see it and cannot approve it. */
  isOwn: boolean
  /** The person said yes, and a second one is needed. */
  hasSaidYes: boolean
  /** Of what goes out later: when. The list of those is in the order of this time. */
  goesAt: Date | null
  /** Everybody who has to has decided, and can take it back until then. It stands among what goes out later. */
  countsAt: Date | null
  /** Something of it is far above the ones before. */
  isFarAbove: boolean
  /** An email stands behind it, and nothing proves who has sent that. */
  mailSender: SenderDoubt | null
  /** The email that it began with is written to somebody else, and our mailbox stands only in its copy. */
  mailInCopy: boolean
  /** Something else came for the case since its run began. */
  hasCameAgain: boolean
}

export interface InboxQuestion {
  personId: string
  /** The roles and names under which the person can be meant. */
  who: readonly string[]
  /** False: without what an approver asked this person back. Then `who` alone says what is meant. */
  withAskedBack?: boolean
  kinds?: readonly InboxKind[]
  /** What people have said yes to for a later time, or decided a moment ago and can take back, in place of what waits for somebody. */
  goesOut?: boolean
  /** Only what ends, or is wanted by somebody outside, before this time. */
  until?: Date
  /** Where the area is, for the days that somebody outside has set. Left out: UTC. */
  timeZone?: string
  /** A part of the key of the case or of what its run is about, in any letters, or the id of the run. */
  search?: string
  /** The last entry of the page before. */
  after?: { orderedBy: Date; id: string }
  limit?: number
}

type RawEntry = Omit<InboxEntry, 'wanted'> & { wantedWhat: WantedKind | null; wantedBy: string | null; wantedInTalk: boolean | null; wantedLast: boolean | null }
const toEntry = ({ wantedWhat, wantedBy, wantedInTalk, wantedLast, ...row }: RawEntry): InboxEntry => ({ ...row, wanted: wantedWhat === null ? null : { what: wantedWhat, dueOn: wantedBy!, inTalk: wantedInTalk!, isLast: wantedLast! } })

/**
 * What waits for a person, the next deadline first, or the next day by which somebody outside waits for it (`promises.from_them`). It reads the open rows of the person's roles alone, however many are closed: about 12 ms
 * with 5,000 open ones (`people/__tests__/many.integration.ts`). Those with the same deadline stand in the order in which this program compares two
 * ids, because it puts the two lists together: in a Danish database "aa" comes after "z", and the next page would leave one out.
 */
export async function listInbox(tx: AreaTx, q: InboxQuestion): Promise<InboxEntry[]> {
  const sql = sqlOf(tx)
  const limit = pageSize(q.limit)
  const who = JSON.stringify(q.who)
  const [untilTime, afterTime, afterId] = [q.until ?? null, q.after?.orderedBy ?? null, q.after?.id ?? '']
  const askedBack = q.withAskedBack === false ? null : q.personId
  const part = partOf(tx)
  // One look for each open entry: they are few, so this finds the letters in the middle too, and the search of all runs only the beginning.
  // With `exists`, PostgreSQL reads all runs of the area and compares
  const ofCase = (runId: SqlFragment): SqlFragment =>
    q.search === undefined
      ? part``
      : part`and (select c.key ~ ${lookedForIn(q.search)} or r.subject ~ ${lookedForIn(q.search)} or r.id = ${q.search}
          from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id where r.area_id = ${tx.area} and r.id = ${runId})`
  const hasCame = (runId: SqlFragment): SqlFragment =>
    part`coalesce((select ${toReadOf(tx)} > 0 from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id where r.area_id = ${tx.area} and r.id = ${runId}), false)`
  const until = part`case when coalesce(goes_at, counts_at) is not null then coalesce(goes_at, counts_at) when stand_in_asked_at is null then due_at else ends_at end`
  // once for the area, because few letters set a day: nothing is looked up for each open entry
  const wanted = part`with wanted as materialized (${wantedRuns(tx, q.personId)})`
  const dayIsOver = part`((w.due_on + 1)::timestamp at time zone ${q.timeZone ?? 'UTC'})`
  const orderedBy = part`case when coalesce(goes_at, counts_at) is not null then coalesce(goes_at, counts_at) else least(${until}, ${dayIsOver}) end`
  const questionUntil = part`case when stand_in_asked_at is null then due_at else ends_at end`
  const questionBy = part`least(${questionUntil}, ${dayIsOver})`
  const wantedColumns = part`w.what as "wantedWhat", to_char(w.due_on, 'YYYY-MM-DD') as "wantedBy", w.in_talk as "wantedInTalk", w.is_last as "wantedLast"`
  const approvals = q.kinds !== undefined && !q.kinds.includes('approval') ? [] : await sql<RawEntry>`
    ${wanted} select 'approval' as kind, id, title, a.run_id as "runId", role, stand_in_role as "standIn", effect, amount, currency, created_at as "askedAt",
      ${until} as until, ${orderedBy} as "orderedBy", ${wantedColumns}, ends_at as "endsAt", stand_in_asked_at is not null as "standInAsked",
      ${q.personId} = any(wanted_by) or (own_allowed is null and ${q.personId} = any(not_by)) as "isOwn",
      coalesce((select true from decisions d where d.area_id = a.area_id and d.approval_id = a.id and d.person_id = ${q.personId} and d.answer = 'yes' and ${isLastWord(part)} limit 1), false) as "hasSaidYes", goes_at as "goesAt", counts_at as "countsAt",
      far_above is not null as "isFarAbove", mail_sender as "mailSender", mail_in_copy as "mailInCopy", ${hasCame(part`a.run_id`)} as "hasCameAgain"
    from approvals a left join wanted w on w.run_id = a.run_id
    where area_id = ${tx.area} and state = 'open' and (goes_at is not null or counts_at is not null) = ${q.goesOut === true}
      and (role = any(array(select jsonb_array_elements_text(${who}::text::jsonb))) or (stand_in_asked_at is not null and stand_in_role = any(array(select jsonb_array_elements_text(${who}::text::jsonb)))))
      and not ${isKeptOut(part, { personId: q.personId, neverBy: part`a.never_by` })}
      and (${untilTime}::timestamptz is null or ${orderedBy} < ${untilTime}::timestamptz)
      and (${afterTime}::timestamptz is null or (${orderedBy}, id collate "C") > (${afterTime}::timestamptz, ${afterId}))
      ${ofCase(part`a.run_id`)}
    order by "orderedBy", id collate "C" limit ${limit}`
  const questions = q.goesOut || (q.kinds !== undefined && !q.kinds.includes('question')) ? [] : await sql<RawEntry>`
    ${wanted} select 'question' as kind, id, title, q.run_id as "runId", role, stand_in_role as "standIn", null as effect, null as amount, null as currency, created_at as "askedAt",
      ${questionUntil} as until, ${questionBy} as "orderedBy", ${wantedColumns}, ends_at as "endsAt", stand_in_asked_at is not null as "standInAsked", false as "isOwn", false as "hasSaidYes", null::timestamptz as "goesAt", null::timestamptz as "countsAt", false as "isFarAbove", null as "mailSender", false as "mailInCopy", ${hasCame(part`q.run_id`)} as "hasCameAgain"
    from questions q left join wanted w on w.run_id = q.run_id
    where area_id = ${tx.area} and state = 'open'
      and (role = any(array(select jsonb_array_elements_text(${who}::text::jsonb))) or ${askedBack}::text = any(to_people)
        or (stand_in_asked_at is not null and stand_in_role = any(array(select jsonb_array_elements_text(${who}::text::jsonb)))))
      and not ${isKeptOut(part, { personId: q.personId, neverBy: part`q.never_by` })}
      and (${untilTime}::timestamptz is null or ${questionBy} < ${untilTime}::timestamptz)
      and (${afterTime}::timestamptz is null or (${questionBy}, id collate "C") > (${afterTime}::timestamptz, ${afterId}))
      ${ofCase(part`q.run_id`)}
    order by "orderedBy", id collate "C" limit ${limit}`
  return [...approvals, ...questions].map(toEntry).sort((a, b) => a.orderedBy.getTime() - b.orderedBy.getTime() || (a.id < b.id ? -1 : 1)).slice(0, limit)
}

/**
 * How many open entries wait for a person, at most `most`: a number beside a menu does not have to be exact above it. `forThem`: without what
 * somebody else has to say, such as their own wish and what they have said yes to already.
 */
export async function countInbox(tx: AreaTx, { personId, who: names, goesOut = false, forThem = false }: Pick<InboxQuestion, 'personId' | 'who' | 'goesOut'> & { forThem?: boolean }, most = 1000): Promise<number> {
  const part = partOf(tx)
  const who = arrayOf(part, names)
  const [row] = await sqlOf(tx)<{ n: number }>`
    select count(*)::int as n from (
      (select 1 from approvals a where a.area_id = ${tx.area} and a.state = 'open' and (a.goes_at is not null or a.counts_at is not null) = ${goesOut} and ${isApprovalFor(part, { personId, who, forThem })} limit ${most})
      union all
      (select 1 from questions q where ${!goesOut} and q.area_id = ${tx.area} and q.state = 'open' and ${isQuestionFor(part, { personId, who })} limit ${most})
      limit ${most}) as waiting`
  return row!.n
}

// ---------------------------------------------------------------------------------------------------------------------
// The outbox of the emails

export type NoticeKind = 'asked' | 'remind' | 'stand_in' | 'answered' | 'nobody' | 'nobody_else' | 'still_stopped' | 'cases_end' | 'not_done' | 'changed' | 'no_look' | 'not_right' | 'over'
/** What an email is about: what waits in the inbox, a stop that still holds, entries of the business map whose source has changed, approved pages that have a new version, a text that can hurt somebody, a knowledge base whose new version waits, or a round of judging that is over. */
export type NoticeAbout = InboxKind | 'stop' | 'map' | 'page' | 'harm' | 'base' | 'round' | 'case_set' | 'start_list'
/** `in_chat`: the person has a card for it in their chat program. */
export type NoticeResult = 'sent' | 'not_needed' | 'no_address' | 'refused' | 'given_up' | 'in_chat'

/** One notice of a kind for a person and a thing, however often it is asked for. Whoever is asked in a chat program gets a card there too. */
export async function addNotices(tx: AreaTx, on: { about: NoticeAbout; id: string }, kind: NoticeKind, people: ReadonlyArray<string>, at: Date): Promise<void> {
  await addManyNotices(tx, [...new Set(people)].map(person => ({ ...on, kind, person })), at)
}

export interface NewNotice {
  about: NoticeAbout
  /** Of what it is about. */
  id: string
  kind: NoticeKind
  person: string
}

const NOTICES_AT_ONCE = 1000

export async function addManyNotices(tx: AreaTx, notices: ReadonlyArray<NewNotice>, at: Date): Promise<void> {
  const sql = sqlOf(tx)
  for (let from = 0; from < notices.length; from += NOTICES_AT_ONCE) {
    const rows = notices.slice(from, from + NOTICES_AT_ONCE).map(({ about, id, kind, person }) => ({ area_id: tx.area, id: Bun.randomUUIDv7(), person_id: person, about, about_id: id, kind, created_at: at, next_at: at }))
    const added = await sql<Pick<NoticeRow, 'person' | 'about' | 'kind'> & { id: string }>`insert into notices ${sql(rows)} on conflict (area_id, about_id, person_id, kind) do nothing returning about, about_id as id, person_id as person, kind`
    await wantCards(tx, added.flatMap(({ about, id, person, kind }) => ((about === 'approval' || about === 'question') && ASKING.includes(kind) ? [{ about, id, person }] : [])), at)
  }
}

export interface NoticeRow {
  id: string
  person: string
  about: NoticeAbout
  aboutId: string
  kind: NoticeKind
  createdAt: Date
  tries: number
}

/** For one email. The rest comes with the next one. */
const MOST_NOTICES = 10_000

/**
 * Takes the notices of one person who is here that are due, so that one email says all of them: whose oldest one has waited longest, and who got no
 * email after `quietSince`. Where somebody may be in danger, that is short (`quietForHarmSince`), and those come before all others. Nobody else takes them until `leaseUntil`; when this process stops before it is done, somebody tries again
 * then.
 */
export async function takeNotices(tx: AreaTx, now: Date, quietSince: Date, leaseUntil: Date, quietForHarmSince = quietSince): Promise<{ person: string; notices: NoticeRow[] } | null> {
  const sql = sqlOf(tx)
  // one program after the other, or two would share what waits for a person, and send two emails
  await sql`select pg_advisory_xact_lock(hashtextextended(${`notices:${tx.area}`}, 0))`
  // Who has just got one is asked once. Asked for each notice, thousands that wait would be compared with thousands that were sent
  const part = partOf(tx)
  // a card that comes in a moment is no reason for an email
  // Who is away hears it when they are back. A text that can hurt somebody waits for nobody, and what the operators are told as the last ones goes to them all the
  // same when every one of them is away: nobody else would hear it
  const isHeld = part`n.about <> 'harm' and ${isHeldBack(tx, part`n.person_id`, now)} and not ((n.kind in ('nobody', 'nobody_else') or n.about = 'stop') and not exists (
    select 1 from area_roles o join people p on p.id = o.person_id where o.area_id = ${tx.area} and o.role = 'operator' and p.deactivated_at is null and not (${isHeldBack(tx, part`o.person_id`, now)})))`
  // what was decided a moment ago can still be taken back, and then they are needed after all
  const canComeBack = part`n.about in ('approval', 'question') and n.kind <> 'not_done' and exists (
    select 1 from approvals a where a.area_id = n.area_id and a.state = 'open' and a.counts_at > ${now}
      and a.id = case when n.about = 'approval' then n.about_id else (select q.about_approval from questions q where q.area_id = n.area_id and q.id = n.about_id) end)`
  const isDue = part`n.area_id = ${tx.area} and n.next_at <= ${now} and not (${isHeld}) and not (${canComeBack}) and not (n.about in ('approval', 'question') and exists (
    select 1 from channel_cards c join channels h on h.area_id = c.area_id and h.kind = c.kind and h.asks and h.gone_at is null
      left join channel_messages m on m.area_id = c.area_id and m.key = 'card:' || c.id || ':' || c.round
    where c.area_id = n.area_id and c.about_id = n.about_id and c.person_id = n.person_id and c.state = 'open' and c.asked_at > ${new Date(now.getTime() - CARD_COMES_MS)}
      and (c.wanted > c.round or (m.outside_id is null and m.state in ('waits', 'sending')))))`
  const [next] = await sql<{ person: string }>`
    select person_id as person from notices n
    where ${isDue}
      and case when about = 'harm'
        then person_id not in (select s.person_id from notices s where s.area_id = ${tx.area} and s.ended_at > ${quietForHarmSince} and s.result = 'sent')
        else person_id not in (select s.person_id from notices s where s.area_id = ${tx.area} and s.ended_at > ${quietSince} and s.result = 'sent') end
    order by about = 'harm' desc, next_at, n.id limit 1`
  if (!next) return null
  const notices = await sql<NoticeRow>`
    update notices set next_at = ${leaseUntil}, tries = tries + 1
    where area_id = ${tx.area} and id in (select n.id from notices n where n.person_id = ${next.person} and ${isDue} order by n.created_at, n.id limit ${MOST_NOTICES})
    returning id, person_id as person, about, about_id as "aboutId", kind, created_at as "createdAt", tries`
  return { person: next.person, notices: notices.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || (a.id < b.id ? -1 : 1)) }
}

export async function endNotices(tx: AreaTx, ids: readonly string[], result: NoticeResult, at: Date): Promise<void> {
  if (ids.length === 0) return
  await sqlOf(tx)`
    update notices set ended_at = ${at}, result = ${result}, next_at = null
    where area_id = ${tx.area} and ended_at is null and id = any(array(select jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb)))`
}

export async function delayNotices(tx: AreaTx, ids: readonly string[], nextAt: Date): Promise<void> {
  await sqlOf(tx)`update notices set next_at = ${nextAt} where area_id = ${tx.area} and ended_at is null and id = any(array(select jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb)))`
}

/**
 * What the mail server did not take is due at once, also what was given up: it takes emails again. A program may be sending what is due before
 * `later`. Whoever sends it looks whether it is still needed. How many there are.
 */
export async function hurryNotices(tx: AreaTx, now: Date, later: Date): Promise<number> {
  return (await sqlOf(tx)`
    update notices set next_at = ${now}, ended_at = null, result = null
    where area_id = ${tx.area} and (result = 'given_up' or (ended_at is null and tries > 0 and next_at > ${later}))
    returning id`).length
}

/** They hear it once more: what they were told of this before is days old. */
export async function addNoticesAgain(tx: AreaTx, on: { about: NoticeAbout; id: string }, kind: NoticeKind, people: readonly string[], at: Date): Promise<void> {
  await sqlOf(tx)`update notices set next_at = ${at}, created_at = ${at}, ended_at = null, result = null, tries = 0 where area_id = ${tx.area} and about = ${on.about} and about_id = ${on.id} and kind = ${kind} and person_id = any(${[...people]})`
  await addNotices(tx, on, kind, people, at)
}

/** To whom each of these messages went. One of which nothing is kept any more is not there. */
export async function listNoticeReaders(tx: AreaTx, messageIds: readonly string[]): Promise<Map<string, string[]>> {
  const rows = await sqlOf(tx)<{ id: string; people: string }>`
    select about_id as id, to_jsonb(array_agg(distinct person_id))::text as people from notices
    where area_id = ${tx.area} and about_id = any(array(select jsonb_array_elements_text(${JSON.stringify(messageIds)}::text::jsonb))) group by about_id`
  return new Map(rows.map(({ id, people }) => [id, JSON.parse(people) as string[]]))
}

/**
 * Notices that are done go after a while; the record keeps who was asked. Those of what still waits stay, or people would hear it again, and whoever
 * follows somebody would never hear it. `offset 0`: what a notice is about is looked up. Without it, PostgreSQL can hold each notice against all that is open.
 */
export async function deleteOldNotices(tx: AreaTx, before: Date): Promise<number> {
  return (await sqlOf(tx)`
    delete from notices n where area_id = ${tx.area} and ended_at < ${before}
      and not exists (select 1 from approvals a where a.area_id = n.area_id and a.id = n.about_id and a.state = 'open' offset 0)
      and not exists (select 1 from questions q where q.area_id = n.area_id and q.id = n.about_id and q.state = 'open' offset 0)
      and (n.about not in ('map', 'page', 'base') or n.about_id not in (
        select message_id from entry_findings where area_id = ${tx.area} and message_id is not null
        union all select message_id from answers_not_right where area_id = ${tx.area} and message_id is not null and seen_at is null
        union all select message_id from approved_pages where area_id = ${tx.area} and message_id is not null
        union all select message_id from knowledge_bases where area_id = ${tx.area} and message_id is not null and told is not null
        union all select message_id::text from knowledge_sources where area_id = ${tx.area} and message_id is not null))
    returning id`).length
}
