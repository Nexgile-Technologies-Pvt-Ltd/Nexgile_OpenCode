/**
 * Lists of starts (#2215): a person begins a run for each line of a table. What stands in a line is only here until its run is there. docs/agents/start-lists.md
 */
import type { InformationClass } from '@nexgile/agent-spec/classes'
import type { Json } from '../contracts/index.ts'
import type { Encrypted, TakeOptions } from './encrypted.ts'
import { all, one, pageSize, partOf, sqlOf, type AreaTx } from './internal.ts'
import { keepsAllAfterRestore } from './recovery.ts'

/** So many lines are in one list at most. */
export const MOST_IN_START_LIST = 2_000

export const START_LIST_STATES = ['going', 'held', 'over'] as const
export type StartListState = (typeof START_LIST_STATES)[number]
/**
 * Why a list waits for somebody, or was over before its last line. `first`: so many have begun as its person wanted to look at. `no_right`: this person may not start the workflow any more.
 * `unreadable`: nobody has the key any more with which what waits in its lines is encrypted.
 * `refused`: no line can begin now, and `refusal` says why. `many_refused` and `many_failed`: the last ones all went wrong, so the next ones would too.
 */
export const START_LIST_WHYS = ['first', 'person', 'no_right', 'unreadable', 'refused', 'many_refused', 'many_failed', 'restored', 'stopped', 'too_long'] as const
export type StartListWhy = (typeof START_LIST_WHYS)[number]

/** How a line stands. `waits`: its run waits for a person or for something else. `working`: its run goes on, or is in a queue. */
export const START_LINE_STATES = ['not_begun', 'working', 'waits', 'done', 'failed', 'canceled', 'refused', 'left_out'] as const
export type StartLineState = (typeof START_LINE_STATES)[number]

export interface ColumnOfField {
  field: string
  column: string
}
export interface StartListRow {
  id: string
  name: string
  start: string
  package: string
  workflow: string
  madeBy: string
  madeAt: Date
  inTheirName: boolean
  class: InformationClass | null
  connections: Record<string, string> | null
  columns: ColumnOfField[]
  /** Those whose class this person may not see count here, and in no other number. */
  lines: number
  first: number | null
  state: StartListState
  why: StartListWhy | null
  refusal: string | null
  since: Date
  changedBy: string | null
  wentOnAt: Date | null
  counts: Record<StartLineState, number>
}
type RawList = Omit<StartListRow, 'connections' | 'columns' | 'counts'> & Record<'columns' | 'counts', string> & { connections: string | null }

/** The newest run that repeats the one of a line: what came of the line is what came of that. */
const newest = (tx: AreaTx) => partOf(tx)`
  left join runs r on r.area_id = l.area_id and r.id = l.run_id
  left join lateral (
    with recursive again as (
      select n.id, n.state, n.created_at from runs n where n.area_id = l.area_id and n.repeats_run_id = l.run_id
      union all select n.id, n.state, n.created_at from runs n join again on n.repeats_run_id = again.id where n.area_id = l.area_id
    ) select id, state from again order by created_at desc, id desc limit 1
  ) a on l.run_id is not null`
const stateOf = (tx: AreaTx) => partOf(tx)`
  case l.state when 'waiting' then 'not_begun' when 'refused' then 'refused' when 'left_out' then 'left_out'
    else case coalesce(a.state, r.state) when 'waiting' then 'waits' when 'done' then 'done' when 'failed' then 'failed' when 'overdue' then 'failed' when 'canceled' then 'canceled' else 'working' end end`
const COLUMNS = (tx: AreaTx) => partOf(tx)`
  k.id::text as id, k.name, k.start, k.package, k.workflow, k.made_by as "madeBy", k.made_at as "madeAt", k.in_their_name as "inTheirName", k.class, k.connections::text as connections, k.columns::text as columns, k.lines, k.first,
  k.state, k.why, k.refusal, k.since, k.changed_by as "changedBy", k.went_on_at as "wentOnAt",
  (select coalesce(jsonb_object_agg(state, n), '{}') from (select ${stateOf(tx)} as state, count(*) as n from start_list_lines l ${newest(tx)} where l.area_id = k.area_id and l.list_id = k.id group by 1) c)::text as counts`
