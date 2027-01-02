/**
 * What agents have promised in letters and answers, and whether anybody has it (#2215, docs/agents/promises.md). One of an action counts once the action went
 * out. Somebody has it while a run of the same case is open, and when something was done in that case which has to do with it (`plannedBy`). And the other way
 * round (`fromThem`): the day that a letter sets us. That one nobody has while its case waits for a person, because nobody has told them of the day.
 */
import type { PromiseKind } from '@nexgile/agent-spec/promises'
import type { WantedKind } from '@nexgile/agent-spec/set-days'
import { all, type AreaTx, one, pageSize, partOf, sqlOf } from './internal.ts'
import { type LetterFile, letterFile, letterFileOf, type RawLetterFile } from './letter-files.ts'

export const PROMISE_STATES = ['open', 'kept', 'none', 'elsewhere'] as const
export type PromiseState = (typeof PROMISE_STATES)[number]
/** `nobody`: it is open, and nothing was done since. `held`: it is open, and somebody has it. `over`: a person has decided. */
export const PROMISE_LISTS = ['nobody', 'held', 'over'] as const
export type PromiseList = (typeof PROMISE_LISTS)[number]

export interface PromiseRow {
  id: string
  /** The day is one that a letter sets us, and no one that we have named. */
  fromThem: boolean
  what: WantedKind
  /** When it went out, or when their letter came. */
  madeAt: Date
  /** By then it has to be done, where the area is: `2027-01-08`. */
  dueOn: string
  /** False: nobody has named a day. */
  saysDay: boolean
  /** They have said so to an agent, in the conversation of this case, and in no letter. */
  inTalk: boolean
  /** They say what happens otherwise. */
  isLast: boolean
  caseId: string
  /** That has written it, or has read their letter. */
  runId: string
  package: string
  workflow: string
  /** The action with which it went out. Null: it was the answer of a conversation, or they have set the day. */
  action: string | null
  /** What was done for it in the same case. Null: nothing. */
  done: { action: string; runId: string; at: Date } | null
  /** A run of the same case is not over. Null: none. */
  openRun: string | null
  /** And it waits for a person. Null: it does not. */
  waitsFor: 'approval' | 'question' | null
  /** Null: the data of its case is deleted. */
  said: Uint8Array | null
  state: PromiseState
  decidedBy: string | null
  decidedAt: Date | null
  /** In whose name its run worked. Null: nobody's. */
  forPerson: string | null
  /** Of a day that a letter sets: the attached file in which the letter stands. Null: the words of the mail or the form itself say it. */
  file: LetterFile | null
}
interface Raw extends Omit<PromiseRow, 'done' | 'file'>, RawLetterFile { doneAction: string | null; doneRun: string | null; doneAt: Date | null }

const rowOf = ({ doneAction, doneRun, doneAt, said, inFile, fileName, ...row }: Raw): PromiseRow => ({ ...row, file: letterFile({ inFile, fileName }), said: said && new Uint8Array(said), done: doneAction === null ? null : { action: doneAction, runId: doneRun!, at: doneAt! } })

type Part = ReturnType<ReturnType<typeof partOf>>
/** Of an action with this id: it happened, or may have. What failed did not, unless somebody has seen that it did. */
const happened = (tx: AreaTx, id: Part, and: Part = partOf(tx)``): Part => partOf(tx)`exists (
  select 1 from action_attempts a where a.area_id = ${tx.area} and a.id = ${id} and (a.state in ('sent', 'unknown', 'done') or a.contradiction ->> 'kind' = 'happened_after_all') and coalesce(a.contradiction ->> 'kind', '') <> 'did_not_happen' ${and})`
/** It went out, and nobody has said that another system sees to all of its kind. */
const isMade = (tx: AreaTx): Part => partOf(tx)`(p.attempt_id is null or ${happened(tx, partOf(tx)`p.attempt_id`)}) and not exists (
  select 1 from promises e where e.area_id = ${tx.area} and e.package = p.package and e.workflow = p.workflow and e.what = p.what and e.from_them = p.from_them and e.state = 'elsewhere')`
