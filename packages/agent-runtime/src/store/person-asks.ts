/**
 * Sentences in letters with which somebody may have asked about their own data (#2215, docs/agents/requests-of-people.md): found by a program, and waiting
 * until a person notes the request or says that it is none. The sentence and the sender lie encrypted with the key of the case, and go with it. So do those that
 * say that somebody has died (docs/agents/somebody-has-died.md): a person puts whoever it is into the list of those to whom no agent writes. And those that want
 * an answer from a person (docs/agents/for-a-person.md), until somebody says that they have one.
 */
import { OWN_DATA_ASKS, type OwnDataAsk } from '@nexgile/agent-spec/own-data'
import { all, type AreaTx, one, pageSize, partOf, sqlOf } from './internal.ts'
import { type LetterFile, letterFile, letterFileOf, type RawLetterFile } from './letter-files.ts'
import type { CameBy } from './person-requests.ts'

/** What a sentence in a letter may want that a person has to look at. `died`: it wants nothing, and says that somebody has died. `person`: a person is to answer, and no program. */
export const LETTER_ASKS = [...OWN_DATA_ASKS, 'died', 'person'] as const
export type LetterAsk = OwnDataAsk | 'died' | 'person'
/** What is looked at in one place, and stands on the page Problems by itself. `data`: of their own data. */
export type AskGroup = 'data' | 'died' | 'person'
export const groupOf = (what: LetterAsk): AskGroup => (what === 'died' || what === 'person' ? what : 'data')
export const ASK_STATES = ['open', 'noted', 'none'] as const
export type AskState = (typeof ASK_STATES)[number]

export interface PersonAskRow {
  id: string
  what: LetterAsk
  cameAt: Date
  /** That day where the area is. */
  cameOn: string
  cameBy: Extract<CameBy, 'email' | 'page'>
  caseId: string
  runId: string
  /** Null: the data of its case is deleted. */
  said: Uint8Array | null
  /** `noted`, of `person`: a person has answered. */
  state: AskState
  /** The number of the request that it is. */
  request: number | null
  /** Of `died`: the number in the list of those to whom no agent writes. */
  saidNo: number | null
  decidedBy: string | null
  decidedAt: Date | null
  foundAt: Date
  /** Of its run. */
  package: string
  workflow: string
  /** In whose name that run works. Null: nobody's. */
  forPerson: string | null
  /** The attached file in which the letter stands. Null: the words of the mail or the form itself say it. */
  file: LetterFile | null
}
type Raw = Omit<PersonAskRow, 'said' | 'file'> & { said: Uint8Array | null } & RawLetterFile
const rowOf = ({ inFile, fileName, ...row }: Raw): PersonAskRow => ({ ...row, file: letterFile({ inFile, fileName }), said: row.said && new Uint8Array(row.said) })
const columns = (tx: AreaTx) => partOf(tx)`
  p.id::text as id, p.what, p.came_at as "cameAt", to_char(p.came_on, 'YYYY-MM-DD') as "cameOn", p.came_by as "cameBy", p.case_id as "caseId", p.run_id as "runId", p.said, p.state, p.request, p.said_no as "saidNo", p.decided_by as "decidedBy", p.decided_at as "decidedAt",
  p.found_at as "foundAt", r.package, r.workflow, (select s.for_person from starts s where s.area_id = p.area_id and s.run_id = p.run_id) as "forPerson", ${letterFileOf(tx, 'p')}`
const withRuns = (tx: AreaTx) => partOf(tx)`person_asks p join runs r on r.area_id = p.area_id and r.id = p.run_id`

export interface NewPersonAsk extends Pick<PersonAskRow, 'id' | 'what' | 'cameAt' | 'cameOn' | 'cameBy' | 'caseId' | 'runId' | 'foundAt'> {
  said: Uint8Array
  /** Digests of what was asked and by whom, the one of the current key first. Any of them is the same one. */
  marks: readonly string[]
  /** The same of what was asked and the sentence: in one case it is the same one, as long as not both say who has written it. */
  words: readonly string[]
  hasSender: boolean
  /** Of `died`: no letter of anybody else stood beside it. */
  isAlone?: boolean
  /** The number of the file in which the letter stands. `mailMarks`: as `marks`, of whoever has sent the mail with which it came: what that one asks already is no second one. */
  file?: { id: string; mailMarks: readonly string[] }
}
/** Whoever has died stands in the list still, so a second letter about it is nothing new. */
const holdsStill = (tx: AreaTx) => partOf(tx)`exists (select 1 from said_no n where n.area_id = p.area_id and n.number = p.said_no and n.ended_at is null)`
/** So many runs with letters that remind of one sentence. */
const MOST_RUNS = 100
const listOf = (tx: AreaTx, all: readonly string[]) => partOf(tx)`array(select jsonb_array_elements_text(${JSON.stringify(all)}::text::jsonb))`

