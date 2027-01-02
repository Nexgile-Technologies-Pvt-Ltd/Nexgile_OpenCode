/**
 * The runs that a filter finds, as rows of a table (SEE-2, #2195): each run for itself, or those of a conversation or of a case as one row with their
 * sums. The rows go by time or by one of their numbers. A page goes on behind the last row of the page before it, and shows what there was when the
 * first page was read. So no row is missing and none comes twice because new runs have begun meanwhile.
 */
import type { SqlFragment } from '@nexgile/db/src/sql-tag.ts'
import type { Decimal } from '../contracts/json.ts'
import { type AreaTx, one, partOf, sqlOf } from './internal.ts'
import { BAD_RUN_STATES, type KeptColumn, mayBeSeen, newestRuns, type RunFinder, thatFit, withOwnPlan } from './run-facts.ts'
import { SEVERITIES, type Severity } from '@nexgile/agent-spec/content-rules'
import type { StarterKind } from './runs.ts'

export const ROWS_BY = ['run', 'conversation', 'case'] as const
export type RowsBy = (typeof ROWS_BY)[number]

/** By what the rows can go. In a row of several runs: the time is that of the newest one, the time to the first word the longest, the score the lowest, the severity the worst that a rule has found, and all others are sums. */
export const ROW_NUMBERS = ['worked', 'waited', 'first_word', 'cost', 'saved', 'tokens', 'tokens_in', 'tokens_cached', 'tokens_out', 'tokens_thinking', 'tool_calls', 'score', 'severity', 'runs', 'errors'] as const
export type RowNumber = (typeof ROW_NUMBERS)[number]
export type RowSort = 'at' | RowNumber

/** Where a page ends. `value`: of the number by which the rows go, as this file writes it. Null: nobody knows it, and these come last, whichever way the others go. */
export interface RowPlace {
  value: string | null
  at: Date
  id: string
}
export interface RowsAsked {
  by: RowsBy
  finder: RunFinder
  sort: RowSort
  /** The smallest, or the oldest, comes first. */
  isRising?: boolean
  /** When the first page was read: runs that have begun later are in none of its pages. */
  until: Date
  after?: RowPlace
  limit: number
}
/** `key`: the id of the run, or that of the case. */
export type FoundRow = RowPlace & { key: string }

const MOST_ROWS = 1_001

/** No run of a later time, and the one that was made in the very millisecond is there. */
const seenUntil = (finder: RunFinder, until: Date): RunFinder => {
  const end = new Date(until.getTime() + 1)
  return { ...finder, to: finder.to !== undefined && finder.to < end ? finder.to : end }
}

/** What an agent has started while it answers belongs to the conversation too. The function looks into the table of the cases, and only for a run that a run has started. */
export const inTalk = (tx: AreaTx): SqlFragment => partOf(tx)`(f.workflow ^@ 'chat:' or (f.started_by_kind = 'workflow' and is_of_talk(f.area_id, f.case_id)))`

const isBad = (tx: AreaTx): SqlFragment => partOf(tx)`f.state = any(string_to_array(${BAD_RUN_STATES.join(',')}, ','))`
/** How long it had worked at that moment, so that a run which goes on keeps its place from page to page. */
const workedAt = (tx: AreaTx, at: Date): SqlFragment => partOf(tx)`(case when f.working_since is null then f.worked_ms else f.worked_ms + ms_since(f.working_since, greatest(${at}::timestamptz, f.working_since)) end)`

/** The number of one run. That of the judges stands in `q`, and that of the rules in `w`: 1 is low, and 4 critical. */
const valueOf: Readonly<Record<RowNumber, (tx: AreaTx, until: Date) => SqlFragment>> = {
  worked: workedAt,
  waited: (tx) => partOf(tx)`f.person_ms`,
  first_word: (tx) => partOf(tx)`f.first_word_ms`,
  cost: (tx) => partOf(tx)`f.cost_usd`,
  saved: (tx) => partOf(tx)`f.saved_usd`,
  tokens: (tx) => partOf(tx)`(f.tokens_in + f.tokens_out)`,
  tokens_in: (tx) => partOf(tx)`f.tokens_in`,
  tokens_cached: (tx) => partOf(tx)`f.tokens_cached`,
  tokens_out: (tx) => partOf(tx)`f.tokens_out`,
  tokens_thinking: (tx) => partOf(tx)`f.tokens_thinking`,
  tool_calls: (tx) => partOf(tx)`f.tool_calls`,
  score: (tx) => partOf(tx)`q.score`,
  severity: (tx) => partOf(tx)`w.severity`,
  runs: (tx) => partOf(tx)`1`,
  errors: (tx) => partOf(tx)`(case when ${isBad(tx)} then 1 else 0 end)`,
}
const together = (tx: AreaTx, name: RowNumber, value: SqlFragment): SqlFragment => (name === 'score' ? partOf(tx)`min(${value})` : name === 'first_word' || name === 'severity' ? partOf(tx)`max(${value})` : partOf(tx)`sum(${value})`)
const scoresOf = (tx: AreaTx): SqlFragment => partOf(tx)`left join (select run_id, avg(score) as score from quality_runs where area_id = ${tx.area} and state = 'judged' group by run_id) q on q.run_id = f.run_id`