/** Something was done for it. What was taken back again is not. */
const isDone = (tx: AreaTx): Part => {
  const part = partOf(tx)
  return part`(p.answered_at is not null or p.planned_by is not null and ${happened(tx, part`p.planned_by`, part`and not exists (select 1 from action_attempts u where u.area_id = ${tx.area} and u.undoes = a.id and u.state = 'done')`)})`
}
/** What a run waits for from a person, in this case: the run that began last. */
const waitsFor = (tx: AreaTx): Part => partOf(tx)`(
  select case when exists (select 1 from approvals a where a.area_id = ${tx.area} and a.run_id = w.id and a.state = 'open' and a.goes_at is null) then 'approval' else 'question' end
  from runs w where w.area_id = ${tx.area} and w.case_id = p.case_id and w.ended_at is null and (
    exists (select 1 from approvals a where a.area_id = ${tx.area} and a.run_id = w.id and a.state = 'open' and a.goes_at is null) or exists (select 1 from questions q where q.area_id = ${tx.area} and q.run_id = w.id and q.state = 'open'))
  order by w.created_at desc, w.id desc limit 1)`
const isAtWork = (tx: AreaTx): Part => partOf(tx)`exists (select 1 from runs w where w.area_id = ${tx.area} and w.case_id = p.case_id and w.ended_at is null)
  and (not p.from_them or ${waitsFor(tx)} is null)`
/** `today`: where the area is. What was done is over when its day is. An open run has it until then: one that waits for a yes on the day after has not kept it. */
const isIn = (tx: AreaTx, list: PromiseList, today: string): Part => {
  const part = partOf(tx)
  if (list === 'over') return part`p.state <> 'open'`
  if (list === 'nobody') return part`p.state = 'open' and ${isMade(tx)} and not ${isDone(tx)} and not (p.due_on >= ${today}::text::date and ${isAtWork(tx)})`
  return part`p.state = 'open' and ${isMade(tx)} and p.due_on >= ${today}::text::date and (${isDone(tx)} or ${isAtWork(tx)})`
}

const columns = (tx: AreaTx): Part => partOf(tx)`
  p.id::text as id, p.from_them as "fromThem", p.what, p.made_at as "madeAt", to_char(p.due_on, 'YYYY-MM-DD') as "dueOn", p.says_day as "saysDay", p.in_talk as "inTalk", p.is_last as "isLast", p.case_id as "caseId", p.run_id as "runId", p.package, p.workflow,
  (select a.action from action_attempts a where a.area_id = p.area_id and a.id = p.attempt_id) as action, d.action as "doneAction", d.run_id as "doneRun", coalesce(d.ended_at, d.sent_at, d.claimed_at) as "doneAt",
  (select w.id from runs w where w.area_id = p.area_id and w.case_id = p.case_id and w.ended_at is null order by w.created_at desc, w.id desc limit 1) as "openRun",
  case when p.state = 'open' then ${waitsFor(tx)} end as "waitsFor",
  p.said, p.state, p.decided_by as "decidedBy", p.decided_at as "decidedAt", (select s.for_person from starts s where s.area_id = p.area_id and s.run_id = p.run_id) as "forPerson", ${letterFileOf(tx, 'p')}`
const withDone = (tx: AreaTx): Part => partOf(tx)`promises p left join action_attempts d on d.area_id = p.area_id and d.id = p.planned_by and ${isDone(tx)}`

export interface NewPromise extends Pick<PromiseRow, 'id' | 'madeAt' | 'dueOn' | 'saysDay' | 'caseId' | 'runId'> {
  what: PromiseKind
  attemptId: string | null
  /** An action from before, with which somebody has it already. */
  plannedBy: string | null
  prints: readonly string[]
  said: Uint8Array
}
const listOf = (tx: AreaTx, all: readonly string[]): Part => partOf(tx)`array(select jsonb_array_elements_text(${JSON.stringify(all)}::text::jsonb))`

/**
 * False: nobody has to hear of it. It stands there already, from the letter and the answer of one run, or another system sees to its kind, or its run is a
 * test (`countsTests`: they count too). What the same letter has just been noted for (`planPromises`) is not this one.
 */
export async function addPromise(tx: AreaTx, { id, what, madeAt, dueOn, saysDay, caseId, runId, attemptId, plannedBy, prints, said }: NewPromise, { countsTests = false }: { countsTests?: boolean } = {}): Promise<boolean> {
  return (await sqlOf(tx)`
    insert into promises (area_id, id, what, made_at, due_on, says_day, case_id, run_id, package, workflow, attempt_id, planned_by, prints, said)
    select r.area_id, ${id}::uuid, ${what}, ${madeAt}, ${dueOn}::text::date, ${saysDay}, ${caseId}, r.id, r.package, r.workflow, ${attemptId}, ${plannedBy}, ${listOf(tx, prints)}, ${said}
    from runs r where r.area_id = ${tx.area} and r.id = ${runId} and (not r.is_test or ${countsTests})
      and not exists (select 1 from promises e where e.area_id = r.area_id and e.package = r.package and e.workflow = r.workflow and e.what = ${what} and not e.from_them and e.state = 'elsewhere')
      and not exists (select 1 from promises p where p.area_id = r.area_id and p.case_id = ${caseId} and not p.from_them and p.what = ${what} and p.due_on = ${dueOn}::text::date and p.state = 'open' and (p.attempt_id is null or ${happened(tx, partOf(tx)`p.attempt_id`)})
        and not ${isDone(tx)} and (p.planned_by is null or p.planned_by is distinct from ${attemptId}::text))
    returning id`).length > 0
}