const NONE = Object.fromEntries(START_LINE_STATES.map((state) => [state, 0])) as StartListRow['counts']
const toList = ({ connections, columns, counts, ...row }: RawList): StartListRow => ({
  ...row, connections: connections === null ? null : (JSON.parse(connections) as Record<string, string>), columns: JSON.parse(columns) as ColumnOfField[], counts: { ...NONE, ...(JSON.parse(counts) as Partial<StartListRow['counts']>) },
})
const isIt = (tx: AreaTx, id: string) => partOf(tx)`area_id = ${tx.area} and id = ${id}::text::uuid`
const ofList = (tx: AreaTx, id: string) => partOf(tx)`area_id = ${tx.area} and list_id = ${id}::text::uuid`

// --- A list ----------------------------------------------------------------------------------------------------------------------------------

export interface NewStartLine {
  line: number
  /** What the run gets, encrypted. Null: the line does not fit, and `fields` say why. */
  input: Uint8Array | null
  fields: ReadonlyArray<{ field: string; code: string }>
}
export interface NewStartList extends Pick<StartListRow, 'id' | 'name' | 'start' | 'package' | 'workflow' | 'madeBy' | 'madeAt' | 'inTheirName' | 'class' | 'connections' | 'columns' | 'first'> {
  lines: readonly NewStartLine[]
  /** That of its lines, encrypted with a key of the Runtime. */
  key: Encrypted
}
/** Writes down a list, once: with the same number again nothing happens, and the answer is false. */
export async function addStartList(tx: AreaTx, { id, name, start, package: of, workflow, madeBy, madeAt, inTheirName, class: stated, connections, columns, first, lines, key }: NewStartList): Promise<boolean> {
  const sql = sqlOf(tx)
  const added = await sql`
    insert into start_lists (area_id, id, name, start, package, workflow, made_by, made_at, in_their_name, class, connections, columns, lines, first, state, since, next_at, data_key, key_id)
    values (${tx.area}, ${id}::text::uuid, ${name}, ${start}, ${of}, ${workflow}, ${madeBy}, ${madeAt}, ${inTheirName}, ${stated}, ${connections === null ? null : JSON.stringify(connections)}::text::jsonb,
      ${JSON.stringify(columns)}::text::jsonb, ${lines.length}, ${first}, 'going', ${madeAt}, ${madeAt}, ${key.ciphertext}, ${key.keyId})
    on conflict (area_id, id) do nothing returning 1`
  if (added.length === 0) return false
  await sql`
    insert into start_list_lines (area_id, list_id, line, state, input, reason, fields, tried_at)
    select ${tx.area}, ${id}::text::uuid, x.line, case when x.input is null then 'refused' else 'waiting' end, decode(x.input, 'base64'), case when x.input is null then 'input_wrong' end, case when x.input is null then x.fields end, case when x.input is null then ${madeAt}::timestamptz end
    from jsonb_to_recordset(${JSON.stringify(lines.map(({ line, input, fields }) => ({ line, input: input && Buffer.from(input).toString('base64'), fields })))}::text::jsonb) as x (line int, input text, fields jsonb)`
  return true
}

export async function getStartList(tx: AreaTx, id: string): Promise<StartListRow | null> {
  const row = one(await sqlOf(tx)<RawList>`select ${COLUMNS(tx)} from start_lists k where k.area_id = ${tx.area} and k.id = ${id}::text::uuid`)
  return row && toList(row)
}
export interface StartListsAsked {
  /** Only those of this person. */
  madeBy?: string | undefined
  /** `open`: that go on, or wait for somebody. */
  state?: 'open' | 'over' | undefined
  before?: { at: Date; id: string } | undefined
  limit?: number
}
/** The newest first. */
export async function listStartLists(tx: AreaTx, { madeBy, state, before, limit }: StartListsAsked = {}): Promise<StartListRow[]> {
  const part = partOf(tx)
  return (await sqlOf(tx)<RawList>`
    select ${COLUMNS(tx)} from start_lists k where k.area_id = ${tx.area} ${state === undefined ? part`` : state === 'open' ? part`and k.state <> 'over'` : part`and k.state = 'over'`}
      ${madeBy === undefined ? part`` : part`and k.made_by = ${madeBy}`} ${before === undefined ? part`` : part`and (k.made_at, k.id) < (${before.at}, ${before.id}::text::uuid)`}
    order by k.made_at desc, k.id desc limit ${pageSize(limit)}`).map(toList)
}