const RANK = `{${SEVERITIES.join(',')}}`
const worstOf = (tx: AreaTx): SqlFragment => partOf(tx)`left join (select run_id, max(array_position(${RANK}::text[], severity)) as severity from rule_finds where area_id = ${tx.area} and run_id is not null group by run_id) w on w.run_id = f.run_id`

/**
 * The number by which a row goes, as a number of the processor: with the exact ones, a million cases take half a second longer. The sums of whole numbers are
 * exact in it too. Money goes by whole millionths of a millionth, because a sum that is added up in another order has other last digits, and then a row could
 * stand on two pages.
 */
const rankOf = (tx: AreaTx, name: RowNumber, value: SqlFragment): SqlFragment => (name === 'cost' || name === 'saved' ? partOf(tx)`round(${value} * 1e12)` : value)

/** Behind the last row of the page before, of rows with `value`, `at` and `id`. */
function behind(tx: AreaTx, { after, isRising }: Pick<RowsAsked, 'after' | 'isRising'>): SqlFragment {
  const part = partOf(tx)
  if (after === undefined) return part`true`
  const { value, at, id } = after
  const same = part`(at, id) < (${at}::timestamptz, ${id})`
  if (value === null) return part`(value is null and ${same})`
  return part`(value is null or value ${isRising ? part`>` : part`<`} ${value}::float8 or (value = ${value}::float8 and ${same}))`
}

/** The rows of a page, the first one first. */
export async function findRunRows(tx: AreaTx, asked: RowsAsked): Promise<FoundRow[]> {
  const { by, sort, isRising = false, until, after } = asked
  const [sql, part] = [sqlOf(tx), partOf(tx)]
  const limit = Math.min(asked.limit, MOST_ROWS)
  const finder = seenUntil(asked.finder, until)
  if (sort === 'at' && by === 'run' && !isRising) return (await newestRuns(tx, { ...finder, limit, ...(after && { before: { createdAt: after.at, id: after.id } }) })).map(({ id, at }) => ({ id, key: id, at, value: null }))
  if (sort === 'at' && by !== 'run' && !isRising) return newestCases(tx, finder, by, limit, after)
  const rows = everyRow(tx, asked)
  if (sort === 'at') return withOwnPlan(tx, finder, () => sql<FoundRow>`select id, key, at, null as value from (${rows} offset '0'::bigint) o where ${after === undefined ? part`true` : part`(at, id) > (${after.at}::timestamptz, ${after.id})`} order by at, id limit ${limit}`)
  return withOwnPlan(tx, finder, () => sql<FoundRow>`select id, key, at, value::text as value from (${rows}) o where ${behind(tx, asked)} order by o.value ${isRising ? part`asc` : part`desc`} nulls last, o.at desc, o.id desc limit ${limit}`)
}

/** All rows with `id`, `key`, `at` and, when they go by a number, `value`. */
function everyRow(tx: AreaTx, { by, sort, finder: asked, until }: Pick<RowsAsked, 'by' | 'sort' | 'finder' | 'until'>): SqlFragment {
  const part = partOf(tx)
  const finder = seenUntil(asked, until)
  const fits = part`${mayBeSeen(tx, finder)} and ${thatFit(tx, finder)} ${by === 'conversation' ? part`and ${inTalk(tx)}` : part``}`
  if (sort === 'at') return by === 'run' ? part`select f.run_id as id, f.run_id as key, f.at from run_facts f where ${fits}` : part`select (array_agg(f.run_id order by f.at desc, f.run_id desc))[1] as id, f.case_id as key, max(f.at) as at from run_facts f where ${fits} group by f.case_id`
  const value = part`${valueOf[sort](tx, until)}::float8`
  const from = part`from run_facts f ${sort === 'score' ? scoresOf(tx) : sort === 'severity' ? worstOf(tx) : part``} where ${fits}`
  if (by === 'run') return part`select f.run_id as id, f.run_id as key, f.at, ${rankOf(tx, sort, value)} as value ${from}`
  // with `offset`, PostgreSQL works out the number of each run before it brings them together, with all its helpers and not with one program for a million of them
  return part`select f.case_id as id, f.case_id as key, max(f.at) as at, ${rankOf(tx, sort, together(tx, sort, part`f.value`))} as value from (select f.case_id, f.at, ${value} as value ${from} offset '0'::bigint) f group by f.case_id`
}

