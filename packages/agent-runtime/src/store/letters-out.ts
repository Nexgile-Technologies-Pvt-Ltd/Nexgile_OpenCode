/**
 * What actions have sent in the last days, and whether it came back as undeliverable (#2215, docs/agents/came-back.md). What has arrived goes from here. What came back stays until somebody
 * has seen to it, and for a while after that: whoever writes to the same address again has to know of it.
 */
import { CAME_BACK_WHYS, type CameBackWhy } from '../contracts/index.ts'
import { all, type AreaTx, one, pageSize, partOf, sqlOf } from './internal.ts'

export { CAME_BACK_WHYS }

/** `out`: nobody knows better. `late`: the system goes on trying. `back`: it did not arrive. */
export type LetterState = 'out' | 'late' | 'back'
/** `done`: somebody has seen to it. `right`: the address takes mail after all. */
export const LETTER_DECISIONS = ['done', 'right'] as const
export type LetterDecision = (typeof LETTER_DECISIONS)[number]
export const LETTER_LISTS = ['open', 'late', 'over'] as const
export type LetterList = (typeof LETTER_LISTS)[number]

export interface LetterRow {
  /** The attempt with which it went out. */
  id: string
  caseId: string
  runId: string
  package: string
  workflow: string
  action: string
  connection: string
  sentAt: Date
  state: LetterState
  why: CameBackWhy | null
  cameAt: Date | null
  /** Whom it did not reach and what the other side said. */
  said: Uint8Array | null
  decision: LetterDecision | null
  /** Null beside `right`: a later letter to the same address has arrived. */
  decidedBy: string | null
  decidedAt: Date | null
  /** In whose name its run worked. Null: nobody's. */
  forPerson: string | null
}

const listOf = (tx: AreaTx, values: readonly string[]) => partOf(tx)`array(select jsonb_array_elements_text(${JSON.stringify(values)}::text::jsonb))`
const columns = (tx: AreaTx) => partOf(tx)`
  l.attempt_id as id, l.case_id as "caseId", l.run_id as "runId", l.package, l.workflow, a.action, l.connection, l.sent_at as "sentAt", l.state, l.why, l.came_at as "cameAt", l.said, l.decision,
  l.decided_by as "decidedBy", l.decided_at as "decidedAt", (select s.for_person from starts s where s.area_id = l.area_id and s.run_id = l.run_id) as "forPerson"`
const withAction = (tx: AreaTx) => partOf(tx)`letters_out l join action_attempts a on a.area_id = l.area_id and a.id = l.attempt_id`
const rowOf = (row: LetterRow): LetterRow => ({ ...row, said: row.said && new Uint8Array(row.said) })

export interface NewLetter {
  attemptId: string
  runId: string
  connection: string
  place: string
  at: Date
  prints: readonly string[]
  lookAt: Date
}
/** What a test sends nobody waits for (`countsTests`: they do). */
export async function addLetterOut(tx: AreaTx, { attemptId, runId, connection, place, at, prints, lookAt }: NewLetter, { countsTests = false }: { countsTests?: boolean } = {}): Promise<void> {
  await sqlOf(tx)`
    insert into letters_out (area_id, attempt_id, case_id, run_id, package, workflow, connection, place, sent_at, prints, look_at)
    select r.area_id, ${attemptId}, r.case_id, r.id, r.package, r.workflow, ${connection}, ${place}, ${at}, ${listOf(tx, prints)}, ${lookAt}
    from runs r where r.area_id = ${tx.area} and r.id = ${runId} and (not r.is_test or ${countsTests})`
}

export interface LetterToAsk extends Pick<LetterRow, 'id' | 'connection' | 'sentAt' | 'state'> { prints: string[] }
/**
 * Those of one place about which its system is to be asked now: the one that waits longest, and all others that are due there. Until `until` they belong to whoever has taken them, and
 * when that one dies, somebody else asks after it.
 */