/**
 * `isNew`: a person has to look at it. `isWithPeople`: they have it now, as this one or as one before it. The same letter once more, in this case or another
 * one, is no second one, and neither is a letter that reminds of it while nobody has answered. When an older letter of the same person turns up, on which
 * nobody has decided, the days count from that one.
 */
export async function addPersonAsk(tx: AreaTx, { id, what, cameAt, cameOn, cameBy, caseId, runId, said, marks, words, hasSender, isAlone = false, foundAt, file }: NewPersonAsk): Promise<{ isNew: boolean; isWithPeople: boolean }> {
  const sql = sqlOf(tx)
  const isOneOf = (all: readonly string[]) => partOf(tx)`any(${listOf(tx, all)})`
  const same = all(await sql<{ id: string; runId: string; alsoIn: string[]; aloneIn: string[]; cameAt: Date; state: AskState; hasSender: boolean; isOver: boolean }>`
    select p.id::text as id, p.run_id as "runId", p.also_in as "alsoIn", p.alone_in as "aloneIn", p.came_at as "cameAt", p.state, p.has_sender as "hasSender", p.state = 'none' or (p.state = 'noted' and coalesce(r.state, 'over') <> 'open' and not ${holdsStill(tx)}) as "isOver"
    from person_asks p left join person_requests r on r.area_id = p.area_id and r.number = p.request
    where p.area_id = ${tx.area} and (p.mark = ${isOneOf(marks)} or (p.case_id = ${caseId} and p.words = ${isOneOf(words)} and not (p.has_sender and ${hasSender})) ${file ? partOf(tx)`or (p.mark = ${isOneOf(file.mailMarks)} and p.case_id = ${caseId} and p.came_at = ${cameAt})` : partOf(tx)``}) order by p.id for update of p`)
  const going = same.find(({ isOver }) => !isOver)
  const isDecided = same.some((one) => one.state !== 'open' && one.cameAt >= cameAt)
  if (going) {
    const isOlder = going.state === 'open' && !isDecided && going.cameAt > cameAt
    // what says who has written it stays
    const isBetter = going.state === 'open' && !isDecided && (hasSender || !going.hasSender) && (isOlder || hasSender !== going.hasSender)
    const alsoIn = [...new Set([...going.alsoIn, going.runId, runId])].slice(-MOST_RUNS)
    if (isBetter) await sql`update person_asks set came_by = ${cameBy}, mark = ${marks[0]!}, words = ${words[0]!}, has_sender = ${hasSender}, case_id = ${caseId}, run_id = ${runId}, said = ${said}, in_file = ${file?.id ?? null} where area_id = ${tx.area} and id = ${going.id}::uuid`
    if (isOlder) await sql`update person_asks set came_at = ${cameAt}, came_on = ${cameOn}::text::date where area_id = ${tx.area} and id = ${going.id}::uuid`
    if (going.runId !== runId && !going.alsoIn.includes(runId)) await sql`update person_asks set also_in = ${listOf(tx, alsoIn)} where area_id = ${tx.area} and id = ${going.id}::uuid`
    if (isAlone && !going.aloneIn.includes(runId)) await sql`update person_asks set alone_in = ${listOf(tx, [...going.aloneIn, runId].slice(-MOST_RUNS))} where area_id = ${tx.area} and id = ${going.id}::uuid`
  }
  // whoever works on a letter that a person has answered may write again, and knows it from here
  const answered = what === 'person' && !going ? same.find((one) => one.state !== 'open' && one.cameAt >= cameAt) : undefined
  if (answered && answered.runId !== runId && !answered.alsoIn.includes(runId)) await sql`update person_asks set also_in = ${listOf(tx, [...answered.alsoIn, runId].slice(-MOST_RUNS))} where area_id = ${tx.area} and id = ${answered.id}::uuid`
  if (going || isDecided) return { isNew: false, isWithPeople: going !== undefined }
  await sql`
    insert into person_asks (area_id, id, what, came_at, came_on, came_by, mark, words, has_sender, case_id, run_id, said, found_at, in_file, alone_in)
    values (${tx.area}, ${id}::uuid, ${what}, ${cameAt}, ${cameOn}::text::date, ${cameBy}, ${marks[0]!}, ${words[0]!}, ${hasSender}, ${caseId}, ${runId}, ${said}, ${foundAt}, ${file?.id ?? null}, ${listOf(tx, isAlone ? [runId] : [])})
    on conflict (area_id, mark, came_at) do nothing`
  return { isNew: true, isWithPeople: true }
}

