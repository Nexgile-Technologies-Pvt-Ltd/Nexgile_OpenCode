/**
 * Runs that somebody asked for, until the engine has them (RTM-7). A start is a row beside the row of its run. It waits in line while its
 * trigger is at a limit, then it is let in, and then the engine hears of the run.
 */
import type { RunConnections } from '../connection-choices/choose.ts'
import type { SqlFragment } from '@nexgile/db/src/sql-tag.ts'
import type { Json } from '../contracts/json.ts'
import { all, one, partOf, sqlOf, type AreaTx } from './internal.ts'
import { type RepeatOf, type StarterKind, toRepeat } from './runs.ts'
import { seriesBetweenTries } from './series.ts'
import { fromColumns, type Kept, readPassedOn } from './values.ts'

export interface NewStart {
  runId: string
  /** Null: a turn of a conversation, which no workflow names. `letTurnsIn` decides when it begins, if it waits. */
  triggerId: string | null
  /** The person in whose name the run acts, or null. */
  forPerson: string | null
  /** The access key that the program showed, or null. */
  accessKey: string | null
  /** What the content checks found in the input, or null. */
  content: Json | null
  /** When somebody asked for it: its place in the line. A try of a run that failed has that of the first run. */
  at: Date
  /** When it begins, if it does not wait. Left out: at once. */
  begunAt?: Date
  /** The trigger has a limit: `letStartsIn` decides when the run begins. */
  waits: boolean
  /** Its place in the line, when that is another one than `at` (`placeInLine` in `senders.ts`). */
  placeAt?: Date | undefined
  /** It begins only after a person has looked at what this sender sends: the digest of `start_rounds.from_whom`. Only with `waits`. */
  heldFrom?: string | undefined
  /** When it happened over there, for a run that something in a ready connection has begun. Left out: nobody knows it, or nothing has. */
  happenedAt?: Date
  /** The same letter had come before (`../came-again/letters.ts`): the run that began with it, and when it was written. */
  letterBefore?: LetterBefore | null
}
export interface LetterBefore { runId: string; at: Date }

export async function addStart(tx: AreaTx, start: NewStart): Promise<void> {
  await sqlOf(tx)`
    insert into starts (area_id, run_id, trigger_id, for_person, access_key, content, asked_at, begun_at, happened_at, place_at, held_from, letter_before_run, letter_before_at)
    values (${tx.area}, ${start.runId}, ${start.triggerId}, ${start.forPerson}, ${start.accessKey}, ${start.content === null ? null : JSON.stringify(start.content)}::text::jsonb, ${start.at}, ${start.waits ? null : (start.begunAt ?? start.at)}, ${start.happenedAt ?? null}, ${start.placeAt ?? null}, ${start.heldFrom ?? null}, ${start.letterBefore?.runId ?? null}, ${start.letterBefore?.at ?? null})`
}

/**
 * Since when somebody can have done the work of this run by hand: since what began it, or the run above it, or the one that it repeats. What had happened
 * over there counts from that time, also when it was fetched days later. `forPerson`: in whose name the run works. Null: there is no such run.
 */
export async function beginningOf(tx: AreaTx, runId: string): Promise<{ since: Date; forPerson: string | null } | null> {
  const row = one(await sqlOf(tx)<{ since: Date | null; forPerson: string | null }>`
    with recursive up as (
      select id, parent_run_id, repeats_run_id, created_at, 1 as level from runs where area_id = ${tx.area} and id = ${runId}
      union all
      select r.id, r.parent_run_id, r.repeats_run_id, r.created_at, up.level + 1 from up join runs r on r.area_id = ${tx.area} and r.id in (up.parent_run_id, up.repeats_run_id) where up.level < 100
    )
    select min(least(up.created_at, s.asked_at, s.happened_at)) as since, (array_agg(s.for_person order by up.level) filter (where s.run_id is not null))[1] as "forPerson"
    from up left join starts s on s.area_id = ${tx.area} and s.run_id = up.id`)
  return row && row.since !== null ? { since: row.since, forPerson: row.forPerson } : null
}

const letterBefore = (runId: string | null, at: Date | null): LetterBefore | null => (runId !== null && at !== null ? { runId, at } : null)