/** Somebody, or the program itself (`by: null`), lets a list wait. False: it waits already, or is over. */
export async function holdStartList(tx: AreaTx, id: string, { why, refusal = null, by, at }: { why: StartListWhy; refusal?: string | null; by: string | null; at: Date }): Promise<boolean> {
  return (await sqlOf(tx)`
    update start_lists set state = 'held', why = ${why}, refusal = ${refusal}, since = ${at}, changed_by = ${by}, next_at = ${at}, taken_by = null, taken_until = null
    where ${isIt(tx, id)} and state = 'going' returning 1`).length > 0
}
/** False: it goes on already, or is over. */
export async function letStartListGoOn(tx: AreaTx, id: string, { by, at }: { by: string; at: Date }): Promise<boolean> {
  return (await sqlOf(tx)`
    update start_lists set state = 'going', why = null, refusal = null, since = ${at}, changed_by = ${by}, went_on_at = ${at}, next_at = ${at} where ${isIt(tx, id)} and state = 'held' returning 1`).length > 0
}
/** Ends a list. The lines that have not begun never will, and what stood in them is deleted now. Answers how many these were. Null: it is over already. `why: null`: nothing of it is left. */
export async function endStartList(tx: AreaTx, id: string, { why, by, at }: { why: 'stopped' | 'too_long' | null; by: string | null; at: Date }): Promise<number | null> {
  const sql = sqlOf(tx)
  const ended = await sql`
    update start_lists set state = 'over', why = ${why}, refusal = null, since = ${at}, changed_by = ${by}, taken_by = null, taken_until = null, data_key = null, key_id = null where ${isIt(tx, id)} and state <> 'over' returning 1`
  if (ended.length === 0) return null
  return (await sql`update start_list_lines set state = 'left_out', input = null where ${ofList(tx, id)} and state = 'waiting' returning 1`).length
}

/**
 * Deletes what is old of lists that are over: what a check of the area has said about a line, because such words may name somebody, and, when the area keeps its
 * records only for some time, the lists that ended before. After a restore both wait, as the records themselves do.
 */
export async function deleteOldStartLists(tx: AreaTx, { words, lists }: { words: Date; lists: Date | null }): Promise<void> {
  if (await keepsAllAfterRestore(tx)) return
  const sql = sqlOf(tx)
  await sql`
    update start_list_lines l set says = null from start_lists s
    where s.area_id = ${tx.area} and s.state = 'over' and s.since < ${words} and l.area_id = s.area_id and l.list_id = s.id and l.says is not null`
  if (lists) await sql`delete from start_lists where area_id = ${tx.area} and state = 'over' and since < ${lists}`
}

// --- The work on them ------------------------------------------------------------------------------------------------------------------------