/** A new run answers the same message in place of this one. */
export async function givePersonAsksTo(tx: AreaTx, { from, to }: { from: string; to: string }): Promise<void> {
  await sqlOf(tx)`update person_asks set run_id = case when run_id = ${from} then ${to} else run_id end, also_in = array_replace(also_in, ${from}::text, ${to}::text), alone_in = array_replace(alone_in, ${from}::text, ${to}::text) where area_id = ${tx.area} and (run_id = ${from} or ${from} = any(also_in))`
}

/**
 * What may have been asked in the letters that this run was given, or a run above it or before it. Each kind once, and only what people have now.
 * That somebody has died holds for everything that is said later in the same case, and so does that a person is to answer. `isOfInput`: it stands in a file with which such a run began, so no text of
 * the input says it.
 */
export async function listAskedInRun(tx: AreaTx, runId: string): Promise<Array<{ what: LetterAsk; isOfInput: boolean }>> {
  return all(await sqlOf(tx)<{ what: LetterAsk; isOfInput: boolean }>`
    with recursive above as (
      select id, parent_run_id, repeats_run_id from runs where area_id = ${tx.area} and id = ${runId}
      union select r.id, r.parent_run_id, r.repeats_run_id from runs r join above a on r.area_id = ${tx.area} and r.id in (a.parent_run_id, a.repeats_run_id))
    select p.what, bool_or(exists (select 1 from files f where f.area_id = p.area_id and f.id = p.in_file and f.given_as <> 'connection')) as "isOfInput" from person_asks p left join person_requests r on r.area_id = p.area_id and r.number = p.request
    where p.area_id = ${tx.area} and (p.run_id in (select id from above) or p.also_in && array(select id from above) or (p.what in ('died', 'person') and p.case_id = (select case_id from runs where area_id = ${tx.area} and id = ${runId})))
      and (p.state = 'open' or r.state = 'open' or ${holdsStill(tx)}) group by p.what order by min(p.found_at), p.what`)
}

/** `isHere`: it is of this case, or this work has read it with no letter of anybody else beside it, or was the first one to get it. Another one has read it between other letters, perhaps. */
export interface DeathNear { id: string; caseId: string; said: Uint8Array; isHere: boolean }
/** The letters that say that somebody has died, which this run was given or has read, or a run above it or before it, or its case, and at which nobody has looked. The oldest first. */
export async function listDeathsNear(tx: AreaTx, { runId, caseId }: { runId: string; caseId: string }): Promise<DeathNear[]> {
  return all(await sqlOf(tx)<DeathNear>`
    with recursive above as (
      select id, parent_run_id, repeats_run_id from runs where area_id = ${tx.area} and id = ${runId}
      union select r.id, r.parent_run_id, r.repeats_run_id from runs r join above a on r.area_id = ${tx.area} and r.id in (a.parent_run_id, a.repeats_run_id))
    select p.id::text as id, p.case_id as "caseId", p.said, (p.case_id = ${caseId} or p.run_id in (select id from above) or p.alone_in && array(select id from above)) as "isHere" from person_asks p
    where p.area_id = ${tx.area} and p.what = 'died' and p.state = 'open' and p.said is not null and (p.case_id = ${caseId} or p.run_id in (select id from above) or p.also_in && array(select id from above))
    order by p.came_at, p.id limit 20`).map((row) => ({ ...row, said: new Uint8Array(row.said) }))
}