/** How a run was started that no step has started. Null: nobody has started it so, such as the try of a draft, but for one of a chat. */
export async function startOfRun(tx: AreaTx, runId: string): Promise<{ triggerId: string | null; forPerson: string | null; accessKey: string | null; /** What the content checks found in the input. */ content: Json | null; /** As in `NewStart`. */ happenedAt: Date | null; letterBefore: LetterBefore | null } | null> {
  const row = one(await sqlOf(tx)<{ triggerId: string | null; forPerson: string | null; accessKey: string | null; content: string | null; happenedAt: Date | null; beforeRun: string | null; beforeAt: Date | null }>`
    select trigger_id as "triggerId", for_person as "forPerson", access_key as "accessKey", content::text as content, happened_at as "happenedAt", letter_before_run as "beforeRun", letter_before_at as "beforeAt" from starts where area_id = ${tx.area} and run_id = ${runId}`)
  if (!row) return null
  const { beforeRun, beforeAt, content, ...start } = row
  return { ...start, content: content === null ? null : (JSON.parse(content) as Json), letterBefore: letterBefore(beforeRun, beforeAt) }
}

/** The run that holds the key of a case, or the case that was there before and is free by now. Null: the key is new. */
export async function findCase(tx: AreaTx, by: { package: string; workflow: string; key: string; at: Date }): Promise<{ caseId: string; runId: string; isHeld: boolean } | null> {
  return one(await sqlOf(tx)<{ caseId: string; runId: string; isHeld: boolean }>`
    select id as "caseId", run_id as "runId", key_until > ${by.at} as "isHeld" from cases
    where area_id = ${tx.area} and package = ${by.package} and workflow = ${by.workflow} and key = ${by.key} and (data_key_destroyed_at is null or key_until > ${by.at})`)
}

/** The runs that hold these keys now: for many starts at once, before any of them begins. */
export async function findHeldCases(tx: AreaTx, { package: name, workflow, keys, at }: { package: string; workflow: string; keys: readonly string[]; at: Date }): Promise<Map<string, string>> {
  const rows = keys.length === 0 ? [] : await sqlOf(tx)<{ key: string; runId: string }>`
    select key, run_id as "runId" from cases where area_id = ${tx.area} and package = ${name} and workflow = ${workflow} and key_until > ${at}
      and key = any(array(select jsonb_array_elements_text(${JSON.stringify(keys)}::text::jsonb)))`
  return new Map(rows.map(({ key, runId }) => [key, runId]))
}

/**
 * The next start of the case is a run of a new case, so that its actions are new ones too and not those of before. The case that was there
 * keeps its run, and its key says until when it had the name.
 */
export async function letGoOfCase(tx: AreaTx, by: { package: string; workflow: string; key: string; at: Date }): Promise<void> {
  const until = ` (until ${by.at.toISOString().slice(0, 19).replace('T', ' ')}, run …`
  await sqlOf(tx)`update cases set key = left(key, 400) || ${until} || right(run_id, 6) || ')' where area_id = ${tx.area} and package = ${by.package} and workflow = ${by.workflow} and key = ${by.key}`
}

export interface LineLimit {
  /** The most runs of the trigger that are open at the same time. */
  atOnce: number | null
  perHour: number | null
  /** A run that failed keeps its place until it was tried again for the last time (`run_series`): the area lets the next start wait for that. */
  keepsForTries?: boolean
}

/**
 * Lets in as many of a trigger's waiting starts as its limits allow, the first places first, at most `most`. Of several programs one does it, and
 * the others pass over it. What a person has to look at before (`held_from`) stays where it is. Runs that ended in the line, because a person canceled them, leave it. One whose time was over in the line begins
 * only to end: it takes no place, or a line that is longer than the time of its runs would let in nothing else any more. Gives the runs that
 * may begin.
 */