/** The same rows, each with `place`, its number in the order that is asked for, from 1 on: `most` of them. For a file, which has all of them as they were at one moment. */
export function rowsInOrder(tx: AreaTx, asked: Pick<RowsAsked, 'by' | 'sort' | 'isRising' | 'finder' | 'until'>, most: number): SqlFragment {
  const part = partOf(tx)
  const way = asked.isRising ? part`asc` : part`desc`
  const order = asked.sort === 'at' ? part`o.at ${way}, o.id ${way}` : part`o.value ${way} nulls last, o.at desc, o.id desc`
  return part`select key, row_number() over (order by ${order}) as place from (${everyRow(tx, asked)}) o order by place limit ${most}`
}

/**
 * All rows, each with `place`, in the order of their lots: of the SHA-256 of the word, a colon and the key of the row. Nobody can choose which rows come first
 * without trying one word after the other, and whoever has the word and the keys works the same out again with any program (docs/agents/console.md#a-sample-by-lot).
 */
export function rowsByLot(tx: AreaTx, asked: Pick<RowsAsked, 'by' | 'finder' | 'until'>, word: string): SqlFragment {
  return partOf(tx)`select key, row_number() over (order by sha256(convert_to(${word} || ':' || key, 'UTF8')), key collate "C") as place from (${everyRow(tx, { ...asked, sort: 'at' })}) o`
}

/** Of one row so many runs at most, the newest ones. */
export const MOST_RUNS_OF_ROW = 200
/** Which runs each of these rows is made of, the first one first. Of a row that does not fit any more there are none. */
export async function runsOfRows(tx: AreaTx, { by, finder: asked, until }: Pick<RowsAsked, 'by' | 'finder' | 'until'>, keys: readonly string[]): Promise<Map<string, string[]>> {
  const part = partOf(tx)
  const finder = seenUntil(asked, until)
  const key = by === 'run' ? part`f.run_id` : part`f.case_id`
  const found = await sqlOf(tx)<{ key: string; runs: string }>`
    select key, jsonb_agg(id order by place desc)::text as runs from (
      select ${key} as key, f.run_id as id, row_number() over (partition by ${key} order by f.at desc, f.run_id desc) as place from run_facts f
      where ${key} = any(array(select jsonb_array_elements_text(${JSON.stringify(keys)}::text::jsonb))) and ${mayBeSeen(tx, finder)} and ${thatFit(tx, finder)} ${by === 'conversation' ? part`and ${inTalk(tx)}` : part``}
    ) o where place <= ${MOST_RUNS_OF_ROW} group by key`
  return new Map(found.map((one) => [one.key, JSON.parse(one.runs) as string[]]))
}

/** So many runs are read for each row that is still missing. */
const RUNS_FOR_A_ROW = 4

/** The cases with the newest runs that fit. Each stands where its newest one is, so the page is there as soon as so many of them were found along the time. */
async function newestCases(tx: AreaTx, finder: RunFinder, by: RowsBy, limit: number, after: RowPlace | undefined): Promise<FoundRow[]> {
  const part = partOf(tx)
  const isTalk = by === 'conversation' ? part`and ${inTalk(tx)}` : part``
  const idsOf = (ids: readonly string[]): SqlFragment => part`any(array(select jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb)))`
  const rows: FoundRow[] = []
  /** Those of the page, and those that stood on a page before it. */
  const known = new Set<string>()
  let before = after && { createdAt: after.at, id: after.id }
  while (rows.length < limit) {
    const most = (limit - rows.length) * RUNS_FOR_A_ROW
    const runs = await newestRuns(tx, { ...finder, before, limit: most }, part`${isTalk} ${known.size === 0 ? part`` : part`and not f.case_id = ${idsOf([...known])}`}`)
    // the first one of each is its newest
    const cases = [...Map.groupBy(runs, ({ caseId }) => caseId).values()].map(([newest]) => newest!)
    if (after && cases.length > 0) {
      const earlier = await sqlOf(tx)<{ id: string }>`
        select distinct f.case_id as id from run_facts f where f.case_id = ${idsOf(cases.map(({ caseId }) => caseId))} and (f.at, f.run_id) >= (${after.at}::timestamptz, ${after.id}) and ${mayBeSeen(tx, finder)} and ${thatFit(tx, finder)} ${isTalk}`
      for (const { id } of earlier) known.add(id)
    }
    for (const { id, caseId, at } of cases) {
      if (known.has(caseId) || rows.length === limit) continue
      known.add(caseId)
      rows.push({ id, key: caseId, at, value: null })
    }
    if (runs.length < most) break
    before = { createdAt: runs.at(-1)!.at, id: runs.at(-1)!.id }
  }
  return rows
}