/** The letters that want a person, which this run was given or has read, or a run above it or before it, or its case. `decidedAt`: null while nobody has answered. */
export async function listWantsPersonNear(tx: AreaTx, { runId, caseId }: { runId: string; caseId: string }): Promise<Array<{ caseId: string; said: Uint8Array | null; decidedAt: Date | null }>> {
  return all(await sqlOf(tx)<{ caseId: string; said: Uint8Array | null; decidedAt: Date | null }>`
    with recursive above as (
      select id, parent_run_id, repeats_run_id from runs where area_id = ${tx.area} and id = ${runId}
      union select r.id, r.parent_run_id, r.repeats_run_id from runs r join above a on r.area_id = ${tx.area} and r.id in (a.parent_run_id, a.repeats_run_id))
    select p.case_id as "caseId", p.said, p.decided_at as "decidedAt" from person_asks p
    where p.area_id = ${tx.area} and p.what = 'person' and (p.case_id = ${caseId} or p.run_id in (select id from above) or p.also_in && array(select id from above))
    order by p.came_at desc, p.id limit 50`).map((row) => ({ ...row, said: row.said && new Uint8Array(row.said) }))
}

export interface AsksAsked {
  state: AskState
  /** Behind this one: the oldest letter stands in front. */
  after?: { at: Date; id: string } | null
  limit?: number
}
export async function listPersonAsks(tx: AreaTx, { state, after = null, limit }: AsksAsked): Promise<PersonAskRow[]> {
  return all(await sqlOf(tx)<Raw>`
    select ${columns(tx)} from ${withRuns(tx)} where p.area_id = ${tx.area} and p.state = ${state} and (${after?.id ?? null}::text is null or (p.came_at, p.id) > (${after?.at ?? null}::timestamptz, ${after?.id ?? null}::text::uuid))
    order by p.came_at, p.id limit ${pageSize(limit, 201)}`).map(rowOf)
}

export async function listPersonAsksOf(tx: AreaTx, ids: readonly string[]): Promise<PersonAskRow[]> {
  return ids.length === 0 ? [] : all(await sqlOf(tx)<Raw>`select ${columns(tx)} from ${withRuns(tx)} where p.area_id = ${tx.area} and p.id::text = any(${listOf(tx, ids)}) order by p.came_at, p.id`).map(rowOf)
}

/** How many wait for a person, and when the oldest letter of them came. `of`: only those of this group. */
export async function countOpenAsks(tx: AreaTx, { of = null }: { of?: AskGroup | null } = {}): Promise<{ open: number; oldest: Date | null; oldestOn: string | null; since: Date | null }> {
  return one(await sqlOf(tx)<{ open: number; oldest: Date | null; oldestOn: string | null; since: Date | null }>`
    select count(*)::int as open, min(came_at) as oldest, to_char(min(came_on), 'YYYY-MM-DD') as "oldestOn", min(found_at) as since from person_asks where area_id = ${tx.area} and state = 'open' and (${of}::text is null or ${of}::text = case when what in ('died', 'person') then what else 'data' end)`)!
}

export async function getPersonAsk(tx: AreaTx, id: string, { hold = false }: { hold?: boolean } = {}): Promise<PersonAskRow | null> {
  const part = partOf(tx)
  const found = one(await sqlOf(tx)<Raw>`select ${columns(tx)} from ${withRuns(tx)} where p.area_id = ${tx.area} and p.id = ${id}::uuid ${hold ? part`for no key update of p` : part``}`)
  return found && rowOf(found)
}

/** The caller holds the row. */
export async function decidePersonAsk(tx: AreaTx, id: string, { state, request = null, saidNo = null, by }: { state: AskState; request?: number | null; saidNo?: number | null; by: string }, at: Date): Promise<void> {
  await sqlOf(tx)`
    update person_asks set state = ${state}, request = ${request}, said_no = ${saidNo}, decided_by = ${state === 'open' ? null : by}, decided_at = ${state === 'open' ? null : at} where area_id = ${tx.area} and id = ${id}::uuid`
}

/**
 * Those that somebody `decided` before then: by now no letter of that time is read once more. And those that nobody can read any more, after a longer time, as
 * those that say that somebody has died: a letter about it is read for a year. Gives how many went.
 */
export async function deleteOldPersonAsks(tx: AreaTx, { decided, gone }: { decided: Date; gone: Date }): Promise<number> {
  return (await sqlOf(tx)`delete from person_asks where area_id = ${tx.area} and ((state <> 'open' and decided_at < case when what = 'died' then ${gone}::timestamptz else ${decided}::timestamptz end) or (said is null and found_at < ${gone})) returning id`).length
}