export async function letStartsIn(tx: AreaTx, triggerId: string, { most, now, ...limit }: LineLimit & { most: number; now: Date }): Promise<string[]> {
  // the row of the trigger too: a program of the version before, which works beside this one during an update, knows no other lock of the line
  if ((await sqlOf(tx)`select id from triggers where area_id = ${tx.area} and id = ${triggerId} for no key update skip locked`).length === 0) return []
  const line = await freePlaces(tx, triggerId, { ...limit, most, now })
  if (line === null) return []
  if (line.free <= 0) return line.over
  const rows = await sqlOf(tx)<{ run_id: string }>`
    update starts set begun_at = ${now}
    where area_id = ${tx.area} and run_id in (select run_id from starts where area_id = ${tx.area} and trigger_id = ${triggerId} and begun_at is null and given_at is null and held_from is null order by coalesce(place_at, asked_at), run_id limit ${line.free}) returning run_id`
  return [...line.over, ...all(rows).map((row) => row.run_id)]
}

/**
 * Holds the line of a trigger. `over`: those whose time is over begin now. Null: another program has the line. The line is a lock of its own and not the row of
 * the trigger: a budget that has nothing left is noted in the record of the area with the line in hand, and whoever changes a trigger holds the area first.
 */
async function freePlaces(tx: AreaTx, triggerId: string, { atOnce, perHour, keepsForTries = false, most, now }: LineLimit & { most: number; now: Date }): Promise<{ over: string[]; free: number } | null> {
  const sql = sqlOf(tx)
  const [line] = await sql<{ isOurs: boolean }>`select pg_try_advisory_xact_lock(hashtextextended(${`line:${tx.area}:${triggerId}`}, 0)) as "isOurs" from triggers where area_id = ${tx.area} and id = ${triggerId}`
  if (!line?.isOurs) return null
  await sql`
    update starts s set given_at = ${now} from runs r
    where s.area_id = ${tx.area} and s.trigger_id = ${triggerId} and s.begun_at is null and s.given_at is null and r.area_id = s.area_id and r.id = s.run_id and r.ended_at is not null`
  // the first ones are the oldest: whoever stands behind them has its turn in a later round
  const over = all(await sql<{ run_id: string }>`
    update starts set begun_at = ${now}
    where area_id = ${tx.area} and run_id in (
      select r.id from (
        (select run_id from starts where area_id = ${tx.area} and trigger_id = ${triggerId} and begun_at is null and given_at is null and held_from is null order by asked_at, run_id limit ${most})
        union all (select run_id from starts where area_id = ${tx.area} and trigger_id = ${triggerId} and begun_at is null and given_at is null and held_from is not null order by asked_at, run_id limit ${most})) first
      join runs r on r.area_id = ${tx.area} and r.id = first.run_id where r.deadline_at <= ${now}) returning run_id`).map((row) => row.run_id)
  let free = most - over.length
  if (atOnce !== null) {
    const [open] = await sql<{ n: number }>`
      select count(*)::int + ${keepsForTries ? seriesBetweenTries(tx, triggerId) : partOf(tx)`0`} as n from runs r join starts s on s.area_id = r.area_id and s.run_id = r.id
      where r.area_id = ${tx.area} and r.ended_at is null and s.trigger_id = ${triggerId} and s.begun_at < r.deadline_at`
    free = Math.min(free, atOnce - open!.n)
  }
  if (perHour !== null) {
    const [lately] = await sql<{ n: number }>`
      select count(*)::int as n from starts s join runs r on r.area_id = s.area_id and r.id = s.run_id
      where s.area_id = ${tx.area} and s.trigger_id = ${triggerId} and s.begun_at > ${new Date(now.getTime() - 3_600_000)} and s.begun_at < r.deadline_at`
    free = Math.min(free, perHour - lately!.n)
  }
  return { over, free }
}

/** The budgets that have nothing free, each with whose it is: `budget_runs.waits_budget` and `waits_subject`. */
export type ClosedBudgets = ReadonlyArray<{ budget: string; subject: string }>

/**
 * As `letStartsIn`, for an area with budgets: the runs that the limits of the trigger let in, the first places first, without those that wait for a
 * budget that is `closed`. Whoever asks looks at their budgets, and lets them begin with `beginStarts`. `over` have begun already.
 */