/** What a row shows. Of several runs, `runId` and `startedBy` are those of the newest one that fits. */
export interface RunRowFacts {
  key: string
  runId: string
  caseId: string
  /** The conversation, when it is one that was not deleted yet. */
  conversationId: string | null
  /** So many of them fit. */
  runs: number
  /** So many there are in the case, of those that whoever asks may see, whether they fit or not. */
  of: number
  /** Failed, or not ready in time. */
  errors: number
  firstAt: Date
  lastAt: Date
  numbers: Record<Exclude<RowNumber, 'runs' | 'errors' | 'cost' | 'saved' | 'score' | 'severity'>, number | null>
  costUsd: Decimal
  /** Null: nobody knows it of any of them. */
  savedUsd: Decimal | null
  /** From 1 to 5. */
  score: number | null
  /** The worst that a rule of the area has found in them. Null: nothing. */
  severity: Severity | null
  /** Of these numbers, at least one run did not tell its own, so they are "at least". */
  untold: RowNumber[]
  packages: string[]
  workflows: Array<{ package: string; id: string }>
  versions: Array<{ package: string; version: string }>
  agents: Array<{ package: string; id: string }>
  /** The one that took the longest comes first. */
  tools: Array<{ package: string; id: string; tookMs: number }>
  models: string[]
  errorCodes: string[]
  /** Who has started them, but for the runs that a run has started. */
  starters: Array<{ kind: StarterKind; id: string }>
  /** In whose name they work. */
  people: string[]
  tags: string[]
  costCentres: string[]
  /** With which of several connections of the area they work (TOL-2). */
  choices: Array<{ package: string; name: string; key: string }>
  channels: string[]
  languages: string[]
  marks: { good: number; bad: number }
  files: number
}

const TOLD = ['worked', 'waited', 'first_word', 'tokens', 'tokens_in', 'tokens_cached', 'tokens_out', 'tokens_thinking', 'tool_calls'] as const satisfies readonly RowNumber[]
const NUMBERS_SHOWN = [...TOLD, 'cost', 'saved', 'score', 'severity'] as const satisfies readonly RowNumber[]
/** Without one of these, nobody has told it. Without another one, there was none in the run. */
const CAN_BE_UNTOLD = ['worked', 'tokens', 'tokens_in', 'tokens_cached', 'tokens_out', 'tokens_thinking', 'saved'] as const satisfies readonly RowNumber[]