export interface TakenStartList extends Pick<StartListRow, 'id' | 'start' | 'package' | 'workflow' | 'madeBy' | 'inTheirName' | 'class' | 'connections' | 'first' | 'wentOnAt' | 'madeAt'> {
  /** Of those that were begun or tried. */
  tried: number
  key: Encrypted
}
/** The list whose turn it is, for this program alone until then. Null: none goes on here now. */
export async function takeStartList(tx: AreaTx, { program, at, until }: { program: string; at: Date; until: Date }): Promise<TakenStartList | null> {
  const row = one(await sqlOf(tx)<Omit<TakenStartList, 'connections' | 'key'> & Encrypted & { connections: string | null }>`
    with next as (
      select id from start_lists where area_id = ${tx.area} and state = 'going' and next_at <= ${at} and (taken_until is null or taken_until <= ${at})
      order by next_at, id limit 1 for update skip locked
    )
    update start_lists s set taken_by = ${program}, taken_until = ${until} from next where s.area_id = ${tx.area} and s.id = next.id
    returning s.id::text as id, s.start, s.package, s.workflow, s.made_by as "madeBy", s.made_at as "madeAt", s.in_their_name as "inTheirName", s.class, s.connections::text as connections, s.first, s.went_on_at as "wentOnAt", s.data_key as ciphertext, s.key_id as "keyId",
      (select count(*)::int from start_list_lines l where l.area_id = s.area_id and l.list_id = s.id and l.state <> 'waiting' and not (l.state = 'refused' and l.tried_at = s.made_at)) as tried`)
  if (!row) return null
  const { ciphertext, keyId, ...rest } = row
  return { ...rest, key: { ciphertext: new Uint8Array(ciphertext), keyId }, connections: row.connections === null ? null : (JSON.parse(row.connections) as Record<string, string>) }
}
/** Its turn comes again then. Nothing happens when it is held or over meanwhile, or another program's. */
export async function putStartListBack(tx: AreaTx, id: string, { program, nextAt }: { program: string; nextAt: Date }): Promise<void> {
  await sqlOf(tx)`update start_lists set taken_by = null, taken_until = null, next_at = ${nextAt} where ${isIt(tx, id)} and taken_by = ${program}`
}
/** Lists that have waited for somebody since before this time, and those that no program has looked at since then, because the part is off or the area closed. */
export async function listOldStartLists(tx: AreaTx, before: Date): Promise<string[]> {
  if (await keepsAllAfterRestore(tx)) return []
  return all(await sqlOf(tx)<{ id: string }>`select id::text as id from start_lists where area_id = ${tx.area} and ((state = 'held' and since < ${before}) or (state = 'going' and next_at < ${before})) order by since, id limit 100`).map(({ id }) => id)
}

export interface StartListAtWork {
  /** So many of its runs go on, and do not wait for anybody. */
  working: number
  /** The next lines. */
  next: Array<{ line: number; input: Uint8Array }>
  /** Of the last lines that were tried since it went on, whether all of them were refused, and of its last runs that are over, whether all of them failed. */
  /** The database came back from a copy since somebody has said that the list goes on. */
  isRestored: boolean
  isRefusedAgain: boolean
  isFailedAgain: boolean
}
/** What the program has to know before it begins the next lines. `inARow`: so many that go wrong one after the other are too many. */
export async function lookAtStartList(tx: AreaTx, id: string, { most, inARow, since }: { most: number; inARow: number; since: Date }): Promise<StartListAtWork> {
  const sql = sqlOf(tx)
  const [row] = await sql<{ working: number; restored: boolean; refused: number; failed: number }>`
    select exists (select 1 from recoveries where area_id = ${tx.area} and began_at > ${since}) as restored,
      (select count(*)::int from start_list_lines l join runs r on r.area_id = l.area_id and r.id = l.run_id where l.area_id = ${tx.area} and l.list_id = ${id}::text::uuid and l.state = 'begun' and r.state in ('queued', 'running', 'paused')) as working,
      (select count(*) filter (where state = 'refused')::int from (select state from start_list_lines where ${ofList(tx, id)} and tried_at > ${since} order by tried_at desc, line desc limit ${inARow}) t) as refused,
      (select count(*) filter (where state in ('failed', 'overdue'))::int from (
        select r.state from start_list_lines l join runs r on r.area_id = l.area_id and r.id = l.run_id where l.area_id = ${tx.area} and l.list_id = ${id}::text::uuid and l.state = 'begun' and r.ended_at > ${since} order by r.ended_at desc limit ${inARow}) t) as failed`
  const next = await sql<{ line: number; input: Uint8Array }>`select line, input from start_list_lines where ${ofList(tx, id)} and state = 'waiting' order by line limit ${most}`
  return { working: row!.working, isRestored: row!.restored, isRefusedAgain: row!.refused >= inARow, isFailedAgain: row!.failed >= inARow, next: next.map(({ line, input }) => ({ line, input: new Uint8Array(input) })) }
}