export type NewWanted = Pick<NewPromise, 'id' | 'madeAt' | 'dueOn' | 'caseId' | 'runId' | 'prints' | 'said'> & Pick<PromiseRow, 'what' | 'isLast'> & { inTalk?: boolean; /** The number of the file in which the letter stands. */ file?: string | undefined }
/** Before the first `addWanted` of a transaction: two agents that read the same letter at the same moment note its day once. The run first, as whoever lets a second letter join it does. */
export async function holdWanted(tx: AreaTx, runId: string): Promise<void> {
  await sqlOf(tx)`select 1 from runs where area_id = ${tx.area} and id = ${runId} for key share`
  await sqlOf(tx)`select pg_advisory_xact_lock(hashtextextended(${`wanted:${tx.area}`}, 0))`
}
/**
 * The day that a letter sets us. A letter that is read again says nothing new, whatever a person has said about it, and the newest letter of a case says until
 * when. False: nobody has to hear of it.
 */
export async function addWanted(tx: AreaTx, { id, what, madeAt, dueOn, isLast, inTalk = false, caseId, runId, prints, said, file = null }: Omit<NewWanted, 'file'> & { file?: string | null | undefined }, { countsTests = false }: { countsTests?: boolean } = {}): Promise<boolean> {
  const added = (await sqlOf(tx)`
    insert into promises (area_id, id, from_them, what, made_at, due_on, says_day, in_talk, is_last, case_id, run_id, package, workflow, prints, said, in_file)
    select r.area_id, ${id}::uuid, true, ${what}, ${madeAt}, ${dueOn}::text::date, true, ${inTalk}, ${isLast}, ${caseId}, r.id, r.package, r.workflow, ${listOf(tx, prints)}, ${said}, ${file}
    from runs r where r.area_id = ${tx.area} and r.id = ${runId} and (not r.is_test or ${countsTests})
      and not exists (select 1 from promises e where e.area_id = r.area_id and e.package = r.package and e.workflow = r.workflow and e.what = ${what} and e.from_them and e.state = 'elsewhere')
      and not exists (select 1 from promises p where p.area_id = r.area_id and p.from_them and p.due_on = ${dueOn}::text::date and p.what = ${what} and (p.case_id = ${caseId} or p.prints && ${listOf(tx, prints)}))
      and not exists (select 1 from promises p where p.area_id = r.area_id and p.case_id = ${caseId} and p.from_them and p.what = ${what} and p.made_at > ${madeAt})
    returning id`).length > 0
  if (added) await sqlOf(tx)`delete from promises where area_id = ${tx.area} and case_id = ${caseId} and from_them and what = ${what} and state = 'open' and id <> ${id}::uuid and made_at < ${madeAt}`
  return added
}
/** In a conversation goes our answer. `putOffUntil`: the last day for which it promises something itself. Null: it promises nothing. */
export async function answerWanted(tx: AreaTx, { caseId, runId, putOffUntil, at }: { caseId: string; runId: string; putOffUntil: string | null; at: Date }): Promise<void> {
  await sqlOf(tx)`update promises set answered_at = ${at} where area_id = ${tx.area} and case_id = ${caseId} and from_them and state = 'open' and answered_at is null and what <> 'money'
    and (run_id = ${runId} or made_at <= (select r.created_at from runs r where r.area_id = ${tx.area} and r.id = ${runId})) and (${putOffUntil}::text is null or ${putOffUntil}::text::date <= due_on)`
}

/** A day by which somebody outside wants something, in the matter of a run. */
export interface WantedOfRun extends Pick<PromiseRow, 'what' | 'dueOn' | 'inTalk' | 'isLast'> {
  runId: string
  /** The number of the attached file in which the letter stands. Null: the mail or the form itself says it. */
  inFile: string | null
}
/** Whoever has said it themselves knows it. */
const isNews = (tx: AreaTx, personId: string): Part => partOf(tx)`not (p.in_talk and exists (select 1 from conversations c where c.area_id = ${tx.area} and c.case_id = p.case_id and c.person_id = ${personId}))`
/** The open runs for which somebody waits outside, with the nearest day of each, for this person. */
export const wantedRuns = (tx: AreaTx, personId: string): Part => partOf(tx)`
  select distinct on (r.id) r.id as run_id, p.what, p.due_on, p.in_talk, p.is_last from promises p join runs r on r.area_id = p.area_id and r.case_id = p.case_id and r.ended_at is null
  where p.area_id = ${tx.area} and p.state = 'open' and p.from_them and ${isMade(tx)} and not ${isDone(tx)} and ${isNews(tx, personId)} order by r.id, p.due_on, p.id`