/** What these rows show, in their order. Of a case only the runs that fit are in the sums, as in the list of the runs with the same filter. */
export async function readRunRows(tx: AreaTx, { by, finder: asked, until, keys }: Pick<RowsAsked, 'by' | 'finder' | 'until'> & { keys: readonly string[] }): Promise<RunRowFacts[]> {
  if (keys.length === 0) return []
  const part = partOf(tx)
  const finder = seenUntil(asked, until)
  const list = (all: SqlFragment[]): SqlFragment => all.slice(1).reduce((before, one) => part`${before}, ${one}`, all[0]!)
  // the numbers of a run stand in one list, each at its place
  const placeIn = (name: RowNumber): SqlFragment => part`v[${NUMBERS_SHOWN.indexOf(name as (typeof NUMBERS_SHOWN)[number]) + 1}::int]`
  const sumOf = (name: RowNumber): SqlFragment => together(tx, name, placeIn(name))
  const rows = await sqlOf(tx)<{ row: string }>`
    with keys as (select key, place from jsonb_array_elements_text(${JSON.stringify(keys)}::text::jsonb) with ordinality k (key, place)),
    seen as materialized (
      select k.place, f.run_id, f.case_id, f.at, f.package, f.workflow, f.release_id, f.started_by_kind, f.started_by, f.error, f.cost_centre, f.uses, ${isBad(tx)} as is_bad,
        array[${list(NUMBERS_SHOWN.map((name) => part`${valueOf[name](tx, until)}::numeric`))}] as v
      from keys k join run_facts f on f.area_id = ${tx.area} and ${by === 'run' ? part`f.run_id` : part`f.case_id`} = k.key
        cross join lateral (select avg(score) as score from quality_runs where area_id = f.area_id and run_id = f.run_id and state = 'judged') q
        cross join lateral (select max(array_position(${RANK}::text[], severity)) as severity from rule_finds where area_id = f.area_id and run_id = f.run_id) w
      where ${mayBeSeen(tx, finder)} and ${thatFit(tx, finder)} ${by === 'conversation' ? part`and ${inTalk(tx)}` : part``}
    ),
    sums as (
      select place, count(*) as runs, count(*) filter (where is_bad) as errors, min(at) as first_at, max(at) as last_at, (array_agg(run_id order by at desc, run_id desc))[1] as run_id, min(case_id) as case_id,
        json_build_object(${list(TOLD.map((name) => part`${name}::text, ${sumOf(name)}`))}) as numbers, ${sumOf('cost')} as cost, ${sumOf('saved')} as saved, ${sumOf('score')} as score, (${RANK}::text[])[${sumOf('severity')}::int] as severity,
        array_remove(array[${list(CAN_BE_UNTOLD.map((name) => part`case when bool_or(${placeIn(name)} is null) then ${name}::text end`))}], null) as untold,
        json_agg(distinct package) as packages, json_agg(distinct jsonb_build_object('package', package, 'id', workflow)) as workflows, json_agg(distinct error) filter (where error is not null) as codes,
        json_agg(distinct cost_centre) filter (where cost_centre is not null) as centres, json_agg(distinct jsonb_build_object('kind', started_by_kind, 'id', started_by)) filter (where started_by_kind <> 'workflow') as starters
      from seen group by place
    ),
    used as (select s.place, json_agg(distinct jsonb_build_object('package', s.package, 'use', use)) as uses from seen s cross join unnest(s.uses) use group by s.place),
    took as (select place, json_agg(json_build_object('package', package, 'id', name, 'tookMs', ms)) as took from (select s.place, s.package, u.name, sum(u.took_ms) as ms from seen s join run_uses u on u.area_id = ${tx.area} and u.run_id = s.run_id where u.kind <> 'model' group by 1, 2, 3) each group by place),
    versions as (select s.place, json_agg(distinct jsonb_build_object('package', r.package, 'version', r.version)) as versions from (select distinct place, release_id from seen) s join releases r on r.area_id = ${tx.area} and r.id = s.release_id group by s.place),
    people as (select s.place, json_agg(distinct p.for_person) as people from seen s join starts p on p.area_id = ${tx.area} and p.run_id = s.run_id where p.for_person is not null group by s.place),
    tags as (select s.place, json_agg(distinct t.tag) as tags from seen s join run_tags t on t.area_id = ${tx.area} and t.run_id = s.run_id group by s.place),
    marks as (select s.place, count(*) filter (where m.is_good) as good, count(*) filter (where not m.is_good) as bad from seen s join run_marks m on m.area_id = ${tx.area} and m.run_id = s.run_id group by s.place),
    chosen as (select s.place, json_agg(distinct jsonb_build_object('package', s.package, 'name', c.name, 'key', c.value ->> 'key')) as choices from seen s
      join runs r on r.area_id = ${tx.area} and r.id = s.run_id and r.connections is not null cross join lateral jsonb_each(r.connections) c (name, value) group by s.place),
    turns as (select s.place, json_agg(distinct t.channel) filter (where t.channel is not null) as channels, json_agg(distinct t.language) filter (where t.language is not null) as languages from seen s join conversation_turns t on t.area_id = ${tx.area} and t.run_id = s.run_id group by s.place),
    given as (select s.place, count(*) as files from seen s join files g on g.area_id = ${tx.area} and g.run_id = s.run_id and g.state = 'ready' group by s.place)
    select json_build_object(
      'key', k.key, 'runId', s.run_id, 'caseId', s.case_id, 'conversationId', (select id from conversations c where c.area_id = ${tx.area} and c.case_id = s.case_id and c.state <> 'deleting'),
      'runs', s.runs, 'errors', s.errors, 'firstAt', s.first_at, 'lastAt', s.last_at,
      'of', (select count(*) from run_facts f where f.case_id = s.case_id and ${mayBeSeen(tx, { ...seenUntil({}, until), ...(finder.forPerson !== undefined && { forPerson: finder.forPerson }) })}),
      'numbers', s.numbers, 'untold', s.untold,
      'costUsd', trim_scale(s.cost)::text, 'savedUsd', trim_scale(s.saved)::text, 'score', s.score, 'severity', s.severity,
      'packages', s.packages, 'workflows', s.workflows, 'errorCodes', coalesce(s.codes, '[]'), 'costCentres', coalesce(s.centres, '[]'), 'starters', coalesce(s.starters, '[]'),
      'uses', coalesce(used.uses, '[]'), 'took', coalesce(took.took, '[]'), 'versions', coalesce(versions.versions, '[]'), 'people', coalesce(people.people, '[]'), 'tags', coalesce(tags.tags, '[]'), 'choices', coalesce(chosen.choices, '[]'),
      'marks', json_build_object('good', coalesce(marks.good, 0), 'bad', coalesce(marks.bad, 0)), 'channels', coalesce(turns.channels, '[]'), 'languages', coalesce(turns.languages, '[]'), 'files', coalesce(given.files, 0)
    )::text as row
    from keys k join sums s using (place) left join used using (place) left join took using (place) left join versions using (place) left join people using (place) left join tags using (place) left join chosen using (place) left join marks using (place) left join turns using (place) left join given using (place)
    order by k.place`
  return rows.map(({ row }) => {
    const { uses, took, firstAt, lastAt, ...facts } = JSON.parse(row) as Omit<RunRowFacts, 'firstAt' | 'lastAt' | 'agents' | 'tools' | 'models'> & { uses: Array<{ package: string; use: string }>; took: RunRowFacts['tools']; firstAt: string; lastAt: string }
    const msOf = (tool: { package: string; id: string }): number => took.find(({ package: name, id }) => name === tool.package && id === tool.id)?.tookMs ?? 0
    const ofKind = (kind: string) => uses.flatMap(({ package: name, use }) => (use.startsWith(kind) ? [{ package: name, id: use.slice(kind.length) }] : []))
    return { ...facts, firstAt: new Date(firstAt), lastAt: new Date(lastAt), agents: ofKind('agent:'), tools: ofKind('tool:').map((tool) => ({ ...tool, tookMs: msOf(tool) })).sort((a, b) => b.tookMs - a.tookMs), models: [...new Set(ofKind('model:').map(({ id }) => id))] }
  })
}