export async function takeLettersDue(tx: AreaTx, { now, until, limit }: { now: Date; until: Date; limit: number }): Promise<LetterToAsk[]> {
  const sql = sqlOf(tx)
  const first = one(await sql<{ place: string }>`select place from letters_out where area_id = ${tx.area} and look_at <= ${now} order by look_at limit 1 for update skip locked`)
  if (!first) return []
  return all(await sql<LetterToAsk>`
    with mine as (select attempt_id from letters_out where area_id = ${tx.area} and place = ${first.place} and look_at <= ${now} order by look_at limit ${limit} for update skip locked)
    update letters_out l set look_at = ${until} from mine where l.area_id = ${tx.area} and l.attempt_id = mine.attempt_id
    returning l.attempt_id as id, l.connection, l.sent_at as "sentAt", l.state, l.prints`).toSorted((a, b) => a.sentAt.getTime() - b.sentAt.getTime())
}

/** Nobody knows better yet. `notAsked`: nobody could look, and why. */
export async function askLettersLater(tx: AreaTx, letters: ReadonlyArray<{ id: string; at: Date }>, notAsked: string | null): Promise<void> {
  if (letters.length === 0) return
  await sqlOf(tx)`
    update letters_out l set look_at = n.at, not_asked = ${notAsked} from jsonb_to_recordset(${JSON.stringify(letters)}::text::jsonb) n (id text, at timestamptz)
    where l.area_id = ${tx.area} and l.attempt_id = n.id`
}

/** These went out, and for days nobody has said more. What came back stays, and nobody looks any more whether somebody else did not get it either. With `hasArrived` (somebody has looked), an address to which an older one did not come takes mail again. */
export async function forgetLetters(tx: AreaTx, letters: ReadonlyArray<Pick<LetterToAsk, 'id' | 'sentAt' | 'prints'>>, { hasArrived, at }: { hasArrived: boolean; at: Date }): Promise<void> {
  if (letters.length === 0) return
  const sql = sqlOf(tx)
  if (hasArrived) {
    for (const { sentAt, prints } of letters) {
      if (prints.length === 0) continue
      await sql`
        update letters_out set decision = 'right', decided_by = null, decided_at = ${at}
        where area_id = ${tx.area} and state = 'back' and why = 'no_address' and decision is distinct from 'right' and sent_at < ${sentAt} and back_prints && ${listOf(tx, prints)}`
    }
  }
  const ids = listOf(tx, letters.map(({ id }) => id))
  await sql`delete from letters_out where area_id = ${tx.area} and attempt_id = any (${ids}) and state <> 'back'`
  await sql`update letters_out set look_at = null, not_asked = null where area_id = ${tx.area} and attempt_id = any (${ids})`
}

export interface LetterCameBack {
  isLate: boolean
  why: CameBackWhy
  at: Date
  prints: readonly string[]
  said: Uint8Array
  /** One that is late is looked at once more, and one of which others have not come back yet. Null: nobody has to. */
  lookAt: Date | null
}
/** False: it stands there so already, or the data of its case is deleted. Of a second person whom it did not reach somebody hears anew. */
export async function letterCameBack(tx: AreaTx, id: string, { isLate, why, at, prints, said, lookAt }: LetterCameBack): Promise<boolean> {
  return (await sqlOf(tx)`
    update letters_out set state = ${isLate ? 'late' : 'back'}, why = ${why}, came_at = ${at}, back_prints = ${listOf(tx, prints)}, said = ${said}, look_at = ${lookAt}, not_asked = null, decision = null, decided_by = null, decided_at = null
    where area_id = ${tx.area} and attempt_id = ${id} and (state = 'out' or (not ${isLate} and (state = 'late' or cardinality(back_prints) < ${prints.length}))) returning attempt_id`).length > 0
}

/** When a letter to one of them (`prints`) came back last because nobody has this address, and nothing since says that it is right. Null: never. Found by `letters_out_no_address_idx`. */
export async function noSuchAddressSince(tx: AreaTx, prints: readonly string[]): Promise<Date | null> {
  if (prints.length === 0) return null
  return one(await sqlOf(tx)<{ at: Date }>`
    select came_at as at from letters_out where area_id = ${tx.area} and state = 'back' and why = 'no_address' and decision is distinct from 'right' and back_prints && ${listOf(tx, prints)} order by came_at desc limit 1`)?.at ?? null
}