/** What came of the start of a line. False: somebody has stopped the list meanwhile, or the line has its run already. */
export async function endStartLine(
  tx: AreaTx, id: string, line: number, done: { state: 'begun' | 'there'; runId: string; at: Date } | { state: 'refused'; reason: string; fields?: Json; says?: string | null; at: Date },
): Promise<boolean> {
  const { runId, reason, fields, says } = { runId: null, reason: null, fields: null, says: null, ...done }
  return (await sqlOf(tx)`
    update start_list_lines set state = ${done.state}, input = null, run_id = ${runId}, reason = ${reason}, fields = ${fields === null ? null : JSON.stringify(fields)}::text::jsonb, says = ${says}, tried_at = ${done.at}
    where ${ofList(tx, id)} and line = ${line} and state = 'waiting' returning 1`).length > 0
}

// --- What stands in its lines, for a request of a person about their data (docs/agents/requests-of-people.md) -------------------------------

/** What a line says of somebody: what its run will get, as long as it waits, and the words of a check that has refused it. */
export interface StartLineText {
  list: string
  line: number
  name: string
  package: string
  workflow: string
  madeAt: Date
  /** What its run will get, encrypted. Null: it has begun, or never will. */
  input: Uint8Array | null
  says: string | null
  /** The key of its list. Null: the list is over. */
  key: Encrypted | null
}
type RawLineText = Omit<StartLineText, 'key'> & { ciphertext: Uint8Array | null; keyId: string | null }
const toLineText = ({ ciphertext, keyId, input, ...row }: RawLineText): StartLineText =>
  ({ ...row, input: input && new Uint8Array(input), key: ciphertext && keyId !== null ? { ciphertext: new Uint8Array(ciphertext), keyId } : null })
/** A page of the lines that hold something. */
export async function pageStartLineTexts(tx: AreaTx, after: { list: string; line: number } | null, limit: number): Promise<StartLineText[]> {
  return all(await sqlOf(tx)<RawLineText>`
    select l.list_id::text as list, l.line, s.name, s.package, s.workflow, s.made_at as "madeAt", l.input, l.says, s.data_key as ciphertext, s.key_id as "keyId"
    from start_list_lines l join start_lists s on s.area_id = l.area_id and s.id = l.list_id
    where l.area_id = ${tx.area} and (l.input is not null or l.says is not null) and (${after === null} or (l.list_id, l.line) > (${after?.list ?? null}::text::uuid, ${after?.line ?? 0}))
    order by l.list_id, l.line limit ${limit}`).map(toLineText)
}
export async function getStartLineText(tx: AreaTx, { list, line }: { list: string; line: number }): Promise<StartLineText | null> {
  const row = one(await sqlOf(tx)<RawLineText>`
    select l.list_id::text as list, l.line, s.name, s.package, s.workflow, s.made_at as "madeAt", l.input, l.says, s.data_key as ciphertext, s.key_id as "keyId"
    from start_list_lines l join start_lists s on s.area_id = l.area_id and s.id = l.list_id
    where l.area_id = ${tx.area} and l.list_id = ${list}::text::uuid and l.line = ${line} and (l.input is not null or l.says is not null)`)
  return row && toLineText(row)
}
/** Takes out what stands in a line. One that waits never begins then. That there was a line, and why it was refused, stays. False: nothing stood there any more. */
export async function emptyStartLine(tx: AreaTx, { list, line }: { list: string; line: number }): Promise<boolean> {
  return (await sqlOf(tx)`
    update start_list_lines set state = case when state = 'waiting' then 'left_out' else state end, input = null, says = null
    where ${ofList(tx, list)} and line = ${line} and (input is not null or says is not null) returning 1`).length > 0
}

// --- Its lines -------------------------------------------------------------------------------------------------------------------------------