export async function startsThatMayBegin(tx: AreaTx, triggerId: string, { closed, most, now, ...limit }: LineLimit & { most: number; now: Date; closed: ClosedBudgets }): Promise<{ over: string[]; next: string[] }> {
  const line = await freePlaces(tx, triggerId, { ...limit, most, now })
  if (line === null) return { over: [], next: [] }
  if (line.free <= 0) return { over: line.over, next: [] }
  const rows = await sqlOf(tx)<{ run_id: string }>`
    select s.run_id from starts s where s.area_id = ${tx.area} and s.trigger_id = ${triggerId} and s.begun_at is null and s.given_at is null and s.held_from is null and ${waitsForNone(tx, closed)}
    order by coalesce(s.place_at, s.asked_at), s.run_id limit ${line.free}`
  return { over: line.over, next: rows.map((row) => row.run_id) }
}

/** The start `s` waits for none of these budgets. */
export const waitsForNone = (tx: AreaTx, closed: ClosedBudgets): SqlFragment => (closed.length === 0 ? partOf(tx)`true` : partOf(tx)`not exists (
  select 1 from budget_runs b join jsonb_to_recordset(${JSON.stringify(closed)}::text::jsonb) as c (budget text, subject text) on c.budget = b.waits_budget and c.subject = b.waits_subject
  where b.area_id = s.area_id and b.run_id = s.run_id)`)

/** These starts begin. Gives those that nobody else has let in meanwhile. */
export async function beginStarts(tx: AreaTx, runIds: readonly string[], now: Date): Promise<string[]> {
  if (runIds.length === 0) return []
  const rows = await sqlOf(tx)<{ run_id: string }>`
    update starts set begun_at = ${now} where area_id = ${tx.area} and begun_at is null and given_at is null and run_id = any(array(select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb))) returning run_id`
  return rows.map((row) => row.run_id)
}

/** A line that is not empty. `held` more wait for a person and not for a place (`listHeldSenders`). `since`: when the first one of `waiting` came, and without one the first one that is held. */
export interface Line {
  triggerId: string
  waiting: number
  held: number
  since: Date
}

/** How many starts wait in line, for each trigger that has some, and since when the first one waits. The turns of conversations are not among them. */
export async function listLines(tx: AreaTx): Promise<Line[]> {
  return all(await sqlOf(tx)<Line>`
    select s.trigger_id as "triggerId", (count(*) filter (where s.held_from is null))::int as waiting, count(s.held_from)::int as held,
      coalesce(min(s.asked_at) filter (where s.held_from is null), min(s.asked_at)) as since from starts s
    where s.area_id = ${tx.area} and s.trigger_id is not null and s.begun_at is null and s.given_at is null group by s.trigger_id order by s.trigger_id`)
}

/** A run that the engine does not know yet, with everything that it begins with. */
export interface StartToGive {
  runId: string
  caseId: string
  workflow: string
  releaseDigest: string
  startedBy: { kind: StarterKind; id: string }
  forPerson: string | null
  input: Kept
  content: Json | null
  createdAt: Date
  /** As in `NewStart`. */
  happenedAt: Date | null
  /** As in `NewRun`. */
  mailInCopy: boolean
  letterBefore: LetterBefore | null
  passOn: Record<string, string> | null
  connections: RunConnections | null
  repeats: RepeatOf | null
}