/** Of these runs, each with its nearest day, for this person. */
export async function listWantedOfRuns(tx: AreaTx, runIds: readonly string[], personId: string): Promise<WantedOfRun[]> {
  if (runIds.length === 0) return []
  return all(await sqlOf(tx)`
    select distinct on (r.id) r.id as "runId", p.what, to_char(p.due_on, 'YYYY-MM-DD') as "dueOn", p.in_talk as "inTalk", p.is_last as "isLast", p.in_file as "inFile" from runs r join promises p on p.area_id = r.area_id and p.case_id = r.case_id
    where r.area_id = ${tx.area} and r.id = any (${listOf(tx, runIds)}) and p.state = 'open' and p.from_them and ${isMade(tx)} and not ${isDone(tx)} and ${isNews(tx, personId)} order by r.id, p.due_on, p.id`)
}

/** Those of a case for which nothing was done yet, whether a run of it is open or not. The caller says for which of them an action is (`planPromises`). */
export async function listBarePromises(tx: AreaTx, caseId: string): Promise<Array<Pick<PromiseRow, 'id' | 'fromThem' | 'what' | 'madeAt' | 'dueOn' | 'runId'>>> {
  return all(await sqlOf(tx)`
    select p.id::text as id, p.from_them as "fromThem", p.what, p.made_at as "madeAt", to_char(p.due_on, 'YYYY-MM-DD') as "dueOn", p.run_id as "runId" from promises p
    where p.area_id = ${tx.area} and p.case_id = ${caseId} and p.state = 'open' and not ${isDone(tx)} order by p.id limit 50`)
}
export async function planPromises(tx: AreaTx, ids: readonly string[], attemptId: string): Promise<void> {
  await sqlOf(tx)`update promises set planned_by = ${attemptId} where area_id = ${tx.area} and id = any (${listOf(tx, ids)}::uuid[])`
}

/** What was done in this run, or in another one of its case since then: the newest first. Their inputs say whether it has to do with a promise. */
export async function listDoneOfCase(tx: AreaTx, { caseId, runId, since }: { caseId: string; runId: string; since: Date }): Promise<Array<{ id: string; action: string }>> {
  return all(await sqlOf(tx)`
    select a.id, a.action from runs r join action_attempts a on a.area_id = r.area_id and a.run_id = r.id
    where r.area_id = ${tx.area} and r.case_id = ${caseId} and a.state = 'done' and (r.id = ${runId} or a.claimed_at >= ${since}) order by a.claimed_at desc, a.id desc limit 20`)
}

export interface PromisesAsked {
  list: PromiseList
  /** Only the days that somebody has set us, or only what we have promised. Left out: both. */
  fromThem?: boolean | undefined
  today: string
  /** Behind this one. */
  after?: { at: string; id: string } | null
  limit?: number
}
/** The one with the nearest day first, and of those that are over the one that somebody has decided last. */
export async function listPromises(tx: AreaTx, { list, fromThem, today, after = null, limit }: PromisesAsked): Promise<PromiseRow[]> {
  const part = partOf(tx)
  const [id, at] = [after?.id ?? null, after?.at ?? null]
  const order = list === 'over' ? part`p.decided_at desc, p.id desc` : part`p.due_on, p.id`
  const behind = list === 'over' ? part`(p.decided_at, p.id) < (${at}::text::timestamptz, ${id}::text::uuid)` : part`(p.due_on, p.id) > (${at}::text::date, ${id}::text::uuid)`
  return all(await sqlOf(tx)<Raw>`select ${columns(tx)} from ${withDone(tx)} where p.area_id = ${tx.area} and ${isIn(tx, list, today)} ${fromThem === undefined ? part`` : part`and p.from_them = ${fromThem}`} and (${id}::text is null or ${behind}) order by ${order} limit ${pageSize(limit, 201)}`).map(rowOf)
}

/** Of those that nobody has: how many there are, and of how many the day is over. */
export async function countPromises(tx: AreaTx, today: string): Promise<{ nobody: number; late: number }> {
  return one(await sqlOf(tx)<{ nobody: number; late: number }>`
    select count(*)::int as nobody, (count(*) filter (where p.due_on < ${today}::text::date))::int as late from promises p where p.area_id = ${tx.area} and ${isIn(tx, 'nobody', today)}`)!
}