export interface LettersAsked {
  list: LetterList
  /** Behind this one. */
  after?: { at: string; id: string } | null
  limit?: number
}
/** The newest first. */
export async function listLettersBack(tx: AreaTx, { list, after = null, limit }: LettersAsked): Promise<LetterRow[]> {
  const part = partOf(tx)
  const [id, at] = [after?.id ?? null, after?.at ?? null]
  const is = { open: part`l.state = 'back' and l.decision is null`, late: part`l.state = 'late'`, over: part`l.decision is not null` }[list]
  const when = list === 'over' ? part`l.decided_at` : part`l.came_at`
  return all(await sqlOf(tx)<LetterRow>`
    select ${columns(tx)} from ${withAction(tx)} where l.area_id = ${tx.area} and ${is}
      and (${id}::text is null or (${when}, l.attempt_id) < (${at}::text::timestamptz, ${id}::text))
    order by ${when} desc, l.attempt_id desc limit ${pageSize(limit)}`).map(rowOf)
}
/** How many came back and nobody has seen to them. */
export async function countLettersBack(tx: AreaTx): Promise<number> {
  return one(await sqlOf(tx)<{ count: number }>`select count(*)::int as count from letters_out where area_id = ${tx.area} and state = 'back' and decision is null`)!.count
}

/** How many of each of these runs came back and nobody has seen to. One without any is not among them. */
export async function countLettersBackOfRuns(tx: AreaTx, runs: readonly string[]): Promise<Map<string, number>> {
  if (runs.length === 0) return new Map()
  const rows = all(await sqlOf(tx)<{ runId: string; count: number }>`
    select run_id as "runId", count(*)::int as count from letters_out where area_id = ${tx.area} and run_id = any(array(select jsonb_array_elements_text(${JSON.stringify(runs)}::text::jsonb))) and state = 'back' and decision is null group by run_id`)
  return new Map(rows.map(({ runId, count }) => [runId, count]))
}

/** What came back after `since` and nobody has seen to, by workflow and by the day on which it came. For an alert. */
export async function listLettersBackOfDays(tx: AreaTx, { since, timeZone }: { since: Date; timeZone: string }): Promise<Array<{ package: string; workflow: string; day: string; count: number; first: Date }>> {
  return all(await sqlOf(tx)`
    select package, workflow, to_char(came_at at time zone ${timeZone}, 'YYYY-MM-DD') as day, count(*)::int as count, min(came_at) as first
    from letters_out where area_id = ${tx.area} and state = 'back' and decision is null and came_at > ${since} group by 1, 2, 3 order by 3, 1, 2`)
}

/** The connections over which something went out and where nobody can look whether it arrived, each with why and how many. */
export async function listNotAskedLetters(tx: AreaTx): Promise<Array<{ connection: string; why: string; count: number }>> {
  return all(await sqlOf(tx)`
    select connection, not_asked as why, count(*)::int as count from letters_out where area_id = ${tx.area} and look_at is not null and not_asked is not null group by 1, 2 order by 1, 2`)
}

export async function getLetterBack(tx: AreaTx, id: string, { hold = false }: { hold?: boolean } = {}): Promise<LetterRow | null> {
  const part = partOf(tx)
  const found = one(await sqlOf(tx)<LetterRow>`select ${columns(tx)} from ${withAction(tx)} where l.area_id = ${tx.area} and l.attempt_id = ${id} and l.state <> 'out' ${hold ? part`for no key update of l` : part``}`)
  return found && rowOf(found)
}
/** The caller holds the row. Null: nobody has seen to it after all. */
export async function decideLetter(tx: AreaTx, id: string, decision: LetterDecision | null, by: string, at: Date): Promise<void> {
  await sqlOf(tx)`
    update letters_out set decision = ${decision}, decided_by = ${decision === null ? null : by}, decided_at = ${decision === null ? null : at} where area_id = ${tx.area} and attempt_id = ${id} and state = 'back'`
}

/** What came back so long ago that nobody sees to it any more. Gives how many went. */
export async function deleteOldLetters(tx: AreaTx, { before }: { before: Date }): Promise<number> {
  return (await sqlOf(tx)`delete from letters_out where area_id = ${tx.area} and state = 'back' and came_at < ${before} returning attempt_id`).length
}