/** Runs that nobody has given to the engine: those of `runIds`, or those that were let in before `before`, the oldest first. `without`: not those of these workflows. */
export async function listStartsToGive(tx: AreaTx, which: { runIds: readonly string[] } | { before: Date; limit: number; without?: readonly string[] }): Promise<StartToGive[]> {
  interface Raw extends Omit<StartToGive, 'input' | 'content' | 'startedBy' | 'passOn' | 'connections' | 'repeats' | 'letterBefore'> {
    kind: StarterKind
    before_run: string | null
    before_at: Date | null
    starter: string
    content: string | null
    input: string | null
    input_digest: string | null
    input_size: string | null
    passed_on: string | null
    connections: string | null
    repeats_run_id: string | null
    repeats_from: string | null
    origin_run_id: string | null
    origin_at: Date | null
  }
  const runIds = 'runIds' in which ? JSON.stringify(which.runIds) : null
  const { before, limit, without = [] } = 'before' in which ? which : { before: null, limit: null }
  const rows = await sqlOf(tx)<Raw>`
    select s.run_id as "runId", r.case_id as "caseId", r.workflow, l.digest as "releaseDigest", r.started_by_kind as kind, r.started_by as starter, s.for_person as "forPerson", s.content::text as content,
      r.created_at as "createdAt", s.happened_at as "happenedAt", s.letter_before_run as before_run, s.letter_before_at as before_at, r.mail_in_copy as "mailInCopy", r.input::text as input, r.input_digest, r.input_size, r.passed_on::text as passed_on, r.connections::text as connections, r.repeats_run_id, r.repeats_from::text as repeats_from, r.origin_run_id, r.origin_at
    from starts s join runs r on r.area_id = s.area_id and r.id = s.run_id join releases l on l.area_id = r.area_id and l.id = r.release_id
    where s.area_id = ${tx.area} and s.begun_at is not null and s.given_at is null and (${before}::timestamptz is null or s.begun_at <= ${before}) and (${runIds}::text is null or s.run_id = any(array(select jsonb_array_elements_text(${runIds ?? '[]'}::text::jsonb))))
      and (${without.length === 0} or r.workflow <> all(array(select jsonb_array_elements_text(${JSON.stringify(without)}::text::jsonb))))
    order by s.begun_at, s.run_id limit ${limit}`
  return rows.map(({ kind, starter, content, input, input_digest: digest, input_size: size, passed_on: passOn, connections, repeats_run_id, repeats_from, origin_run_id, origin_at, before_run, before_at, ...row }) => ({
    ...row, letterBefore: letterBefore(before_run, before_at), connections: connections === null ? null : (JSON.parse(connections) as RunConnections), repeats: toRepeat({ repeats_run_id, repeats_from, origin_run_id, origin_at }), startedBy: { kind, id: starter }, content: content === null ? null : (JSON.parse(content) as Json), input: fromColumns(`runs/${row.runId}`, input, digest, size)!, passOn: readPassedOn(passOn),
  }))
}

/** The engine has these runs, or they are over. */
export async function markStartsGiven(tx: AreaTx, runIds: readonly string[], at: Date): Promise<void> {
  // as a list: for a query in the "in", PostgreSQL thinks of a hundred rows, and reads the whole table for one
  await sqlOf(tx)`update starts set given_at = ${at} where area_id = ${tx.area} and given_at is null and run_id = any(array(select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb)))`
}

/** Who made the access key with which a run was started, or null. */
export async function makerOfStart(tx: AreaTx, runId: string): Promise<string | null> {
  const row = one(await sqlOf(tx)<{ by: string }>`
    select k.created_by as by from starts s join access_keys k on k.area_id = s.area_id and k.id = s.access_key where s.area_id = ${tx.area} and s.run_id = ${runId}`)
  return row?.by ?? null
}

/** A run that works in the name of a person. */
export interface RunMadeFor {
  workflow: string
  releaseDigest: string
  /** Another run has started this one. */
  isInner: boolean
  /** Everything that the run has read. `isForThem` does not say with whose account. */
  reads: Array<{ receipt: string; read: string; isForThem: boolean }>
}

/** Null: neither this run nor the one that began it all works in the name of this person. */
export async function madeFor(tx: AreaTx, runId: string, personId: string): Promise<RunMadeFor | null> {
  const row = one(await sqlOf(tx)<Omit<RunMadeFor, 'reads'> & { reads: string }>`
    with recursive up as (
      select id, parent_run_id from runs where area_id = ${tx.area} and id = ${runId}
      union all select r.id, r.parent_run_id from runs r join up on r.id = up.parent_run_id where r.area_id = ${tx.area}
    )
    select r.workflow, l.digest as "releaseDigest", r.parent_run_id is not null as "isInner",
      (select coalesce(jsonb_agg(jsonb_build_object('receipt', id, 'read', tool, 'isForThem', for_person is not distinct from ${personId}::text)), '[]')
        from observations where area_id = ${tx.area} and run_id = ${runId} and tool_kind = 'read')::text as reads
    from up join starts s on s.area_id = ${tx.area} and s.run_id = up.id
      join runs r on r.area_id = ${tx.area} and r.id = ${runId} join releases l on l.area_id = r.area_id and l.id = r.release_id
    where up.parent_run_id is null and s.for_person = ${personId}`)
  return row && { ...row, reads: JSON.parse(row.reads) as RunMadeFor['reads'] }
}