/** Those that nobody has and whose day is one of these, the first day in front. For an alert. */
export async function listPromisesDue(tx: AreaTx, { from, until, today }: { from: string; until: string; today: string }): Promise<Array<{ dueOn: string; fromThem: boolean; count: number }>> {
  return all(await sqlOf(tx)`
    select to_char(p.due_on, 'YYYY-MM-DD') as "dueOn", p.from_them as "fromThem", count(*)::int as count from promises p
    where p.area_id = ${tx.area} and p.due_on between ${from}::text::date and ${until}::text::date and ${isIn(tx, 'nobody', today)} group by p.due_on, p.from_them order by p.due_on, p.from_them`)
}

export async function getPromise(tx: AreaTx, id: string, { hold = false }: { hold?: boolean } = {}): Promise<PromiseRow | null> {
  const part = partOf(tx)
  const found = one(await sqlOf(tx)<Raw>`select ${columns(tx)} from ${withDone(tx)} where p.area_id = ${tx.area} and p.id = ${id}::uuid ${hold ? part`for no key update of p` : part``}`)
  return found && rowOf(found)
}

/** The caller holds the row. */
export async function decidePromise(tx: AreaTx, id: string, { state, by }: { state: PromiseState; by: string }, at: Date): Promise<void> {
  await sqlOf(tx)`update promises set state = ${state}, decided_by = ${state === 'open' ? null : by}, decided_at = ${state === 'open' ? null : at} where area_id = ${tx.area} and id = ${id}::uuid`
}

export async function forgetPromise(tx: AreaTx, id: string): Promise<void> {
  await sqlOf(tx)`delete from promises where area_id = ${tx.area} and id = ${id}::uuid`
}

/** A type and no interface: a step of a run keeps it. */
export type PromisedBefore = {
  /** They have set us the day. */
  fromThem?: true
  /** And they say what happens otherwise. */
  isLast?: true
  what: WantedKind
  dueOn: string
  saysDay: boolean
  /** In the case of this run. False: in another one, to the same person. */
  isHere: boolean
}
/**
 * What an agent has to know before it works: what was promised in its case by a run before it, or to somebody who writes in it (`prints`), and that nothing
 * was done since. `isTalk`: the agent reads the whole conversation itself, so only what is due there.
 */
export async function listPromisedBefore(tx: AreaTx, { caseId, runId, prints, isTalk, today }: { caseId: string; runId: string; prints: readonly string[]; isTalk: boolean; today: string }): Promise<PromisedBefore[]> {
  const rows = all(await sqlOf(tx)<Omit<PromisedBefore, 'fromThem' | 'isLast'> & { fromThem: boolean; isLast: boolean }>`
    with recursive above as (
      select id, parent_run_id from runs where area_id = ${tx.area} and id = ${runId} union select r.id, r.parent_run_id from runs r join above a on r.area_id = ${tx.area} and r.id = a.parent_run_id)
    select p.what, to_char(min(p.due_on), 'YYYY-MM-DD') as "dueOn", p.says_day as "saysDay", p.case_id = ${caseId} as "isHere", p.from_them as "fromThem", bool_or(p.is_last) as "isLast" from promises p
    where p.area_id = ${tx.area} and p.state = 'open' and ${isMade(tx)} and not ${isDone(tx)} and (p.from_them or p.run_id not in (select id from above))
      and ((p.case_id = ${caseId} and (not ${isTalk} or p.due_on <= ${today}::text::date)) or (p.case_id <> ${caseId} and p.prints && ${listOf(tx, prints)} and not ${isAtWork(tx)}))
    group by 1, 3, 4, 5 order by 4 desc, 2, 1 limit 8`)
  return rows.map(({ fromThem, isLast, ...one }) => ({ ...one, ...(fromThem && { fromThem }), ...(isLast && { isLast }) }))
}

/** What somebody `decided` before then, and what nobody has to look at any more: its day was so long ago (`done`: and something was done for it). Gives how many went. */
export async function deleteOldPromises(tx: AreaTx, { decided, done, due }: { decided: Date; done: string; due: string }): Promise<number> {
  return (await sqlOf(tx)`
    delete from promises where area_id = ${tx.area} and ((state in ('kept', 'none') and decided_at < ${decided}) or (state = 'open' and (due_on < ${due}::text::date or ((planned_by is not null or answered_at is not null) and due_on < ${done}::text::date)))) returning id`).length
}