export interface StartLineRow {
  line: number
  state: StartLineState
  run: string | null
  /** The newest run that repeats it. */
  repeat: string | null
  /** The case had this run before the list came to this line. */
  wasThere: boolean
  subject: string | null
  caseKey: string | null
  costUsd: string | null
  endedAt: Date | null
  reason: string | null
  fields: Array<{ field: string; code: string }>
  says: string | null
}
export interface StartLinesAsked {
  states?: readonly StartLineState[] | undefined
  /** Behind this line. */
  after?: number | undefined
  limit?: number | undefined
}
/** The lines in the order of the table. `most`: for a file, which has all of them. */
export async function listStartLines(tx: AreaTx, id: string, { states, after = 0, limit }: StartLinesAsked, most?: number): Promise<StartLineRow[]> {
  const part = partOf(tx)
  return (await sqlOf(tx)<Omit<StartLineRow, 'fields'> & { fields: string | null }>`
    select line, state, run, repeat, "wasThere", subject, "caseKey", "costUsd", "endedAt", reason, fields, says from (
      select l.line, ${stateOf(tx)} as state, l.run_id as run, a.id as repeat, l.state = 'there' as "wasThere", r.subject, c.key as "caseKey", r.cost_usd::text as "costUsd", r.ended_at as "endedAt", l.reason, l.fields::text as fields, l.says
      from start_list_lines l ${newest(tx)} left join cases c on c.area_id = r.area_id and c.id = r.case_id
      where l.area_id = ${tx.area} and l.list_id = ${id}::text::uuid and l.line > ${after}) x
    ${states === undefined ? part`` : part`where state = any(array(select jsonb_array_elements_text(${JSON.stringify(states)}::text::jsonb)))`}
    order by line limit ${most ?? pageSize(limit)}`).map(({ fields, ...row }) => ({ ...row, fields: fields === null ? [] : (JSON.parse(fields) as StartLineRow['fields']) }))
}

/** For the page of a run: the list that has begun it, and its line there. A run that was there before counts too. */
export async function startListsOfRun(tx: AreaTx, runId: string): Promise<Array<{ id: string; name: string; line: number; madeBy: string; wasThere: boolean }>> {
  return all(await sqlOf(tx)<{ id: string; name: string; line: number; madeBy: string; wasThere: boolean }>`
    select k.id::text as id, k.name, l.line, k.made_by as "madeBy", l.state = 'there' as "wasThere" from start_list_lines l join start_lists k on k.area_id = l.area_id and k.id = l.list_id
    where l.area_id = ${tx.area} and l.run_id = ${runId} order by k.made_at desc, l.line limit 20`)
}

/** What the last runs of this workflow have cost, those that are over and were no test. Null: too few say nothing. */
export async function usualCostOf(tx: AreaTx, { package: of, workflow, since, least, most }: { package: string; workflow: string; since: Date; least: number; most: number }): Promise<{ runs: number; halfUsd: string; highestUsd: string } | null> {
  const row = one(await sqlOf(tx)<{ runs: number; halfUsd: string; highestUsd: string }>`
    select count(*)::int as runs, (percentile_disc(0.5) within group (order by cost_usd))::text as "halfUsd", max(cost_usd)::text as "highestUsd"
    from (select cost_usd from runs where area_id = ${tx.area} and package = ${of} and workflow = ${workflow} and created_at > ${since} and state = 'done' and parent_run_id is null order by created_at desc limit ${most}) r`)
  return row && row.runs >= least ? row : null
}

// --- Their keys, when the Runtime gets another one -------------------------------------------------------------------------------------------

/** In the order of the lists. */
export async function takeStartListKeys(tx: AreaTx, { keys, after, limit }: TakeOptions & { after: string | null }): Promise<Array<{ id: string } & Encrypted>> {
  const rows = await sqlOf(tx)<{ id: string } & Encrypted>`
    select id::text as id, data_key as ciphertext, key_id as "keyId" from start_lists
    where area_id = ${tx.area} and (${after}::text::uuid is null or id > ${after}::text::uuid) and key_id in (select jsonb_array_elements_text(${JSON.stringify(keys)}::text::jsonb))
    order by start_lists.id limit ${limit} for update skip locked`
  return rows.map(({ ciphertext, ...row }) => ({ ...row, ciphertext: new Uint8Array(ciphertext) }))
}
export async function putStartListKey(tx: AreaTx, { id, ciphertext, keyId }: { id: string } & Encrypted): Promise<void> {
  await sqlOf(tx)`update start_lists set data_key = ${ciphertext}, key_id = ${keyId} where ${isIt(tx, id)} and data_key is not null`
}