/** How many of the runs that fit belong to no conversation, so that nobody misses them where the rows are conversations. */
export async function countRunsOutsideTalks(tx: AreaTx, asked: RunFinder, until: Date): Promise<number> {
  const finder = seenUntil(asked, until)
  return withOwnPlan(tx, finder, async () => one(await sqlOf(tx)<{ n: number }>`select count(*)::int as n from run_facts f where ${mayBeSeen(tx, finder)} and ${thatFit(tx, finder)} and not ${inTalk(tx)}`)!.n)
}

// --- The columns that somebody sees -------------------------------------------------------------------------------------------------------------

/** Those that a person has chosen for each kind of row. What is not here shows the usual ones. */
export async function runColumnsOf(tx: AreaTx, personId: string): Promise<Partial<Record<RowsBy, KeptColumn[]>>> {
  const row = one(await sqlOf(tx)<{ columns: string }>`select columns::text as columns from run_looks where area_id = ${tx.area} and person_id = ${personId}`)
  const kept = row ? (JSON.parse(row.columns) as Partial<Record<RowsBy, Array<{ id: string; width?: number }>>>) : {}
  return Object.fromEntries(ROWS_BY.flatMap((by) => (kept[by] ? [[by, kept[by].map(({ id, width }) => ({ id, width: width ?? null }))]] : [])))
}

/** Null: the usual ones again. A kind of row that is not named stays as it is. */
export async function chooseRunColumns(tx: AreaTx, { personId, columns, at }: { personId: string; columns: Partial<Record<RowsBy, readonly KeptColumn[] | null>>; at: Date }): Promise<void> {
  const chosen = JSON.stringify(columns)
  await sqlOf(tx)`insert into run_looks (area_id, person_id, columns, changed_at) values (${tx.area}, ${personId}, jsonb_strip_nulls(${chosen}::text::jsonb), ${at})
    on conflict (area_id, person_id) do update set columns = jsonb_strip_nulls(run_looks.columns || ${chosen}::text::jsonb), changed_at = excluded.changed_at`
}
